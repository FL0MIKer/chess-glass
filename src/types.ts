export type TimeClass = 'rapid' | 'blitz' | 'bullet' | 'daily';
export type GameOutcome = 'win' | 'loss' | 'draw';
export type PieceColor = 'w' | 'b';

export type MoveQuality =
  | 'brilliant'
  | 'great'
  | 'best'
  | 'book'
  | 'good'
  | 'inaccuracy'
  | 'mistake'
  | 'miss'
  | 'blunder';

export interface ChessComGame {
  id: string; // url or uuid
  url: string;
  pgn: string;
  endTime: number; // unix seconds
  timeControl: string;
  timeClass: TimeClass;
  rated: boolean;
  userColor: PieceColor;
  userName: string;
  userRating: number;
  opponentName: string;
  opponentRating: number;
  outcome: GameOutcome;
  resultDetail: string; // checkmated, resigned, timeout, agreed, etc.
  openingName: string;
  ecoCode: string;
  movesCount: number;
}

export type MistakeTag =
  | 'hanging_piece'
  | 'missed_capture'
  | 'missed_mate'
  | 'allowed_mate'
  | 'opening_blunder'
  | 'delayed_castle'
  | 'lost_advantage'
  | 'tactical_blunder'
  | 'endgame_error';

export interface GameCoachBrief {
  praise: string;
  praisePly?: number;
  recurringAlert?: string;
  linkedGameLabel?: string;
  focusPly?: number;
  openingAdvice: string;
  suggestedAction: 'improve_opening' | 'try_new_opening' | 'fix_tactics';
  suggestedTopic: string;
  source: 'local' | 'ai';
}

export interface AnalyzedMove {
  ply: number; // 1-based half-move index
  moveNumber: number;
  color: PieceColor;
  san: string;
  uci: string;
  from: string;
  to: string;
  fenBefore: string;
  fenAfter: string;
  evalBefore: number; // centipawns from White perspective (capped +/-1500)
  evalAfter: number; // centipawns from White perspective
  mateAfter?: number; // positive = White mates in N, negative = Black mates
  bestMoveUci: string;
  bestMoveSan: string;
  pvSan: string;
  bestPvUci?: string[];
  refutationUci?: string[];
  refutationSan?: string;
  mistakeTag?: MistakeTag;
  cpLoss: number; // >= 0 from moving player's perspective
  winProbBefore: number; // 0..100 for moving player
  winProbAfter: number; // 0..100 for moving player
  moveAccuracy: number; // 0..100
  quality: MoveQuality;
  isKeyMoment: boolean;
  aiNote?: string; // Chess.com-style concise explanation (upgraded by Gemini when key exists)
}

export interface MoveCounts {
  brilliant: number;
  great: number;
  best: number;
  book: number;
  good: number;
  inaccuracy: number;
  mistake: number;
  miss: number;
  blunder: number;
}

export interface PhaseRating {
  opening: 'good' | 'ok' | 'weak';
  middlegame: 'good' | 'ok' | 'weak';
  endgame: 'good' | 'ok' | 'weak';
}

export interface GameReport {
  gameId: string;
  reportVersion?: number;
  analyzedAt: number;
  depth: number;
  whiteAccuracy: number;
  blackAccuracy: number;
  userAccuracy: number;
  opponentAccuracy: number;
  whiteEstimatedElo: number;
  blackEstimatedElo: number;
  whiteCounts: MoveCounts;
  blackCounts: MoveCounts;
  userPhases: PhaseRating;
  moves: AnalyzedMove[];
  keyMomentPlies: number[];
  mistakeTags?: MistakeTag[];
  coachReview?: GameCoachBrief;
  aiSummary?: string; // Level-2 brief summary
  aiBatchDone?: boolean;
}

export interface ApiKeySlot {
  id: number; // 0, 1, 2
  key: string;
  label: string;
  status: 'empty' | 'ok' | 'rate_limited' | 'error';
  lastChecked?: number;
  lastError?: string;
}

export interface AppSettings {
  chessUsername: string;
  proxyUrl: string;
  apiKeys: [ApiKeySlot, ApiKeySlot, ApiKeySlot];
  activeKeyIndex: number;
  soundEnabled: boolean;
  lastSyncAt?: number;
  playerRatings?: {
    rapid?: number;
    blitz?: number;
    bullet?: number;
  };
}

export interface CoachMessage {
  id: string;
  scope: 'global' | string; // 'global' for Level 3 Coach tab, or gameId for Level 2 Game sheet
  role: 'user' | 'assistant';
  text: string;
  createdAt: number;
  suggestedDrillId?: string;
}

export interface CoachMemory {
  updatedAt: number;
  analyzedGamesCount: number;
  strengths: string[];
  weaknesses: string[];
  recurringPatterns: string[];
  recommendedPracticeId?: string;
  recommendedPracticeReason?: string;
  summaryText: string;
}

export interface DrillStep {
  playerUci: string; // e.g., "f3e5"
  playerSan: string;
  opponentUci?: string; // automatic opponent reply
  opponentSan?: string;
  prompt: string;
  feedback: string;
}

export interface PracticePly {
  ply: number;
  moveNumber: number;
  color: PieceColor;
  san: string;
  from: string;
  to: string;
  fen: string;
  captured: boolean;
  isCastle: boolean;
  isCheck: boolean;
  isMate: boolean;
  note?: string;
  isTrapMove?: boolean;
}

export interface PracticeWhatIf {
  id: string;
  label: string; // e.g. "А если 6... Nxe5?"
  triggerPly: number; // ply index right BEFORE opponent's trap move
  verdict: 'still_works' | 'equal' | 'careful';
  verdictLabel: string; // e.g. "Работает · +1.8"
  explanation: string;
  branchPlies: PracticePly[]; // full ply sequence from triggerPly onwards
}

export interface PracticeItem {
  id: string;
  title: string;
  opening: string;
  side: PieceColor;
  category: 'trap' | 'opening' | 'tactic';
  popular: boolean;
  difficulty: 'Базовый' | 'Средний' | 'Острый';
  tagline: string;
  description: string;
  goal?: string; // Что мы хотим сделать
  whyOpponentFalls?: string; // Почему соперник именно так ходит
  startFen: string;
  setupMovesSan: string;
  fullLinePlies?: PracticePly[]; // Every move from startpos to final mate/position
  trapStartPly?: number; // Ply index where interactive drill starts
  whatIfs?: PracticeWhatIf[]; // Verified alternative opponent replies
  steps: DrillStep[];
  isCustom?: boolean;
  completedCount?: number;
}
