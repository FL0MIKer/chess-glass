import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type {
  AppSettings,
  ChessComGame,
  CoachMemory,
  CoachMessage,
  GameReport,
  PracticeItem,
} from '../types';

export const DEFAULT_PROXY_URL =
  'https://script.google.com/macros/s/AKfycbwt5-APcaqMc0CSqpvA3vVeOt6wok0NU73wm3agQAek64hzXso31M_lSmYQr-KuBTVrlA/exec';

export const DEFAULT_SETTINGS: AppSettings = {
  chessUsername: '',
  proxyUrl: DEFAULT_PROXY_URL,
  apiKeys: [
    { id: 0, key: '', label: 'Ключ #1', status: 'empty' },
    { id: 1, key: '', label: 'Ключ #2', status: 'empty' },
    { id: 2, key: '', label: 'Ключ #3', status: 'empty' },
  ],
  activeKeyIndex: 0,
  soundEnabled: true,
};

interface ChessGlassDB extends DBSchema {
  meta: {
    key: string;
    value: unknown;
  };
  games: {
    key: string;
    value: ChessComGame;
    indexes: { 'by-time': number };
  };
  reports: {
    key: string;
    value: GameReport;
  };
  messages: {
    key: string;
    value: CoachMessage;
    indexes: { 'by-scope': string };
  };
  customDrills: {
    key: string;
    value: PracticeItem;
  };
}

let dbPromise: Promise<IDBPDatabase<ChessGlassDB>> | null = null;

function getDb() {
  if (!dbPromise) {
    dbPromise = openDB<ChessGlassDB>('chess-glass-db', 1, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('meta')) {
          db.createObjectStore('meta');
        }
        if (!db.objectStoreNames.contains('games')) {
          const g = db.createObjectStore('games', { keyPath: 'id' });
          g.createIndex('by-time', 'endTime');
        }
        if (!db.objectStoreNames.contains('reports')) {
          db.createObjectStore('reports', { keyPath: 'gameId' });
        }
        if (!db.objectStoreNames.contains('messages')) {
          const m = db.createObjectStore('messages', { keyPath: 'id' });
          m.createIndex('by-scope', 'scope');
        }
        if (!db.objectStoreNames.contains('customDrills')) {
          db.createObjectStore('customDrills', { keyPath: 'id' });
        }
      },
    });
  }
  return dbPromise;
}

export async function loadSettings(): Promise<AppSettings> {
  const db = await getDb();
  const saved = (await db.get('meta', 'settings')) as Partial<AppSettings> | undefined;
  if (!saved) return structuredClone(DEFAULT_SETTINGS);
  return {
    ...DEFAULT_SETTINGS,
    ...saved,
    proxyUrl: saved.proxyUrl || DEFAULT_PROXY_URL,
    apiKeys:
      saved.apiKeys && saved.apiKeys.length === 3
        ? saved.apiKeys
        : structuredClone(DEFAULT_SETTINGS.apiKeys),
  };
}

export async function saveSettings(settings: AppSettings): Promise<void> {
  const db = await getDb();
  await db.put('meta', settings, 'settings');
}

export async function loadGames(): Promise<ChessComGame[]> {
  const db = await getDb();
  const all = await db.getAll('games');
  return all.sort((a, b) => b.endTime - a.endTime);
}

export async function saveGames(games: ChessComGame[]): Promise<void> {
  const db = await getDb();
  const tx = db.transaction('games', 'readwrite');
  for (const g of games) {
    await tx.store.put(g);
  }
  await tx.done;
}

export async function clearGamesAndReports(): Promise<void> {
  const db = await getDb();
  await db.clear('games');
  await db.clear('reports');
}

export async function loadAllReports(): Promise<Record<string, GameReport>> {
  const db = await getDb();
  const list = await db.getAll('reports');
  const map: Record<string, GameReport> = {};
  for (const r of list) map[r.gameId] = r;
  return map;
}

export async function loadReport(gameId: string): Promise<GameReport | undefined> {
  const db = await getDb();
  return db.get('reports', gameId);
}

