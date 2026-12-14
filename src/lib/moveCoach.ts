import { Chess, type Color, type PieceSymbol, type Square } from 'chess.js';
import type {
  AnalyzedMove,
  AppSettings,
  ChessComGame,
  GameCoachBrief,
  GameReport,
  MistakeTag,
  PieceColor,
} from '../types';

const PIECE_VALUES: Record<PieceSymbol, number> = {
  p: 1,
  n: 3,
  b: 3,
  r: 5,
  q: 9,
  k: 100,
};

const PIECE_NOM: Record<PieceSymbol, string> = {
  p: 'пешка',
  n: 'конь',
  b: 'слон',
  r: 'ладья',
  q: 'ферзь',
  k: 'король',
};

const PIECE_ACC: Record<PieceSymbol, string> = {
  p: 'пешку',
  n: 'коня',
  b: 'слона',
  r: 'ладью',
  q: 'ферзя',
  k: 'короля',
};

const PIECE_GEN: Record<PieceSymbol, string> = {
  p: 'пешки',
  n: 'коня',
  b: 'слона',
  r: 'ладьи',
  q: 'ферзя',
  k: 'короля',
};

const PIECE_DAT: Record<PieceSymbol, string> = {
  p: 'пешке',
  n: 'коню',
  b: 'слону',
  r: 'ладье',
  q: 'ферзю',
  k: 'королю',
};

const PIECE_INSTR: Record<PieceSymbol, string> = {
  p: 'пешкой',
  n: 'конём',
  b: 'слоном',
  r: 'ладьёй',
  q: 'ферзём',
  k: 'королём',
};

export const MISTAKE_TAG_META: Record<MistakeTag, { title: string; shortTip: string }> = {
  hanging_piece: {
    title: 'Незащищённые фигуры под боем',
    shortTip: 'Перед каждым ходом на 1 секунду проверяй, не остаётся ли фигура без защиты.',
  },
  missed_capture: {
    title: 'Упущенные взятия и тактика',
    shortTip: 'Сначала смотри все шахи, взятия и нападения — соперник часто зевает материал.',
  },
  missed_mate: {
    title: 'Упущенный мат',
    shortTip: 'При перевесе и открытом короле соперника сначала проверяй форсированный мат.',
  },
  allowed_mate: {
    title: 'Просмотр матовой угрозы',
    shortTip: 'Следи за форточкой короля, слабой 1-й/8-й горизонталью и полем f2/f7.',
  },
  opening_blunder: {
    title: 'Ошибки в начале партии',
    shortTip: 'Выводи коней и слонов к центру до первых 10 ходов и не двигай одну фигуру дважды.',
  },
  delayed_castle: {
    title: 'Задержка с рокировкой',
    shortTip: 'Уводи короля в рокировку в первые 8–10 ходов — незащищённый центр быстро вскрывается.',
  },
  lost_advantage: {
    title: 'Потеря выигранной позиции',
    shortTip: 'Когда есть лишняя фигура или +3, меняй ферзей и упрощай игру без авантюр.',
  },
  tactical_blunder: {
    title: 'Тактический зевок (вилка / связка)',
    shortTip: 'Проверяй ответные шахи, вилки коня и связки по диагоналям.',
  },
  endgame_error: {
    title: 'Ошибки в эндшпиле',
    shortTip: 'В эндшпиле веди короля в центр и толкай проходные пешки.',
  },
};

function parseUci(
  uci?: string
): { from: Square; to: Square; promotion?: 'q' | 'r' | 'b' | 'n' } | null {
  if (!uci || uci.length < 4) return null;
  const from = uci.slice(0, 2) as Square;
  const to = uci.slice(2, 4) as Square;
  const prom = uci[4] as 'q' | 'r' | 'b' | 'n' | undefined;
  return { from, to, promotion: prom };
}

function safeMoveUci(fen: string, uci?: string) {
  const parsed = parseUci(uci);
  if (!parsed) return null;
  try {
    const before = new Chess(fen);
    const after = new Chess(fen);
    const mv = after.move(parsed);
    return mv ? { move: mv, after, before } : null;
  } catch {
    return null;
  }
}

