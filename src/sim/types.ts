/** 状態はすべてただのデータ（JSON にそのまま保存できる）。ADR-0003 */

export type Vec2 = { x: number; z: number }

export type AccountId =
  | 'cash' | 'unbilledAR' | 'ar' | 'deposit' | 'equipment' | 'software' | 'accumDep'
  | 'loan' | 'officerLoan' | 'taxPayable'
  | 'capital'
  | 'revBase' | 'revInbound' | 'revStorage' | 'revPickPack' | 'revReturn'
  | 'expOpening' | 'expRent' | 'expOfficerPay' | 'expSalary' | 'expSocial' | 'expRecruit'
  | 'expUtilities' | 'expSystem' | 'expInsurance' | 'expSupplies' | 'expDepreciation'
  | 'expInterest' | 'expGuarantee' | 'expFactoring' | 'expMisship' | 'expCompensation' | 'expTax'

export type CfCategory = 'operating' | 'investing' | 'financing'

export type JournalLine = { account: AccountId; debit: number; credit: number }

export type JournalEntry = {
  id: number
  t: number
  memo: string
  lines: JournalLine[]
  cf?: CfCategory
  /** 学習用：どの出来事から生まれた仕訳か */
  tag?: string
}

export type EventKind =
  | 'dayStart' | 'shiftStart' | 'partStart' | 'lunchStart' | 'lunchEnd' | 'partEnd' | 'cutoff'
  | 'pickupArrive' | 'pickup' | 'shiftEnd' | 'overtimeEnd' | 'dayClose' | 'payday' | 'monthEnd'
  | 'orderArrive' | 'inboundArrive' | 'inboundUnloaded' | 'truckLeave'
  | 'step' | 'salesReturn' | 'invoiceDue' | 'complaint' | 'hireArrive' | 'wmsReady'
  | 'taxDue' | 'inquiry' | 'returnArrive' | 'office'

export type GameEvent = { t: number; seq: number; kind: EventKind; data?: Record<string, number | string> }

export type Phase = 'setup' | 'running' | 'shortage' | 'bankrupt'

/** 温度帯：冷蔵（0〜10℃）・冷凍（−18℃ 以下）。何もなければ常温（ADR-0058） */
export type Zone = 'chilled' | 'frozen'

export type Spot = { id: string; pos: Vec2; used: boolean; /** 冷凍冷蔵庫の中の場所 */ zone?: Zone }

export type Layout = {
  width: number
  depth: number
  /** 奥の壁の z（0 ＝ 1 列だけ。奥に増築すると マイナス） */
  back?: number
  mainAisleZ: number
  rackSpots: Spot[]
  tableSpots: Spot[]
  dock: Vec2
  inspect: Vec2
  office: Vec2
  outbound: Vec2
  entrance: Vec2
  dockDoorX: number
  outDoorX: number
}

export type Slot = {
  id: string
  rackId: string
  level: number
  bay: number
  /** 人が立って取り出す位置 */
  access: Vec2
  skuId: string | null
  /** 実際に置いてある数 */
  actual: number
  /** 入っている物のうち、いちばん古い物の期限（日の番号）。期限のない商品は null */
  exp?: number | null
  /** いちばん古い物の個数（奥の層）。残り（actual − expQty）は手前の新しい層で、期限は exp2 */
  expQty?: number
  exp2?: number | null
  /** 在庫表（帳簿）上の数 */
  book: number
  /** 帳簿上でどの商品の区画と思われているか（ラベル前は場所を覚えていないこともある） */
  bookSkuId: string | null
  /** 棚入れ中で、これから届く予定の数（2人が同じ区画を取り合わないため） */
  incoming: number
  /** ピッキング予定で、これから取り出す数 */
  outgoing: number
  /** 在庫差異の承認待ち（引当・棚入れを止める＝ロケーションロック） */
  hold?: boolean
  /** 温度帯（冷凍冷蔵庫の中の区画だけ） */
  zone?: Zone
  /** 入っている物のうち、いちばん古い物を入荷した日（日の番号）。先入れ先出し（FIFO）で使う */
  rcv?: number | null
}

export type Rack = { id: string; spotId: string; pos: Vec2; code: string; slotIds: string[]; zone?: Zone }

