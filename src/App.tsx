import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AppSettings,
  ChessComGame,
  CoachMemory,
  GameReport,
  PracticeItem,
} from './types';
import { BUILTIN_PRACTICE_CATALOG } from './data/practiceCatalog';
import { syncChessComAccount } from './lib/chessCom';
import {
  DEFAULT_SETTINGS,
  incrementDrillProgress,
  loadAllReports,
  loadCoachMemory,
  loadCustomDrills,
  loadDrillProgress,
  loadGames,
  loadSettings,
  saveCoachMemory,
  saveCustomDrill,
  saveGames,
  saveReport,
  saveSettings,
} from './lib/db';
import { synthesizeCoachMemory } from './lib/gemini';
import { setSoundEnabled, preloadChessSounds } from './lib/sound';
import {
  analyzeGameWithStockfish,
  CURRENT_REPORT_VERSION,
  stockfishEngine,
} from './lib/stockfish';
import { CoachTab } from './components/CoachTab';
import { FloatingDock, type MainTab } from './components/FloatingDock';
import { GameReportScreen } from './components/GameReportScreen';
import { GamesTab } from './components/GamesTab';
import { PracticeScreen } from './components/PracticeScreen';
import { PracticeTab } from './components/PracticeTab';
import { SettingsSheet } from './components/SettingsSheet';
import { SplashScreen } from './components/SplashScreen';

const SAMPLE_GAME: ChessComGame = {
  id: 'sample-italian-game',
  url: 'https://www.chess.com/game/live/sample',
  pgn: `[Event "Live Chess"]
[White "Вы"]
[Black "alex_k94"]
[Result "1-0"]
[ECO "C54"]

1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. c3 Nf6 5. d4 exd4 6. cxd4 Bb4+ 7. Bd2 Bxd2+ 8. Nbxd2 d5 9. exd5 Nxd5 10. Qb3 O-O 11. Bxd5 Na5 12. Bxf7+ Rxf7 13. Qc3 Nc6 14. O-O Be6 15. Rfe1 Bd5 16. Ne5 Nxe5 17. Rxe5 c6 18. Rae1 Qf6 19. Qg3 Raf8 20. f3 Qf4 21. Qxf4 Rxf4 22. Ne4 Bxe4 23. R1xe4 Rxe4 24. fxe4 1-0`,
  endTime: Math.floor(Date.now() / 1000) - 900,
  timeControl: '10+0',
  timeClass: 'rapid',
  rated: true,
  userColor: 'w',
  userName: 'Вы',
  userRating: 1712,
  opponentName: 'alex_k94',
  opponentRating: 1685,
  outcome: 'win',
  resultDetail: 'resigned',
  openingName: 'Итальянская партия',
  ecoCode: 'C54',
  movesCount: 24,
};