function capFirst(s: string): string {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

function sqCoords(sq: string): [number, number] {
  return [sq.charCodeAt(0) - 97, Number(sq[1]) - 1];
}

function coordsToSq(f: number, r: number): Square | null {
  if (f < 0 || f > 7 || r < 0 || r > 7) return null;
  return `${String.fromCharCode(97 + f)}${r + 1}` as Square;
}

function totalMaterial(chess: Chess, color: Color): number {
  let pts = 0;
  const board = chess.board();
  for (let r = 0; r < 8; r++) {
    for (let f = 0; f < 8; f++) {
      const cell = board[r][f];
      if (!cell || cell.color !== color || cell.type === 'k') continue;
      pts += PIECE_VALUES[cell.type];
    }
  }
  return pts;
}

interface PvMaterialResult {
  netGainForPersp: number; // positive = perspective gained material by end of PV
  firstSan: string;
  lineSan: string;
  endedInMate: boolean;
  mateByPersp: boolean;
  netPieceLabel: string;
}

function describeMaterialAmount(diff: number, capsForPersp: PieceSymbol[], capsForOther: PieceSymbol[]): string {
  if (diff >= 7) return 'ферзя';
  if (diff >= 4) return 'ладью';
  if (diff === 3) {
    if (capsForPersp.length === 1 && (capsForPersp[0] === 'n' || capsForPersp[0] === 'b')) {
      return PIECE_ACC[capsForPersp[0]];
    }
    return 'лёгкую фигуру';
  }
  if (diff === 2) {
    const wonRook = capsForPersp.includes('r') && (capsForOther.includes('b') || capsForOther.includes('n'));
    return wonRook ? 'качество' : 'две пешки';
  }
  if (diff === 1) return 'пешку';
  return 'материал';
}

/**
 * Multi-ply PV simulator: calculates TRUE net material swing at the end of a PV line
 * (instead of naively stopping at ply 1 capture before recaptures happen!).
 */
function simulatePvMaterial(
  startFen: string,
  uciList: string[] | undefined,
  perspectiveColor: PieceColor
): PvMaterialResult | null {
  if (!uciList || uciList.length === 0) return null;
  try {
    const c = new Chess(startFen);
    const otherColor: PieceColor = perspectiveColor === 'w' ? 'b' : 'w';
    const startDiff = totalMaterial(c, perspectiveColor) - totalMaterial(c, otherColor);

    const sans: string[] = [];
    const capsPersp: PieceSymbol[] = [];
    const capsOther: PieceSymbol[] = [];
    let endedInMate = false;
    let mateByPersp = false;

    for (const u of uciList.slice(0, 4)) {
      const parsed = parseUci(u);
      if (!parsed) break;
      const mv = c.move(parsed);
      if (!mv) break;
      sans.push(mv.san);
      if (mv.captured) {
        if (mv.color === perspectiveColor) capsPersp.push(mv.captured);
        else capsOther.push(mv.captured);
      }
      if (c.isCheckmate()) {
        endedInMate = true;
        mateByPersp = mv.color === perspectiveColor;
        break;
      }
    }

    if (sans.length === 0) return null;
    const endDiff = totalMaterial(c, perspectiveColor) - totalMaterial(c, otherColor);
    const netGainForPersp = endDiff - startDiff;

    return {
      netGainForPersp,
      firstSan: sans[0],
      lineSan: sans.join(' '),
      endedInMate,
      mateByPersp,
      netPieceLabel: describeMaterialAmount(Math.abs(netGainForPersp), capsPersp, capsOther),
    };
  } catch {
    return null;
  }
}

interface HangingInfo {
  square: Square;
  type: PieceSymbol;
  value: number;
  undefended: boolean;
  overloaded: boolean;
  lowerAttacker: boolean;
}

/** Detect pieces in real danger (undefended under attack, overloaded, or attacked by a cheaper piece) */
function findHangingPieces(chess: Chess, sideToProtect: PieceColor): HangingInfo[] {
  const opp: PieceColor = sideToProtect === 'w' ? 'b' : 'w';
  const out: HangingInfo[] = [];
  const board = chess.board();

  for (let r = 0; r < 8; r++) {
    for (let f = 0; f < 8; f++) {
      const cell = board[r][f];
      if (!cell || cell.color !== sideToProtect || cell.type === 'k') continue;
      const atks = chess.attackers(cell.square, opp);
      if (atks.length === 0) continue;
      const defs = chess.attackers(cell.square, sideToProtect);

      let minAtkVal = 99;
      for (const aSq of atks) {
        const aPiece = chess.get(aSq);
        if (aPiece) minAtkVal = Math.min(minAtkVal, PIECE_VALUES[aPiece.type]);
      }

      const undefended = defs.length === 0;
      const overloaded = atks.length > defs.length;
      const lowerAttacker = minAtkVal < PIECE_VALUES[cell.type];

      if (undefended || overloaded || lowerAttacker) {
        out.push({
          square: cell.square,
          type: cell.type,
          value: PIECE_VALUES[cell.type],
          undefended,
          overloaded,
          lowerAttacker,
        });
      }
    }
  }
  return out.sort((a, b) => b.value - a.value);
}

/** Detect pins created by a sliding piece landing on toSq */
function detectPin(
  chessAfter: Chess,
  moverColor: PieceColor,
  toSq: Square,
  pieceType: PieceSymbol
): { pinnedType: PieceSymbol; pinnedSq: Square; behindType: PieceSymbol; behindSq: Square } | null {
  if (pieceType !== 'b' && pieceType !== 'r' && pieceType !== 'q') return null;
  const dirs: Array<[number, number]> = [];
  if (pieceType === 'b' || pieceType === 'q') dirs.push([1, 1], [1, -1], [-1, 1], [-1, -1]);
  if (pieceType === 'r' || pieceType === 'q') dirs.push([1, 0], [-1, 0], [0, 1], [0, -1]);

  const [f0, r0] = sqCoords(toSq);
  for (const [df, dr] of dirs) {
    let firstEnemy: { type: PieceSymbol; sq: Square } | null = null;
    for (let step = 1; step < 8; step++) {
      const sq = coordsToSq(f0 + df * step, r0 + dr * step);
      if (!sq) break;
      const p = chessAfter.get(sq);
      if (!p) continue;
      if (p.color === moverColor) break;
      if (!firstEnemy) {
        if (p.type === 'k') break; // direct check, not a pin
        firstEnemy = { type: p.type, sq };
      } else {
        if (
          p.type === 'k' ||
          ((p.type === 'q' || p.type === 'r') &&
            firstEnemy.type !== 'p' &&
            PIECE_VALUES[p.type] >= PIECE_VALUES[firstEnemy.type] + 2)
        ) {
          return {
            pinnedType: firstEnemy.type,
            pinnedSq: firstEnemy.sq,
            behindType: p.type,
            behindSq: sq,
          };
        }
        break;
      }
    }
  }
  return null;
}

/** Detect forks created from toSq, or meaningful single/double attacks on valuable/undefended enemy pieces */
function detectAttacksFromSquare(chessAfter: Chess, moverColor: PieceColor, toSq: Square) {
  const opp: PieceColor = moverColor === 'w' ? 'b' : 'w';
  const movedPiece = chessAfter.get(toSq);
  if (!movedPiece) return { forkTargets: [], directThreats: [] };

  const moverVal = PIECE_VALUES[movedPiece.type];
  const board = chessAfter.board();
  const forkTargets: Array<{ type: PieceSymbol; square: Square; text: string; val: number }> = [];
  const directThreats: Array<{ type: PieceSymbol; square: Square; text: string; val: number }> = [];

  for (let r = 0; r < 8; r++) {
    for (let f = 0; f < 8; f++) {
      const cell = board[r][f];
      if (!cell || cell.color !== opp) continue;
      if (!chessAfter.attackers(cell.square, moverColor).includes(toSq)) continue;

      const defs = chessAfter.attackers(cell.square, opp).length;
      const targetVal = PIECE_VALUES[cell.type];
      const text =
        cell.type === 'k' ? 'короля' : `${PIECE_ACC[cell.type]} на ${cell.square}`;

      if (cell.type === 'k' || cell.type === 'q' || targetVal > moverVal || (defs === 0 && targetVal >= 3)) {
        forkTargets.push({ type: cell.type, square: cell.square, text, val: targetVal });
      }
      if (cell.type === 'q' || cell.type === 'r' || (targetVal >= 3 && (defs === 0 || targetVal > moverVal))) {
        directThreats.push({ type: cell.type, square: cell.square, text, val: targetVal });
      }
    }
  }

  forkTargets.sort((a, b) => b.val - a.val);
  directThreats.sort((a, b) => b.val - a.val);
  return { forkTargets, directThreats };
}

/** Detect discovered attacks when a piece vacates fromSq */
function detectDiscoveredAttack(
  chessAfter: Chess,
  moverColor: PieceColor,
  fromSq: Square,
  toSq: Square
): { attacker: PieceSymbol; target: PieceSymbol; targetSq: Square } | null {
  const opp: PieceColor = moverColor === 'w' ? 'b' : 'w';
  const [f0, r0] = sqCoords(fromSq);
  const dirs: Array<[number, number]> = [
    [1, 0], [-1, 0], [0, 1], [0, -1],
    [1, 1], [1, -1], [-1, 1], [-1, -1],
  ];

  for (const [df, dr] of dirs) {
    const isDiag = df !== 0 && dr !== 0;
    let friendlySlider: PieceSymbol | null = null;
    for (let s = 1; s < 8; s++) {
      const sq = coordsToSq(f0 - df * s, r0 - dr * s);
      if (!sq) break;
      const p = chessAfter.get(sq);
      if (!p) continue;
      if (p.color === moverColor && (p.type === 'q' || (isDiag ? p.type === 'b' : p.type === 'r'))) {
        friendlySlider = p.type;
      }
      break;
    }
    if (!friendlySlider) continue;

    for (let s = 0; s < 8; s++) {
      const sq = coordsToSq(f0 + df * s, r0 + dr * s);
      if (!sq) break;
      if (sq === fromSq) continue;
      if (sq === toSq) break;
      const p = chessAfter.get(sq);
      if (!p) continue;
      if (p.color === opp && PIECE_VALUES[p.type] >= 5) {
        return { attacker: friendlySlider, target: p.type, targetSq: sq };
      }
      break;
    }
  }
  return null;
}

/** Detect connected rooks on 1st/8th rank */
function areRooksConnected(chess: Chess, color: PieceColor): boolean {
  const rank = color === 'w' ? 0 : 7;
  const rookFiles: number[] = [];
  for (let f = 0; f < 8; f++) {
    const sq = coordsToSq(f, rank)!;
    const p = chess.get(sq);
    if (p && p.color === color && p.type === 'r') rookFiles.push(f);
  }
  if (rookFiles.length < 2) return false;
  for (let f = rookFiles[0] + 1; f < rookFiles[1]; f++) {
    if (chess.get(coordsToSq(f, rank)!)) return false;
  }
  return true;
}

/** Check if file has no friendly pawns (semi-open) or no pawns at all (open) */
function fileOpenStatus(chess: Chess, fileIdx: number, color: PieceColor): 'open' | 'semi' | 'closed' {
  let ownPawns = 0;
  let oppPawns = 0;
  for (let r = 1; r <= 6; r++) {
    const p = chess.get(coordsToSq(fileIdx, r)!);
    if (p && p.type === 'p') {
      if (p.color === color) ownPawns++;
      else oppPawns++;
    }
  }
  if (ownPawns === 0 && oppPawns === 0) return 'open';
  if (ownPawns === 0) return 'semi';
  return 'closed';
}

export interface PrevMoveContext {
  to: string;
  captured?: boolean;
  san: string;
}

/**
 * Concrete Chess.com-style action explainer for ANY move (either played move or bestMove).
 * Always names specific pieces, squares, threats, rescues, pins, forks, or positional plans.
 */
function describeMoveAction(
  fenBefore: string,
  uci: string,
  tense: 'present' | 'past',
  prevMove?: PrevMoveContext,
  moveNumber = 10
): string {
  const sim = safeMoveUci(fenBefore, uci);
  if (!sim) return '';
  const { move: mv, after, before } = sim;
  const moverColor = mv.color as PieceColor;
  const oppColor: PieceColor = moverColor === 'w' ? 'b' : 'w';
  const V = tense === 'present';

  // 1. Checkmate
  if (mv.san.includes('#')) {
    return V ? `Ставит мат ходом ${mv.san}!` : `ставил мат сразу`;
  }

  // 2. Castling
  if (mv.san.startsWith('O-O')) {
    return V
      ? 'Уводит короля в рокировку и подключает ладью в игру.'
      : 'уводил короля в безопасную рокировку и включал ладью';
  }

  // 3. Pawn promotion
  if (mv.promotion) {
    return V
      ? `Проводит проходную пешку в ферзи на ${mv.to}.`
      : `проводил пешку в ферзи на ${mv.to}`;
  }

  const hangingBefore = findHangingPieces(before, moverColor);
  const hangingAfter = findHangingPieces(after, moverColor);
  const rescuedMovedPiece =
    hangingBefore.some((h) => h.square === mv.from) &&
    !hangingAfter.some((h) => h.square === mv.to);

  // 4. Rescuing a hanging/attacked piece (high priority when playing out of danger)
  if (rescuedMovedPiece && !mv.captured) {
    const saved = `${PIECE_ACC[mv.piece]}`;
    const attacks = detectAttacksFromSquare(after, moverColor, mv.to);
    if (attacks.directThreats.length > 0) {
      return V
        ? `Уводит ${saved} из-под боя на ${mv.to} с ответным нападением на ${attacks.directThreats[0].text}.`
        : `уводил ${saved} из-под боя на ${mv.to}, контратакуя ${attacks.directThreats[0].text}`;
    }
    return V
      ? `Уводит ${saved} из-под боя на безопасное поле ${mv.to}.`
      : `уводил ${saved} из-под боя на безопасное поле ${mv.to}`;
  }

  // 5. Captures (Recapture vs Forking capture vs Free capture vs Winning capture vs Equal trade)
  const attacks = detectAttacksFromSquare(after, moverColor, mv.to);
  if (mv.captured) {
    const capAcc = PIECE_ACC[mv.captured];
    const isRecapture = Boolean(prevMove?.captured && prevMove.to === mv.to);
    if (isRecapture) {
      return V
        ? `Ответное взятие на ${mv.to} восстанавливает материальное равновесие.`
        : `забирал обратно на ${mv.to}, восстанавливая равновесие`;
    }
    if (attacks.forkTargets.length >= 2) {
      const t1 = attacks.forkTargets[0].text;
      const t2 = attacks.forkTargets[1].text;
      return V
        ? `Вилка: забирает ${capAcc} на ${mv.to} и одновременно атакует ${t1} и ${t2}.`
        : `забирал ${capAcc} на ${mv.to} с вилкой на ${t1} и ${t2}`;
    }
    const targetWasDefended = before.attackers(mv.to, oppColor).length > 0;
    const undefAdj = mv.captured === 'p' || mv.captured === 'r' ? 'незащищённую' : 'незащищённого';
    if (!targetWasDefended) {
      return V
        ? `Забирает ${undefAdj} ${capAcc} на ${mv.to}.`
        : `забирал ${undefAdj} ${capAcc} на ${mv.to}`;
    }
    if (PIECE_VALUES[mv.captured] > PIECE_VALUES[mv.piece]) {
      return V
        ? `Выигрывает ${capAcc} на ${mv.to} за более дешёвую фигуру.`
        : `выигрывал ${capAcc} на ${mv.to}`;
    }
    return V
      ? `Разменивает ${PIECE_ACC[mv.captured]} на ${mv.to} и упрощает позицию.`
      : `выгодно менялся на ${mv.to}`;
  }

  // 6. Non-capture Fork (attacks >=2 targets)
  if (attacks.forkTargets.length >= 2) {
    const t1 = attacks.forkTargets[0].text;
    const t2 = attacks.forkTargets[1].text;
    return V
      ? `Ставит вилку: одновременно под ударом ${t1} и ${t2}.`
      : `атаковал сразу две цели — ${t1} и ${t2}`;
  }

  // 7. Pin
  const pin = detectPin(after, moverColor, mv.to, mv.piece);
  if (pin) {
    return V
      ? `Связывает ${PIECE_ACC[pin.pinnedType]} на ${pin.pinnedSq} с ${PIECE_INSTR[pin.behindType]} на ${pin.behindSq}.`
      : `связывал ${PIECE_ACC[pin.pinnedType]} на ${pin.pinnedSq} с ${PIECE_INSTR[pin.behindType]} на ${pin.behindSq}`;
  }

  // 8. Discovered attack
  const disc = detectDiscoveredAttack(after, moverColor, mv.from, mv.to);
  if (disc) {
    return V
      ? `Вскрывает линию ${PIECE_DAT[disc.attacker]} — под ударом ${PIECE_ACC[disc.target]} на ${disc.targetSq}.`
      : `открывал атаку ${PIECE_GEN[disc.attacker]} на ${PIECE_ACC[disc.target]} (${disc.targetSq})`;
  }

  // 9. Defending a previously hanging friendly piece!
  const defendedPiece = hangingBefore.find(
    (hb) =>
      hb.square !== mv.from &&
      !hangingAfter.some((ha) => ha.square === hb.square)
  );
  if (defendedPiece) {
    return V
      ? `Защищает ${PIECE_ACC[defendedPiece.type]} на ${defendedPiece.square} от взятия.`
      : `надёжно защищал ${PIECE_ACC[defendedPiece.type]} на ${defendedPiece.square}`;
  }

  // 10. Direct attack on Queen / Rook / undefended minor piece
  if (attacks.directThreats.length > 0) {
    const main = attacks.directThreats[0].text;
    return V
      ? `Нападает на ${main} и перехватывает инициативу.`
      : `создавал прямое нападение на ${main}`;
  }

  // 11. Check
  if (mv.san.includes('+')) {
    return V
      ? `Даёт активный шах королю и заставляет соперника защищаться.`
      : `давал темповый шах королю`;
  }

  // 12. Specific Positional / Opening Plans (NO generic clichés!)
  // 12a. Preparing d4 / d5 with c3 / c6
  if (mv.piece === 'p' && ((moverColor === 'w' && mv.to === 'c3') || (moverColor === 'b' && mv.to === 'c6'))) {
    const breakSq = moverColor === 'w' ? 'd4' : 'd5';
    return V
      ? `Готовит продвижение пешки на ${breakSq}, чтобы захватить центр.`
      : `подготавливал удар в центре на ${breakSq}`;
  }

  // 12b. Italian/Spanish Bishop aiming at f7/f2
  if (mv.piece === 'b' && ((moverColor === 'w' && mv.to === 'c4') || (moverColor === 'b' && mv.to === 'c5'))) {
    const weakF = moverColor === 'w' ? 'f7' : 'f2';
    return V
      ? `Выводит слона на ${mv.to} с прицелом на слабое поле ${weakF}.`
      : `ставил слона на ${mv.to} с давлением на ${weakF}`;
  }

  // 12c. Minor piece development from back rank
  const backRank = moverColor === 'w' ? '1' : '8';
  if ((mv.piece === 'n' || mv.piece === 'b') && mv.from[1] === backRank && moveNumber <= 14) {
    return V
      ? `Развивает ${PIECE_ACC[mv.piece]} на ${mv.to} и усиливает контроль центра.`
      : `развивал ${PIECE_ACC[mv.piece]} на ${mv.to} в центр`;
  }

  // 12d. Connecting rooks
  if (!areRooksConnected(before, moverColor) && areRooksConnected(after, moverColor)) {
    return V
      ? `Соединяет ладьи на последней горизонтали — развитие завершено.`
      : `завершал развитие и соединял ладьи`;
  }

  // 12e. Central pawn push
  if (mv.piece === 'p' && ['e4', 'd4', 'e5', 'd5', 'c4', 'c5'].includes(mv.to)) {
    return V
      ? `Захватывает пространство в центре пешкой ${mv.san}.`
      : `боролся за центр ходом ${mv.san}`;
  }

  // 12f. Rook to open or semi-open file
  if (mv.piece === 'r') {
    const [fIdx] = sqCoords(mv.to);
    const fStat = fileOpenStatus(after, fIdx, moverColor);
    if (fStat !== 'closed') {
      const fName = mv.to[0];
      return V
        ? `Ставит ладью на ${fStat === 'open' ? 'открытую' : 'полуоткрытую'} вертикаль ${fName}.`
        : `занимал ладьёй ${fStat === 'open' ? 'открытую' : 'полуоткрытую'} линию ${fName}`;
    }
  }

  // 12g. Endgame king activation
  if (mv.piece === 'k' && moveNumber >= 25) {
    return V
      ? `Активизирует короля на ${mv.to} ближе к центру в эндшпиле.`
      : `подводил короля на ${mv.to} к центру эндшпиля`;
  }

  // 12h. Retreat/reposition minor or major piece
  if (mv.piece === 'q' || mv.piece === 'r' || mv.piece === 'n' || mv.piece === 'b') {
    return V
      ? `Переводит ${PIECE_ACC[mv.piece]} на ${mv.to}, улучшая взаимодействие фигур.`
      : `переводил ${PIECE_ACC[mv.piece]} на более активное поле ${mv.to}`;
  }

  return V
    ? `Продвигает пешку на ${mv.to}, укрепляя пешечную цепь.`
    : `укреплял структуру ходом ${mv.san}`;
}

/**
 * 2-Part Chess.com Game Review Explainer:
 * - For mistakes/blunders/misses/inaccuracies: (1) exact tactical consequence over multi-ply PV
 *   + (2) concrete reason why bestMoveSan was stronger.
 * - For strong/book moves: concrete chess action achieved on the board.
 */
export function explainMoveChessCom(
  m: Omit<AnalyzedMove, 'aiNote'>,
  game: ChessComGame,
  prevMove?: PrevMoveContext
): string {
  const isWeak =
    m.quality === 'blunder' ||
    m.quality === 'miss' ||
    m.quality === 'mistake' ||
    m.quality === 'inaccuracy';

  if (!isWeak) {
    if (m.quality === 'book') {
      const action = describeMoveAction(m.fenBefore, m.uci, 'present', prevMove, m.moveNumber);
      return `Теория (${game.openingName}): ${action.charAt(0).toLowerCase() + action.slice(1)}`;
    }
    return describeMoveAction(m.fenBefore, m.uci, 'present', prevMove, m.moveNumber);
  }

  const moverColor = m.color;
  const oppColor: PieceColor = moverColor === 'w' ? 'b' : 'w';
  const bestDesc =
    m.bestMoveUci && m.bestMoveSan && m.bestMoveSan !== m.san
      ? describeMoveAction(m.fenBefore, m.bestMoveUci, 'past', prevMove, m.moveNumber)
      : '';
  const bestSentence =
    bestDesc && m.bestMoveSan && m.bestMoveSan !== m.san
      ? ` Ход ${m.bestMoveSan} ${bestDesc}.`
      : m.bestMoveSan && m.bestMoveSan !== m.san
        ? ` Лучше было ${m.bestMoveSan}.`
        : '';

  // 1. Allowed forced mate
  if (
    m.mateAfter !== undefined &&
    ((moverColor === 'w' && m.mateAfter < 0) || (moverColor === 'b' && m.mateAfter > 0))
  ) {
    const nMate = Math.abs(m.mateAfter);
    const refHint = m.refutationSan ? ` после ${m.refutationSan}` : '';
    return `Этот ход позволяет сопернику поставить мат в ${nMate}${refHint}.${bestSentence}`;
  }

  // 2. Missed opportunity ('miss') -> describe what bestMove achieved!
  if (m.quality === 'miss') {
    const pvBest = simulatePvMaterial(m.fenBefore, m.bestPvUci, moverColor);
    if (pvBest?.endedInMate && pvBest.mateByPersp) {
      return `Упущен форсированный мат — ход ${m.bestMoveSan} завершал партию.`;
    }
    if (pvBest && pvBest.netGainForPersp >= 1) {
      return `Упущен шанс выиграть ${pvBest.netPieceLabel}: ход ${m.bestMoveSan} ${bestDesc || 'перехватывал атаку'}.`;
    }
    if (bestDesc && m.bestMoveSan) {
      return `Упущена сильная возможность: ход ${m.bestMoveSan} ${bestDesc}.`;
    }
  }

  // 3. Multi-ply PV refutation analysis (accurate net material loss + piece safety!)
  const pvRef = simulatePvMaterial(m.fenAfter, m.refutationUci, oppColor);
  const cAfter = (() => {
    try {
      return new Chess(m.fenAfter);
    } catch {
      return null;
    }
  })();
  const hangingAfter = cAfter ? findHangingPieces(cAfter, moverColor) : [];
  const topHanging = hangingAfter[0];

  if (pvRef && pvRef.netGainForPersp >= 1) {
    const lostWhat = pvRef.netPieceLabel;
    if (topHanging && (topHanging.undefended || topHanging.overloaded)) {
      if (topHanging.undefended) {
        return `${capFirst(PIECE_NOM[topHanging.type])} на ${topHanging.square} остаётся без защиты — соперник выигрывает ${lostWhat} после ${pvRef.firstSan}.${bestSentence}`;
      }
      return `${capFirst(PIECE_NOM[topHanging.type])} на ${topHanging.square} перегружен — соперник выигрывает ${lostWhat} после ${pvRef.firstSan}.${bestSentence}`;
    }
    return `Соперник выигрывает ${lostWhat} в варианте после ${pvRef.firstSan}.${bestSentence}`;
  }

  // 4. Check 1st refutation move tactics (fork, pin, check, attacking hanging piece)
  const refStep = safeMoveUci(m.fenAfter, m.refutationUci?.[0]);
  if (refStep) {
    const refAtk = detectAttacksFromSquare(refStep.after, oppColor, refStep.move.to);
    if (refAtk.forkTargets.length >= 2) {
      return `Попадает под двойной удар ходом ${refStep.move.san} — под боем ${refAtk.forkTargets[0].text} и ${refAtk.forkTargets[1].text}.${bestSentence}`;
    }
    const refPin = detectPin(refStep.after, oppColor, refStep.move.to, refStep.move.piece);
    if (refPin) {
      return `Соперник связывает ${PIECE_ACC[refPin.pinnedType]} на ${refPin.pinnedSq} ходом ${refStep.move.san}.${bestSentence}`;
    }
    if (refStep.move.san.includes('+')) {
      return `Соперник перехватывает инициативу шахом ${refStep.move.san}.${bestSentence}`;
    }
  }

  // 5. Undefended / overloaded piece left behind even without immediate grab in PV
  if (topHanging && topHanging.value >= 3) {
    const label = topHanging.undefended ? 'без защиты' : 'под двойным ударом';
    return `${capFirst(PIECE_NOM[topHanging.type])} на ${topHanging.square} остаётся ${label}.${bestSentence}`;
  }

  // 6. Missed castling / tactical inaccuracy with concrete explanation of bestMoveSan
  if (bestDesc && m.bestMoveSan && m.bestMoveSan !== m.san) {
    if (m.quality === 'inaccuracy') {
      return `Неточность: сильнее было ${m.bestMoveSan} — этот ход ${bestDesc}.`;
    }
    return `Упущена инициатива: вместо этого ход ${m.bestMoveSan} ${bestDesc}.`;
  }

  if (m.quality === 'inaccuracy') {
    return `Небольшая неточность: у соперника появляется более удобная игра.${bestSentence}`;
  }
  return `Просчёт в позиции — инициатива переходит к сопернику.${bestSentence}`;
}

/** Classify user errors into concrete habit tags across games */
export function classifyUserMistakeTag(
  m: Omit<AnalyzedMove, 'aiNote'>,
  game: ChessComGame
): MistakeTag | undefined {
  if (m.color !== game.userColor) return undefined;
  if (!['blunder', 'mistake', 'miss'].includes(m.quality)) return undefined;

  const moverColor = m.color;
  if (
    m.mateAfter !== undefined &&
    ((moverColor === 'w' && m.mateAfter < 0) || (moverColor === 'b' && m.mateAfter > 0))
  ) {
    return 'allowed_mate';
  }

  const bestMove = safeMoveUci(m.fenBefore, m.bestMoveUci);
  if (m.quality === 'miss') {
    if (bestMove?.move.san.includes('#')) return 'missed_mate';
    return 'missed_capture';
  }

  const refStep = safeMoveUci(m.fenAfter, m.refutationUci?.[0]);
  if (refStep?.move.captured) {
    const defenders = refStep.before.attackers(refStep.move.to, moverColor);
    if (defenders.length === 0 || PIECE_VALUES[refStep.move.captured] >= 3) {
      return 'hanging_piece';
    }
  }

  if (bestMove?.move.san.startsWith('O-O')) {
    return 'delayed_castle';
  }

  const cpBeforeUser = moverColor === 'w' ? m.evalBefore : -m.evalBefore;
  if (cpBeforeUser >= 250 && m.cpLoss >= 200) {
    return 'lost_advantage';
  }

  if (m.moveNumber <= 10) {
    return 'opening_blunder';
  }
  if (m.moveNumber >= 28) {
    return 'endgame_error';
  }
  return 'tactical_blunder';
}

export interface RecurringContext {
  recurringTag: MistakeTag | null;
  repeatCount: number;
  linkedGameLabel?: string;
  linkedGamePly?: number;
  openingWins: number;
  openingLosses: number;
  openingDraws: number;
  openingTotal: number;
  openingWinRate: number;
  summaryForPrompt: string;
}

export function findRecurringContext(
  currentGame: ChessComGame,
  currentReport: GameReport,
  allGames: ChessComGame[],
  allReports: Record<string, GameReport>
): RecurringContext {
  const userErrors = currentReport.moves.filter(
    (m) => m.color === currentGame.userColor && m.mistakeTag
  );
  const currentTags = new Set<MistakeTag>(
    userErrors.map((m) => m.mistakeTag!).filter(Boolean)
  );

  const otherGames = [...allGames]
    .filter((g) => g.id !== currentGame.id && allReports[g.id])
    .sort((a, b) => b.endTime - a.endTime)
    .slice(0, 20);

  let bestTag: MistakeTag | null = null;
  let bestCount = 0;
  let linkedGame: ChessComGame | null = null;
  let linkedMove: AnalyzedMove | null = null;

  for (const tag of currentTags) {
    let matches = 0;
    let firstMatchGame: ChessComGame | null = null;
    let firstMatchMove: AnalyzedMove | null = null;
    for (const og of otherGames) {
      const or = allReports[og.id];
      const hit = or.moves.find((mv) => mv.color === og.userColor && mv.mistakeTag === tag);
      if (hit) {
        matches++;
        if (!firstMatchGame) {
          firstMatchGame = og;
          firstMatchMove = hit;
        }
      }
    }
    if (matches > bestCount) {
      bestCount = matches;
      bestTag = tag;
      linkedGame = firstMatchGame;
      linkedMove = firstMatchMove;
    }
  }

  const sameOpeningGames = allGames.filter(
    (g) => g.openingName === currentGame.openingName && g.userColor === currentGame.userColor
  );
  let openingWins = 0;
  let openingLosses = 0;
  let openingDraws = 0;
  for (const g of sameOpeningGames) {
    if (g.outcome === 'win') openingWins++;
    else if (g.outcome === 'loss') openingLosses++;
    else openingDraws++;
  }
  const openingTotal = sameOpeningGames.length;
  const openingWinRate = openingTotal > 0 ? Math.round((openingWins / openingTotal) * 100) : 0;

  const linkedGameLabel =
    linkedGame && linkedMove
      ? `против ${linkedGame.opponentName} (${linkedMove.moveNumber}${linkedMove.color === 'w' ? '.' : '...'}${linkedMove.san})`
      : undefined;

  const lines: string[] = [];
  if (bestTag && bestCount > 0) {
    lines.push(
      `ПОВТОРЯЮЩАЯСЯ ОШИБКА: тег "${MISTAKE_TAG_META[bestTag].title}" уже встречался в ${bestCount} из последних ${otherGames.length} партий (включая партию ${linkedGameLabel}).`
    );
  } else if (otherGames.length >= 2) {
    lines.push(
      `Прогресс: грубых повторов ключевых ошибок из прошлых ${Math.min(3, otherGames.length)} партий не зафиксировано.`
    );
  }
  lines.push(
    `Статистика дебюта «${currentGame.openingName}» (${currentGame.userColor === 'w' ? 'белыми' : 'чёрными'}): ${openingWins} побед, ${openingLosses} пораж., ${openingDraws} нич. (${openingWinRate}% побед из ${openingTotal}).`
  );

  return {
    recurringTag: bestTag,
    repeatCount: bestCount,
    linkedGameLabel,
    linkedGamePly: linkedMove?.ply,
    openingWins,
    openingLosses,
    openingDraws,
    openingTotal,
    openingWinRate,
    summaryForPrompt: lines.join('\n'),
  };
}

/** Build instant structured Coach Review immediately after Stockfish finishes */
export function buildLocalGameCoachBrief(
  currentGame: ChessComGame,
  currentReport: GameReport,
  allGames: ChessComGame[],
  allReports: Record<string, GameReport>
): GameCoachBrief {
  const userMoves = currentReport.moves.filter((m) => m.color === currentGame.userColor);
  const rec = findRecurringContext(currentGame, currentReport, allGames, allReports);

  const praisePriority = (q: AnalyzedMove['quality']) =>
    q === 'brilliant' ? 5 : q === 'great' ? 4 : q === 'best' ? 3 : q === 'good' ? 2 : 1;
  const goodCandidates = userMoves
    .filter((m) => ['brilliant', 'great', 'best', 'good'].includes(m.quality) && m.moveNumber > 3)
    .sort((a, b) => praisePriority(b.quality) - praisePriority(a.quality) || a.cpLoss - b.cpLoss);

  const starMove = goodCandidates[0] || userMoves[Math.min(3, userMoves.length - 1)];
  const rawStarNote = starMove?.aiNote
    ? starMove.aiNote.charAt(0).toLowerCase() + starMove.aiNote.slice(1)
    : 'точный выбор по позиции.';
  const praise = starMove
    ? `На ${starMove.moveNumber}-м ходу здорово сыграл ${starMove.san} — ${rawStarNote}`
    : `Точность партии ${currentReport.userAccuracy.toFixed(1)}% — хороший темп игры.`;

  const worstMove = [...userMoves]
    .filter((m) => ['blunder', 'miss', 'mistake'].includes(m.quality))
    .sort((a, b) => b.cpLoss - a.cpLoss)[0];

  let focusMove = worstMove;
  if (rec.recurringTag) {
    const tagged = userMoves.find((m) => m.mistakeTag === rec.recurringTag);
    if (tagged) focusMove = tagged;
  }

  let recurringAlert: string | undefined;
  if (rec.recurringTag && rec.repeatCount > 0 && focusMove) {
    const meta = MISTAKE_TAG_META[rec.recurringTag];
    recurringAlert = `На ${focusMove.moveNumber}-м ходу (${focusMove.san}) снова сработал паттерн «${meta.title}» — похожее уже было в партии ${rec.linkedGameLabel}. ${meta.shortTip}`;
  } else if (focusMove) {
    recurringAlert = `Ключевой момент на ${focusMove.moveNumber}-м ходу (${focusMove.san}): ${focusMove.aiNote || 'соперник перехватил инициативу.'}`;
  }

  const openingMistake = userMoves.find(
    (m) => m.moveNumber <= 10 && ['blunder', 'mistake'].includes(m.quality)
  );
  const weakOpening = rec.openingTotal >= 2 && rec.openingWinRate < 45;
  const openingAdvice = openingMistake
    ? `В дебюте «${currentGame.openingName}» потеря пошла уже на ${openingMistake.moveNumber}-м ходу (${openingMistake.san}) — стоит закрепить точную схему или подобрать более простой вариант.`
    : weakOpening
      ? `В дебюте «${currentGame.openingName}» ${currentGame.userColor === 'w' ? 'белыми' : 'чёрными'} пока ${rec.openingWinRate}% побед (${rec.openingWins}/${rec.openingTotal}). Можно либо подтянуть ловушки и планы этого дебюта, либо сменить его.`
      : `Дебют «${currentGame.openingName}» прошёл достойно (${rec.openingTotal > 1 ? `${rec.openingWinRate}% побед` : 'без грубых провалов в первых 10 ходах'}) — главные очки решаются в тактике миттельшпиля.`;

  const suggestedAction: GameCoachBrief['suggestedAction'] = weakOpening
    ? 'try_new_opening'
    : openingMistake
      ? 'improve_opening'
      : 'fix_tactics';

  return {
    praise,
    praisePly: starMove?.ply,
    recurringAlert,
    linkedGameLabel: rec.linkedGameLabel,
    focusPly: focusMove?.ply,
    openingAdvice,
    suggestedAction,
    suggestedTopic: `${currentGame.openingName} (${currentGame.userColor === 'w' ? 'белыми' : 'чёрными'})`,
    source: 'local',
  };
}

export interface GrowthPriority {
  id: string;
  title: string;
  detail: string;
  badge: string;
  tone: 'err' | 'warn' | 'ok';
}

export interface OpeningStatSummary {
  openingName: string;
  side: PieceColor;
  total: number;
  wins: number;
  losses: number;
  winRate: number;
}

export interface LocalGrowthProfile {
  currentElo: number;
  targetElo: number;
  analyzedCount: number;
  priorities: GrowthPriority[];
  weakestOpening: OpeningStatSummary | null;
  strongestOpening: OpeningStatSummary | null;
}

export function buildLocalGrowthProfile(
  games: ChessComGame[],
  reports: Record<string, GameReport>,
  playerRatings?: AppSettings['playerRatings']
): LocalGrowthProfile {
  const analyzedGames = [...games]
    .filter((g) => reports[g.id])
    .sort((a, b) => b.endTime - a.endTime)
    .slice(0, 20);
  const totalReportsCount = Object.keys(reports).length;

  const latestElo =
    playerRatings?.rapid ||
    playerRatings?.blitz ||
    games[0]?.userRating ||
    750;
  const targetElo = Math.max(800, Math.ceil((latestElo + 120) / 100) * 100);

  const tagCounts = new Map<MistakeTag, { moves: number; games: Set<string> }>();
  if (analyzedGames.length > 0) {
    for (const g of analyzedGames) {
      const r = reports[g.id];
      for (const m of r.moves) {
        if (m.color !== g.userColor || !m.mistakeTag) continue;
        const cur = tagCounts.get(m.mistakeTag) || { moves: 0, games: new Set<string>() };
        cur.moves++;
        cur.games.add(g.id);
        tagCounts.set(m.mistakeTag, cur);
      }
    }
  } else {
    for (const r of Object.values(reports)) {
      for (const m of r.moves) {
        if (!m.mistakeTag) continue;
        const cur = tagCounts.get(m.mistakeTag) || { moves: 0, games: new Set<string>() };
        cur.moves++;
        cur.games.add(r.gameId);
        tagCounts.set(m.mistakeTag, cur);
      }
    }
  }

  const sortedTags = [...tagCounts.entries()].sort(
    (a, b) => b[1].games.size - a[1].games.size || b[1].moves - a[1].moves
  );

  const cleanOpeningStreak = (() => {
    let streak = 0;
    for (const g of analyzedGames) {
      const r = reports[g.id];
      const hasOpeningErr = r.moves.some(
        (m) => m.color === g.userColor && m.moveNumber <= 10 && m.quality === 'blunder'
      );
      if (!hasOpeningErr) streak++;
      else break;
    }
    return streak;
  })();

  const priorities: GrowthPriority[] = [];
  const denom = Math.max(1, analyzedGames.length || totalReportsCount);

  for (const [tag, stat] of sortedTags.slice(0, 2)) {
    const meta = MISTAKE_TAG_META[tag];
    priorities.push({
      id: tag,
      title: meta.title,
      detail: meta.shortTip,
      badge: `в ${stat.games.size} из ${denom} парт.`,
      tone: stat.games.size >= 3 ? 'err' : 'warn',
    });
  }

  if (cleanOpeningStreak >= 2) {
    priorities.push({
      id: 'clean_opening_streak',
      title: 'Чистый выход из дебюта',
      detail: 'Уже несколько партий подряд без грубых зевков на первых 10 ходах.',
      badge: `${cleanOpeningStreak} подряд`,
      tone: 'ok',
    });
  } else if (totalReportsCount > 0 && priorities.length < 3) {
    priorities.push({
      id: 'tactical_check',
      title: 'Правило 1 секунды перед ходом',
      detail: 'Проверяй шахи, взятия и вилки соперника после своего намеченного хода.',
      badge: `${latestElo} → ${targetElo}`,
      tone: 'warn',
    });
  }

  const opMap = new Map<string, OpeningStatSummary>();
  for (const g of games.slice(0, 50)) {
    const key = `${g.openingName}::${g.userColor}`;
    const cur = opMap.get(key) || {
      openingName: g.openingName,
      side: g.userColor,
      total: 0,
      wins: 0,
      losses: 0,
      winRate: 0,
    };
    cur.total++;
    if (g.outcome === 'win') cur.wins++;
    else if (g.outcome === 'loss') cur.losses++;
    cur.winRate = Math.round((cur.wins / cur.total) * 100);
    opMap.set(key, cur);
  }

  const recurringOpenings = [...opMap.values()].filter((o) => o.total >= 2);
  const weakestOpening =
    [...recurringOpenings]
      .filter((o) => o.winRate < 55)
      .sort((a, b) => a.winRate - b.winRate || b.total - a.total)[0] ||
    [...opMap.values()].sort((a, b) => a.winRate - b.winRate || b.total - a.total)[0] ||
    null;

  const strongestOpening =
    [...recurringOpenings].sort((a, b) => b.winRate - a.winRate || b.total - a.total)[0] || null;

  return {
    currentElo: latestElo,
    targetElo,
    analyzedCount: analyzedGames.length,
    priorities: priorities.slice(0, 3),
    weakestOpening,
    strongestOpening,
  };
}