export type Table = { id: string; spotId: string; pos: Vec2; busyBy: string | null }

export type Sku = {
  id: string
  customerId: string
  name: string
  unitsPerCase: number
  unitsPerSlot: number
  /** 1個あたりの原価（弁償の時に使う）。顧客の資産なので自社の BS には載らない */
  value: number
  /** 賞味期限（作ってから何日）。食品・化粧品だけ（docs/07 §2） */
  shelfDays?: number
  /** 出荷の出やすさ（重み） */
  weight: number
  color: string
  /** 温度帯（冷蔵・冷凍の商品だけ） */
  temp?: Zone
  /** 期限がケースのバーコード（GS1-128 の (17)）に入っている。false＝箱の印字を見て手で入力。未設定は前からの商品 */
  expInCode?: boolean
}

export type CustomerStatus = 'prospect' | 'active' | 'ended' | 'declined' | 'expired'

export type PriceList = {
  baseFee: number
  inboundPerUnit: number
  storagePerSlotDay: number
  pickPackPerOrder: number
  extraUnit: number
}

export type Customer = {
  id: string
  name: string
  industry: string
  description: string
  color: string
  status: CustomerStatus
  prices: PriceList
  /** 月の出荷件数（見込み） */
  monthlyOrders: number
  unitsPerOrder: number
  skuIds: string[]
  /** 支払条件：締めた月から何か月後の何日（0 は月末） */
  payTerms: { monthsAfter: number; day: number; label: string }
  contractMonths: number
  offeredT: number
  expiresT: number
  startT: number | null
  endT: number | null
  satisfaction: number
  /** 出荷量の倍率（満足度で増える） */
  growth: number
  /** 注文の受付を始めた時刻（最初の入荷の後） */
  ordersFromT: number | null
  stats: { shipped: number; late: number; misShip: number; revenue: number }
  monthMisShip: number
  /** 法人向け（店舗や卸へケースで納品する）。docs/07 §4 */
  b2b?: boolean
  /** 出荷した物が返品される割合 */
  returnRate?: number
  /** 返品処理の単価（1個） */
  returnFee?: number
  /** 引当のルール：先に入荷した物から（FIFO）／期限の早い物から（FEFO・既定）。期限管理がある時だけ効く */
  rule?: 'fifo' | 'fefo'
  /** 冷凍・冷蔵の荷主 */
  cold?: boolean
}

export type InboundLine = {
  skuId: string; cases: number; declared: number; actual: number; exp?: number; /** 検品で数えた数（WMS の検品数） */ inspected?: number
  /** 期限が 2 種類混ざって届く時の、もう 1 つの期限（後ろの箱） */
  exp2?: number
  /** 届いた時に壊れていた箱（中の個数）。届く前は誰も知らない */
  broken?: number
  /** 検品で見つけて分けた破損の個数 */
  damaged?: number
}

export type Inbound = {
  id: string
  customerId: string
  lines: InboundLine[]
  arriveT: number
  status: 'scheduled' | 'arrived' | 'unloaded' | 'done'
  initial: boolean
  /** 事務所の入庫指示：商品ごとに、どの棚に入れるか（ADR-0059） */
  plan?: Record<string, string[]>
  /** 誰が指示したか（you：自分で・clerk：事務員・wms：WMS の提案のまま） */
  planBy?: Record<string, 'you' | 'clerk' | 'wms'>
}

/** 入荷場に置かれた箱の山（1行＝1 SKU） */
export type StageLot = {
  id: string
  inboundId: string
  customerId: string
  skuId: string
  cases: number
  /** 実際の個数（まだ棚に運んでいない分） */
  actual: number
  /** 検品で数えた個数（帳簿。検品前は null）のうち、まだ棚に運んでいない分 */
  book: number | null
  state: 'unchecked' | 'checking' | 'checked' | 'moving'
  /** 事務所の確認待ちで止めている（日付逆転・ADR-0061）。要対応の id */
  hold?: string
  /** 入荷場での置き場の番号（見た目用） */
  cell: number
  /** 期限（日の番号） */
  exp?: number
  /** 返品で戻ってきた物 */
  ret?: boolean
  /** 入荷場に置かれた時刻 */
  t?: number
  /** 検品が済んだ時刻（入庫指示の待ち時間） */
  checkedT?: number
  /** 届いた時に壊れていた個数（検品で見つけて分ける） */
  broken?: number
  /** 外に置きすぎて温度が上がった（弁償済み） */
  warm?: boolean
}