export const App: React.FC = () => {
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [games, setGames] = useState<ChessComGame[]>([]);
  const [reports, setReports] = useState<Record<string, GameReport>>({});
  const [coachMemory, setCoachMemory] = useState<CoachMemory | null>(null);
  const [customDrills, setCustomDrills] = useState<PracticeItem[]>([]);
  const [drillProgress, setDrillProgress] = useState<Record<string, number>>({});

  // Navigation & Sheets
  const [activeTab, setActiveTab] = useState<MainTab>('games');
  const [activeGame, setActiveGame] = useState<ChessComGame | null>(null);
  const [reportSheet, setReportSheet] = useState<'none' | 'stats' | 'ai'>('none');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [activeDrill, setActiveDrill] = useState<PracticeItem | null>(null);
  const [practiceSheet, setPracticeSheet] = useState<'none' | 'brief' | 'ai'>('none');

  // Sync & Batch 20 states
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [batchState, setBatchState] = useState({
    running: false,
    done: 0,
    total: 0,
    currentName: '',
  });
  const batchAbortRef = useRef<{ aborted: boolean }>({ aborted: false });

  // Android Back-Button Double-Press Exit Toast
  const [exitToast, setExitToast] = useState(false);
  const lastBackPressRef = useRef<number>(0);

  const fullCatalog = useMemo(
    () => [...customDrills, ...BUILTIN_PRACTICE_CATALOG],
    [customDrills]
  );

  const hydrateFromDb = useCallback(async () => {
    const [s, g, r, m, cd, dp] = await Promise.all([
      loadSettings(),
      loadGames(),
      loadAllReports(),
      loadCoachMemory(),
      loadCustomDrills(),
      loadDrillProgress(),
    ]);
    setSettings(s);
    setSoundEnabled(s.soundEnabled);
    preloadChessSounds();
    setGames(g);
    // Filter out any old uncalibrated v1 cached reports so they re-analyze accurately
    const freshReports: Record<string, GameReport> = {};
    for (const [id, rep] of Object.entries(r)) {
      if ((rep.reportVersion || 0) >= CURRENT_REPORT_VERSION) {
        freshReports[id] = rep;
      }
    }
    setReports(freshReports);
    setCoachMemory(m);
    setCustomDrills(cd);
    setDrillProgress(dp);
  }, []);

  useEffect(() => {
    hydrateFromDb().catch(() => {});
  }, [hydrateFromDb]);

  // Android Hardware Back Button Handling (sheet -> game/practice -> home tab -> double-tap exit)
  const navStateRef = useRef({
    settingsOpen,
    activeDrill,
    practiceSheet,
    reportSheet,
    activeGame,
    activeTab,
  });
  navStateRef.current = {
    settingsOpen,
    activeDrill,
    practiceSheet,
    reportSheet,
    activeGame,
    activeTab,
  };

  useEffect(() => {
    window.history.replaceState({ guard: true }, '');
    window.history.pushState({ app: true }, '');

    const onPopState = () => {
      const st = navStateRef.current;

      if (st.settingsOpen) {
        setSettingsOpen(false);
        window.history.pushState({ app: true }, '');
        return;
      }
      if (st.practiceSheet !== 'none') {
        setPracticeSheet('none');
        window.history.pushState({ app: true }, '');
        return;
      }
      if (st.activeDrill) {
        stockfishEngine.stopCurrent();
        setActiveDrill(null);
        window.history.pushState({ app: true }, '');
        return;
      }
      if (st.reportSheet !== 'none') {
        setReportSheet('none');
        window.history.pushState({ app: true }, '');
        return;
      }
      if (st.activeGame) {
        stockfishEngine.stopCurrent();
        setActiveGame(null);
        window.history.pushState({ app: true }, '');
        return;
      }
      if (st.activeTab !== 'games') {
        setActiveTab('games');
        window.history.pushState({ app: true }, '');
        return;
      }

      const now = Date.now();
      if (now - lastBackPressRef.current < 2000) {
        // Allow native exit
        return;
      }
      lastBackPressRef.current = now;
      setExitToast(true);
      window.history.pushState({ app: true }, '');
      window.setTimeout(() => setExitToast(false), 2000);
    };

    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const handleSaveSettings = async (next: AppSettings) => {
    setSettings(next);
    setSoundEnabled(next.soundEnabled);
    await saveSettings(next);
  };

  const handleSync = async (overrideUsername?: string) => {
    const targetUser = (overrideUsername ?? settings.chessUsername).trim();
    if (!targetUser || syncing) return;

    setSyncing(true);
    setSyncError(null);
    try {
      const { games: fetched, ratings } = await syncChessComAccount(targetUser, 6);
      await saveGames(fetched);
      setGames(fetched);
      const nextSettings: AppSettings = {
        ...settings,
        chessUsername: targetUser,
        lastSyncAt: Date.now(),
        playerRatings: ratings,
      };
      await saveSettings(nextSettings);
      setSettings(nextSettings);
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : 'Ошибка загрузки с Chess.com');
    } finally {
      setSyncing(false);
    }
  };

  const handleStartBatch20 = async () => {
    if (batchState.running) return;
    const targets = games.slice(0, 20).filter((g) => !reports[g.id]);
    if (targets.length === 0) return;

    batchAbortRef.current = { aborted: false };
    setBatchState({
      running: true,
      done: 0,
      total: targets.length,
      currentName: targets[0].opponentName,
    });

    const latestReports = { ...reports };

    for (let i = 0; i < targets.length; i++) {
      if (batchAbortRef.current.aborted) break;
      const g = targets[i];
      setBatchState({
        running: true,
        done: i,
        total: targets.length,
        currentName: g.opponentName,
      });

      try {
        const rep = await analyzeGameWithStockfish(g, 11, undefined, batchAbortRef.current);
        await saveReport(rep);
        latestReports[g.id] = rep;
        setReports((prev) => ({ ...prev, [g.id]: rep }));
      } catch {
        if (batchAbortRef.current.aborted) break;
      }
    }

    setBatchState({ running: false, done: 0, total: 0, currentName: '' });

    // Automatically refresh AI Coach long-term memory if user has Gemini key!
    const hasKey = settings.apiKeys.some((k) => k.key.trim().length > 0);
    if (hasKey && !batchAbortRef.current.aborted && Object.keys(latestReports).length > 0) {
      synthesizeCoachMemory(
        settings,
        handleSaveSettings,
        games,
        latestReports,
        fullCatalog.map((c) => ({ id: c.id, title: c.title, opening: c.opening }))
      )
        .then(async (mem) => {
          await saveCoachMemory(mem);
          setCoachMemory(mem);
        })
        .catch(() => {});
    }
  };

  const handleStopBatch = () => {
    batchAbortRef.current.aborted = true;
    stockfishEngine.stopCurrent();
    setBatchState({ running: false, done: 0, total: 0, currentName: '' });
  };

  const handleReportReady = (rep: GameReport) => {
    const wasNew = !reports[rep.gameId];
    const nextReports = { ...reports, [rep.gameId]: rep };
    setReports(nextReports);

    // Silently keep AI Coach long-term memory fresh as user analyzes new games (every 3 newly analyzed games)
    const hasKey = settings.apiKeys.some((k) => k.key.trim().length > 0);
    const totalNow = Object.keys(nextReports).length;
    const prevCount = coachMemory?.analyzedGamesCount || 0;
    if (wasNew && hasKey && totalNow - prevCount >= 3) {
      synthesizeCoachMemory(
        settings,
        handleSaveSettings,
        games,
        nextReports,
        fullCatalog.map((c) => ({ id: c.id, title: c.title, opening: c.opening }))
      )
        .then(async (mem) => {
          await saveCoachMemory(mem);
          setCoachMemory(mem);
        })
        .catch(() => {});
    }
  };

  const handleAddCustomDrill = async (item: PracticeItem) => {
    await saveCustomDrill(item);
    setCustomDrills((prev) => [item, ...prev]);
  };

  const handleDrillComplete = async (drillId: string) => {
    const next = await incrementDrillProgress(drillId);
    setDrillProgress(next);
  };

  const handleLoadSampleGame = () => {
    setActiveGame(SAMPLE_GAME);
    setReportSheet('none');
  };

  return (
    <div className="min-h-dvh w-full bg-[#0a0b0e] flex justify-center overflow-hidden">
      <SplashScreen />

      {/* Centered Mobile App Container (max-w-480px on Desktop) */}
      <div className="w-full max-w-[480px] h-dvh relative flex flex-col overflow-hidden bg-[#0a0b0e] sm:border-x sm:border-white/[0.06]">
        {/* Barely Perceptible Ambient Champagne & Slate Glow Behind Glass */}
        <div
          className="pointer-events-none absolute -top-28 -right-24 w-80 h-80 rounded-full"
          style={{
            background:
              'radial-gradient(circle, rgba(200, 169, 110, 0.105) 0%, rgba(10, 11, 14, 0) 68%)',
          }}
        />
        <div
          className="pointer-events-none absolute bottom-20 -left-24 w-72 h-72 rounded-full"
          style={{
            background:
              'radial-gradient(circle, rgba(145, 160, 190, 0.055) 0%, rgba(10, 11, 14, 0) 70%)',
          }}
        />

        {/* Active View: Full-Screen Game Report OR Full-Screen Practice OR Main 3 Tabs */}
        {activeGame ? (
          <GameReportScreen
            game={activeGame}
            existingReport={reports[activeGame.id] || null}
            allGames={games}
            allReports={reports}
            coachMemory={coachMemory}
            catalog={fullCatalog}
            settings={settings}
            onSettingsUpdated={handleSaveSettings}
            onReportReady={handleReportReady}
            onBack={() => {
              stockfishEngine.stopCurrent();
              setReportSheet('none');
              setActiveGame(null);
            }}
            onOpenSettings={() => setSettingsOpen(true)}
            onOpenGlobalCoach={() => {
              stockfishEngine.stopCurrent();
              setReportSheet('none');
              setActiveGame(null);
              setActiveTab('coach');
            }}
            onOpenDrill={(item) => {
              stockfishEngine.stopCurrent();
              setReportSheet('none');
              setActiveGame(null);
              setPracticeSheet('none');
              setActiveDrill(item);
            }}
            onAddCustomDrill={handleAddCustomDrill}
            activeSheet={reportSheet}
            onSetActiveSheet={setReportSheet}
          />
        ) : activeDrill ? (
          <PracticeScreen
            item={activeDrill}
            settings={settings}
            onSettingsUpdated={handleSaveSettings}
            onBack={() => {
              stockfishEngine.stopCurrent();
              setPracticeSheet('none');
              setActiveDrill(null);
            }}
            onComplete={handleDrillComplete}
            onOpenSettings={() => setSettingsOpen(true)}
            activeSheet={practiceSheet}
            onSetActiveSheet={setPracticeSheet}
          />
        ) : (
          <>
            {activeTab === 'games' && (
              <GamesTab
                settings={settings}
                games={games}
                reports={reports}
                syncing={syncing}
                syncError={syncError}
                batchState={batchState}
                onSync={handleSync}
                onStartBatch20={handleStartBatch20}
                onStopBatch={handleStopBatch}
                onSelectGame={(g) => {
                  setReportSheet('none');
                  setActiveGame(g);
                }}
                onOpenSettings={() => setSettingsOpen(true)}
                onLoadSampleGame={handleLoadSampleGame}
              />
            )}

            {activeTab === 'practice' && (
              <PracticeTab
                catalog={fullCatalog}
                games={games}
                reports={reports}
                coachMemory={coachMemory}
                drillProgress={drillProgress}
                settings={settings}
                onSettingsUpdated={handleSaveSettings}
                onSelectDrill={(item) => {
                  setPracticeSheet('none');
                  setActiveDrill(item);
                }}
                onAddCustomDrill={handleAddCustomDrill}
                onOpenSettings={() => setSettingsOpen(true)}
              />
            )}

            {activeTab === 'coach' && (
              <CoachTab
                settings={settings}
                onSettingsUpdated={handleSaveSettings}
                games={games}
                reports={reports}
                catalog={fullCatalog}
                memory={coachMemory}
                onMemoryUpdated={setCoachMemory}
                onSelectDrill={(item) => {
                  setPracticeSheet('none');
                  setActiveDrill(item);
                }}
                onAddCustomDrill={handleAddCustomDrill}
                onOpenSettings={() => setSettingsOpen(true)}
              />
            )}

            <FloatingDock activeTab={activeTab} onSelect={setActiveTab} />
          </>
        )}

        {/* Global Settings Sheet */}
        <SettingsSheet
          open={settingsOpen}
          settings={settings}
          onClose={() => setSettingsOpen(false)}
          onSaveSettings={handleSaveSettings}
          onSyncAccount={handleSync}
          onReloadAllData={hydrateFromDb}
        />

        {/* Android Double-Back Exit Toast */}
        {exitToast && (
          <div className="fixed bottom-24 left-1/2 -translate-x-1/2 z-[70] lg-dock px-4 py-2 text-xs text-[#f3f5f9] whitespace-nowrap view-enter">
            Нажмите «Назад» ещё раз для выхода
          </div>
        )}
      </div>
    </div>
  );
};

export default App;
