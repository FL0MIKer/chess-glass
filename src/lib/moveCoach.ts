import { Chess, type PieceSymbol, type Square } from 'chess.js';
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

function parseUci(uci?: string): { from: Square; to: Square; promotion?: 'q' | 'r' | 'b' | 'n' } | null {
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
    const c = new Chess(fen);
    const mv = c.move(parsed);
    return mv ? { move: mv, after: c, before: new Chess(fen) } : null;
  } catch {
    return null;
  }
}

function capFirst(s: string): string {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

/** Detect if opponent's reply creates a double attack / fork on >=2 valuable or undefended targets */
function findForkTargets(chessAfterRef: Chess, oppColor: PieceColor, victimColor: PieceColor): string[] {
  const targets: string[] = [];
  const board = chessAfterRef.board();
  for (let r = 0; r < 8; r++) {
    for (let f = 0; f < 8; f++) {
      const cell = board[r][f];
      if (!cell || cell.color !== victimColor) continue;
      const sq = cell.square;
      const attackers = chessAfterRef.attackers(sq, oppColor);
      if (attackers.length === 0) continue;
      const defenders = chessAfterRef.attackers(sq, victimColor);
      if (cell.type === 'k' || cell.type === 'q' || (PIECE_VALUES[cell.type] >= 3 && defenders.length === 0)) {
        targets.push(`${PIECE_NOM[cell.type]} на ${sq}`);
      }
    }
  }
  return targets;
}

/** Inspect opponent's refutation line on fenAfter to produce concrete Chess.com-like explanation */
function describeBadMove(
  m: Omit<AnalyzedMove, 'aiNote'>,
  game: ChessComGame
): string {
  const moverColor = m.color;
  const oppColor: PieceColor = moverColor === 'w' ? 'b' : 'w';
  const bestMove = safeMoveUci(m.fenBefore, m.bestMoveUci);
  const refStep = safeMoveUci(m.fenAfter, m.refutationUci?.[0]);

  const bestSuffix =
    m.bestMoveSan && m.bestMoveSan !== m.san ? ` Лучше было ${m.bestMoveSan}.` : '';

  // 1. Allowed forced mate
  if (
    m.mateAfter !== undefined &&
    ((moverColor === 'w' && m.mateAfter < 0) || (moverColor === 'b' && m.mateAfter > 0))
  ) {
    const movesToMate = Math.abs(m.mateAfter);
    const refHint = m.refutationSan ? ` после ${m.refutationSan}` : '';
    return `Этот ход позволяет сопернику поставить форсированный мат в ${movesToMate}${refHint}.${bestSuffix}`;
  }

  // 2. Missed forced mate
  if (m.quality === 'miss' && bestMove?.move.san.includes('#')) {
    return `Упущен мат в 1 ход: ${bestMove.move.san} завершал партию сразу.`;
  }

  // 3. Missed winning capture or key tactical blow
  if (m.quality === 'miss' && bestMove) {
    if (bestMove.move.captured) {
      const capAcc = PIECE_ACC[bestMove.move.captured];
      return `Упущено выгодное взятие: можно было забрать ${capAcc} на ${bestMove.move.to} ходом ${bestMove.move.san}.`;
    }
    if (bestMove.move.san.includes('+')) {
      return `Упущен сильный шах ${bestMove.move.san}, который перехватывал атаку.`;
    }
    if (m.pvSan) {
      return `Упущен сильный шанс: ход ${bestMove.move.san} давал решающий перевес (${m.pvSan}).`;
    }
  }

  // 4. Refutation wins a hanging or higher-value piece immediately
  if (refStep) {
    const rm = refStep.move;
    const afterRef = refStep.after;

    if (rm.captured) {
      const lostPiece = rm.captured;
      const victimDefenders = refStep.before.attackers(rm.to, moverColor);
      const movedSamePiece = rm.to === m.to;

      if (victimDefenders.length === 0) {
        if (movedSamePiece) {
          return `Фигура встала под бой на ${rm.to} без защиты — соперник сразу забирает ${PIECE_ACC[lostPiece]} ходом ${rm.san}.${bestSuffix}`;
        }
        return `Этот ход оставляет ${PIECE_ACC[lostPiece]} на ${rm.to} без защиты — соперник забирает ходом ${rm.san}.${bestSuffix}`;
      }

      if (PIECE_VALUES[lostPiece] > PIECE_VALUES[rm.piece]) {
        return `Подставляется более ценная фигура: соперник выигрывает ${PIECE_ACC[lostPiece]} на ${rm.to} после ${rm.san}.${bestSuffix}`;
      }

      if (movedSamePiece) {
        return `Невыгодный размен на ${rm.to} после ${rm.san} стоит материала.${bestSuffix}`;
      }
      return `Соперник сразу бьёт на ${rm.to} ходом ${rm.san} и выигрывает ${PIECE_ACC[lostPiece]}.${bestSuffix}`;
    }

    // 5. Refutation gives check or creates a fork / double attack
    if (rm.san.includes('+')) {
      const forkTargets = findForkTargets(afterRef, oppColor, moverColor);
      if (forkTargets.length >= 2) {
        return `Этот ход попадает под вилку с шахом (${rm.san}) — под ударом ${forkTargets.slice(0, 2).join(' и ')}.${bestSuffix}`;
      }
      return `Соперник перехватывает инициативу шахом ${rm.san}, король теряет надёжное укрытие.${bestSuffix}`;
    }

    const forkTargets = findForkTargets(afterRef, oppColor, moverColor);
    if (forkTargets.length >= 2) {
      return `Ход ${rm.san} создаёт двойной удар: одновременно под боем ${forkTargets.slice(0, 2).join(' и ')}.${bestSuffix}`;
    }
  }

  // 6. Check if a user piece became undefended & attacked on fenAfter even if refutation didn't grab immediately
  try {
    const cAfter = new Chess(m.fenAfter);
    const board = cAfter.board();
    for (let r = 0; r < 8; r++) {
      for (let f = 0; f < 8; f++) {
        const cell = board[r][f];
        if (!cell || cell.color !== moverColor || cell.type === 'k') continue;
        const atk = cAfter.attackers(cell.square, oppColor).length;
        const def = cAfter.attackers(cell.square, moverColor).length;
        if (atk > 0 && def === 0 && PIECE_VALUES[cell.type] >= 3) {
          return `${capFirst(PIECE_NOM[cell.type])} на ${cell.square} остаётся без защиты под ударом соперника.${bestSuffix}`;
        }
      }
    }
  } catch {
    // ignore
  }

  // 7. Best move was castling / saving king or developing in opening
  if (bestMove?.move.san.startsWith('O-O')) {
    return `Король остаётся в опасном центре — нужно было срочно уйти в рокировку (${bestMove.move.san}).`;
  }
  if (m.moveNumber <= 10 && m.quality === 'mistake') {
    return `Нарушение темпа в дебюте (${game.openingName}): соперник опережает в развитии.${bestSuffix}`;
  }
  if (m.quality === 'inaccuracy') {
    if (bestMove?.move.captured) {
      return `Неточность: сильнее было забрать ${PIECE_ACC[bestMove.move.captured]} ходом ${bestMove.move.san}.`;
    }
    return `Ход упускает точность — соперник получает более активную контригру.${bestSuffix}`;
  }
  if (m.quality === 'blunder') {
    return `Грубый просчёт: инициатива и оценка резко уходят к сопернику.${bestSuffix}`;
  }
  return `Уступка инициативы: этот ход ослабляет позицию.${bestSuffix}`;
}

function describeGoodMove(m: Omit<AnalyzedMove, 'aiNote'>, game: ChessComGame): string {
  const bestSuffix =
    m.bestMoveSan && m.bestMoveSan !== m.san && m.quality === 'good'
      ? ` Также заслуживало внимания ${m.bestMoveSan}.`
      : '';

  if (m.quality === 'book') {
    return `Теоретический ход дебюта «${game.openingName}» — развивает фигуры по плану.`;
  }

  const played = safeMoveUci(m.fenBefore, m.uci);
  if (played) {
    const mv = played.move;
    const after = played.after;
    const oppColor: PieceColor = m.color === 'w' ? 'b' : 'w';

    if (mv.san.includes('#')) {
      return `Решающий матовый удар ${mv.san} — партия завершена!`;
    }
    if (mv.san.startsWith('O-O')) {
      return 'Рокировка вовремя уводит короля в безопасность и включает ладью в игру.';
    }
    if (mv.promotion) {
      return `Проходная пешка дошла до поля превращения (${mv.san}) и создаёт решающий перевес.`;
    }
    if (mv.captured) {
      const capAcc = PIECE_ACC[mv.captured];
      if (m.quality === 'brilliant') {
        return `Блестящее взятие ${capAcc} ходом ${mv.san} — жёсткая тактика переворачивает игру!`;
      }
      if (m.quality === 'great') {
        return `Единственный точный ответ ${mv.san} забирает ${capAcc} и наказывает промах соперника.`;
      }
      return `Точное взятие ${capAcc} на ${mv.to} улучшает материальный баланс.${bestSuffix}`;
    }

    if (m.quality === 'brilliant') {
      return `Блестящая жертва ${mv.san}: вскрывает атаку на короля соперника!`;
    }
    if (m.quality === 'great') {
      return `Единственный ход ${mv.san}, который удерживает или перехватывает инициативу.`;
    }

    if (mv.san.includes('+')) {
      return `Активный шах ${mv.san} выбивает короля соперника из ритма и даёт темп.`;
    }

    // Check if move attacks opponent Queen or Rook or undefended minor piece
    const board = after.board();
    for (let r = 0; r < 8; r++) {
      for (let f = 0; f < 8; f++) {
        const cell = board[r][f];
        if (!cell || cell.color !== oppColor) continue;
        if (after.attackers(cell.square, m.color).includes(mv.to)) {
          if (cell.type === 'q' || cell.type === 'r') {
            return `Активный ход ${mv.san} сразу атакует ${PIECE_ACC[cell.type]} соперника на ${cell.square}.${bestSuffix}`;
          }
        }
      }
    }

    if (m.moveNumber <= 12 && (mv.piece === 'n' || mv.piece === 'b')) {
      return `Своевременное развитие ${PIECE_GEN[mv.piece]} на ${mv.to} усиливает контроль центра.${bestSuffix}`;
    }
    if (mv.piece === 'p' && ['e4', 'd4', 'e5', 'd5', 'c4', 'c5'].includes(mv.to)) {
      return `Захват пространства в центре ходом ${mv.san} открывает линии для фигур.${bestSuffix}`;
    }
    if (mv.piece === 'r') {
      return `Ладья занимает активную линию на ${mv.to} и давит на позицию соперника.${bestSuffix}`;
    }
  }

  if (m.quality === 'best') {
    return `Сильнейший выбор в позиции: сохраняет точный контроль над ключевыми полями.`;
  }
  return `Надёжный ход ${m.san}, поддерживающий баланс и структуру.${bestSuffix}`;
}

/** Generate Chess.com-style concrete explanation for any move using real board tactics */
export function explainMoveChessCom(
  m: Omit<AnalyzedMove, 'aiNote'>,
  game: ChessComGame
): string {
  if (
    m.quality === 'blunder' ||
    m.quality === 'miss' ||
    m.quality === 'mistake' ||
    m.quality === 'inaccuracy'
  ) {
    return describeBadMove(m, game);
  }
  return describeGoodMove(m, game);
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

  // Scan recent OTHER analyzed games (newest first)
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

  // Opening stats across all loaded games for this exact opening + color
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

/** Build instant structured Coach Review immediately after Stockfish finishes (no wait for API!) */
export function buildLocalGameCoachBrief(
  currentGame: ChessComGame,
  currentReport: GameReport,
  allGames: ChessComGame[],
  allReports: Record<string, GameReport>
): GameCoachBrief {
  const userMoves = currentReport.moves.filter((m) => m.color === currentGame.userColor);
  const rec = findRecurringContext(currentGame, currentReport, allGames, allReports);

  // 1. Find best praise move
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

  // 2. Main mistake or recurring pattern across games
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
    recurringAlert = `Ключевой момент на ${focusMove.moveNumber}-м ходу (${focusMove.san}): ${focusMove.aiNote || 'позиция резко изменилась.'}`;
  }

  // 3. Opening advice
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

  // Count mistake tags across recent games (including standalone analyzed reports like sample game)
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

  // Check clean streak on opening errors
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

  // Opening stats across loaded games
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
