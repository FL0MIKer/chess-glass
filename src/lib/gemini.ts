import { Chess } from 'chess.js';
import type {
  AnalyzedMove,
  AppSettings,
  ChessComGame,
  CoachMemory,
  CoachMessage,
  GameCoachBrief,
  GameReport,
  PracticeItem,
  PracticePly,
  PracticeWhatIf,
} from '../types';
import { DEFAULT_PROXY_URL, saveSettings } from './db';
import {
  buildLocalGameCoachBrief,
  buildLocalGrowthProfile,
  findRecurringContext,
  MISTAKE_TAG_META,
} from './moveCoach';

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
   LEVEL 1: Chess.com-Style Move Insights + Cross-Game Coach Brief (1 request)
   ============================================================================ */
export async function generateLevel1BatchNotes(
  settings: AppSettings,
  onSettingsUpdated: (next: AppSettings) => void,
  game: ChessComGame,
  report: GameReport,
  allGames: ChessComGame[] = [],
  allReports: Record<string, GameReport> = {},
  memory: CoachMemory | null = null
): Promise<{
  notes: Record<number, string>;
  summary: string;
  coachReview: GameCoachBrief;
}> {
  const localBrief = buildLocalGameCoachBrief(game, report, allGames, allReports);
  const recurring = findRecurringContext(game, report, allGames, allReports);

  // Select up to 14 key/notable moves (blunders, misses, mistakes, brilliants, greats + top inaccuracies)
  const keySet = new Set<number>(report.keyMomentPlies);
  const keyMoves = report.moves
    .filter(
      (m) =>
        keySet.has(m.ply) ||
        m.quality === 'inaccuracy'
    )
    .sort((a, b) => {
      const aKey = keySet.has(a.ply) ? 1 : 0;
      const bKey = keySet.has(b.ply) ? 1 : 0;
      if (aKey !== bKey) return bKey - aKey;
      return b.cpLoss - a.cpLoss;
    })
    .slice(0, 14)
    .sort((a, b) => a.ply - b.ply);

  if (keyMoves.length === 0) {
    return { notes: {}, summary: '', coachReview: localBrief };
  }

  const movesBlock = keyMoves
    .map((m) => {
      const side = m.color === 'w' ? 'Белые' : 'Чёрные';
      const who = m.color === game.userColor ? '(Пользователь)' : '(Соперник)';
      const tag = m.mistakeTag ? ` | тип=${MISTAKE_TAG_META[m.mistakeTag].title}` : '';
      return `ply=${m.ply} | ${m.moveNumber}${m.color === 'w' ? '.' : '...'} ${m.san} ${side} ${who} | качество=${m.quality}${tag} | оценка до=${(m.evalBefore / 100).toFixed(1)}, после=${(m.evalAfter / 100).toFixed(1)} | лучше=${m.bestMoveSan} | лучшая линия=${m.pvSan} | опровержение=${m.refutationSan || '-'} | факт_анализа=${m.aiNote || '-'}`;
    })
    .join('\n');

  const prompt = `Партия: ${game.openingName} (${game.timeControl}). Пользователь (${game.userRating} Эло) играет ${game.userColor === 'w' ? 'белыми' : 'чёрными'}, результат: ${game.outcome}, точность ${report.userAccuracy}%.

Связь с прошлыми партиями:
${recurring.summaryForPrompt}
${memory?.recurringPatterns?.length ? `Известные привычки из памяти тренера: ${memory.recurringPatterns.join('; ')}` : ''}

Ключевые ходы от Stockfish:
${movesBlock}

Верни СТРОГО валидный JSON без markdown-обёртки:
{
  "summary": "2 живых предложения об итоге партии по-человечески",
  "notes": {
    "<ply>": "1–2 коротких предложения в стиле Chess.com Game Review Coach: (1) какая именно фигура/поле под боем, вилкой или матом, опираясь на факт_анализа и опровержение, И (2) что конкретно делал лучший ход. Запрещены расплывчатые фразы и противоречия фактам!"
  },
  "coachReview": {
    "praise": "1 живое предложение-похвала за конкретный удачный ход пользователя",
    "recurringAlert": "1–2 живых предложения на 'ты' о главной ошибке и связи с прошлыми партиями (если есть повтор — обязательно упомяни; если нет — разбери главный промах)",
    "openingAdvice": "1 короткое предложение по дебюту '${game.openingName}' — дорабатывать его или попробовать другой вариант",
    "suggestedAction": "improve_opening" | "try_new_opening" | "fix_tactics",
    "suggestedTopic": "короткая тема для тренажёра в Практике (например: 'Защита в Итальянской партии' или 'Проверка вилок коня')"
  }
}`;

  const raw = await callGemini(settings, onSettingsUpdated, 'fast', {
    systemInstruction: {
      parts: [
        {
          text: 'Ты опытный шахматный тренер уровня Chess.com Coach, который объясняет ходы игроку рейтинга ~700–1200 Эло. Пиши на русском живо, конкретно и понятно: называй конкретные фигуры, поля, вилки и матовые угрозы. Опирайся строго на факты Stockfish, без воды и эмодзи.',
        },
      ],
    },
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig: {
      temperature: 0.3,
      maxOutputTokens: 1350,
      responseMimeType: 'application/json',
    },
  });

  const clean = raw.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
  const parsed = JSON.parse(clean) as {
    summary?: string;
    notes?: Record<string, string>;
    coachReview?: Partial<GameCoachBrief>;
  };

  const notes: Record<number, string> = {};
  if (parsed.notes) {
    for (const [k, v] of Object.entries(parsed.notes)) {
      const n = Number(k);
      if (!Number.isNaN(n) && typeof v === 'string' && v.trim()) {
        notes[n] = v.trim();
      }
    }
  }

  const aiRev = parsed.coachReview || {};
  const coachReview: GameCoachBrief = {
    praise: aiRev.praise?.trim() || localBrief.praise,
    praisePly: localBrief.praisePly,
    recurringAlert: aiRev.recurringAlert?.trim() || localBrief.recurringAlert,
    linkedGameLabel: localBrief.linkedGameLabel,
    focusPly: localBrief.focusPly,
    openingAdvice: aiRev.openingAdvice?.trim() || localBrief.openingAdvice,
    suggestedAction:
      aiRev.suggestedAction &&
      ['improve_opening', 'try_new_opening', 'fix_tactics'].includes(aiRev.suggestedAction)
        ? aiRev.suggestedAction
        : localBrief.suggestedAction,
    suggestedTopic: aiRev.suggestedTopic?.trim() || localBrief.suggestedTopic,
    source: 'ai',
  };

  return { notes, summary: (parsed.summary || '').trim(), coachReview };
}