export async function saveReport(report: GameReport): Promise<void> {
  const db = await getDb();
  await db.put('reports', report);
}

export async function loadMessages(scope: string): Promise<CoachMessage[]> {
  const db = await getDb();
  const list = await db.getAllFromIndex('messages', 'by-scope', scope);
  return list.sort((a, b) => a.createdAt - b.createdAt);
}

export async function addMessage(msg: CoachMessage): Promise<void> {
  const db = await getDb();
  await db.put('messages', msg);
}

export async function clearMessages(scope: string): Promise<void> {
  const db = await getDb();
  const list = await db.getAllFromIndex('messages', 'by-scope', scope);
  const tx = db.transaction('messages', 'readwrite');
  for (const m of list) {
    await tx.store.delete(m.id);
  }
  await tx.done;
}

export async function loadCoachMemory(): Promise<CoachMemory | null> {
  const db = await getDb();
  return ((await db.get('meta', 'coachMemory')) as CoachMemory | undefined) ?? null;
}

export async function saveCoachMemory(memory: CoachMemory): Promise<void> {
  const db = await getDb();
  await db.put('meta', memory, 'coachMemory');
}

export async function loadCustomDrills(): Promise<PracticeItem[]> {
  const db = await getDb();
  return db.getAll('customDrills');
}

export async function saveCustomDrill(item: PracticeItem): Promise<void> {
  const db = await getDb();
  await db.put('customDrills', item);
}

export async function loadDrillProgress(): Promise<Record<string, number>> {
  const db = await getDb();
  return ((await db.get('meta', 'drillProgress')) as Record<string, number> | undefined) ?? {};
}

export async function incrementDrillProgress(drillId: string): Promise<Record<string, number>> {
  const db = await getDb();
  const prev = await loadDrillProgress();
  const next = { ...prev, [drillId]: (prev[drillId] || 0) + 1 };
  await db.put('meta', next, 'drillProgress');
  return next;
}

export interface BackupPayload {
  version: 1;
  exportedAt: number;
  settings: AppSettings;
  games: ChessComGame[];
  reports: GameReport[];
  messages: CoachMessage[];
  coachMemory: CoachMemory | null;
  customDrills: PracticeItem[];
  drillProgress: Record<string, number>;
}

export async function exportFullBackup(): Promise<string> {
  const db = await getDb();
  const payload: BackupPayload = {
    version: 1,
    exportedAt: Date.now(),
    settings: await loadSettings(),
    games: await loadGames(),
    reports: await db.getAll('reports'),
    messages: await db.getAll('messages'),
    coachMemory: await loadCoachMemory(),
    customDrills: await loadCustomDrills(),
    drillProgress: await loadDrillProgress(),
  };
  return JSON.stringify(payload, null, 2);
}

export async function importFullBackup(jsonText: string): Promise<void> {
  const data = JSON.parse(jsonText) as Partial<BackupPayload>;
  if (!data || data.version !== 1) {
    throw new Error('Неверный формат файла резервной копии');
  }
  const db = await getDb();
  if (data.settings) await saveSettings(data.settings);
  if (Array.isArray(data.games)) {
    const tx = db.transaction('games', 'readwrite');
    for (const g of data.games) await tx.store.put(g);
    await tx.done;
  }
  if (Array.isArray(data.reports)) {
    const tx = db.transaction('reports', 'readwrite');
    for (const r of data.reports) await tx.store.put(r);
    await tx.done;
  }
  if (Array.isArray(data.messages)) {
    const tx = db.transaction('messages', 'readwrite');
    for (const m of data.messages) await tx.store.put(m);
    await tx.done;
  }
  if (data.coachMemory) await saveCoachMemory(data.coachMemory);
  if (Array.isArray(data.customDrills)) {
    const tx = db.transaction('customDrills', 'readwrite');
    for (const d of data.customDrills) await tx.store.put(d);
    await tx.done;
  }
  if (data.drillProgress) {
    await db.put('meta', data.drillProgress, 'drillProgress');
  }
}