export type OrderLine = { skuId: string; qty: number }
export type PickedLine = { skuId: string; qty: number; slotId: string; exp?: number | null }

export type OrderStatus = 'waiting' | 'picking' | 'packed' | 'shipped' | 'backorder'

export type Order = {
  id: string
  customerId: string
  lines: OrderLine[]
  receivedT: number
  /** この注文を乗せるべき集荷の日（日の番号） */
  dueDay: number
  status: OrderStatus
  picked: PickedLine[]
  /** 取り間違いが混ざったまま */
  wrong: boolean
  reship: boolean
  shippedT: number | null
  /** 法人向けの注文（ケース単位・納品書・納品期限） */
  b2b?: boolean
  /** 欠品として数えた */
  bo?: boolean
  /** 欠品の原因が倉庫にあった（商品は届いているのに棚に入っていない）。荷主の在庫切れなら false */
  boWh?: boolean
  /** 道のり（docs/08 §8） */
  trail?: TrailStep[]
  /** 送り状の追跡番号（梱包の時に決まる） */
  tracking?: string
  /** 出荷取消：ピッキング中に止めた（梱包台で棚に戻す） */
  stop?: boolean
  /** 送り状エラーで集荷に出せない（事務所の項目 id） */
  hold?: string
  /** 取込エラーを推測で直した結果、データの商品そのものが違っていた（検品では気づけない） */
  wrongData?: boolean
  /** 番地なしのまま出した（宛先不明で戻ってくる） */
  badAddress?: boolean
  /** 事務所が引当ボタンで引当した（引当を事務所が押す設定の時だけ使う。ADR-0063） */
  rel?: boolean
  /** お客さんが受け取らない（取消に間に合わなかった） */
  refused?: boolean
}

export type Parcel = { id: string; orderId: string; cell: number }

/** つながっているシステム（docs/08 §7.3） */
export type SysId = 'ec' | 'client' | 'wms' | 'handy' | 'pc' | 'printer' | 'carrier' | 'billing' | 'paper'

/** 記録の種類（WMS の履歴＝トランザクション） */
export type TxKind =
  | 'order' | 'asn' | 'arrive' | 'inspect' | 'putaway' | 'alloc' | 'pick' | 'check' | 'pack' | 'label'
  | 'ship' | 'count' | 'move' | 'return' | 'error' | 'invoice' | 'stock'

export type CodeKind = 'ean13' | 'itf14' | 'code128' | 'gs1128'

/** 記録 1 件。バーコード 1 回・データ 1 通ごと */
export type Tx = {
  id: number
  t: number
  kind: TxKind
  /** 誰が（作業員の名前・システム） */
  who: string
  /** どこから → どこへ（データの流れ） */
  from: SysId
  to: SysId
  text: string
  /** 読んだバーコード */
  code?: string
  codeKind?: CodeKind
  ok?: boolean
  /** 何の記録か（注文・入荷予定・棚の id） */
  ref?: string
  /** 書き換わった表と、前 → 後 */
  table?: string
  before?: string
  after?: string
  /** 本当のこと（WMS は知らない。「裏側を見る」の時だけ出す） */
  truth?: string
}

/** 注文の道のり（1 つの荷物を追いかける・docs/08 §8） */
export type TrailStep = { t: number; kind: TxKind; who: string; text: string; loc?: string }

/** 出荷した注文の控え（注文は 4 日で消すので、追跡用に小さく残す） */
export type ShippedRecord = {
  id: string
  customerId: string
  lines: OrderLine[]
  tracking: string
  carrier: string
  shippedT: number
  wrong: boolean
  b2b?: boolean
  trail: TrailStep[]
}

export type TaskType = 'inspect' | 'putaway' | 'pickpack' | 'stocktake' | 'labels' | 'master' | 'cycle' | 'relocate'

