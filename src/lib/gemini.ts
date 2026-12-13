import { Chess } from 'chess.js';
import type {
  AnalyzedMove,
  AppSettings,
  ChessComGame,
  CoachMemory,
  CoachMessage,
  GameReport,
  PracticeItem,
} from '../types';
import { DEFAULT_PROXY_URL, saveSettings } from './db';

/**
 * Gemini API client routed strictly through the user's Google Apps Script proxy
 * (no VPN needed, text/plain;charset=utf-8 to bypass CORS preflight OPTIONS,
 * 3 local IndexedDB key slots with automatic failover on 429/quota errors).
 */

interface ProxyWrapper {
  status: number;
  body: string;
}

interface GeminiRequestBody {
  contents: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }>;
  systemInstruction?: { parts: Array<{ text: string }> };
  generationConfig?: {
    temperature?: number;
    maxOutputTokens?: number;
    responseMimeType?: string;
    thinkingConfig?: { thinkingBudget: number };
  };
}

export type GeminiTier = 'fast' | 'medium' | 'deep';

interface ModelSpec {
  path: string;
  thinkingBudget?: number; // IMPORTANT: omit completely for gemini-3.5-flash-lite (otherwise 400!)
}

const TIER_MODELS: Record<GeminiTier, ModelSpec[]> = {
  fast: [
    { path: 'models/gemini-3.5-flash-lite:generateContent' },
    { path: 'models/gemini-3-flash-preview:generateContent', thinkingBudget: 0 },
  ],
  medium: [
    { path: 'models/gemini-3-flash-preview:generateContent', thinkingBudget: 0 },
    { path: 'models/gemini-3.5-flash-lite:generateContent' },
  ],
  deep: [
    { path: 'models/gemini-4-hydrogen:generateContent' },
    { path: 'models/gemini-3-flash-preview:generateContent', thinkingBudget: 0 },
    { path: 'models/gemini-3.5-flash-lite:generateContent' },
  ],
};

