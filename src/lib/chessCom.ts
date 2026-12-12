import type { ChessComGame, GameOutcome, GameReport, TimeClass } from '../types';

const OPENING_RU_MAP: Array<[RegExp, string]> = [
  [/italian|giuoco/i, 'Итальянская партия'],
  [/sicilian/i, 'Сицилианская защита'],
  [/french/i, 'Французская защита'],
  [/caro-kann|caro kann/i, 'Защита Каро-Канн'],
  [/queen'?s gambit|queens gambit/i, 'Ферзевый гамбит'],
  [/king'?s gambit|kings gambit/i, 'Королевский гамбит'],
  [/ruy lopez|spanish/i, 'Испанская партия'],
  [/london/i, 'Лондонская система'],
  [/scotch/i, 'Шотландская партия'],
  [/petrov|russian/i, 'Русская партия'],
  [/philidor/i, 'Защита Филидора'],
  [/scandinavian/i, 'Скандинавская защита'],
  [/pirc/i, 'Защита Пирца-Уфимцева'],
  [/king'?s indian|kings indian/i, 'Староиндийская защита'],
  [/nimzo-indian|nimzo indian/i, 'Защита Нимцовича'],
  [/slav/i, 'Славянская защита'],
  [/english/i, 'Английское начало'],
  [/vienna/i, 'Венская партия'],
  [/four knights/i, 'Дебют четырёх коней'],
  [/two knights/i, 'Защита двух коней'],
  [/alekhine/i, 'Защита Алехина'],
  [/modern defense/i, 'Современная защита'],
  [/reti/i, 'Дебют Рети'],
  [/grunfeld|gruenfeld/i, 'Защита Грюнфельда'],
  [/bird/i, 'Дебют Бёрда'],
  [/ponziani/i, 'Дебют Понциани'],
  [/bishop'?s opening/i, 'Дебют слона'],
  [/center game/i, 'Центральный дебют'],
  [/stafford/i, 'Гамбит Стаффорда'],
  [/englund/i, 'Гамбит Энглунда'],
  [/catalan/i, 'Каталонское начало'],
  [/dutch/i, 'Голландская защита'],
  [/benoni/i, 'Защита Бенони'],
  [/queen'?s pawn/i, 'Дебют ферзевой пешки'],
  [/king'?s pawn/i, 'Дебют королевской пешки'],
];

function extractPgnHeader(pgn: string, header: string): string {
  const re = new RegExp(`\\[${header}\\s+"([^"]*)"\\]`, 'i');
  const m = pgn.match(re);
  return m ? m[1] : '';
}

function formatOpeningName(ecoUrl: string, pgn: string): { name: string; eco: string } {
  const eco = extractPgnHeader(pgn, 'ECO') || '';
  let raw = '';
  if (ecoUrl) {
    const slug = ecoUrl.split('/openings/')[1] || '';
    raw = slug
      .replace(/-\d+\..*$/, '')
      .replace(/-/g, ' ')
      .trim();
  }
  if (!raw) {
    raw = extractPgnHeader(pgn, 'Opening') || '';
  }
  if (!raw) return { name: 'Партия без названия', eco };

  for (const [re, ru] of OPENING_RU_MAP) {
    if (re.test(raw)) return { name: ru, eco };
  }
  return { name: raw.slice(0, 42), eco };
}

function formatTimeControl(tc: string): string {
  if (!tc) return '';
  if (tc.includes('/')) return 'Заочная';
  const parts = tc.split('+');
  const baseSec = Number(parts[0]) || 0;
  const inc = Number(parts[1]) || 0;
  const mins = baseSec >= 60 ? Math.round(baseSec / 60) : baseSec;
  const unit = baseSec >= 60 ? '' : 'с';
  return `${mins}${unit}+${inc}`;
}

function parseOutcome(result: string): GameOutcome {
  if (result === 'win') return 'win';
  if (
    [
      'agreed',
      'repetition',
      'stalemate',
      'insufficient',
      '50move',
      'timevsinsufficient',
    ].includes(result)
  ) {
    return 'draw';
  }
  return 'loss';
}

function countPliesFromPgn(pgn: string): number {
  const body = pgn.replace(/\[[^\]]*\]/g, '').replace(/\{[^}]*\}/g, '');
  const nums = body.match(/\b(\d+)\.\s/g);
  if (!nums || nums.length === 0) return 0;
  const last = nums[nums.length - 1];
  return parseInt(last, 10) || 0;
}

interface RawChessComGame {
  url: string;
  pgn?: string;
  time_control?: string;
  time_class?: string;
  end_time?: number;
  rated?: boolean;
  rules?: string;
  eco?: string;
  white: { username: string; rating: number; result: string };
  black: { username: string; rating: number; result: string };
}

export interface SyncResult {
  games: ChessComGame[];
  ratings: {
    rapid?: number;
    blitz?: number;
    bullet?: number;
  };
}

export async function syncChessComAccount(
  rawUsername: string,
  maxMonths = 6
): Promise<SyncResult> {
  const username = rawUsername.trim().toLowerCase();
  if (!username) throw new Error('Введите никнейм Chess.com');

  const [statsRes, archivesRes] = await Promise.all([
    fetch(`https://api.chess.com/pub/player/${encodeURIComponent(username)}/stats`),
    fetch(`https://api.chess.com/pub/player/${encodeURIComponent(username)}/games/archives`),
  ]);

  if (archivesRes.status === 404) {
    throw new Error(`Игрок «${rawUsername}» не найден на Chess.com`);
  }
  if (!archivesRes.ok) {
    throw new Error(`Ошибка Chess.com API (${archivesRes.status})`);
  }

  const ratings: SyncResult['ratings'] = {};
  if (statsRes.ok) {
    const statsJson = await statsRes.json();
    ratings.rapid = statsJson?.chess_rapid?.last?.rating;
    ratings.blitz = statsJson?.chess_blitz?.last?.rating;
    ratings.bullet = statsJson?.chess_bullet?.last?.rating;
  }

  const archivesData = (await archivesRes.json()) as { archives?: string[] };
  const archives = (archivesData.archives || []).slice(-maxMonths).reverse();

  const monthResponses = await Promise.all(
    archives.map(async (url) => {
      try {
        const res = await fetch(url);
        if (!res.ok) return [];
        const data = (await res.json()) as { games?: RawChessComGame[] };
        return data.games || [];
      } catch {
        return [];
      }
    })
  );

  const games: ChessComGame[] = [];
  const seen = new Set<string>();

  for (const monthGames of monthResponses) {
    for (const raw of monthGames) {
      if (raw.rules && raw.rules !== 'chess') continue;
      if (!raw.pgn || !raw.url || seen.has(raw.url)) continue;
      seen.add(raw.url);

      const isWhite = raw.white.username.toLowerCase() === username;
      const userSide = isWhite ? raw.white : raw.black;
      const oppSide = isWhite ? raw.black : raw.white;
      const { name: openingName, eco: ecoCode } = formatOpeningName(raw.eco || '', raw.pgn);

      const tcRaw = (raw.time_class || 'rapid') as TimeClass;
      const timeClass: TimeClass = ['rapid', 'blitz', 'bullet', 'daily'].includes(tcRaw)
        ? tcRaw
        : 'rapid';

      games.push({
        id: raw.url,
        url: raw.url,
        pgn: raw.pgn,
        endTime: raw.end_time || 0,
        timeControl: formatTimeControl(raw.time_control || ''),
        timeClass,
        rated: Boolean(raw.rated),
        userColor: isWhite ? 'w' : 'b',
        userName: userSide.username,
        userRating: userSide.rating,
        opponentName: oppSide.username,
        opponentRating: oppSide.rating,
        outcome: parseOutcome(userSide.result),
        resultDetail: userSide.result,
        openingName,
        ecoCode,
        movesCount: countPliesFromPgn(raw.pgn),
      });
    }
  }

  games.sort((a, b) => b.endTime - a.endTime);
  return { games, ratings };
}

export interface OpeningStat {
  openingName: string;
  side: 'w' | 'b';
  total: number;
  wins: number;
  draws: number;
  losses: number;
  winRate: number;
  avgAccuracy?: number;
}

export function computeOpeningStats(
  games: ChessComGame[],
  reports: Record<string, GameReport>
): OpeningStat[] {
  const buckets = new Map<
    string,
    {
      openingName: string;
      side: 'w' | 'b';
      total: number;
      wins: number;
      draws: number;
      losses: number;
      accSum: number;
      accCount: number;
    }
  >();

  for (const g of games) {
    if (!g.openingName || g.openingName === 'Партия без названия') continue;
    const key = `${g.openingName}__${g.userColor}`;
    const b = buckets.get(key) || {
      openingName: g.openingName,
      side: g.userColor,
      total: 0,
      wins: 0,
      draws: 0,
      losses: 0,
      accSum: 0,
      accCount: 0,
    };
    b.total++;
    if (g.outcome === 'win') b.wins++;
    else if (g.outcome === 'draw') b.draws++;
    else b.losses++;

    const rep = reports[g.id];
    if (rep) {
      b.accSum += rep.userAccuracy;
      b.accCount++;
    }
    buckets.set(key, b);
  }

  return Array.from(buckets.values())
    .filter((b) => b.total >= 2)
    .sort((a, b) => b.total - a.total)
    .slice(0, 12)
    .map((b) => ({
      openingName: b.openingName,
      side: b.side,
      total: b.total,
      wins: b.wins,
      draws: b.draws,
      losses: b.losses,
      winRate: Math.round((b.wins / b.total) * 100),
      avgAccuracy: b.accCount > 0 ? Math.round((b.accSum / b.accCount) * 10) / 10 : undefined,
    }));
}