export type Task = {
  id: string
  type: TaskType
  status: 'open' | 'active'
  assignee: string | null
  createdT: number
  lotId?: string
  orderIds?: string[]
  rackId?: string
  tableId?: string
  /** 優先度（小さいほど先） */
  priority: number
  /** マスタ登録（あとから契約した荷主の分） */
  customerId?: string
  /** 移動（AI 配置）の行き先 */
  toSlotId?: string
  fromSlotId?: string
  /** ピッキングの方式（その作業を始めた時の設定） */
  method?: PickMethod
  /** WMS がどのルールでこの仕事を渡したか（0〜6・JOB_RULES の番号。ADR-0062） */
  rule?: number
}

/** ピッキングの方式：1 件ずつ／まとめ取り（仕切りカートで注文ごとに取る）／トータル（商品ごとに合計で取って、梱包台で種まき） */
export type PickMethod = 'single' | 'batch' | 'total'
/** 方式ごとの作業時間の記録（比べる用） */
export type PickStat = { orders: number; walk: number; search: number; pick: number; sort: number; pack: number }

export type StepKind =
  | 'walk' | 'search' | 'inspect' | 'take' | 'put' | 'pick' | 'pack' | 'drop' | 'count' | 'label' | 'wait' | 'putback' | 'rest' | 'claim' | 'master' | 'relocate' | 'sort'

export type Step = {
  kind: StepKind
  /** walk の行き先 */
  path?: Vec2[]
  dur: number
  label: string
  /** 効果の引数 */
  slotId?: string
  qty?: number
  orderId?: string
  skuId?: string
  cases?: number
  /** 帳簿に記録する数（実際の数 qty と違うことがある） */
  bookQty?: number
  /** 期限（棚に入れる物の） */
  exp?: number
  /** 棚に入れる物を入荷した日（FIFO 用） */
  rcv?: number
  /** 事務所が指示した棚（実際に入れる棚と違う＝置き場変更） */
  planned?: string
  /** 入荷場に置かれた時刻（冷凍・冷蔵の温度の管理） */
  lotT?: number
}

export type WorkerKind = 'founder' | 'fulltime' | 'parttime'

/** 現場の声（docs/08 §10） */
export type VoiceKey = 'idle' | 'inbound' | 'full' | 'walk' | 'search' | 'table' | 'mispick' | 'overtime' | 'mismatch' | 'late' | 'returns' | 'paperwork' | 'boxes' | 'quit' | 'robot'
export type Voice = {
  id: string
  key: VoiceKey
  t: number
  who: string
  text: string
  /** 記録から分かった原因 */
  cause: string
  hints: string[]
  status: 'open' | 'resolved'
  first: number
  now: number
  on: number
  off: number
  weeks?: number
  resolvedT?: number
  /** プレイヤーが話を聞いた */
  heard?: boolean
}

export type Move = { path: Vec2[]; t0: number; t1: number }

export type Worker = {
  id: string
  name: string
  kind: WorkerKind
  color: string
  hiredT: number
  activeFromT: number
  pos: Vec2
  move: Move | null
  taskId: string | null
  steps: Step[]
  stepIndex: number
  stepEndT: number
  /** 今していること（表示用） */
  doing: string
  state: 'off' | 'idle' | 'busy' | 'lunch' | 'sales' | 'away'
  carrying: number
  skill: number
  hoursThisMonth: number
  overtimeThisMonth: number
  /** 今日の勤務の開始時刻（勤務時間の集計用） */
  clockInT: number | null
  leaving: boolean
  totalHours: number
  firedT: number | null
  /** ハンディ端末を持って作業中か */
  scanner: boolean
  /** ロボット（AMR）が付いて運んでくれている */
  amr?: boolean
  /** 派遣（期間限定）：この時刻を過ぎたら来なくなる。時給は高め */
  tempUntilT?: number
  pendingSales: boolean
  /** 旧：やる気（0〜100）。古いセーブに残っているだけで、もう使わない */
  morale?: number
  /** 人型ロボット（給料なし） */
  robot?: boolean
}

export type Truck = {
  id: string
  kind: 'inbound' | 'carrier'
  inboundId?: string
  arriveT: number
  leaveT: number
  /** 道路から入ってくる時間 */
  driveSec: number
  /** 運送会社（集荷） */
  carrier?: 'hayate' | 'koguma'
  /** 車の大きさ */
  size?: '軽バン' | '2t' | '4t' | '10t'
  /** 扉の前で横に並ぶ位置（0 ＝ 正面） */
  bay?: number
  /** この車が運ぶ・運んできた個数（箱） */
  load?: number
}