/* ============================================================================
   LEVEL 2: Single Game Human Discussion (Report AI Sheet — cross-game aware!)
   ============================================================================ */
export async function askGameCoach(
  settings: AppSettings,
  onSettingsUpdated: (next: AppSettings) => void,
  game: ChessComGame,
  report: GameReport,
  currentMove: AnalyzedMove | null,
  history: CoachMessage[],
  userQuestion: string,
  sandboxInfo?: { fen: string; evalText: string; bestSan: string } | null,
  memory: CoachMemory | null = null,
  recurringSummary?: string
): Promise<string> {
  const keySummary = report.keyMomentPlies
    .slice(0, 8)
    .map((ply) => {
      const m = report.moves.find((mv) => mv.ply === ply);
      if (!m) return '';
      return `${m.moveNumber}${m.color === 'w' ? '.' : '...'}${m.san} (${m.quality}, лучше ${m.bestMoveSan}, опер=${m.refutationSan || '-'})`;
    })
    .filter(Boolean)
    .join('; ');

  const currentCtx = sandboxInfo
    ? `Пользователь сейчас проверяет СВОЙ вариант на доске: FEN=${sandboxInfo.fen}, оценка Stockfish=${sandboxInfo.evalText}, лучший ход=${sandboxInfo.bestSan}.`
    : currentMove
      ? `Текущий ход на доске: ${currentMove.moveNumber}${currentMove.color === 'w' ? '.' : '...'}${currentMove.san} (${currentMove.quality}), оценка ${(currentMove.evalAfter / 100).toFixed(1)}, лучший ход был ${currentMove.bestMoveSan} (${currentMove.pvSan}), угроза/опровержение соперника: ${currentMove.refutationSan || 'нет'}.`
      : 'Начальная позиция партии.';

  const memoryBlock =
    memory || recurringSummary
      ? `История игрока (память между партиями):
${recurringSummary || ''}
${memory?.recurringPatterns?.length ? `Частые привычки: ${memory.recurringPatterns.join('; ')}` : ''}
${memory?.weaknesses?.length ? `Зоны роста: ${memory.weaknesses.join('; ')}` : ''}`
      : '';

  const systemText = `Ты личный шахматный тренер для игрока ~${game.userRating} Эло. Общайся с пользователем живо, естественно и по-человечески на «ты» — без сухого отчётного тона, без списков ради списков и без эмодзи.
Опирайся строго на факты Stockfish, не выдумывай фигуры. Если тебя спрашивают про альтернативные дебюты — предлагай простые, надёжные и понятные планы под рейтинг ${game.userRating}.

Контекст текущей партии:
- Дебют: ${game.openingName} (${game.timeControl})
- Пользователь: ${game.userColor === 'w' ? 'Белые' : 'Чёрные'} (${game.userRating}), Соперник: ${game.opponentName} (${game.opponentRating})
- Результат: ${game.outcome}, точность пользователя ${report.userAccuracy}%
- Ключевые моменты: ${keySummary}
- ${currentCtx}

${memoryBlock}`;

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
  const profile = buildLocalGrowthProfile(games, reports);
  const analyzed = games
    .filter((g) => reports[g.id])
    .slice(0, 20)
    .map((g) => {
      const r = reports[g.id];
      const uc = g.userColor === 'w' ? r.whiteCounts : r.blackCounts;
      const elo = g.userColor === 'w' ? r.whiteEstimatedElo : r.blackEstimatedElo;
      const tags = (r.mistakeTags || [])
        .map((t) => MISTAKE_TAG_META[t]?.title)
        .filter(Boolean)
        .slice(0, 2)
        .join(', ');
      return `${g.openingName} (${g.userColor === 'w' ? 'Б' : 'Ч'}, ${g.outcome}, точн.${r.userAccuracy}%, ур.${elo}, зевки:${uc.blunder}, упущено:${uc.miss || 0}, ошибки:${uc.mistake}, фазы: деб=${r.userPhases.opening}/мит=${r.userPhases.middlegame}/энд=${r.userPhases.endgame}${tags ? `, паттерны:[${tags}]` : ''})`;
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

  const weakOp = profile.weakestOpening
    ? `Слабый дебют: ${profile.weakestOpening.openingName} (${profile.weakestOpening.side === 'w' ? 'Б' : 'Ч'}, ${profile.weakestOpening.winRate}% из ${profile.weakestOpening.total}).`
    : '';
  const topFocus = profile.priorities.map((p) => `${p.title} (${p.badge})`).join('; ');

  return `Всего загружено партий Chess.com: ${games.length}. Разобрано Stockfish: ${Object.keys(reports).length}. Текущий уровень ~${profile.currentElo} Эло (цель ${profile.targetElo}). Средняя точность по последним: ${avgAcc}%.
${topFocus ? `Главные привычки и фокусы: ${topFocus}.` : ''}
${weakOp}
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
  "description": "2 понятных предложения о ловушке/дебюте",
  "goal": "Что мы хотим добиться в этой позиции",
  "whyOpponentFalls": "Почему соперник на ~700–1200 Эло обычно ошибается здесь",
  "setupSanMoves": ["e4", "e5", "Nf3", ...],
  "drillMoves": [
    {
      "playerSan": "ход игрока в SAN",
      "opponentSan": "ответ соперника в SAN (или пустая строка на последнем шаге)",
      "prompt": "короткая подсказка что искать",
      "feedback": "короткое объяснение после верного хода"
    }
  ],
  "whatIfs": [
    {
      "label": "А если 3... Be7?",
      "afterMoveIdx": 4,
      "movesSan": ["Be7", "d4"],
      "verdict": "equal" или "still_works" или "careful",
      "verdictLabel": "Ровная игра" или "Работает · перевес",
      "explanation": "1–2 предложения как реагировать"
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
      maxOutputTokens: 1300,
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
    goal?: string;
    whyOpponentFalls?: string;
    setupSanMoves: string[];
    drillMoves: Array<{
      playerSan: string;
      opponentSan?: string;
      prompt: string;
      feedback: string;
    }>;
    whatIfs?: Array<{
      label: string;
      afterMoveIdx: number;
      movesSan: string[];
      verdict?: 'still_works' | 'equal' | 'careful';
      verdictLabel?: string;
      explanation?: string;
    }>;
  };

  // Validate EVERY single move strictly via chess.js and build fullLinePlies!
  const chess = new Chess();
  const setupFormatted: string[] = [];
  const fullLinePlies: PracticePly[] = [];

  const pushPly = (mv: ReturnType<Chess['move']>, fen: string, note?: string, isTrapMove?: boolean) => {
    const ply = fullLinePlies.length + 1;
    fullLinePlies.push({
      ply,
      moveNumber: Math.floor((ply - 1) / 2) + 1,
      color: mv.color,
      san: mv.san,
      from: mv.from,
      to: mv.to,
      fen,
      captured: Boolean(mv.captured),
      isCastle: mv.san.startsWith('O-O'),
      isMate: mv.san.includes('#'),
      isCheck: mv.san.includes('+') && !mv.san.includes('#'),
      note,
      isTrapMove,
    });
  };

  for (let i = 0; i < (data.setupSanMoves || []).length; i++) {
    const mv = chess.move(data.setupSanMoves[i]);
    if (!mv) {
      throw new Error(`ИИ предложил нелегальный дебютный ход: ${data.setupSanMoves[i]}`);
    }
    if (i % 2 === 0) setupFormatted.push(`${Math.floor(i / 2) + 1}.${mv.san}`);
    else setupFormatted.push(mv.san);
    pushPly(mv, chess.fen(), undefined, false);
  }

  const startFen = chess.fen();
  const trapStartPly = fullLinePlies.length;
  const steps: PracticeItem['steps'] = [];

  for (const dm of data.drillMoves || []) {
    const pm = chess.move(dm.playerSan);
    if (!pm) {
      throw new Error(`ИИ предложил нелегальный ход тренажёра: ${dm.playerSan}`);
    }
    pushPly(pm, chess.fen(), dm.feedback, true);
    let opponentUci: string | undefined;
    let opponentSan: string | undefined;
    if (dm.opponentSan && dm.opponentSan.trim()) {
      const om = chess.move(dm.opponentSan.trim());
      if (om) {
        opponentUci = `${om.from}${om.to}${om.promotion || ''}`;
        opponentSan = om.san;
        pushPly(om, chess.fen(), undefined, true);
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

  // Validate any optional What-Ifs gracefully (skip invalid ones without failing the drill)
  const whatIfs: PracticeWhatIf[] = [];
  for (let wIdx = 0; wIdx < (data.whatIfs || []).length; wIdx++) {
    const w = data.whatIfs![wIdx];
    const triggerPly = Math.max(0, Math.min(fullLinePlies.length - 1, w.afterMoveIdx || 0));
    const baseFen = triggerPly === 0 ? new Chess().fen() : fullLinePlies[triggerPly - 1].fen;
    try {
      const wc = new Chess(baseFen);
      const branchPlies: PracticePly[] = [];
      let valid = (w.movesSan || []).length > 0;
      for (let j = 0; j < (w.movesSan || []).length; j++) {
        const bmv = wc.move(w.movesSan[j]);
        if (!bmv) {
          valid = false;
          break;
        }
        const bPlyNum = triggerPly + j + 1;
        branchPlies.push({
          ply: bPlyNum,
          moveNumber: Math.floor((bPlyNum - 1) / 2) + 1,
          color: bmv.color,
          san: bmv.san,
          from: bmv.from,
          to: bmv.to,
          fen: wc.fen(),
          captured: Boolean(bmv.captured),
          isCastle: bmv.san.startsWith('O-O'),
          isMate: bmv.san.includes('#'),
          isCheck: bmv.san.includes('+') && !bmv.san.includes('#'),
          note: j === 0 ? w.explanation : undefined,
        });
      }
      if (valid && branchPlies.length > 0) {
        whatIfs.push({
          id: `wf-${Date.now()}-${wIdx}`,
          label: w.label || `А если ${branchPlies[0].san}?`,
          triggerPly,
          verdict:
            w.verdict && ['still_works', 'equal', 'careful'].includes(w.verdict)
              ? w.verdict
              : 'equal',
          verdictLabel: w.verdictLabel || 'Альтернатива',
          explanation: w.explanation || 'Развивайте фигуры и держите центр.',
          branchPlies,
        });
      }
    } catch {
      // ignore invalid branch
    }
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
    goal: data.goal || data.tagline || data.description || 'Отработать ключевую идею.',
    whyOpponentFalls:
      data.whyOpponentFalls || 'Соперник делает естественный ход, не замечая тактический удар.',
    startFen,
    setupMovesSan: setupFormatted.join(' '),
    trapStartPly,
    fullLinePlies,
    whatIfs,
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
