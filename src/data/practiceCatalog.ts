import { Chess } from 'chess.js';
import type { DrillStep, PieceColor, PracticeItem } from '../types';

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
  setupSan: string[];
  drillMoves: Array<{
    playerSan: string;
    opponentSan?: string;
    prompt: string;
    feedback: string;
  }>;
}

function compileSeed(seed: RawPracticeSeed): PracticeItem {
  const chess = new Chess();
  const formattedSetup: string[] = [];
  for (let i = 0; i < seed.setupSan.length; i++) {
    const mv = chess.move(seed.setupSan[i]);
    if (!mv) {
      throw new Error(`Invalid setup move "${seed.setupSan[i]}" in ${seed.id}`);
    }
    if (i % 2 === 0) formattedSetup.push(`${Math.floor(i / 2) + 1}.${mv.san}`);
    else formattedSetup.push(mv.san);
  }

  const startFen = chess.fen();
  const steps: DrillStep[] = [];

  for (const step of seed.drillMoves) {
    const pm = chess.move(step.playerSan);
    if (!pm) {
      throw new Error(`Invalid player move "${step.playerSan}" in ${seed.id}`);
    }
    let opponentUci: string | undefined;
    let opponentSan: string | undefined;
    if (step.opponentSan) {
      const om = chess.move(step.opponentSan);
      if (!om) {
        throw new Error(`Invalid opponent move "${step.opponentSan}" in ${seed.id}`);
      }
      opponentUci = `${om.from}${om.to}${om.promotion || ''}`;
      opponentSan = om.san;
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
    startFen,
    setupMovesSan: formattedSetup.join(' '),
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
      'Классическая ловушка против связки слоном на g4. Чёрные жадно забирают ферзя на d1 и получают форсированный мат на e7.',
    setupSan: ['e4', 'e5', 'Nf3', 'd6', 'Bc4', 'Bg4', 'Nc3', 'Nc6', 'h3', 'Bh5'],
    drillMoves: [
      {
        playerSan: 'Nxe5',
        opponentSan: 'Bxd1',
        prompt: 'Чёрные связали коня f3, но оставили e5 без защиты. Решись на жертву ферзя.',
        feedback: '6. Nxe5! Соперник клюнул на ферзя и сыграл 6... Bxd1.',
      },
      {
        playerSan: 'Bxf7+',
        opponentSan: 'Ke7',
        prompt: 'Нанеси удар по слабому пункту f7 с шахом.',
        feedback: '7. Bxf7+! У чёрного короля единственный ход — 7... Ke7.',
      },
      {
        playerSan: 'Nd5#',
        prompt: 'Поставь мат вторым конём в 1 ход.',
        feedback: '8. Nd5# — чистый Мат Легаля. Все поля отступления короля перекрыты.',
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
      'Хитрая ловушка за чёрных в рапид и блиц против Итальянской: отдаём пешку e5, чтобы заманить коня белых на f7 и поставить спертый мат.',
    setupSan: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nd4', 'Nxe5'],
    drillMoves: [
      {
        playerSan: 'Qg5',
        opponentSan: 'Nxf7',
        prompt: 'Белые жадно забрали e5. Выведи ферзя с двойным ударом на коня e5 и пешку g2.',
        feedback: '4... Qg5! Белые соблазнились вилкой на ферзя и ладью: 5. Nxf7.',
      },
      {
        playerSan: 'Qxg2',
        opponentSan: 'Rf1',
        prompt: 'Игнорируй ладью h8 — бей на g2 с атакой на ладью h1.',
        feedback: '5... Qxg2! Белые спасают ладью ходом 6. Rf1.',
      },
      {
        playerSan: 'Qxe4+',
        opponentSan: 'Be2',
        prompt: 'Забирай центральную пешку с шахом!',
        feedback: '6... Qxe4+! Белые вынуждены закрыться слоном 7. Be2 (на Qe2 последует Nxe2).',
      },
      {
        playerSan: 'Nf3#',
        prompt: 'Поставь красивый спёртый мат конём!',
        feedback: '7... Nf3# — слон e2 связан ферзём, король в капкане.',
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
      'Вместо скучной защиты пункта f7 чёрные бросаются в яростную контратаку против короля белых, жертвуя слона на f2.',
    setupSan: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6', 'Ng5'],
    drillMoves: [
      {
        playerSan: 'Bc5',
        opponentSan: 'Nxf7',
        prompt: 'Игнорируй угрозу на f7 — выводи слона с прицелом на f2.',
        feedback: '4... Bc5! Белые бьют 5. Nxf7 с вилкой на ферзя и ладью.',
      },
      {
        playerSan: 'Bxf2+',
        opponentSan: 'Kxf2',
        prompt: 'Жертвуй слона на f2, вытаскивая белого короля в центр.',
        feedback: '5... Bxf2+! Белые принимают жертву: 6. Kxf2.',
      },
      {
        playerSan: 'Nxe4+',
        opponentSan: 'Kg1',
        prompt: 'Подключай коня с шахом и вскрывай линию для ферзя на h4.',
        feedback: '6... Nxe4+! Белые отходят 7. Kg1 — теперь 7... Qh4 даёт сокрушительную атаку.',
      },
      {
        playerSan: 'Qh4',
        prompt: 'Выводи ферзя на королевский фланг с угрозами мата.',
        feedback: '7... Qh4! У белых тяжелейшая защита против Qf2+ и Rf8.',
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
    setupSan: ['e4', 'e5', 'Nf3', 'Nf6', 'Nxe5', 'Nc6', 'Nxc6', 'dxc6', 'd3', 'Bc5', 'Bg5'],
    drillMoves: [
      {
        playerSan: 'Nxe4',
        opponentSan: 'Bxd8',
        prompt: 'Белые связали коня, думая что ферзь под защитой. Сделай смелый удар по центру (как в Мате Легаля).',
        feedback: '6... Nxe4! Белые жадно забирают ферзя: 7. Bxd8.',
      },
      {
        playerSan: 'Bxf2+',
        opponentSan: 'Ke2',
        prompt: 'Бей на f2 с шахом — у короля белых единственная клетка.',
        feedback: '7... Bxf2+! Вынужденное 8. Ke2.',
      },
      {
        playerSan: 'Bg4#',
        prompt: 'Заверши атаку матом вторым слоном!',
        feedback: '8... Bg4# — элегантный мат на 8-м ходу.',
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
      'Классическая атака за белых: если чёрные ошибочно берут 5...Nxd5 в Защите двух коней, жертва 6.Nxf7! разрушает их позицию.',
    setupSan: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6', 'Ng5', 'd5', 'exd5', 'Nxd5'],
    drillMoves: [
      {
        playerSan: 'Nxf7',
        opponentSan: 'Kxf7',
        prompt: 'Чёрные ошиблись ходом Nxd5. Нанеси легендарный удар по f7!',
        feedback: '6. Nxf7! Чёрные вынуждены забрать коня: 6... Kxf7.',
      },
      {
        playerSan: 'Qf3+',
        opponentSan: 'Ke6',
        prompt: 'Дай шах ферзём с двойным ударом на короля и связанного коня d5.',
        feedback: '7. Qf3+! Чёрный король вынужден выйти на e6, чтобы удержать коня.',
      },
      {
        playerSan: 'Nc3',
        prompt: 'Добавь третьего атакующего на связанного коня d5.',
        feedback: '8. Nc3! Конь d5 гибнет, а чёрный король в центре под сокрушительной атакой.',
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
      'Острая ловушка за чёрных на 1.d4: если белые играют автоматически и ставят слона на c3, ферзь прорывается на b2 с выигрышем ладьи или матом.',
    setupSan: ['d4', 'e5', 'dxe5', 'Nc6', 'Nf3', 'Qe7', 'Bf4'],
    drillMoves: [
      {
        playerSan: 'Qb4+',
        opponentSan: 'Bd2',
        prompt: 'Дай шах ферзём с тройным ударом на короля, слона f4 и пешку b2.',
        feedback: '4... Qb4+! Белые прикрывают короля и слона ходом 5. Bd2.',
      },
      {
        playerSan: 'Qxb2',
        opponentSan: 'Bc3',
        prompt: 'Забирай отравленную пешку b2 с угрозой ладье a1.',
        feedback: '5... Qxb2! Белые пытаются поймать ферзя и защитить ладью: 6. Bc3.',
      },
      {
        playerSan: 'Bb4',
        opponentSan: 'Qd2',
        prompt: 'Свяжи слона c3 с королём — это главный тактический трюк ловушки!',
        feedback: '6... Bb4! Белые защищают слона ферзём (7. Qd2).',
      },
      {
        playerSan: 'Bxc3',
        prompt: 'Забирай слона c3: на Qxc3 последует Qc1# или выигрыш ладьи a1.',
        feedback: '7... Bxc3! После 8. Qxc3 Qc1# белые получают мат, а иначе теряют ладью.',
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
    setupSan: [
      'e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5',
      'c3', 'Nf6', 'd4', 'exd4', 'cxd4', 'Bb4+',
      'Bd2', 'Bxd2+', 'Nbxd2', 'd5', 'exd5', 'Nxd5',
    ],
    drillMoves: [
      {
        playerSan: 'Qb3',
        opponentSan: 'O-O',
        prompt: 'Создай двойное давление на коня d5 (помни: конь c6 его не защищает).',
        feedback: '10. Qb3! Соперник ошибся и автоматически ушёл в рокировку 10... O-O.',
      },
      {
        playerSan: 'Bxd5',
        opponentSan: 'Na5',
        prompt: 'Забирай центрального коня — на Qxd5 следует Qxd5.',
        feedback: '11. Bxd5! Чёрные контратакуют ферзя и слона ходом 11... Na5.',
      },
      {
        playerSan: 'Bxf7+',
        prompt: 'Не отступай ферзём пассивно — нанеси промежуточный удар с шахом!',
        feedback: '12. Bxf7+! После 12... Rxf7 13. Qc3 у белых лишняя пешка и атака на раскрытого короля.',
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
      'Знаменитая ловушка за чёрных в отказанном Ферзевом гамбите: если белые жадно бьют пешку d5, думая, что конь f6 связан, следует неожиданный удар.',
    setupSan: ['d4', 'd5', 'c4', 'e6', 'Nc3', 'Nf6', 'Bg5', 'Nbd7', 'cxd5', 'exd5', 'Nxd5'],
    drillMoves: [
      {
        playerSan: 'Nxd5',
        opponentSan: 'Bxd8',
        prompt: 'Белые уверены, что конь f6 связан с ферзём. Забери коня d5 смело!',
        feedback: '6... Nxd5! Белые с радостью съели ферзя: 7. Bxd8.',
      },
      {
        playerSan: 'Bb4+',
        opponentSan: 'Qd2',
        prompt: 'Дай шах слоном — у белых нет другого хода, кроме как отдать ферзя обратно.',
        feedback: '7... Bb4+! Единственная защита — 8. Qd2.',
      },
      {
        playerSan: 'Bxd2+',
        prompt: 'Забирай ферзя с шахом и оставайся с лишней чистой фигурой!',
        feedback: '8... Bxd2+! После 9. Kxd2 Kxd8 чёрные просто на фигуру впереди.',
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
    tagline: 'Типовая жертва на d5 и e6 против неразвитых чёрных',
    description:
      'Полезный атакующий приём против Сицилианской: учит видеть прострелы по диагонали a2–g8 и вскрытие линии d, когда чёрные медлят с рокировкой.',
    setupSan: ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'Nc6', 'Bc4', 'g6', 'Nxc6', 'bxc6'],
    drillMoves: [
      {
        playerSan: 'e5',
        opponentSan: 'dxe5',
        prompt: 'Центр чёрных перегружен. Вскрой линию d резким пешечным ударом!',
        feedback: '8. e5! Чёрные ошибочно бьют 8... dxe5 (надо было Ng4).',
      },
      {
        playerSan: 'Bxf7+',
        opponentSan: 'Kxf7',
        prompt: 'Отвлеки короля от защиты ферзя d8 жертвой слона!',
        feedback: '9. Bxf7+! Король вынужден принять жертву: 9... Kxf7.',
      },
      {
        playerSan: 'Qxd8',
        prompt: 'Забирай оставшегося без защиты чёрного ферзя.',
        feedback: '10. Qxd8! Классический мотив с вскрытием линии d в Сицилианской.',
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
    setupSan: ['e4', 'c6', 'd4', 'd5', 'Nc3', 'dxe4', 'Nxe4', 'Nd7'],
    drillMoves: [
      {
        playerSan: 'Qe2',
        opponentSan: 'Ngf6',
        prompt: 'Спрячь ферзя на вертикали e — это создаст скрытую связку по пешке e7.',
        feedback: '5. Qe2! Соперник автоматически развивает коня: 5... Ngf6.',
      },
      {
        playerSan: 'Nd6#',
        prompt: 'Поставь спёртый мат в 1 ход!',
        feedback: '6. Nd6# — пешка e7 связана ферзём e2, король зажат своими фигурами.',
      },
    ],
  },
];

export const BUILTIN_PRACTICE_CATALOG: PracticeItem[] = SEEDS.map(compileSeed);