export type WorkRecord = {
  id: string
  customerId: string
  day: number
  kind: 'base' | 'inbound' | 'storage' | 'pickpack' | 'returns'
  qty: number
  amount: number
  posted: boolean
  invoiceId: string | null
}

export type Invoice = {
  id: string
  customerId: string
  /** 何年何月分（'2027-04'） */
  month: string
  amount: number
  issuedT: number
  dueT: number
  paidT: number | null
  /** ファクタリングで売った（入金は買い取った会社へ行く） */
  factored?: boolean
}

export type Loan = {
  id: string
  name: string
  principal: number
  balance: number
  annualRate: number
  monthlyPrincipal: number
  startT: number
  kind?: LoanKind
  /** 保証料（年率。残高にかかる費用） */
  feeRate?: number
}

export type FixedAsset = {
  id: string
  name: string
  account: 'equipment' | 'software'
  cost: number
  lifeMonths: number
  acquiredT: number
  depreciated: number
}

export type Kpi = {
  ordersShipped: number
  onTime: number
  late: number
  misShip: number
  caughtAtCheck: number
  shortageFound: number
  /** 帳簿が実物より少なくて、現場で数え直して直した回数 */
  bookFixed?: number
  /** 倉庫のせいで 7 日出せずにキャンセルされた注文 */
  cancelled?: number
  stocktakeDiff: number
  backorders: number
  workSec: Record<'walk' | 'search' | 'pick' | 'pack' | 'inspect' | 'putaway' | 'other', number>
  laborHours: number
  overtimeHours: number
  unitsShipped: number
  unitsInspected: number
  /** 第2部（docs/07）：返品・期限・法人・AI。古いセーブの月にはないので任意 */
  returns?: number
  returnsDone?: number
  returnsLost?: number
  expired?: number
  /** 冷凍・冷蔵の商品で、外に置きすぎて溶けた（廃棄した）個数 */
  coldLost?: number
  expiryComplaints?: number
  b2bOrders?: number
  b2bRejected?: number
  aiMiss?: number
  peakLate?: number
  /** 待っていた時間（梱包台の空き待ちなど）。秒 */
  waitSec?: number
  /** 荷主の在庫切れ（補充待ち）で遅れた出荷。倉庫のせいではないので満足度は下げない */
  lateSupplier?: number
  /** 荷主ごとの作業時間（秒）。荷主別の採算に使う（ADR-0060） */
  custSec?: Record<string, number>
}

/** 1 か月の、荷主ごとの請求の内訳と作業時間（荷主別の採算・ADR-0060） */
export type ClientMonth = {
  rev: Partial<Record<WorkRecord['kind'], number>>
  qty: Partial<Record<WorkRecord['kind'], number>>
  sec: number
}

export type WmsModuleId =
  | 'core' | 'inboundScan' | 'pickScan' | 'shipScan' | 'pickRoute' | 'slotting' | 'cycleCount' | 'shipLabel' | 'billing'
  | 'returns' | 'lot' | 'b2b'
  | 'aiForecast' | 'aiSlotting' | 'amr' | 'autoPack'

/** 1 機能の、その月の効果（作業時間は秒、ミスは「防いだ見込み」の件数） */
export type WmsEffect = { sec: number; errors: number }

export type MonthStat = {
  month: string
  kpi: Kpi
  wms: boolean
  labels: boolean
  /** その月に使っていた機能と効果・月額（docs/06） */
  wmsEffect?: Partial<Record<WmsModuleId, WmsEffect>>
  wmsFee?: number
  billingLeak?: number
  /** 月末の在庫精度（0〜1）と売上 */
  accuracy?: number
  revenue?: number
  profit?: number
  /** 荷主ごとの請求の内訳と作業時間（ADR-0060。古い月にはない） */
  clients?: Record<string, ClientMonth>
}

export type WmsState = {
  /** 契約中の機能と、使い始めた時刻 */
  modules: Partial<Record<WmsModuleId, number>>
  /** 導入の準備：マスタ登録・ベンダーの設定が終わったか */
  masterDone: boolean
  setupDone: boolean
  /** その月の効果（月末に MonthStat へ移す） */
  effect: Partial<Record<WmsModuleId, WmsEffect>>
  /** 次に循環棚卸するラックの番号 */
  cycleIdx: number
  /** その月の請求漏れ（円） */
  billingLeak: number
  /** マスタ登録がまだの顧客（WMS 稼働後に契約した顧客の商品） */
  masterPending?: string[]
}

