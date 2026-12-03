/**
 * ゲームの数字はすべてここ。学習用の仮設定で、実際の相場を保証しない（docs/02_ゲーム設計.md）。
 * 金額は円の整数、時間は秒。
 */
export const MIN = 60
export const HOUR = 3600
export const DAY = 86400

export const config = {
  start: {
    /** ゲーム開始日（架空の暦として扱う） */
    date: { y: 2027, m: 4, d: 1 },
    capital: { default: 3_000_000, min: 1_000_000, max: 5_000_000, step: 500_000 },
    loan: { default: 2_000_000, min: 0, max: 4_000_000, step: 500_000, annualRate: 0.03, months: 60 },
    openingCost: 150_000,
    packingBoxesStart: 0,
  },

  warehouses: [
    {
      id: 'small',
      name: '小さな倉庫',
      area: 300,
      width: 24,
      rent: 120_000,
      deposit: 400_000,
      note: '駅から少し遠いが家賃が安い。ラック8台まで',
    },
    {
      id: 'medium',
      name: '中くらいの倉庫',
      area: 600,
      width: 40,
      rent: 220_000,
      deposit: 700_000,
      note: '広くて余裕がある。ラック16台まで。家賃は約2倍',
    },
  ],
  expansion: { width: 16, rent: 90_000, deposit: 300_000, max: 2 },

  equipment: {
    rack: { name: '保管ラック', price: 150_000, lifeMonths: 180, slots: 16 },
    table: { name: '梱包台セット', price: 100_000, lifeMonths: 60 },
    cart: { name: '台車・搬送設備セット', price: 100_000, lifeMonths: 60, carts: 2 },
    office: { name: '事務所・PC', price: 150_000, lifeMonths: 48 },
    boxes: { name: '梱包資材（100箱）', price: 5_000, qty: 100, autoReorderBelow: 30 },
    labels: { name: '棚番号ラベル', price: 20_000, secondsPerSlot: 45 },
    wms: { name: 'WMS（倉庫管理システム）', price: 600_000, lifeMonths: 60, monthly: 30_000, setupDays: 5 },
    handheld: { name: 'ハンディ端末', price: 50_000 },
    /**
     * 冷凍冷蔵庫（ADR-0058）：空いているラック 4 台分の場所に、断熱パネルの部屋を建てる（冷蔵 2 台・冷凍 2 台。中のラックこみ）。
     * 金額は仮の設定。電気代・保守で毎月かかる
     */
    cold: { name: '冷凍冷蔵庫（プレハブ・ラック4台分）', price: 3_600_000, lifeMonths: 120, monthly: 85_000, spots: 4, chilled: 2 },
  },
  /** 温度の管理（ADR-0058）。外に出しておいてよい時間（分）・品温の上限（℃）・冷凍庫の中の作業は防寒着で遅くなる */
  temp: {
    chilled: { name: '冷蔵', set: 3, limit: 10, outMin: 90, label: '0〜10℃' },
    frozen: { name: '冷凍', set: -22, limit: -15, outMin: 45, label: '−18℃以下' },
    frozenWork: 1.25,
    /** 品温を測る（1 山あたり・秒） */
    probeSec: 20,
    /** 期限を箱の印字から手で入力する（1 山あたり・秒） */
    typeExpSec: 25,
    /** 届いた時に 1 山に壊れた箱がある確率（冷凍・冷蔵の商品） */
    brokenRate: 0.05,
    /** 期限が 2 種類混ざって届く確率（1 行） */
    mixedExpRate: 0.3,
  },
  /** 10万円未満は買った時に費用（少額減価償却資産の考え方） */
  capitalizeThreshold: 100_000,

  monthlyCosts: {
    utilities: 20_000,
    system: 10_000,
    insurance: 20_000,
  },

  staff: {
    founder: { pay: 180_000, socialInsurance: 30_000 },
    fulltime: { salary: 215_000, socialInsurance: 35_000, hireCost: 100_000, overtimeRate: 1.25, monthlyHours: 160 },
    parttime: { hourly: 1_300, burden: 0.15, hireCost: 30_000, start: 10 * HOUR, end: 15 * HOUR },
    skill: { start: 0.85, max: 1.2, gainPerHour: 0.004 },
    founderSkill: 1.0,
    shift: { start: 9 * HOUR, lunchStart: 12 * HOUR, lunchEnd: 13 * HOUR, end: 18 * HOUR, overtimeEnd: 20 * HOUR },
    /** 雇ってから来るまで（営業日） */
    hireLeadDays: 2,
    names: ['佐藤', '鈴木', '高橋', '田中', '伊藤', '渡辺', '山本', '中村', '小林', '加藤', '吉田', '山田', '佐々木', '山口', '松本', '井上', '木村', '林', '清水', '山崎'],
  },

  operations: {
    cutoff: 14 * HOUR,
    pickup: 17 * HOUR,
    walkSpeed: 1.2,
    unloadPerCase: 20,
    truckUnloadBase: 6 * MIN,
    inspectPerUnit: 30,
    inspectPerUnitScan: 6,
    putawayPerCase: 25,
    carryCasesNoCart: 2,
    carryCasesCart: 6,
    search: { base: 15, perSku: 0.6, max: 120, labels: 12, wms: 4 },
    pickPerLine: 20,
    pickPerUnit: 5,
    packPerOrder: 120,
    packPerUnit: 15,
    shipCheck: { visual: 20, scan: 8 },
    batchPickWms: 5,
    stocktakePerSlot: 40,
    shortageSearch: 10 * MIN,
    reshipCost: 1_000,
    complaintDelayDays: 2,
  },

  errors: {
    countPerCase: { analog: 0.015, labels: 0.015, wms: 0.0005 },
    pickPerLine: { analog: 0.008, perSku: 0.0001, labels: 0.005, wms: 0.0002 },
    forgetRecord: { analog: 0.005, labels: 0.003, wms: 0 },
    shipCheckCatch: { analog: 0.5, wms: 0.98 },
    supplierShortPerLine: 0.01,
  },

  pricing: {
    baseFee: 50_000,
    inboundPerUnit: 20,
    storagePerSlotMonth: 3_000,
    /** 日割り（1区画1日あたり） */
    storagePerSlotDay: 100,
    pickPackPerOrder: 350,
    extraUnit: 30,
  },

  customers: {
    satisfaction: {
      start: 70,
      /** 集荷の日ごと：全部締めどおりなら + 、遅れがあれば遅れの割合に応じて最大 − */
      onTimeDay: 0.4,
      lateDayMax: 2,
      misShip: -4,
      cleanMonth: 2,
      churnBelow: 30,
      /** 月末にこれ未満なら、契約の途中でも解約される */
      terminateBelow: 12,
      growAbove: 80,
      growthPerMonth: 0.05,
      shortageFound: -1,
    },
    prospectDays: 10,
    initialStockWeeks: 3,
    reorderBelowWeeks: 2,
    reorderToWeeks: 4,
    inboundLeadDays: 2,
    contractMonths: 12,
    /** 1社目の入荷が届くまで（日） */
    firstInboundDays: 2,
    /** 最初の入荷から注文が来るまで（営業日。棚入れの準備期間） */
    ordersAfterInboundDays: 2,
  },

  sales: {
    durationHours: 4,
    /** 1回の営業で見込み客が出る確率（評判で上下） */
    baseChance: 0.65,
    inquiryPerWeek: 0.35,
  },

  finance: {
    emergencyLoan: { revenueMonths: 3, multiple: 2, max: 3_000_000, annualRate: 0.04, months: 36 },
    corporateTaxRate: 0.25,
    perCapitaTax: 70_000,
    taxPayMonthsAfter: 2,
    fiscalMonths: 12,
  },

  /** WMS を機能ごとに（docs/06 §2） */
  wms: {
    initialFee: 300_000,
    initialFeeLifeMonths: 60,
    setupDays: 5,
    masterSecPerSku: 45,
    masterSecPerSlot: 5,
    /** 効果を円に直す時の人件費（1時間あたり） */
    laborYenPerHour: 1_500,
    /** 防いだミス 1 件あたりの損の目安（再発送・弁償・満足度） */
    yenPerError: 3_000,
    /** 請求データ連携がない時に、作業実績を付け漏らす確率 */
    billingLeakRate: 0.02,
    shipLabelSec: 30,
    /** 土台だけ（端末なし）の時：紙のリストに棚番号が出るので探すのは棚番号ラベルと同じ、記録は PC 入力 */
    coreForget: 0.001,
    modules: {
      core: { name: '在庫・ロケーション管理', short: '在庫管理', monthly: 25_000, scan: false, pain: '探す時間・帳簿と棚のズレ', desc: 'どの棚に何が何個あるかを WMS が持つ。紙の在庫表がいらなくなり、ピッキングリストに棚番号が出る。端末を持つ人は端末が棚まで案内する。ほかの機能はすべてこの上で動く（土台）。' },
      inboundScan: { name: '入荷検品（バーコード）', short: '入荷検品', monthly: 8_000, scan: true, pain: '数え間違い・検品が遅い', desc: '入荷予定データと商品のバーコードを照らし合わせて数える。目で数えるより速く、数え間違いがほぼなくなる。' },
      pickScan: { name: 'ピッキング照合（バーコード）', short: 'ピッキング照合', monthly: 8_000, scan: true, pain: '取り間違い', desc: '取る時に棚番号と商品のバーコードを読む。違う商品を取るとその場で端末が鳴る。' },
      shipScan: { name: '出荷検品（バーコード）', short: '出荷検品', monthly: 6_000, scan: true, pain: '誤出荷が外に出る', desc: '箱に詰める前に、注文と商品を照合する。最後の砦。目で確かめるより速く、ほぼ見逃さない。' },
      pickRoute: { name: 'ピッキング最適化', short: '順路・まとめ取り', monthly: 10_000, scan: false, pain: '歩く時間が長い', desc: 'ピッキングリストを歩く順に並べ、複数の注文をまとめて取れるようにする。方式（まとめ取り・トータルピッキング）と一度に取る件数を選べる。歩く距離が減る。' },
      slotting: { name: 'ロケーション最適化（ABC分析）', short: 'ABC配置', monthly: 8_000, scan: false, pain: '売れ筋が奥にある', desc: 'よく出る商品（A）を梱包台に近く取りやすい段へ、あまり出ない商品（C）を奥へ置くよう、棚入れ先を指示する。' },
      cycleCount: { name: '循環棚卸', short: '循環棚卸', monthly: 5_000, scan: false, pain: '一斉棚卸で仕事が止まる', desc: '毎日 1 ラックずつ、手が空いた時に数えてズレを直す。倉庫を止める一斉棚卸がいらなくなる。' },
      shipLabel: { name: '送り状発行連携', short: '送り状', monthly: 5_000, scan: false, pain: '送り状の手書き', desc: '出荷指示から配送会社の送り状を自動で印刷する。手書きの時間（1件30秒）がなくなる。' },
      billing: { name: '請求データ連携', short: '請求連携', monthly: 6_000, scan: false, pain: '請求漏れ', desc: '入荷・保管・出荷の作業実績から請求の明細を自動で作る。紙の控えを集計する時の付け漏れ（約2%）がなくなる。' },
      // ── 第2部：新しい困りごと（docs/07 §1〜4）
      returns: { name: '返品管理', short: '返品管理', monthly: 8_000, scan: true, pain: '返品の処理が遅い・記録漏れ', desc: '戻ってきた物のバーコードを読むと、元の注文・理由・戻す棚が出る。良品は在庫に戻し、不良は廃棄として記録し、荷主へ自動で報告する。', part: 2 },
      lot: { name: 'ロット・賞味期限管理', short: '期限管理', monthly: 10_000, scan: false, pain: '期限切れ・古い物が残る', desc: '入荷した物の期限を記録し、期限の近い物から出す（先入れ先出し・FEFO）。出荷できる期限を過ぎた物は止めて荷主へ返し、法人向けには納品期限（1/3ルール）を守れる物だけを選ぶ。', part: 2 },
      b2b: { name: '法人出荷（納品書・事前出荷通知）', short: '法人出荷', monthly: 12_000, scan: false, pain: '納品書づくりに時間がかかる', desc: '店舗や卸に送る注文の納品書と、相手の受け入れ用の出荷データ（ASN）を自動で作る。手で作ると 1 件 10 分。', part: 2 },
      // ── AI 時代（docs/07 §5）。効き目は在庫データの正確さ次第
      aiForecast: { name: 'AI 需要予測・人員計画', short: 'AI 予測', monthly: 40_000, scan: false, pain: '忙しい日と暇な日の差', desc: '過去の出荷データから明日の注文数を予測し、パートの勤務時間を前日に組み直す（忙しい日は 18 時まで、暇な日は 13 時から）。繁忙期には荷主へ多めの入荷を提案する。データが少ない・不正確だと外れる。', part: 3, ai: true },
      aiSlotting: { name: 'AI ロケーション最適化', short: 'AI 配置', monthly: 50_000, scan: false, pain: 'ABC 配置では追いつかない', desc: '毎日の出荷の動きを見て、売れ始めた物を梱包台の近くへ移す指示を出す（手が空いた時に移動）。帳簿が間違っていると、違う物を動かしてズレを広げる。', part: 3, ai: true },
      amr: { name: '協働ロボット（AMR）3台', short: 'ロボット', monthly: 240_000, scan: false, pain: 'ピッキングの歩きが多い', desc: 'ロボットが棚の前まで迎えに来て、取った物を梱包台へ運ぶ。人は歩く距離が半分になる。月額で借りる（RaaS）。棚の場所の情報が正しくないと、違う棚へ行って待たされる。', part: 3, ai: true },
      autoPack: { name: '自動梱包機', short: '自動梱包', monthly: 150_000, scan: false, pain: '梱包に時間がかかる', desc: '商品の大きさのマスタから箱を選び、自動で組み立てて詰める。梱包の時間が 7 割減る。月額のリース。', part: 3, ai: true },
    },
    /** 旧版の「WMS」と同じ効果になる組み合わせ（おすすめセット） */
    recommended: ['core', 'inboundScan', 'pickScan', 'shipScan', 'pickRoute', 'slotting'] as const,
  },

  /** 資金調達（docs/06 §4） */
  funding: {
    creditStart: 50,
    founderSavings: 3_000_000,
    bank: { revenueMonths: 3, multiple: 2, months: 60, minCredit: 35, rate: { S: 0.025, A: 0.03, B: 0.035, C: 0.05 } as Record<string, number> },
    guarantee: { multiple: 3, max: 10_000_000, rate: 0.02, feeRate: 0.01, months: 84, minCredit: 20 },
    factoring: { advance: 0.9 },
    reschedule: { months: 6, credit: -25 },
    business: { max: 3_000_000, rate: 0.15, months: 24, credit: -5 },
    credit: { profitMonth: 2, lossMonth: -1, shortage: -10 },
  },

  /** 第2部：返品・賞味期限・繁忙期・法人（docs/07） */
  part2: {
    returns: {
      /** 戻ってくるまで（日） */
      daysMin: 3, daysMax: 8,
      /** 返品の検品（1個あたり秒）：紙で元の注文を探して状態を見る／端末で読む */
      inspectSec: 90, inspectSecScan: 25,
      /** 良品として在庫に戻る割合（残りは不良で廃棄・荷主へ） */
      goodRate: 0.8,
      /** 紙の時に、在庫に戻したのを帳簿に書き忘れる確率（1 回の返品ごと） */
      lostRate: 0.08,
      /** 返品が入荷場に何日溜まると荷主が困るか */
      slowDays: 3,
      fee: 100,
    },
    expiry: {
      /** 入荷した時点で、期限までの残りは賞味期間の何割か */
      freshMin: 0.55, freshMax: 0.9,
      /** 一般のお客さんへ出してよい残り日数（出荷許容期限） */
      b2cMinDays: 30,
      /** 法人（小売）向けの納品期限：賞味期間の 2/3 以上残っていること（1/3 ルール） */
      b2bMinShare: 2 / 3,
      /** 期限の近い物が届いた時に、お客さんが文句を言う確率 */
      complainRate: 0.5,
    },
    /** 繁忙期（月ごとの注文の倍率） */
    peaks: [
      { m: 12, mult: 1.8, name: '年末商戦' },
      { m: 11, mult: 1.35, name: 'ブラックフライデー' },
      { m: 7, mult: 1.25, name: '夏のセール' },
      { m: 3, mult: 1.15, name: '新生活' },
    ] as readonly { m: number; mult: number; name: string }[],
    b2b: {
      /** 納品書を手で作る時間（1 件・秒）／法人出荷の機能があれば */
      paperSec: 600, paperSecWms: 60,
      /** ケースのまま取るので 1 個あたりは速い */
      pickPerCase: 25,
    },
    temp: { hourly: 1_900, minDays: 5, fee: 20_000 },
  },

  /** AI 時代（docs/07 §5） */
  ai: {
    /** この在庫精度で効き目 0、この精度で 100% */
    accuracyZero: 0.9,
    accuracyFull: 0.985,
    /** 予測に必要な、WMS で記録した月の数 */
    historyMonths: 3,
    forecast: { heavy: 1.0, light: 0.55, extendEnd: 18 * HOUR, lateStart: 13 * HOUR },
    slotting: { movesPerDay: 6 },
    amr: { robots: 3, walkCut: 0.5, wrongShelfSec: 90 },
    autoPack: { packCut: 0.7 },
  },

  /** 会社のランク（docs/07 §6）。先月の売上で上がる。最後のランクの先は 1.4 倍ずつ */
  career: {
    ranks: [
      { name: '創業したて', revenue: 0 },
      { name: '小さな物流会社', revenue: 1 },
      { name: '町の物流会社', revenue: 1_500_000 },
      { name: '地域の 3PL', revenue: 3_000_000 },
      { name: '中堅の 3PL', revenue: 5_000_000 },
      { name: '大手の 3PL', revenue: 8_000_000 },
      { name: '物流テック企業', revenue: 12_000_000 },
    ] as readonly { name: string; revenue: number }[],
    beyond: 1.35,
    /** AI 時代が来るランク */
    aiRank: 3,
    /** 借り増しできる区画・雇える人数は、ランクで増える */
    expansionsPerRank: 2,
    staffBase: 16,
    staffPerRank: 4,
    challengesPerMonth: 3,
  },

  stages: {
    stage3SkuCount: 60,
    stage4Incidents: 3,
    /** 次のステージまでの最低日数（急ぎすぎないように） */
    minDaysInStage: [0, 0, 30, 45, 45] as readonly number[],
    clearAfterDays: 30,
  },

  time: {
    /** 1倍速で、実際の1秒がゲーム内の何秒か */
    secondsPerRealSecondAt1x: 60,
    speeds: [0, 1, 2, 5, 10, 30, 100] as const,
    /** 自動早送りの倍率（1倍速に対して）。誰も出勤していない時（夜・休日）と、勤務中の手待ち */
    skipMultiplier: 120,
    idleMultiplier: 6,
  },
} as const

export type Config = typeof config
export type WarehouseDef = (typeof config.warehouses)[number]