async function rawProxyFetch(
  proxyUrl: string,
  payload: { path: string; method: 'get' | 'post'; apiKey: string; body?: unknown }
): Promise<{ status: number; data: Record<string, unknown> }> {
  const res = await fetch(proxyUrl || DEFAULT_PROXY_URL, {
    method: 'POST',
    cache: 'no-store',
    redirect: 'follow',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    throw new Error(`Прокси вернул HTTP ${res.status}`);
  }

  const wrapper = (await res.json()) as ProxyWrapper;
  let parsed: Record<string, unknown> = {};
  try {
    parsed = wrapper.body ? (JSON.parse(wrapper.body) as Record<string, unknown>) : {};
  } catch {
    parsed = { raw: wrapper.body };
  }
  return { status: wrapper.status, data: parsed };
}

export async function testGeminiKey(
  proxyUrl: string,
  apiKey: string
): Promise<{ ok: boolean; status: number; message: string }> {
  const trimmed = apiKey.trim();
  if (!trimmed) return { ok: false, status: 0, message: 'Ключ не указан' };
  try {
    const { status, data } = await rawProxyFetch(proxyUrl, {
      path: 'models',
      method: 'get',
      apiKey: trimmed,
    });
    if (status >= 200 && status < 300) {
      return { ok: true, status, message: 'Ключ работает' };
    }
    const errObj = data.error as { message?: string } | undefined;
    return {
      ok: false,
      status,
      message: errObj?.message || `Ошибка ${status}`,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      message: err instanceof Error ? err.message : 'Сетевая ошибка прокси',
    };
  }
}

function extractGeminiText(data: Record<string, unknown>): string {
  const candidates = data.candidates as
    | Array<{ content?: { parts?: Array<{ text?: string }> } }>
    | undefined;
  const parts = candidates?.[0]?.content?.parts;
  if (!parts || parts.length === 0) return '';
  return parts.map((p) => p.text || '').join('').trim();
}

export async function callGemini(
  settings: AppSettings,
  onSettingsUpdated: (next: AppSettings) => void,
  tier: GeminiTier,
  bodyBase: GeminiRequestBody
): Promise<string> {
  const validIndices = settings.apiKeys
    .map((slot, idx) => (slot.key.trim() ? idx : -1))
    .filter((idx) => idx >= 0);

  if (validIndices.length === 0) {
    throw new Error('Добавь хотя бы один API-ключ Google AI Studio в Настройках');
  }

  // Rotate starting from activeKeyIndex
  const startPos = Math.max(0, validIndices.indexOf(settings.activeKeyIndex));
  const orderedIndices = [
    ...validIndices.slice(startPos),
    ...validIndices.slice(0, startPos),
  ];

  const models = TIER_MODELS[tier];
  let updatedSettings = structuredClone(settings);
  let lastErr = 'Не удалось получить ответ Gemini';

  for (const modelSpec of models) {
    const body: GeminiRequestBody = {
      ...bodyBase,
      generationConfig: {
        ...(bodyBase.generationConfig || {}),
      },
    };

    // Enforce exact thinkingConfig rule: NEVER pass for gemini-3.5-flash-lite
    if (modelSpec.thinkingBudget !== undefined) {
      body.generationConfig!.thinkingConfig = { thinkingBudget: modelSpec.thinkingBudget };
    } else if (body.generationConfig?.thinkingConfig) {
      delete body.generationConfig.thinkingConfig;
    }

    let modelNotFound = false;

    for (const slotIdx of orderedIndices) {
      const slot = updatedSettings.apiKeys[slotIdx];
      try {
        const { status, data } = await rawProxyFetch(updatedSettings.proxyUrl, {
          path: modelSpec.path,
          method: 'post',
          apiKey: slot.key.trim(),
          body,
        });

        if (status >= 200 && status < 300) {
          const text = extractGeminiText(data);
          if (text) {
            updatedSettings.activeKeyIndex = slotIdx;
            updatedSettings.apiKeys[slotIdx] = {
              ...slot,
              status: 'ok',
              lastChecked: Date.now(),
              lastError: undefined,
            };
            await saveSettings(updatedSettings);
            onSettingsUpdated(updatedSettings);
            return text;
          }
          lastErr = 'Пустой ответ от модели';
          break;
        }

        const errMsg =
          (data.error as { message?: string } | undefined)?.message || `HTTP ${status}`;
        lastErr = errMsg;

        if (status === 429 || /quota|rate|limit|exhausted/i.test(errMsg)) {
          // Mark slot rate-limited and automatically fail over to next key slot
          updatedSettings.apiKeys[slotIdx] = {
            ...slot,
            status: 'rate_limited',
            lastChecked: Date.now(),
            lastError: 'Лимит 429',
          };
          continue;
        }

        if (status === 404 || (status === 400 && /model|thinking/i.test(errMsg))) {
          // Model unavailable on this key/tier -> fallback to next model in tier
          modelNotFound = true;
          break;
        }

        updatedSettings.apiKeys[slotIdx] = {
          ...slot,
          status: 'error',
          lastChecked: Date.now(),
          lastError: errMsg.slice(0, 60),
        };
      } catch (err) {
        lastErr = err instanceof Error ? err.message : 'Ошибка сети';
      }
    }

    if (modelNotFound) continue;
  }

  await saveSettings(updatedSettings);
  onSettingsUpdated(updatedSettings);
  throw new Error(lastErr);
}

/* ============================================================================
   LEVEL 1: Batch Move Insights (Dry, Ultra-Clear, Concise — 1 request per game)
   ============================================================================ */
export async function generateLevel1BatchNotes(
  settings: AppSettings,
  onSettingsUpdated: (next: AppSettings) => void,
  game: ChessComGame,
  report: GameReport
): Promise<{ notes: Record<number, string>; summary: string }> {
  const keyMoves = report.keyMomentPlies
    .slice(0, 6)
    .map((ply) => report.moves.find((m) => m.ply === ply))
    .filter((m): m is AnalyzedMove => Boolean(m));

  if (keyMoves.length === 0) {
    return { notes: {}, summary: '' };
  }

  const movesBlock = keyMoves
    .map((m) => {
      const side = m.color === 'w' ? 'Белые' : 'Чёрные';
      const who = m.color === game.userColor ? '(Пользователь)' : '(Соперник)';
      return `ply=${m.ply} | ${m.moveNumber}${m.color === 'w' ? '.' : '...'} ${m.san} ${side} ${who} | качество=${m.quality} | оценка до=${(m.evalBefore / 100).toFixed(1)}, после=${(m.evalAfter / 100).toFixed(1)} | лучший ход движка=${m.bestMoveSan} | линия=${m.pvSan} | FEN_до=${m.fenBefore}`;
    })
    .join('\n');

  const prompt = `Партия: ${game.openingName} (${game.timeControl}). Пользователь играет ${game.userColor === 'w' ? 'белыми' : 'чёрными'}, результат: ${game.outcome}, точность пользователя ${report.userAccuracy}% (оценка уровня ${game.userColor === 'w' ? report.whiteEstimatedElo : report.blackEstimatedElo}).

Ключевые ходы от Stockfish:
${movesBlock}

Верни СТРОГО валидный JSON без markdown-обёртки вида:
{
  "summary": "2–3 коротких живых предложения об итоге партии в целом",
  "notes": {
    "<ply>": "1–2 максимально сухих, чётких и сжатых предложения: что зевнул/нашёл и почему лучший ход сильнее"
  }
}`;

  const raw = await callGemini(settings, onSettingsUpdated, 'fast', {
    systemInstruction: {
      parts: [
        {
          text: 'Ты шахматный аналитик Stockfish. Для поля notes пиши на русском МАКСИМАЛЬНО сухо, чётко, без воды, эмодзи и вводных слов (1–2 коротких предложения на ход, опираясь строго на факты Stockfish, не выдумывай несуществующие ходы). Для поля summary — 2 живых понятных предложения об игре.',
        },
      ],
    },
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig: {
      temperature: 0.25,
      maxOutputTokens: 900,
      responseMimeType: 'application/json',
    },
  });

  const clean = raw.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
  const parsed = JSON.parse(clean) as {
    summary?: string;
    notes?: Record<string, string>;
  };

  const notes: Record<number, string> = {};
  if (parsed.notes) {
    for (const [k, v] of Object.entries(parsed.notes)) {
      const n = Number(k);
      if (!Number.isNaN(n) && typeof v === 'string') {
        notes[n] = v.trim();
      }
    }
  }
  return { notes, summary: (parsed.summary || '').trim() };
}

/* ============================================================================
   LEVEL 2: Single Game Human Discussion (Report AI Sheet)
   ============================================================================ */
export async function askGameCoach(
  settings: AppSettings,
  onSettingsUpdated: (next: AppSettings) => void,
  game: ChessComGame,
  report: GameReport,
  currentMove: AnalyzedMove | null,
  history: CoachMessage[],
  userQuestion: string,
  sandboxInfo?: { fen: string; evalText: string; bestSan: string } | null
): Promise<string> {
  const keySummary = report.keyMomentPlies
    .slice(0, 8)
    .map((ply) => {
      const m = report.moves.find((mv) => mv.ply === ply);
      if (!m) return '';
      return `${m.moveNumber}${m.color === 'w' ? '.' : '...'}${m.san} (${m.quality}, оценка ${(m.evalAfter / 100).toFixed(1)}, лучше ${m.bestMoveSan})`;
    })
    .filter(Boolean)
    .join('; ');

  const currentCtx = sandboxInfo
    ? `Пользователь сейчас проверяет СВОЙ вариант на доске: FEN=${sandboxInfo.fen}, оценка Stockfish=${sandboxInfo.evalText}, лучший ход=${sandboxInfo.bestSan}.`
    : currentMove
      ? `Текущий ход на доске: ${currentMove.moveNumber}${currentMove.color === 'w' ? '.' : '...'}${currentMove.san} (${currentMove.quality}), FEN=${currentMove.fenAfter}, оценка ${(currentMove.evalAfter / 100).toFixed(1)}, лучший ход был ${currentMove.bestMoveSan} (${currentMove.pvSan}).`
      : 'Начальная позиция партии.';

  const systemText = `Ты личный шахматный тренер. Общайся с пользователем живо, естественно и по-человечески на «ты», как умный собеседник — без сухого канцелярита, без списков ради списков и без эмодзи.
Опирайся строго на факты Stockfish, не выдумывай фигуры.
Контекст партии:
- Дебют: ${game.openingName} (${game.timeControl})
- Пользователь: ${game.userColor === 'w' ? 'Белые' : 'Чёрные'} (${game.userRating}), Соперник: ${game.opponentName} (${game.opponentRating})
- Результат: ${game.outcome}, точность пользователя ${report.userAccuracy}%, уровень партии ${game.userColor === 'w' ? report.whiteEstimatedElo : report.blackEstimatedElo}
- Ключевые моменты: ${keySummary}
- ${currentCtx}`;

  const contents = [
    ...history.slice(-8).map((m) => ({
      role: (m.role === 'user' ? 'user' : 'model') as 'user' | 'model',
      parts: [{ text: m.text }],
    })),
    { role: 'user' as const, parts: [{ text: userQuestion }] },
  ];

  return callGemini(settings, onSettingsUpdated, 'medium', {
    systemInstruction: { parts: [{ text: systemText }] },
    contents,
    generationConfig: { temperature: 0.65, maxOutputTokens: 650 },
  });
}

/* ============================================================================
   LEVEL 3: Persistent Personal Coach across ALL Games + Memory Synthesis
   ============================================================================ */
export function buildLocalCoachSnapshot(
  games: ChessComGame[],
  reports: Record<string, GameReport>
): string {
  const analyzed = games
    .filter((g) => reports[g.id])
    .slice(0, 20)
    .map((g) => {
      const r = reports[g.id];
      const uc = g.userColor === 'w' ? r.whiteCounts : r.blackCounts;
      const elo = g.userColor === 'w' ? r.whiteEstimatedElo : r.blackEstimatedElo;
      return `${g.openingName} (${g.userColor === 'w' ? 'Б' : 'Ч'}, ${g.outcome}, точн.${r.userAccuracy}%, ур.${elo}, зевки:${uc.blunder}, упущено:${uc.miss || 0}, ошибки:${uc.mistake}, неточн:${uc.inaccuracy}, фазы: деб=${r.userPhases.opening}/мит=${r.userPhases.middlegame}/энд=${r.userPhases.endgame})`;
    });

  const avgAcc =
    analyzed.length > 0
      ? (
          games
            .filter((g) => reports[g.id])
            .slice(0, 20)
            .reduce((s, g) => s + reports[g.id].userAccuracy, 0) / analyzed.length
        ).toFixed(1)
      : 'нет данных';

  return `Всего загружено партий Chess.com: ${games.length}. Разобрано Stockfish: ${Object.keys(reports).length}. Средняя точность по последним: ${avgAcc}%.
Последние разобранные партии:
${analyzed.join('\n') || 'Пока нет разобранных партий.'}`;
}

export async function synthesizeCoachMemory(
  settings: AppSettings,
  onSettingsUpdated: (next: AppSettings) => void,
  games: ChessComGame[],
  reports: Record<string, GameReport>,
  availableDrillIds: Array<{ id: string; title: string; opening: string }>
): Promise<CoachMemory> {
  const snapshot = buildLocalCoachSnapshot(games, reports);
  const drillsText = availableDrillIds.map((d) => `${d.id}: ${d.title} (${d.opening})`).join('\n');

  const prompt = `Проанализируй профиль игрока по его последним партиям с Chess.com:
${snapshot}

Доступные тренажёры в разделе «Практика»:
${drillsText}

Верни строго валидный JSON без markdown:
{
  "strengths": ["2–3 сильные стороны кратко"],
  "weaknesses": ["2–3 конкретные слабости"],
  "recurringPatterns": ["2–3 повторяющиеся ошибки"],
  "recommendedPracticeId": "один id из списка тренажёров выше",
  "recommendedPracticeReason": "1–2 живых предложения почему именно это сейчас полезнее всего отработать",
  "summaryText": "3–4 живых предложения от личного тренера о текущей форме игрока"
}`;

  const raw = await callGemini(settings, onSettingsUpdated, 'deep', {
    systemInstruction: {
      parts: [
        {
          text: 'Ты персональный шахматный тренер. Пиши по-русски живо, понятно и конкретно, без эмодзи и воды. Всегда возвращай строго валидный JSON.',
        },
      ],
    },
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig: {
      temperature: 0.45,
      maxOutputTokens: 800,
      responseMimeType: 'application/json',
    },
  });

  const clean = raw.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
  const parsed = JSON.parse(clean) as Partial<CoachMemory>;
  return {
    updatedAt: Date.now(),
    analyzedGamesCount: Object.keys(reports).length,
    strengths: parsed.strengths || [],
    weaknesses: parsed.weaknesses || [],
    recurringPatterns: parsed.recurringPatterns || [],
    recommendedPracticeId: parsed.recommendedPracticeId || availableDrillIds[0]?.id,
    recommendedPracticeReason:
      parsed.recommendedPracticeReason ||
      'Отличная тактическая база для укрепления контроля центра и атаки на f7.',
    summaryText: parsed.summaryText || 'Профиль обновлён на основе твоих последних партий.',
  };
}

export async function askPersonalCoach(
  settings: AppSettings,
  onSettingsUpdated: (next: AppSettings) => void,
  games: ChessComGame[],
  reports: Record<string, GameReport>,
  memory: CoachMemory | null,
  history: CoachMessage[],
  userText: string
): Promise<string> {
  const snapshot = buildLocalCoachSnapshot(games, reports);
  const memoryBlock = memory
    ? `Сохранённая память тренера:
- Сильные стороны: ${memory.strengths.join('; ')}
- Слабости: ${memory.weaknesses.join('; ')}
- Повторяющиеся паттерны: ${memory.recurringPatterns.join('; ')}
- Общий взгляд: ${memory.summaryText}`
    : 'Долгосрочная память тренера ещё не синтезирована — опирайся на сводку партий ниже.';

  const systemText = `Ты личный шахматный тренер пользователя, который ведёт его долгосрочно и знает все его партии с Chess.com.
Общайся естественно, тепло и по-человечески на «ты» (как умный собеседник, без сухого отчётного тона, без эмодзи).
Если пользователь просит дебют, ловушку или приём — давай конкретные ходы и объясняй человеческую идею, почему соперники на рейтинге пользователя на это попадаются.

${memoryBlock}

Сводка партий:
${snapshot}`;

  const contents = [
    ...history.slice(-12).map((m) => ({
      role: (m.role === 'user' ? 'user' : 'model') as 'user' | 'model',
      parts: [{ text: m.text }],
    })),
    { role: 'user' as const, parts: [{ text: userText }] },
  ];

  return callGemini(settings, onSettingsUpdated, 'deep', {
    systemInstruction: { parts: [{ text: systemText }] },
    contents,
    generationConfig: { temperature: 0.72, maxOutputTokens: 900 },
  });
}

/* ============================================================================
   GENERATE CUSTOM VERIFIED TRAP / OPENING DRILL VIA AI COACH + CHESS.JS CHECK
   ============================================================================ */
export async function generateCustomPracticeDrill(
  settings: AppSettings,
  onSettingsUpdated: (next: AppSettings) => void,
  requestTopic: string
): Promise<PracticeItem> {
  const prompt = `Создай интерактивную шахматную тренировку (ловушку или дебютную идею) по запросу: «${requestTopic}».
Все ходы ДОЛЖНЫ быть 100% легальными в стандартной нотации SAN от начальной позиции!

Верни СТРОГО валидный JSON:
{
  "title": "Название ловушки/дебюта",
  "opening": "Название дебюта",
  "side": "w" или "b",
  "category": "trap" или "opening" или "tactic",
  "difficulty": "Базовый" или "Средний" или "Острый",
  "tagline": "Короткая суть в 5–8 слов",
  "description": "2 понятных предложения о ловушке",
  "setupSanMoves": ["e4", "e5", "Nf3", ...],
  "drillMoves": [
    {
      "playerSan": "ход игрока в SAN",
      "opponentSan": "ответ соперника в SAN (или пустая строка на последнем шаге)",
      "prompt": "короткая подсказка что искать",
      "feedback": "короткое объяснение после верного хода"
    }
  ]
}`;

  const raw = await callGemini(settings, onSettingsUpdated, 'deep', {
    systemInstruction: {
      parts: [
        {
          text: 'Ты шахматный мастер. Генерируй ТОЛЬКО реальные, 100% легальные последовательности ходов в SAN (английская нотация: Nf3, Bc4, O-O, exd5). Без эмодзи. Строго валидный JSON.',
        },
      ],
    },
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig: {
      temperature: 0.3,
      maxOutputTokens: 900,
      responseMimeType: 'application/json',
    },
  });

  const clean = raw.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
  const data = JSON.parse(clean) as {
    title: string;
    opening: string;
    side: 'w' | 'b';
    category: 'trap' | 'opening' | 'tactic';
    difficulty: 'Базовый' | 'Средний' | 'Острый';
    tagline: string;
    description: string;
    setupSanMoves: string[];
    drillMoves: Array<{
      playerSan: string;
      opponentSan?: string;
      prompt: string;
      feedback: string;
    }>;
  };

  // Validate EVERY single move strictly via chess.js!
  const chess = new Chess();
  const setupFormatted: string[] = [];
  for (let i = 0; i < (data.setupSanMoves || []).length; i++) {
    const mv = chess.move(data.setupSanMoves[i]);
    if (!mv) {
      throw new Error(`ИИ предложил нелегальный дебютный ход: ${data.setupSanMoves[i]}`);
    }
    if (i % 2 === 0) setupFormatted.push(`${Math.floor(i / 2) + 1}.${mv.san}`);
    else setupFormatted.push(mv.san);
  }

  const startFen = chess.fen();
  const steps: PracticeItem['steps'] = [];

  for (const dm of data.drillMoves || []) {
    const pm = chess.move(dm.playerSan);
    if (!pm) {
      throw new Error(`ИИ предложил нелегальный ход тренажёра: ${dm.playerSan}`);
    }
    let opponentUci: string | undefined;
    let opponentSan: string | undefined;
    if (dm.opponentSan && dm.opponentSan.trim()) {
      const om = chess.move(dm.opponentSan.trim());
      if (om) {
        opponentUci = `${om.from}${om.to}${om.promotion || ''}`;
        opponentSan = om.san;
      }
    }
    steps.push({
      playerUci: `${pm.from}${pm.to}${pm.promotion || ''}`,
      playerSan: pm.san,
      opponentUci,
      opponentSan,
      prompt: dm.prompt || 'Найди сильнейший ход по идее ловушки.',
      feedback: dm.feedback || `Верно: ${pm.san}.`,
    });
  }

  if (steps.length === 0) {
    throw new Error('Не удалось построить шаги тренировки');
  }

  return {
    id: `custom-${Date.now()}`,
    title: data.title || requestTopic,
    opening: data.opening || 'Авторский разбор',
    side: data.side === 'b' ? 'b' : 'w',
    category: data.category || 'trap',
    popular: false,
    difficulty: data.difficulty || 'Средний',
    tagline: data.tagline || 'Добавлено через ИИ-тренера',
    description: data.description || '',
    goal: data.tagline || data.description || 'Отработать ключевую тактическую идею.',
    whyOpponentFalls: 'Соперник делает естественный ход, не замечая тактический удар.',
    startFen,
    setupMovesSan: setupFormatted.join(' '),
    steps,
    isCustom: true,
  };
}

/* ============================================================================
   PRACTICE AI COACH: Ask Gemini anything about a Trap / Opening or What-If
   ============================================================================ */
export async function askPracticeCoach(
  settings: AppSettings,
  onSettingsUpdated: (next: AppSettings) => void,
  item: PracticeItem,
  currentFen: string,
  currentEvalText: string,
  history: CoachMessage[],
  userQuestion: string
): Promise<string> {
  const whatIfCtx = (item.whatIfs || [])
    .map((w) => `${w.label} (${w.verdictLabel}): ${w.explanation}`)
    .join('\n');

  const systemText = `Ты личный шахматный тренер. Объясняй дебюты и ловушки живо, понятно и по-человечески на «ты» — без воды и эмодзи.
Пользователь изучает: «${item.title}» (${item.opening}, играет ${item.side === 'w' ? 'белыми' : 'чёрными'}).
Суть: ${item.description}
Цель: ${item.goal || item.tagline}
Почему соперник попадается: ${item.whyOpponentFalls || 'автоматический ход без проверки тактики'}
Главная последовательность: ${item.setupMovesSan} -> ${item.steps.map((s) => `${s.playerSan}${s.opponentSan ? ' ' + s.opponentSan : ''}`).join(' ')}
Известные отклонения:
${whatIfCtx || 'нет'}

Текущая позиция на доске (FEN): ${currentFen}
Живая оценка Stockfish: ${currentEvalText}`;

  const contents = [
    ...history.slice(-8).map((m) => ({
      role: (m.role === 'user' ? 'user' : 'model') as 'user' | 'model',
      parts: [{ text: m.text }],
    })),
    { role: 'user' as const, parts: [{ text: userQuestion }] },
  ];

  return callGemini(settings, onSettingsUpdated, 'medium', {
    systemInstruction: { parts: [{ text: systemText }] },
    contents,
    generationConfig: { temperature: 0.6, maxOutputTokens: 700 },
  });
}