export type LoanKind = 'start' | 'bank' | 'guarantee' | 'business' | 'emergency'

export type Funding = {
  /** 信用（0〜100） */
  credit: number
  /** リスケ（返済猶予）が終わる時刻 */
  reschedUntilT: number | null
  reschedUsed: number
  /** 社長の個人の貯金（会社に貸せる残り） */
  founderSavings: number
}

export type FundKind = 'bank' | 'guarantee' | 'founder' | 'factoring' | 'reschedule' | 'business'

export type Notification = { id: number; t: number; text: string; level: 'info' | 'good' | 'warn' | 'bad' }

export type Objective = { id: string; text: string; done: boolean }

export type Progress = {
  stage: number
  objectives: Objective[]
  cardsSeen: string[]
  cardQueue: string[]
  cleared: boolean
  clearedT: number | null
  wmsSinceT: number | null
  incidents: number
  /** ステージが上がった時刻 */
  stageT: number[]
  flags: Record<string, boolean>
}

/** 第2部：会社のランクと、毎月の挑戦（docs/07 §6） */
export type Challenge = {
  id: string
  kind: string
  text: string
  target: number
  /** 何年何月の挑戦か */
  month: string
  state: 'open' | 'done' | 'failed'
  reward: string
}

export type Career = {
  rank: number
  /** ランクが上がった時刻 */
  rankT: number[]
  challenges: Challenge[]
  achieved: number
  failed: number
  /** 評判のボーナス（挑戦の達成で増える。営業・問い合わせに効く） */
  fame: number
  /** 第2部（新しい困りごと）が始まった */
  part2: boolean
  /** AI 時代が来た */
  aiEra: boolean
}

/** オン・オフの設定だけ */
export type BoolSetting = 'autoSkip' | 'pauseOnCard' | 'overtime' | 'autoReorderBoxes' | 'officeAuto' | 'pauseOnOffice'

export type Settings = {
  autoSkip: boolean
  pauseOnCard: boolean
  overtime: boolean
  autoReorderBoxes: boolean
  /** 事務所の仕事（例外処理）を事務員に任せる */
  officeAuto?: boolean
  /** 事務所の仕事が来たら時間を止める（なければ止める） */
  pauseOnOffice?: boolean
  /** ピッキングの方式（まとめ取り・トータルは WMS の「順路・まとめ取り」が必要） */
  pickMethod?: PickMethod
  /** まとめ取り・トータルで、一度に何件の注文を取るか */
  batchSize?: number
  /** 棚入れ先の決め方：WMS が自動で決める（既定）／事務所が指示する（ADR-0059） */
  putawayPlan?: 'wms' | 'office'
  /** 引当の出し方：WMS が自動で（既定）／事務所が引当ボタンを押す（ADR-0063） */
  allocPlan?: 'wms' | 'office'
}

