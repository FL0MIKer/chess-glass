import { Chess } from 'chess.js';
import type {
  DrillStep,
  PieceColor,
  PracticeItem,
  PracticePly,
  PracticeWhatIf,
} from '../types';

interface RawWhatIfSeed {
  id: string;
  label: string;
  /** 1-based ply index of the position right BEFORE the alternative move (0 = startpos) */
  afterPly: number;
  movesSan: string[];
  verdict: 'still_works' | 'equal' | 'careful';
  verdictLabel: string;
  explanation: string;
}

interface RawPracticeSeed {
  id: string;
  title: string;
  opening: string;
  side: PieceColor;
  category: 'trap' | 'opening' | 'tactic';
  popular: boolean;
  difficulty: 'Базовый' | 'Средний' | 'Острый';
  tagline: string;
  description: string;
  goal: string;
  whyOpponentFalls: string;
  setupSan: string[];
  setupNotes?: Record<number, string>; // 1-based ply note
  drillMoves: Array<{
    playerSan: string;
    opponentSan?: string;
    prompt: string;
    feedback: string;
    opponentNote?: string;
  }>;
  whatIfs: RawWhatIfSeed[];
}

function makePly(
  plyNum: number,
  mv: ReturnType<Chess['move']>,
  fen: string,
  note?: string,
  isTrapMove?: boolean
): PracticePly {
  return {
    ply: plyNum,
    moveNumber: Math.floor((plyNum - 1) / 2) + 1,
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
  };
}

function compileSeed(seed: RawPracticeSeed): PracticeItem {
  const chess = new Chess();
  const formattedSetup: string[] = [];
  const fullLinePlies: PracticePly[] = [];

  for (let i = 0; i < seed.setupSan.length; i++) {
    const mv = chess.move(seed.setupSan[i]);
    if (!mv) {
      throw new Error(`Invalid setup move "${seed.setupSan[i]}" in ${seed.id}`);
    }
    const plyNum = i + 1;
    if (i % 2 === 0) formattedSetup.push(`${Math.floor(i / 2) + 1}.${mv.san}`);
    else formattedSetup.push(mv.san);
    fullLinePlies.push(makePly(plyNum, mv, chess.fen(), seed.setupNotes?.[plyNum], false));
  }

  const startFen = chess.fen();
  const trapStartPly = fullLinePlies.length;
  const steps: DrillStep[] = [];

  for (const step of seed.drillMoves) {
    const pm = chess.move(step.playerSan);
    if (!pm) {
      throw new Error(`Invalid player move "${step.playerSan}" in ${seed.id}`);
    }
    fullLinePlies.push(
      makePly(fullLinePlies.length + 1, pm, chess.fen(), step.feedback, true)
    );

    let opponentUci: string | undefined;
    let opponentSan: string | undefined;
    if (step.opponentSan) {
      const om = chess.move(step.opponentSan);
      if (!om) {
        throw new Error(`Invalid opponent move "${step.opponentSan}" in ${seed.id}`);
      }
      opponentUci = `${om.from}${om.to}${om.promotion || ''}`;
      opponentSan = om.san;
      fullLinePlies.push(
        makePly(
          fullLinePlies.length + 1,
          om,
          chess.fen(),
          step.opponentNote || `Соперник отвечает ${om.san}, попадая в главную линию ловушки.`,
          false
        )
      );
    }

    steps.push({
      playerUci: `${pm.from}${pm.to}${pm.promotion || ''}`,
      playerSan: pm.san,
      opponentUci,
      opponentSan,
      prompt: step.prompt,
      feedback: step.feedback,
    });
  }

  // Compile & strictly verify every What-If alternative branch via chess.js
  const whatIfs: PracticeWhatIf[] = seed.whatIfs.map((wf) => {
    const baseFen =
      wf.afterPly === 0 ? new Chess().fen() : fullLinePlies[wf.afterPly - 1]?.fen;
    if (!baseFen) {
      throw new Error(`Invalid afterPly=${wf.afterPly} in ${seed.id}/${wf.id}`);
    }
    const branchChess = new Chess(baseFen);
    const branchPlies: PracticePly[] = [];
    for (let j = 0; j < wf.movesSan.length; j++) {
      const bm = branchChess.move(wf.movesSan[j]);
      if (!bm) {
        throw new Error(
          `Invalid whatIf move "${wf.movesSan[j]}" in ${seed.id}/${wf.id} from ${branchChess.fen()}`
        );
      }
      branchPlies.push(
        makePly(
          wf.afterPly + j + 1,
          bm,
          branchChess.fen(),
          j === 0 ? `Отклонение соперника: ${bm.san}. ${wf.explanation}` : wf.explanation,
          j > 0
        )
      );
    }
    return {
      id: wf.id,
      label: wf.label,
      triggerPly: wf.afterPly,
      verdict: wf.verdict,
      verdictLabel: wf.verdictLabel,
      explanation: wf.explanation,
      branchPlies,
    };
  });

  return {
    id: seed.id,
    title: seed.title,
    opening: seed.opening,
    side: seed.side,
    category: seed.category,
    popular: seed.popular,
    difficulty: seed.difficulty,
    tagline: seed.tagline,
    description: seed.description,
    goal: seed.goal,
    whyOpponentFalls: seed.whyOpponentFalls,
    startFen,
    setupMovesSan: formattedSetup.join(' '),
    fullLinePlies,
    trapStartPly,
    whatIfs,
    steps,
  };
}

