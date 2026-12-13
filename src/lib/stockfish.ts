import { Chess } from 'chess.js';
import type {
  AnalyzedMove,
  ChessComGame,
  GameReport,
  MoveCounts,
  MoveQuality,
  PhaseRating,
  PieceColor,
} from '../types';

export const CURRENT_REPORT_VERSION = 4;

/**
 * Expected Points (0..1) on the standard 400cp logistic Elo scale (Chess.com CAPS2).
 */
export function cpToExpectedPoints(cp: number): number {
  const c = clamp(cp, -1500, 1500);
  return 1 / (1 + Math.pow(10, -c / 400));
}

export interface EngineEval {
  cp: number; // White perspective centipawns (capped +/- 1500)
  mate?: number; // White perspective (+N = White mates, -N = Black mates)
  bestMoveUci: string;
  pvUci: string[];
  depth: number;
}

function clamp(v: number, min: number, max: number) {
  return Math.max(min, Math.min(max, v));
}

export function cpToWinProb(cp: number): number {
  const c = clamp(cp, -1500, 1500);
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * c)) - 1);
}

export function formatEval(cp: number, mate?: number): string {
  if (mate !== undefined && mate !== 0) {
    return `${mate > 0 ? '+' : '-'}M${Math.abs(mate)}`;
  }
  const pawns = cp / 100;
  const rounded = Math.abs(pawns) < 0.05 ? 0 : pawns;
  return `${rounded > 0 ? '+' : ''}${rounded.toFixed(1)}`;
}

function uciToSan(fen: string, uci: string): string {
  if (!uci || uci.length < 4) return '';
  try {
    const c = new Chess(fen);
    const mv = c.move({
      from: uci.slice(0, 2),
      to: uci.slice(2, 4),
      promotion: uci.length > 4 ? (uci[4] as 'q' | 'r' | 'b' | 'n') : undefined,
    });
    return mv ? mv.san : uci;
  } catch {
    return uci;
  }
}

function pvUciToSan(fen: string, pvUci: string[], maxMoves = 4): string {
  try {
    const c = new Chess(fen);
    const out: string[] = [];
    for (const uci of pvUci.slice(0, maxMoves)) {
      if (uci.length < 4) break;
      const mv = c.move({
        from: uci.slice(0, 2),
        to: uci.slice(2, 4),
        promotion: uci.length > 4 ? (uci[4] as 'q' | 'r' | 'b' | 'n') : undefined,
      });
      if (!mv) break;
      out.push(mv.san);
    }
    return out.join(' ');
  } catch {
    return '';
  }
}

function materialBalance(fen: string, color: PieceColor): number {
  const vals: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9 };
  const board = fen.split(' ')[0];
  let w = 0;
  let b = 0;
  for (const ch of board) {
    const lo = ch.toLowerCase();
    if (vals[lo]) {
      if (ch === ch.toUpperCase()) w += vals[lo];
      else b += vals[lo];
    }
  }
  return color === 'w' ? w - b : b - w;
}

/**
 * Strictly serialized UCI Stockfish 19 WASM manager.
 * Prevents stale `bestmove` / `stop` race conditions by synchronizing every command
 * through an explicit queue + `isready`/`readyok` barrier and ignoring aspiration bounds.
 */
class StockfishEngine {
  private worker: Worker | null = null;
  private readyPromise: Promise<void> | null = null;
  private messageListeners = new Set<(line: string) => void>();
  private queue: Promise<void> = Promise.resolve();
  private isSearching = false;
  private activeAbort: (() => void) | null = null;

  private ensureWorker(): Promise<void> {
    if (this.readyPromise) return this.readyPromise;

    this.readyPromise = new Promise<void>((resolve, reject) => {
      try {
        const workerUrl = new URL('stockfish/stockfish-19-lite-single.js', document.baseURI);
        const w = new Worker(workerUrl);
        this.worker = w;

        const onInitMsg = (ev: MessageEvent) => {
          const line = typeof ev.data === 'string' ? ev.data : String(ev.data || '');
          if (line.includes('uciok')) {
            w.postMessage('setoption name Hash value 32');
            w.postMessage('isready');
          } else if (line.includes('readyok')) {
            w.removeEventListener('message', onInitMsg);
            w.addEventListener('message', (e) => {
              const txt = typeof e.data === 'string' ? e.data : String(e.data || '');
              for (const fn of this.messageListeners) fn(txt);
            });
            resolve();
          }
        };

        w.addEventListener('message', onInitMsg);
        w.addEventListener('error', (err) => {
          this.readyPromise = null;
          reject(new Error(`Ошибка загрузки Stockfish WASM: ${err.message || 'worker error'}`));
        });

        w.postMessage('uci');
      } catch (err) {
        this.readyPromise = null;
        reject(err);
      }
    });

    return this.readyPromise;
  }