export type Command =
  | { type: 'start'; capital: number; loan: number; warehouseId: string; companyName: string }
  | { type: 'placeRack'; spotId: string }
  | { type: 'placeTable'; spotId: string }
  | { type: 'buyCart' }
  | { type: 'buyOffice' }
  | { type: 'placeRecommended' }
  | { type: 'buyBoxes'; packs: number }
  | { type: 'expand' }
  | { type: 'goSales' }
  | { type: 'acceptCustomer'; customerId: string }
  | { type: 'declineCustomer'; customerId: string }
  | { type: 'hire'; kind: 'fulltime' | 'parttime' }
  | { type: 'fire'; workerId: string }
  | { type: 'buyLabels' }
  | { type: 'buyWms'; handhelds: number }
  | { type: 'wmsSubscribe'; module: WmsModuleId; handhelds?: number }
  | { type: 'wmsUnsubscribe'; module: WmsModuleId }
  | { type: 'buyHandhelds'; n: number }
  | { type: 'fund'; kind: FundKind; amount: number }
  | { type: 'repayFounder'; amount: number }
  | { type: 'stocktake' }
  | { type: 'emergencyLoan' }
  | { type: 'declareBankruptcy' }
  | { type: 'setting'; key: BoolSetting; value: boolean }
  | { type: 'ackCard' }
  | { type: 'hireTemp'; days: number }
  | { type: 'hearVoice'; id: string }
  | { type: 'expandBack' }
  | { type: 'buyTech'; id: import('./tech').TechId }
  | { type: 'stopTech'; id: import('./tech').TechId }
  | { type: 'pickMethod'; method: PickMethod; size?: number }
  | { type: 'officeAct'; id: string; choice: string }
  | { type: 'officeSeen' }
  | { type: 'cancelOrder'; orderId: string }
  | { type: 'splitOrder'; orderId: string }
  | { type: 'countSlot'; slotId: string }
  | { type: 'manualImport'; customerId: string }
  | { type: 'buildCold'; spotId?: string }
  | { type: 'planPutaway'; inboundId: string; skuId: string; slotIds: string[] }
  | { type: 'putawayMode'; mode: 'wms' | 'office' }
  | { type: 'allocMode'; mode: 'wms' | 'office' }
  | { type: 'allocate'; orderIds: string[] }
  | { type: 'allocRule'; customerId: string; rule: 'fifo' | 'fefo' }

export type GameState = {
  version: number
  seed: number
  rng: number
  time: number
  seq: number
  idSeq: number
  queue: GameEvent[]
  phase: Phase
  company: {
    name: string
    warehouseId: string
    expansions: number
    office: boolean
    carts: number
    boxes: number
    labels: boolean
    labelsDone: boolean
    wms: 'none' | 'installing' | 'stocktake' | 'active'
    handhelds: number
    salesCount: number
    shortageCount: number
    emergencyUsed: boolean
  }
  layout: Layout
  racks: Rack[]
  slots: Record<string, Slot>
  tables: Table[]
  customers: Customer[]
  skus: Record<string, Sku>
  inbounds: Inbound[]
  staging: StageLot[]
  orders: Order[]
  parcels: Parcel[]
  tasks: Task[]
  staff: Worker[]
  trucks: Truck[]
  ledger: JournalEntry[]
  workRecords: WorkRecord[]
  invoices: Invoice[]
  loans: Loan[]
  assets: FixedAsset[]
  kpi: Kpi
  months: MonthStat[]
  progress: Progress
  settings: Settings
  notifications: Notification[]
  commandLog: { t: number; cmd: Command }[]
  fiscal: { startT: number; year: number }
  stocktake: { active: boolean; diffs: Record<string, number>; startedT: number } | null
  wms: WmsState
  /** 事務所の仕事（例外処理）。古いセーブにはない */
  office?: import('./office').OfficeState
  funding: Funding
  career: Career
  /** 1日1回だけ出す警告など */
  daily: Record<string, number>
  /** WMS の履歴（新しいものを後ろへ。古いものは捨てる）。docs/08 §7 */
  txlog: Tx[]
  txSeq: number
  /** 今日、システムの間で送ったデータの数（'ec>wms' など） */
  flows: Record<string, number>
  /** 出荷した注文の控え（追跡用） */
  shipped: ShippedRecord[]
  /** 現場の声 */
  voices: Voice[]
  /** 入れた技術と、入れた時刻（docs/08 §9） */
  /** ピッキング方式ごとの作業時間（比べる用） */
  pickStats?: Partial<Record<PickMethod, PickStat>>
  tech?: Partial<Record<import('./tech').TechId, number>>
  /** 今の時代（1〜7） */
  era?: number
  /** 声を判定するための、先週月曜の記録 */
  voiceBase?: { month: string; snap: unknown }
  /** 数の保存を確かめるための累計（入った数・出た数・引き取られた数） */
  counters: {
    unitsIn: Record<string, number>; unitsOut: Record<string, number>; unitsRemoved: Record<string, number>; shippedOrders: number
    /** 消した古い作業実績の合計（売上の確かめ用） */
    archivedRevenue?: number
    archivedPickpack?: number
    /** 請求漏れで記録されなかった出荷作業の件数 */
    leakedPickpack?: number
    /** お客さんにキャンセルされた注文（7 日たっても出せなかった） */
    cancelledOrders?: number
  }
}