const SEEDS: RawPracticeSeed[] = [
  {
    id: 'legal-mate',
    title: 'Мат Легаля',
    opening: 'Защита Филидора',
    side: 'w',
    category: 'trap',
    popular: true,
    difficulty: 'Базовый',
    tagline: 'Жертва ферзя ради мата тремя лёгкими фигурами',
    description:
      'Одна из самых известных ловушек в истории шахмат: белые смело отдают ферзя на d1 из-под связки, чтобы немедленно поставить мат королю на e7.',
    goal: 'Заманить чёрных на жадное взятие ферзя d1, чтобы открыть диагональ a2–g8 и поставить мат слоном и двумя конями.',
    whyOpponentFalls:
      'Соперник уверен, что твой конь f3 намертво связан с ферзём, и автоматически забирает «бесплатного» ферзя, не замечая уязвимость пункта f7.',
    setupSan: ['e4', 'e5', 'Nf3', 'd6', 'Bc4', 'Bg4', 'Nc3', 'Nc6', 'h3', 'Bh5'],
    setupNotes: {
      6: 'Чёрные связывают коня f3 с ферзём d1 — это условие ловушки.',
      8: 'Важный нюанс: на 4... Nc6 (вместо g6) пешка e5 теряет защиту коня, если белые бьют.',
      9: 'Спрашиваем слона: уйдёт на g6 или сохранит связку на h5?',
      10: 'Чёрные жадно сохраняют связку 5... Bh5? — ловушка захлопнулась!',
    },
    drillMoves: [
      {
        playerSan: 'Nxe5',
        opponentSan: 'Bxd1',
        prompt: 'Чёрные связали коня f3, но оставили e5 без защиты. Решись на жертву ферзя.',
        feedback: '6. Nxe5! Смелая жертва ферзя: если чёрные заберут d1 — форсированный мат.',
        opponentNote: 'Соперник видит «зевнутого» ферзя и жадно бьёт 6... Bxd1.',
      },
      {
        playerSan: 'Bxf7+',
        opponentSan: 'Ke7',
        prompt: 'Нанеси удар по слабому пункту f7 с шахом.',
        feedback: '7. Bxf7+! У чёрного короля нет защиты — единственный ход Ke7.',
        opponentNote: 'Единственное легальное поле отступления для короля.',
      },
      {
        playerSan: 'Nd5#',
        prompt: 'Поставь мат вторым конём в 1 ход.',
        feedback: '8. Nd5# — чистый Мат Легаля. Все поля вокруг короля e7 перекрыты.',
      },
    ],
    whatIfs: [
      {
        id: 'legal-nxe5',
        label: 'А если 6... Nxe5?',
        afterPly: 11,
        movesSan: ['Nxe5', 'Qxh5', 'Nxc4', 'Qb5+'],
        verdict: 'still_works',
        verdictLabel: 'Работает · лишняя пешка',
        explanation:
          'Даже если соперник заметит мат и вместо ферзя заберёт коня (6... Nxe5), белые бьют 7. Qxh5! и после 7... Nxc4 8. Qb5+ отыгрывают коня, оставаясь с чистой лишней пешкой.',
      },
      {
        id: 'legal-be6',
        label: 'А если 5... Be6?',
        afterPly: 9,
        movesSan: ['Be6', 'Bb5', 'Nf6', 'd4'],
        verdict: 'equal',
        verdictLabel: 'Ловушка не срабатывает',
        explanation:
          'Если чёрные аккуратно отойдут 5... Be6 (или побьют 5... Bxf3), жертвы Nxe5 уже нет. Переходим к нормальной борьбе за центр через Bb5 и d4.',
      },
    ],
  },
  {
    id: 'blackburne-shilling',
    title: 'Ловушка Блэкберна',
    opening: 'Итальянская партия',
    side: 'b',
    category: 'trap',
    popular: true,
    difficulty: 'Средний',
    tagline: 'Провокация 3...Nd4 с матом на f3',
    description:
      'Коварная блиц-ловушка за чёрных против Итальянской: отдаём центральную пешку e5, чтобы заманить коня белых на f7 и поставить спёртый мат.',
    goal: 'Заманить белых на двойную вилку Nxf7, пока наш ферзь разносит королевский фланг через g5 → g2 → e4+.',
    whyOpponentFalls:
      'Игроки до 1600 видят «бесплатную» пешку e5, а после Qg5 автоматически бьют Nxf7, радуясь вилке на ферзя и ладью h8.',
    setupSan: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nd4', 'Nxe5'],
    setupNotes: {
      6: 'Хитрый ход-приманка 3... Nd4!?: якобы зеваем пешку e5.',
      7: 'Белые клюют на приманку и забирают 4. Nxe5? — теперь перехватываем инициативу!',
    },
    drillMoves: [
      {
        playerSan: 'Qg5',
        opponentSan: 'Nxf7',
        prompt: 'Белые жадно забрали e5. Выведи ферзя с двойным ударом на коня e5 и пешку g2.',
        feedback: '4... Qg5! Атакуем и коня e5, и беззащитную пешку g2.',
        opponentNote: 'Белые соблазнились вилкой на ферзя и ладью: 5. Nxf7??',
      },
      {
        playerSan: 'Qxg2',
        opponentSan: 'Rf1',
        prompt: 'Игнорируй ладью h8 — бей на g2 с атакой на ладью h1.',
        feedback: '5... Qxg2! Угрожаем забрать ладью h1 с шахом.',
        opponentNote: 'Белые спасают ладью единственным нормальным ходом 6. Rf1.',
      },
      {
        playerSan: 'Qxe4+',
        opponentSan: 'Be2',
        prompt: 'Забирай центральную пешку с шахом!',
        feedback: '6... Qxe4+! Если белые закроются ферзём (Qe2), просто забираем его конём.',
        opponentNote: 'Белые закрываются слоном 7. Be2 — это мгновенный мат.',
      },
      {
        playerSan: 'Nf3#',
        prompt: 'Поставь красивый спёртый мат конём!',
        feedback: '7... Nf3# — слон e2 связан ферзём, король в капкане.',
      },
    ],
    whatIfs: [
      {
        id: 'bb-nxd4',
        label: 'А если 4. Nxd4?',
        afterPly: 6,
        movesSan: ['Nxd4', 'exd4', 'O-O', 'Nf6'],
        verdict: 'careful',
        verdictLabel: 'Осторожно · без ловушки',
        explanation:
          'Если белые не жадничают и бьют 4. Nxd4! exd4, ловушка не проходит: белые спокойно рокируются и получают небольшое преимущество в развитии. Играем аккуратно Nf6 и d5.',
      },
      {
        id: 'bb-bxf7',
        label: 'А если 5. Bxf7+?',
        afterPly: 8,
        movesSan: ['Bxf7+', 'Ke7', 'O-O', 'Qxe5'],
        verdict: 'still_works',
        verdictLabel: 'Выгодно · лишний конь',
        explanation:
          'Если после 4... Qg5 белые дадут шах 5. Bxf7+ Ke7 6. O-O, чёрные просто забирают 6... Qxe5 и остаются с лишним конём за две пешки — позиция отличная для чёрных.',
      },
    ],
  },
  {
    id: 'traxler-counterattack',
    title: 'Контратака Тракслера',
    opening: 'Защита двух коней',
    side: 'b',
    category: 'trap',
    popular: true,
    difficulty: 'Острый',
    tagline: 'Встречный удар 4...Bc5 и жертва на f2',
    description:
      'Вместо пассивной защиты пункта f7 чёрные бросаются в ураганную контратаку против короля белых, жертвуя слона на f2.',
    goal: 'Вытянуть белого короля в центр жертвой 5... Bxf2+ и обрушить на него ферзя, коня и ладью.',
    whyOpponentFalls:
      'Белые играют 4. Ng5 ради «жареной печени» и почти всегда автоматически бьют 5. Nxf7 с вилкой, недооценивая встречный удар по f2.',
    setupSan: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6', 'Ng5'],
    setupNotes: {
      7: 'Белые атакуют f7 конём и слоном. Обычный ответ — d5, но у нас есть бомба!',
    },
    drillMoves: [
      {
        playerSan: 'Bc5',
        opponentSan: 'Nxf7',
        prompt: 'Игнорируй угрозу на f7 — выводи слона с прицелом на f2.',
        feedback: '4... Bc5! Оставляем f7 под боем, готовя контратаку на f2.',
        opponentNote: 'Белые жадно бьют 5. Nxf7 — попадая прямо под Тракслера.',
      },
      {
        playerSan: 'Bxf2+',
        opponentSan: 'Kxf2',
        prompt: 'Жертвуй слона на f2, вытаскивая белого короля в центр.',
        feedback: '5... Bxf2+! Вынуждаем короля белых потерять рокировку.',
        opponentNote: 'Белые принимают жертву 6. Kxf2 — король в опасности.',
      },
      {
        playerSan: 'Nxe4+',
        opponentSan: 'Kg1',
        prompt: 'Подключай коня с шахом и вскрывай линию для ферзя на h4.',
        feedback: '6... Nxe4+! На Ke3 сразу следует Qh4 с угрозой мата.',
        opponentNote: 'Белые пытаются спрятать короля на g1.',
      },
      {
        playerSan: 'Qh4',
        prompt: 'Выводи ферзя на королевский фланг с угрозами мата.',
        feedback: '7... Qh4! Угрожает Qf2#, позиция белых крайне тяжёлая.',
      },
    ],
    whatIfs: [
      {
        id: 'trax-bxf7',
        label: 'А если 5. Bxf7+?',
        afterPly: 8,
        movesSan: ['Bxf7+', 'Ke7', 'Bb3', 'Rf8'],
        verdict: 'careful',
        verdictLabel: 'Главная защита белых',
        explanation:
          'Сильнейший ответ белых — взять на f7 слоном (5. Bxf7+ Ke7 6. Bb3), чтобы не вскрывать поле f2. Тогда играем 6... Rf8 и d6 — у нас сильная инициатива по линии f.',
      },
    ],
  },
  {
    id: 'stafford-gambit',
    title: 'Гамбит Стаффорда',
    opening: 'Русская партия',
    side: 'b',
    category: 'trap',
    popular: true,
    difficulty: 'Острый',
    tagline: 'Жертва пешки за мгновенный мат по линиям f и h',
    description:
      'Любимое оружие в блиц и рапид: после размена на c6 чёрные открывают линии для обоих слонов и ловят белых на связке коня f3.',
    goal: 'После быстрого развития слона на c5 использовать перегруженность поля f2 и связку слона g5 для форсированного мата.',
    whyOpponentFalls:
      'Ход 6. Bg5 выглядит абсолютно естественным и активным — белые связывают коня f6 и совершенно не ожидают жертвы ферзя d8.',
    setupSan: ['e4', 'e5', 'Nf3', 'Nf6', 'Nxe5', 'Nc6', 'Nxc6', 'dxc6', 'd3', 'Bc5', 'Bg5'],
    setupNotes: {
      6: 'Гамбит Стаффорда: отдаём пешку ради стремительного развития.',
      8: 'Бьём от центра 4... dxc6, мгновенно открывая дорогу ферзю и белопольному слону.',
      11: 'Типичная ошибка белых 6. Bg5? — слон ослабляет защиту пункта f2.',
    },
    drillMoves: [
      {
        playerSan: 'Nxe4',
        opponentSan: 'Bxd8',
        prompt: 'Белые связали коня, думая что ферзь под защитой. Сделай смелый удар по центру.',
        feedback: '6... Nxe4! Блестящая жертва ферзя по мотиву Мата Легаля.',
        opponentNote: 'Белые жадно забирают ферзя 7. Bxd8?? — мат в 2 хода.',
      },
      {
        playerSan: 'Bxf2+',
        opponentSan: 'Ke2',
        prompt: 'Бей на f2 с шахом — у короля белых единственная клетка.',
        feedback: '7... Bxf2+! Загоняем короля под диагональ c8–h3.',
        opponentNote: 'Единственный ход белых — 8. Ke2.',
      },
      {
        playerSan: 'Bg4#',
        prompt: 'Заверши атаку матом вторым слоном!',
        feedback: '8... Bg4# — чистый мат на 8-м ходу.',
      },
    ],
    whatIfs: [
      {
        id: 'staf-dxe4',
        label: 'А если 7. dxe4?',
        afterPly: 12,
        movesSan: ['dxe4', 'Bxf2+', 'Ke2', 'Bg4+'],
        verdict: 'still_works',
        verdictLabel: 'Работает · выигрыш ферзя',
        explanation:
          'Если белые не берут ферзя, а бьют коня (7. dxe4), следует 7... Bxf2+! 8. Ke2 Bg4+ — и чёрные всё равно выигрывают белого ферзя d1 или ставят мат!',
      },
      {
        id: 'staf-be2',
        label: 'А если 6. Be2?',
        afterPly: 10,
        movesSan: ['Be2', 'h5', 'O-O', 'Ng4'],
        verdict: 'equal',
        verdictLabel: 'Осторожная игра белых',
        explanation:
          'На скромное 6. Be2 ловушки с жертвой ферзя нет. Включаем план атаки по флангу: 6... h5 и 7... Ng4 с давлением на f2 и h2.',
      },
    ],
  },
  {
    id: 'fried-liver',
    title: 'Атака жареной печени',
    opening: 'Защита двух коней',
    side: 'w',
    category: 'trap',
    popular: true,
    difficulty: 'Базовый',
    tagline: 'Жертва коня на f7 с вытягиванием короля в центр',
    description:
      'Классическая атака за белых: если чёрные ошибочно берут 5... Nxd5 в Защите двух коней, жертва 6. Nxf7! разрушает их позицию.',
    goal: 'Вытянуть чёрного короля на f7 и e6, связать коня d5 ферзём f3 и задавить центр.',
    whyOpponentFalls:
      'После 4. Ng5 d5 5. exd5 большинство игроков на автомате отыгрывают пешку ходом 5... Nxd5?, не зная, что правильный ход — 5... Na5.',
    setupSan: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6', 'Ng5', 'd5', 'exd5', 'Nxd5'],
    setupNotes: {
      10: 'Решающая неточность чёрных 5... Nxd5? — открывает дорогу жертве на f7.',
    },
    drillMoves: [
      {
        playerSan: 'Nxf7',
        opponentSan: 'Kxf7',
        prompt: 'Чёрные ошиблись ходом Nxd5. Нанеси легендарный удар по f7!',
        feedback: '6. Nxf7! Жертвуем коня ради разрушения королевского укрытия.',
        opponentNote: 'Чёрные вынуждены принять жертву 6... Kxf7.',
      },
      {
        playerSan: 'Qf3+',
        opponentSan: 'Ke6',
        prompt: 'Дай шах ферзём с двойным ударом на короля и связанного коня d5.',
        feedback: '7. Qf3+! Король обязан защитить коня d5, иначе чёрные просто проигрывают фигуру.',
        opponentNote: 'Король вынужден идти в центр — 7... Ke6.',
      },
      {
        playerSan: 'Nc3',
        prompt: 'Добавь третьего атакующего на связанного коня d5.',
        feedback: '8. Nc3! Давление на d5 невыносимо, король в центре под сокрушительной атакой.',
      },
    ],
    whatIfs: [
      {
        id: 'fl-na5',
        label: 'А если 5... Na5?',
        afterPly: 9,
        movesSan: ['Na5', 'Bb5+', 'c6', 'dxc6', 'bxc6', 'Be2'],
        verdict: 'equal',
        verdictLabel: 'Правильная защита чёрных',
        explanation:
          '5... Na5 — главная теория против Ng5. Тогда жертвы на f7 нет: даём шах 6. Bb5+ c6 7. dxc6 bxc6 8. Be2 — у белых лишняя пешка, у чёрных активная компенсация.',
      },
    ],
  },
  {
    id: 'englund-trap',
    title: 'Ловушка в гамбите Энглунда',
    opening: 'Гамбит Энглунда',
    side: 'b',
    category: 'trap',
    popular: true,
    difficulty: 'Средний',
    tagline: 'Хитрый рейд ферзя на b4 и b2 против 1.d4',
    description:
      'Острая ловушка за чёрных на 1. d4: если белые играют автоматически и ставят слона на c3, ферзь прорывается на b2 с выигрышем ладьи или матом.',
    goal: 'Заманить белых на естественную защиту ладьи ходом Bc3, после чего связать слона ходом Bb4 и выиграть ладью или поставить мат на c1.',
    whyOpponentFalls:
      'После Qb4+ Bd2 Qxb2 белые видят, что их ладья a1 под боем, и машинально закрывают её слоном 6. Bc3, не замечая связку Bb4.',
    setupSan: ['d4', 'e5', 'dxe5', 'Nc6', 'Nf3', 'Qe7', 'Bf4'],
    setupNotes: {
      7: 'Белые укрепляют пешку e5 ходом 4. Bf4 — идеально для нашего двойного удара!',
    },
    drillMoves: [
      {
        playerSan: 'Qb4+',
        opponentSan: 'Bd2',
        prompt: 'Дай шах ферзём с тройным ударом на короля, слона f4 и пешку b2.',
        feedback: '4... Qb4+! Атакуем одновременно короля, слона f4 и пешку b2.',
        opponentNote: 'Белые прикрывают короля и слона ходом 5. Bd2.',
      },
      {
        playerSan: 'Qxb2',
        opponentSan: 'Bc3',
        prompt: 'Забирай отравленную пешку b2 с угрозой ладье a1.',
        feedback: '5... Qxb2! Ставим белых перед выбором: Nc3 или Bc3.',
        opponentNote: 'Белые попадаются: 6. Bc3??',
      },
      {
        playerSan: 'Bb4',
        opponentSan: 'Qd2',
        prompt: 'Свяжи слона c3 с королём — главный трюк ловушки!',
        feedback: '6... Bb4! Слон c3 связан, и ладья a1 снова под ударом.',
        opponentNote: 'Белые пытаются удержать всё ходом 7. Qd2.',
      },
      {
        playerSan: 'Bxc3',
        prompt: 'Забирай слона c3: на Qxc3 последует Qc1# или выигрыш ладьи a1.',
        feedback: '7... Bxc3! После 8. Qxc3 Qc1# белые получают мат, а иначе теряют ладью.',
      },
    ],
    whatIfs: [
      {
        id: 'eng-nc3',
        label: 'А если 6. Nc3?',
        afterPly: 10,
        movesSan: ['Nc3', 'Bb4', 'Rb1', 'Qa3'],
        verdict: 'careful',
        verdictLabel: 'Осторожно · защита белых',
        explanation:
          'Если вместо Bc3 белые сыграют 6. Nc3!, ловушка не срабатывает, так как ферзь не может выиграть ладью. Связываем коня 6... Bb4 и отводим ферзя после Rb1.',
      },
    ],
  },
  {
    id: 'italian-center-tactic',
    title: 'Итальянская: удар на d5 и f7',
    opening: 'Итальянская партия',
    side: 'w',
    category: 'opening',
    popular: true,
    difficulty: 'Средний',
    tagline: 'Как наказывать поспешную рокировку в Giuoco Piano',
    description:
      'Типовая тактика в Итальянской партии: двойное нападение на коня d5 с промежуточным шахом Bxf7+ при контратаке на ферзя.',
    goal: 'Надавить ходом 10. Qb3 на коня d5 до рокировки чёрных и наказать автоматический ход 10... O-O.',
    whyOpponentFalls:
      'В рапид игроки часто считают, что конь c6 защищает коня d5, и спокойно делают рокировку, оставляя d5 под двойным боем.',
    setupSan: [
      'e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5',
      'c3', 'Nf6', 'd4', 'exd4', 'cxd4', 'Bb4+',
      'Bd2', 'Bxd2+', 'Nbxd2', 'd5', 'exd5', 'Nxd5',
    ],
    setupNotes: {
      18: 'Конь чёрных на d5 защищён только ферзём d8 (конь c6 его НЕ защищает!).',
    },
    drillMoves: [
      {
        playerSan: 'Qb3',
        opponentSan: 'O-O',
        prompt: 'Создай двойное давление на коня d5 (конь c6 его не защищает).',
        feedback: '10. Qb3! Чёрные обязаны защитить d5 ходом 10... Nce7.',
        opponentNote: 'Соперник автоматически рокируется 10... O-O? и теряет коня.',
      },
      {
        playerSan: 'Bxd5',
        opponentSan: 'Na5',
        prompt: 'Забирай центрального коня — на Qxd5 следует Qxd5.',
        feedback: '11. Bxd5! Чёрные пытаются спастись вилкой 11... Na5.',
        opponentNote: 'Контратака 11... Na5 на ферзя и слона.',
      },
      {
        playerSan: 'Bxf7+',
        prompt: 'Не отступай ферзём пассивно — нанеси промежуточный удар с шахом!',
        feedback: '12. Bxf7+! После 12... Rxf7 13. Qc3 у белых чистая лишняя пешка и атака.',
      },
    ],
    whatIfs: [
      {
        id: 'it-nce7',
        label: 'А если 10... Nce7?',
        afterPly: 19,
        movesSan: ['Nce7', 'O-O', 'O-O', 'Rfe1'],
        verdict: 'equal',
        verdictLabel: 'Точная защита чёрных',
        explanation:
          '10... Nce7 — правильный ход теории, укрепляющий d5. Тогда спокойно рокируемся и захватываем линию «e» ладьёй — комфортная игра с инициативой.',
      },
    ],
  },
  {
    id: 'queens-gambit-elephant',
    title: 'Слоновая ловушка в Ферзевом гамбите',
    opening: 'Ферзевый гамбит',
    side: 'b',
    category: 'trap',
    popular: false,
    difficulty: 'Средний',
    tagline: 'Жертва ферзя d8 ради связки и выигрыша коня',
    description:
      'Знаменитая ловушка за чёрных в отказанном Ферзевом гамбите: белые жадно бьют пешку d5, думая, что конь f6 связан с ферзём.',
    goal: 'Смело побить 6... Nxd5, отдавая ферзя d8, чтобы мгновенно отыграть его шахом Bb4+ и остаться с лишней фигурой.',
    whyOpponentFalls:
      'Белые верят в связку слона g5 и считают пешку d5 бесплатным подарком, забывая о шахе слоном на b4.',
    setupSan: ['d4', 'd5', 'c4', 'e6', 'Nc3', 'Nf6', 'Bg5', 'Nbd7', 'cxd5', 'exd5', 'Nxd5'],
    setupNotes: {
      11: 'Белые жадно бьют 6. Nxd5?? — попадаясь в «Слоновую ловушку».',
    },
    drillMoves: [
      {
        playerSan: 'Nxd5',
        opponentSan: 'Bxd8',
        prompt: 'Белые уверены, что конь f6 связан с ферзём. Забери коня d5 смело!',
        feedback: '6... Nxd5! Выглядит как зевок ферзя, но у нас готов смертельный шах.',
        opponentNote: 'Белые с радостью съели ферзя 7. Bxd8.',
      },
      {
        playerSan: 'Bb4+',
        opponentSan: 'Qd2',
        prompt: 'Дай шах слоном — у белых нет другого хода, кроме как отдать ферзя обратно.',
        feedback: '7... Bb4+! Единственная защита — подставить ферзя на d2.',
        opponentNote: 'Вынужденный ход 8. Qd2.',
      },
      {
        playerSan: 'Bxd2+',
        prompt: 'Забирай ферзя с шахом и оставайся с лишней чистой фигурой!',
        feedback: '8... Bxd2+! После 9. Kxd2 Kxd8 чёрные просто на фигуру впереди.',
      },
    ],
    whatIfs: [
      {
        id: 'qg-e3',
        label: 'А если 6. e3 (без взятия)?',
        afterPly: 10,
        movesSan: ['e3', 'c6', 'Bd3', 'Be7'],
        verdict: 'equal',
        verdictLabel: 'Спокойная теория',
        explanation:
          'Если белые знают ловушку и играют 6. e3, просто укрепляем центр 6... c6 и развиваем слона на e7 — классическая крепкая позиция.',
      },
    ],
  },
  {
    id: 'sicilian-smith-morra',
    title: 'Сицилианская: удар по слабому f7',
    opening: 'Сицилианская защита',
    side: 'w',
    category: 'tactic',
    popular: false,
    difficulty: 'Средний',
    tagline: 'Типовая жертва на f7 с вскрытием линии d',
    description:
      'Полезный атакующий приём против Сицилианской: учит видеть прострелы по диагонали a2–g8 и вскрытие линии d, когда чёрные медлят с рокировкой.',
    goal: 'Вскрыть линию «d» ударом e4–e5 и отвлечь чёрного короля жертвой Bxf7+ ради выигрыша ферзя d8.',
    whyOpponentFalls:
      'Чёрные забирают 8... dxe5, надеясь разменять ферзей на d1, но забывают, что после Bxf7+ их ферзь на d8 остаётся без защиты.',
    setupSan: [
      'e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6',
      'Nc3', 'Nc6', 'Bc4', 'g6', 'Nxc6', 'bxc6',
    ],
    setupNotes: {
      14: 'Чёрные ещё не рокировались, а их ферзь d8 стоит на одной линии с нашим ферзём d1.',
    },
    drillMoves: [
      {
        playerSan: 'e5',
        opponentSan: 'dxe5',
        prompt: 'Центр чёрных перегружен. Вскрой линию d резким пешечным ударом!',
        feedback: '8. e5! Атакуем коня f6 и предлагаем отравленную пешку.',
        opponentNote: 'Чёрные клюют 8... dxe5?? — линия d вскрыта!',
      },
      {
        playerSan: 'Bxf7+',
        opponentSan: 'Kxf7',
        prompt: 'Отвлеки короля от защиты ферзя d8 жертвой слона!',
        feedback: '9. Bxf7+! Король обязан отойти от ферзя d8.',
        opponentNote: 'Вынужденное 9... Kxf7.',
      },
      {
        playerSan: 'Qxd8',
        prompt: 'Забирай оставшегося без защиты чёрного ферзя.',
        feedback: '10. Qxd8! Классический тактический мотив вскрытия линии d.',
      },
    ],
    whatIfs: [
      {
        id: 'sic-ng4',
        label: 'А если 8... Ng4?',
        afterPly: 15,
        movesSan: ['Ng4', 'e6', 'f5', 'O-O'],
        verdict: 'still_works',
        verdictLabel: 'Перевес белых',
        explanation:
          'Если чёрные не берут пешку, а уводят коня 8... Ng4, толкаем 9. e6! — пешка разрезает позицию чёрных и мешает их развитию.',
      },
    ],
  },
  {
    id: 'caro-kann-smothered',
    title: 'Спёртый мат в Каро-Канн',
    opening: 'Защита Каро-Канн',
    side: 'w',
    category: 'trap',
    popular: true,
    difficulty: 'Базовый',
    tagline: 'Молниеносный мат на 6-м ходу против Nd7/Ngf6',
    description:
      'Короткая и частая ловушка до 1700: чёрные развивают второго коня на f6 слишком рано и мгновенно получают спёртый мат на d6.',
    goal: 'Скрытой связкой 5. Qe2 парализовать пешку e7 и поставить спёртый мат конём на d6.',
    whyOpponentFalls:
      'В Каро-Канне связка 4... Nd7 → 5... Ngf6 играется на полном автомате — соперник просто не обращает внимания на тихий ход 5. Qe2.',
    setupSan: ['e4', 'c6', 'd4', 'd5', 'Nc3', 'dxe4', 'Nxe4', 'Nd7'],
    setupNotes: {
      8: 'Классический порядок ходов Каро-Канна: чёрные готовят Ngf6, чтобы не сдвоить пешки.',
    },
    drillMoves: [
      {
        playerSan: 'Qe2',
        opponentSan: 'Ngf6',
        prompt: 'Спрячь ферзя на вертикали e — это создаст скрытую связку по пешке e7.',
        feedback: '5. Qe2! Тихий ход-ловушка с рентгеном на чёрного короля.',
        opponentNote: 'Соперник на автомате играет 5... Ngf6?? — мат в 1 ход!',
      },
      {
        playerSan: 'Nd6#',
        prompt: 'Поставь спёртый мат в 1 ход!',
        feedback: '6. Nd6# — пешка e7 связана ферзём e2, король зажат своими фигурами.',
      },
    ],
    whatIfs: [
      {
        id: 'ck-e6',
        label: 'А если 5... e6?',
        afterPly: 9,
        movesSan: ['e6', 'Nf3', 'Ngf6', 'g3'],
        verdict: 'equal',
        verdictLabel: 'Равная игра',
        explanation:
          'Если соперник знает ловушку и предварительно откроет слона ходом 5... e6 (или 5... Ndf6), мата нет — спокойно развиваемся Nf3 и g3, позиция абсолютно здоровая.',
      },
    ],
  },
];

export const BUILTIN_PRACTICE_CATALOG: PracticeItem[] = SEEDS.map(compileSeed);