  private waitForToken(token: string): Promise<void> {
    return new Promise<void>((resolve) => {
      const listener = (line: string) => {
        if (line.includes(token)) {
          this.messageListeners.delete(listener);
          resolve();
        }
      };
      this.messageListeners.add(listener);
    });
  }

  private async syncReady(): Promise<void> {
    await this.ensureWorker();
    const p = this.waitForToken('readyok');
    this.worker!.postMessage('isready');
    await p;
  }

  public stopCurrent(): void {
    if (this.activeAbort) {
      this.activeAbort();
      this.activeAbort = null;
    }
  }

  public newGame(): Promise<void> {
    this.stopCurrent();
    const task = this.queue.then(async () => {
      await this.ensureWorker();
      this.worker!.postMessage('ucinewgame');
      await this.syncReady();
    });
    this.queue = task.catch(() => {});
    return task;
  }

  public evaluatePosition(
    fen: string,
    depth = 12,
    onProgress?: (ev: EngineEval) => void
  ): Promise<EngineEval> {
    this.stopCurrent();

    const task = this.queue.then(async (): Promise<EngineEval> => {
      await this.ensureWorker();
      await this.syncReady();

      const sideToMove = fen.split(' ')[1] === 'b' ? 'b' : 'w';
      const flip = sideToMove === 'b' ? -1 : 1;

      return new Promise<EngineEval>((resolve) => {
        let bestCp = 0;
        let bestMate: number | undefined;
        let bestPv: string[] = [];
        let reachedDepth = 0;
        let resolved = false;
        let stopRequested = false;

        const cleanupAndResolve = (bestMoveUci: string) => {
          if (resolved) return;
          resolved = true;
          this.isSearching = false;
          this.messageListeners.delete(listener);
          if (this.activeAbort === abortFn) this.activeAbort = null;
          resolve({
            cp: clamp(bestCp, -1500, 1500),
            mate: bestMate,
            bestMoveUci: bestMoveUci || bestPv[0] || '',
            pvUci: bestPv,
            depth: reachedDepth,
          });
        };

        const abortFn = () => {
          if (resolved || stopRequested) return;
          stopRequested = true;
          if (this.worker && this.isSearching) {
            this.worker.postMessage('stop');
          } else {
            cleanupAndResolve(bestPv[0] || '');
          }
        };

        const listener = (line: string) => {
          if (
            line.startsWith('info ') &&
            line.includes(' score ') &&
            !line.includes('upperbound') &&
            !line.includes('lowerbound')
          ) {
            const dMatch = line.match(/\bdepth (\d+)/);
            const d = dMatch ? parseInt(dMatch[1], 10) : 0;
            const cpMatch = line.match(/\bscore cp (-?\d+)/);
            const mateMatch = line.match(/\bscore mate (-?\d+)/);
            const pvMatch = line.match(/\bpv (.+)$/);

            if (d >= reachedDepth) {
              reachedDepth = d;
              if (mateMatch) {
                const rawMate = parseInt(mateMatch[1], 10);
                bestMate = rawMate * flip;
                bestCp =
                  (bestMate > 0 ? 1500 : -1500) -
                  Math.sign(bestMate) * Math.min(20, Math.abs(bestMate)) * 10;
              } else if (cpMatch) {
                bestMate = undefined;
                bestCp = parseInt(cpMatch[1], 10) * flip;
              }
              if (pvMatch) {
                bestPv = pvMatch[1].trim().split(/\s+/);
              }
              if (onProgress && !stopRequested && d >= 6) {
                onProgress({
                  cp: clamp(bestCp, -1500, 1500),
                  mate: bestMate,
                  bestMoveUci: bestPv[0] || '',
                  pvUci: bestPv,
                  depth: reachedDepth,
                });
              }
            }
          } else if (line.startsWith('bestmove ')) {
            const bm = line.split(/\s+/)[1] || '';
            cleanupAndResolve(bm === '(none)' ? '' : bm);
          }
        };

        this.activeAbort = abortFn;
        this.isSearching = true;
        this.messageListeners.add(listener);
        this.worker!.postMessage(`position fen ${fen}`);
        this.worker!.postMessage(`go depth ${depth}`);
      });
    });

    this.queue = task.then(
      () => {},
      () => {}
    );
    return task;
  }
}

export const stockfishEngine = new StockfishEngine();

function emptyCounts(): MoveCounts {
  return {
    brilliant: 0,
    great: 0,
    best: 0,
    book: 0,
    good: 0,
    inaccuracy: 0,
    mistake: 0,
    miss: 0,
    blunder: 0,
  };
}

/**
 * Pure Expected-Points CAPS2 accuracy calibrated against real Chess.com Game Reviews:
 * ep(cp) = 1 / (1 + 10^(-cp/400)), acc = 100 * exp(-5.5 * meanEpLoss^0.95)
 */
function computeSideAccuracy(moves: AnalyzedMove[]): number {
  if (moves.length === 0) return 100;
  let lossSum = 0;
  for (const m of moves) {
    const epLoss = Math.max(0, (m.winProbBefore - m.winProbAfter) / 100);
    lossSum += epLoss;
  }
  const meanEpLoss = lossSum / moves.length;
  const acc = 100 * Math.exp(-5.5 * Math.pow(meanEpLoss, 0.95));
  return Math.round(clamp(acc, 0, 100) * 10) / 10;
}

function buildDryLocalNote(m: Omit<AnalyzedMove, 'aiNote'>): string {
  const bestPart =
    m.bestMoveSan && m.bestMoveSan !== m.san ? ` Лучше было ${m.bestMoveSan}.` : '';
  switch (m.quality) {
    case 'brilliant':
      return `Сильная тактическая идея ${m.san} с перехватом инициативы (${formatEval(m.evalAfter, m.mateAfter)}).`;
    case 'great':
      return `Точный единственный ход ${m.san}, наказывающий ошибку соперника.`;
    case 'book':
      return `Теоретический дебютный ход ${m.san}. Позиция в рамках равенства.`;
    case 'best':
      return `Лучший выбор движка (${m.san}).${m.pvSan ? ` Основная линия: ${m.pvSan}.` : ''}`;
    case 'good':
      return `Крепкий ход ${m.san}, сохраняет структуру.${bestPart}`;
    case 'inaccuracy':
      return `Неточность: потеря ${(m.cpLoss / 100).toFixed(1)} пешки.${bestPart}`;
    case 'mistake':
      return `Ошибка: позиция ухудшилась (${formatEval(m.evalAfter, m.mateAfter)}).${bestPart}`;
    case 'miss':
      return `Упущенная возможность: был сильный удар ${m.bestMoveSan || ''}, но позиция остаётся игровой (${formatEval(m.evalAfter, m.mateAfter)}).`;
    case 'blunder':
      return `Зевок: резкая потеря позиции (${formatEval(m.evalAfter, m.mateAfter)}).${bestPart}`;
  }
}

/**
 * Chess.com-style Game Rating estimation:
 * Anchors to average match rating, computes expected accuracy for that rating tier,
 * shifts by (accuracy - expectedAcc) + outcome bonus, and rounds cleanly to nearest 50.
 */
function estimateGameElo(
  playerRating: number,
  opponentRating: number,
  accuracy: number,
  outcome: 'win' | 'loss' | 'draw'
): number {
  const p = playerRating > 200 ? playerRating : 1000;
  const o = opponentRating > 200 ? opponentRating : p;
  const avg = (p + o) / 2;
  const expectedAcc = clamp(52 + (avg / 2400) * 36, 52, 92);
  const outcomeBonus = outcome === 'win' ? 55 : outcome === 'loss' ? -55 : 0;
  const raw = avg + (accuracy - expectedAcc) * 16 + outcomeBonus;
  return Math.round(clamp(raw, 200, 3100) / 50) * 50;
}

function phaseGrade(moves: AnalyzedMove[]): 'good' | 'ok' | 'weak' {
  if (moves.length === 0) return 'ok';
  const acc = computeSideAccuracy(moves);
  const blunders = moves.filter((m) => m.quality === 'blunder').length;
  if (blunders >= 1 || acc < 62) return 'weak';
  if (acc >= 80 && blunders === 0) return 'good';
  return 'ok';
}

export async function analyzeGameWithStockfish(
  game: ChessComGame,
  depth = 12,
  onProgress?: (current: number, total: number) => void,
  signal?: { aborted: boolean }
): Promise<GameReport> {
  const chess = new Chess();
  chess.loadPgn(game.pgn);
  const history = chess.history({ verbose: true });

  const replay = new Chess();
  const fens: string[] = [replay.fen()];
  for (const h of history) {
    replay.move(h);
    fens.push(replay.fen());
  }

  // Clear hash ONCE at the start of the game
  await stockfishEngine.newGame();

  const evals: EngineEval[] = [];
  const total = fens.length;

  for (let i = 0; i < total; i++) {
    if (signal?.aborted) {
      stockfishEngine.stopCurrent();
      throw new Error('Анализ отменён');
    }

    const cCheck = new Chess(fens[i]);
    if (cCheck.isCheckmate()) {
      const loser = cCheck.turn();
      const mateScore = loser === 'w' ? -1500 : 1500;
      evals.push({
        cp: mateScore,
        mate: loser === 'w' ? -1 : 1,
        bestMoveUci: '',
        pvUci: [],
        depth,
      });
    } else if (cCheck.isDraw()) {
      evals.push({ cp: 0, bestMoveUci: '', pvUci: [], depth });
    } else if (i === 0) {
      evals.push({ cp: 28, bestMoveUci: 'e2e4', pvUci: ['e2e4'], depth });
    } else {
      const ev = await stockfishEngine.evaluatePosition(fens[i], depth);
      evals.push(ev);
    }

    onProgress?.(i + 1, total);
  }

  const whiteCounts = emptyCounts();
  const blackCounts = emptyCounts();
  const analyzedMoves: AnalyzedMove[] = [];
  let prevOppEpLoss = 0;

  for (let i = 0; i < history.length; i++) {
    const h = history[i];
    const ply = i + 1;
    const color: PieceColor = h.color;
    const evBefore = evals[i];
    const evAfter = evals[i + 1];

    const cpBeforeSide = color === 'w' ? evBefore.cp : -evBefore.cp;
    const cpAfterSide = color === 'w' ? evAfter.cp : -evAfter.cp;
    const cpLoss = Math.max(0, cpBeforeSide - cpAfterSide);

    const epBefore = cpToExpectedPoints(cpBeforeSide);
    const epAfter = cpToExpectedPoints(cpAfterSide);
    const epLoss = Math.max(0, epBefore - epAfter);

    const winProbBefore = epBefore * 100;
    const winProbAfter = epAfter * 100;
    const moveAccuracy = clamp(100 * Math.exp(-5.5 * Math.pow(epLoss, 0.95)), 0, 100);

    const uci = `${h.from}${h.to}${h.promotion || ''}`;
    const isBestUci = uci === evBefore.bestMoveUci;

    const matBefore = materialBalance(fens[i], color);
    const matAfter = materialBalance(fens[i + 1], color);

    const hadForcedMate =
      evBefore.mate !== undefined && (color === 'w' ? evBefore.mate > 0 : evBefore.mate < 0);
    const keptForcedMate =
      evAfter.mate !== undefined && (color === 'w' ? evAfter.mate > 0 : evAfter.mate < 0);
    const allowedForcedMate =
      evAfter.mate !== undefined && (color === 'w' ? evAfter.mate < 0 : evAfter.mate > 0);

    let quality: MoveQuality;
    if (ply <= 6 && epLoss <= 0.035) {
      quality = 'book';
    } else if (epBefore <= 0.06 && !allowedForcedMate) {
      // Already dead lost: cannot blunder a lost game
      quality = isBestUci ? 'best' : 'good';
    } else if (hadForcedMate && !keptForcedMate && epAfter >= 0.48) {
      // Missed forced mate while still keeping an equal/winning position -> Miss!
      quality = 'miss';
    } else if (epAfter >= 0.88 && !hadForcedMate) {
      // Still overwhelmingly winning (+3.5+) -> never inaccuracy/mistake/blunder
      quality = isBestUci || epLoss <= 0.025 ? 'best' : 'good';
    } else if (
      (isBestUci || epLoss <= 0.015) &&
      matAfter < matBefore &&
      cpAfterSide >= 120 &&
      ply > 6
    ) {
      quality = 'brilliant';
    } else if (
      isBestUci &&
      epLoss <= 0.01 &&
      prevOppEpLoss >= 0.16 &&
      epAfter >= 0.55 &&
      ply > 6
    ) {
      quality = 'great';
    } else if (isBestUci || epLoss <= 0.02) {
      quality = 'best';
    } else if (epLoss <= 0.065) {
      quality = 'good';
    } else if (epLoss <= 0.13) {
      quality = 'inaccuracy';
    } else if (
      (epBefore >= 0.72 && epLoss >= 0.16 && epAfter >= 0.45) ||
      (prevOppEpLoss >= 0.16 && epLoss >= 0.14 && epAfter >= 0.42)
    ) {
      // Missed a clear winning blow or failed to punish opponent's blunder without losing the game
      quality = 'miss';
    } else if (
      epLoss > 0.28 ||
      (epAfter <= 0.10 && epLoss >= 0.22) ||
      (allowedForcedMate && epBefore >= 0.25)
    ) {
      quality = 'blunder';
    } else {
      quality = 'mistake';
    }

    prevOppEpLoss = epLoss;

    if (color === 'w') whiteCounts[quality]++;
    else blackCounts[quality]++;

    const bestMoveSan = uciToSan(fens[i], evBefore.bestMoveUci);
    const pvSan = pvUciToSan(fens[i], evBefore.pvUci, 4);

    const isKeyMoment =
      quality === 'blunder' ||
      quality === 'miss' ||
      quality === 'brilliant' ||
      quality === 'great' ||
      (quality === 'mistake' && epLoss >= 0.18);

    const baseMove: Omit<AnalyzedMove, 'aiNote'> = {
      ply,
      moveNumber: Math.floor(i / 2) + 1,
      color,
      san: h.san,
      uci,
      from: h.from,
      to: h.to,
      fenBefore: fens[i],
      fenAfter: fens[i + 1],
      evalBefore: evBefore.cp,
      evalAfter: evAfter.cp,
      mateAfter: evAfter.mate,
      bestMoveUci: evBefore.bestMoveUci,
      bestMoveSan,
      pvSan,
      cpLoss,
      winProbBefore,
      winProbAfter,
      moveAccuracy: Math.round(moveAccuracy * 10) / 10,
      quality,
      isKeyMoment,
    };

    analyzedMoves.push({
      ...baseMove,
      aiNote: buildDryLocalNote(baseMove),
    });
  }

  const wMoves = analyzedMoves.filter((m) => m.color === 'w');
  const bMoves = analyzedMoves.filter((m) => m.color === 'b');

  const whiteAccuracy = computeSideAccuracy(wMoves);
  const blackAccuracy = computeSideAccuracy(bMoves);

  const userMoves = game.userColor === 'w' ? wMoves : bMoves;
  const userPhases: PhaseRating = {
    opening: phaseGrade(userMoves.filter((m) => m.moveNumber <= 10)),
    middlegame: phaseGrade(userMoves.filter((m) => m.moveNumber > 10 && m.moveNumber <= 28)),
    endgame: phaseGrade(userMoves.filter((m) => m.moveNumber > 28)),
  };

  let keyMomentPlies = analyzedMoves.filter((m) => m.isKeyMoment).map((m) => m.ply);
  if (keyMomentPlies.length === 0 && analyzedMoves.length > 0) {
    keyMomentPlies = [...analyzedMoves]
      .sort((a, b) => b.cpLoss - a.cpLoss)
      .slice(0, 3)
      .map((m) => m.ply)
      .sort((a, b) => a - b);
  } else if (keyMomentPlies.length > 10) {
    const priority = (q: MoveQuality) =>
      q === 'brilliant' ? 5 : q === 'blunder' ? 4 : q === 'miss' ? 3 : q === 'great' ? 2 : 1;
    keyMomentPlies = analyzedMoves
      .filter((m) => m.isKeyMoment)
      .sort((a, b) => priority(b.quality) - priority(a.quality) || b.cpLoss - a.cpLoss)
      .slice(0, 10)
      .map((m) => m.ply)
      .sort((a, b) => a - b);
  }

  const whiteRating = game.userColor === 'w' ? game.userRating : game.opponentRating;
  const blackRating = game.userColor === 'b' ? game.userRating : game.opponentRating;
  const whiteOutcome: 'win' | 'loss' | 'draw' =
    game.outcome === 'draw' ? 'draw' : game.userColor === 'w' ? game.outcome : game.outcome === 'win' ? 'loss' : 'win';
  const blackOutcome: 'win' | 'loss' | 'draw' =
    game.outcome === 'draw' ? 'draw' : game.userColor === 'b' ? game.outcome : game.outcome === 'win' ? 'loss' : 'win';

  return {
    gameId: game.id,
    reportVersion: CURRENT_REPORT_VERSION,
    analyzedAt: Date.now(),
    depth,
    whiteAccuracy,
    blackAccuracy,
    userAccuracy: game.userColor === 'w' ? whiteAccuracy : blackAccuracy,
    opponentAccuracy: game.userColor === 'w' ? blackAccuracy : whiteAccuracy,
    whiteEstimatedElo: estimateGameElo(whiteRating, blackRating, whiteAccuracy, whiteOutcome),
    blackEstimatedElo: estimateGameElo(blackRating, whiteRating, blackAccuracy, blackOutcome),
    whiteCounts,
    blackCounts,
    userPhases,
    moves: analyzedMoves,
    keyMomentPlies,
  };
}
