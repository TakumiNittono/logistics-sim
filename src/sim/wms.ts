/**
 * WMS を機能（モジュール）ごとに（docs/06）。
 * - 契約・解約・導入の準備（マスタ登録 → ベンダー設定 → 導入の棚卸 → 稼働）
 * - 機能が効いているか（has / scanOn）
 * - 効果の記録（作業が終わった瞬間に数を足すだけ。毎フレームの計算はしない）
 * - 循環棚卸
 */
import { config, DAY, HOUR } from './config'
import { addBusinessDays, dayIndex } from './calendar'
import { post } from './ledger'
import { card, notify } from './notify'
import { schedule } from './queue'
import type { GameState, Task, WmsModuleId, Worker } from './types'
import { onCountDiff } from './office'

export const W = config.wms
export const MODULE_IDS = Object.keys(W.modules) as WmsModuleId[]

/** 機能の説明（part：第何部から使えるか、ai：AI・自動化） */
export type ModDef = { name: string; short: string; monthly: number; scan: boolean; pain: string; desc: string; part?: number; ai?: boolean }
export const MOD = W.modules as unknown as Record<WmsModuleId, ModDef>

/** その機能を契約できる時代か（第2部の機能・AI 時代の機能） */
export function unlocked(s: GameState, id: WmsModuleId): boolean {
  const m = MOD[id]
  if (m.part === 3) return !!s.career?.aiEra
  if (m.part === 2) return !!s.career?.part2
  return true
}

export function emptyWms(): GameState['wms'] {
  return { modules: {}, masterDone: false, setupDone: false, effect: {}, cycleIdx: 0, billingLeak: 0 }
}

/** 契約している（導入の途中も含む） */
export function subscribed(s: GameState, id: WmsModuleId): boolean {
  return s.wms.modules[id] !== undefined
}

/** 稼働中で、その機能が効いている */
export function has(s: GameState, id: WmsModuleId): boolean {
  return s.company.wms === 'active' && s.wms.modules[id] !== undefined
}

/** バーコードの機能は、端末を持っている人にだけ効く */
export function scanOn(s: GameState, w: Worker, id: WmsModuleId): boolean {
  return has(s, id) && w.scanner
}

export function addEffect(s: GameState, id: WmsModuleId, sec: number, errors = 0): void {
  if (sec <= 0 && errors <= 0) return
  const e = (s.wms.effect[id] ??= { sec: 0, errors: 0 })
  e.sec += Math.max(0, sec)
  e.errors += Math.max(0, errors)
}

/** 効果を円に直す（作業時間 × 人件費 ＋ 防いだミス × 1件の損） */
export function effectYen(e: { sec: number; errors: number } | undefined, id?: WmsModuleId, leakYen = 0): number {
  if (!e) return 0
  const yen = (e.sec / HOUR) * W.laborYenPerHour + (id === 'billing' ? 0 : e.errors * W.yenPerError)
  return Math.round(yen + (id === 'billing' ? e.errors : 0) + leakYen)
}

export function monthlyFee(s: GameState): number {
  return MODULE_IDS.reduce((a, id) => a + (subscribed(s, id) ? MOD[id].monthly : 0), 0)
}

// ───────────── 契約・解約 ─────────────

export function subscribe(s: GameState, id: WmsModuleId): void {
  if (subscribed(s, id)) return
  s.wms.modules[id] = s.time
  if (id === 'core') {
    startInstall(s)
    return
  }
  const m = MOD[id]
  notify(s, `WMS に「${m.name}」を追加しました（月 ${m.monthly.toLocaleString()}円）${s.company.wms === 'active' ? '。今日から効きます' : '。WMS が動き始めたら効きます'}`, 'good')
  if (m.scan && s.company.handhelds === 0) notify(s, `「${m.name}」はハンディ端末を持っている人にだけ効きます。端末を買いましょう`, 'warn')
}

export function unsubscribe(s: GameState, id: WmsModuleId): void {
  if (!subscribed(s, id)) return
  if (id === 'core') {
    // 土台を外すと全部止まる。帳簿は紙に戻る
    s.wms.modules = {}
    s.company.wms = 'none'
    s.wms.masterDone = false
    s.wms.setupDone = false
    s.tasks = s.tasks.filter((t) => t.type !== 'master' && t.type !== 'cycle' && t.type !== 'relocate')
    s.wms.masterPending = []
    notify(s, 'WMS を解約しました。在庫の記録は紙に戻ります（棚番号ラベルは残ります）', 'warn')
    return
  }
  delete s.wms.modules[id]
  if (id === 'cycleCount') s.tasks = s.tasks.filter((t) => t.type !== 'cycle' || t.status === 'active')
  if (id === 'aiSlotting') s.tasks = s.tasks.filter((t) => t.type !== 'relocate' || t.status === 'active')
  notify(s, `WMS の「${MOD[id].name}」を外しました。来月から月額がかかりません`, 'info')
}

/** 土台の契約：初期費用 → ベンダー設定とマスタ登録 → 導入の棚卸 → 稼働 */
function startInstall(s: GameState): void {
  post(s, 'WMS の初期費用（導入支援・設定）', [['software', W.initialFee, 0], ['cash', 0, W.initialFee]], { cf: 'investing', tag: '設備投資' })
  s.assets.push({ id: `a${s.idSeq++}`, name: 'WMS 初期費用', account: 'software', cost: W.initialFee, lifeMonths: W.initialFeeLifeMonths, acquiredT: s.time, depreciated: 0 })
  s.company.wms = 'installing'
  s.wms.masterDone = false
  s.wms.setupDone = false
  const ready = addBusinessDays(dayIndex(s.time), W.setupDays) * DAY + 9 * HOUR
  schedule(s, ready, 'wmsReady')
  s.tasks.push({ id: `t${s.idSeq++}`, type: 'master', status: 'open', assignee: null, createdT: s.time, priority: 1 })
  notify(s, `WMS を契約しました。ベンダーの設定に ${W.setupDays} 営業日。その間に、商品と棚の「マスタ」を事務所で登録します`, 'good')
  card(s, 'wmsMaster')
}

/** マスタ登録にかかる時間（秒）：商品マスタと、棚（ロケーション）マスタ。あとから来た荷主の分は商品だけ */
export function masterSeconds(s: GameState, customerId?: string): number {
  if (customerId) return Math.max(300, (s.customers.find((c) => c.id === customerId)?.skuIds.length ?? 0) * W.masterSecPerSku)
  const skus = s.customers.filter((c) => c.status === 'active').reduce((a, c) => a + c.skuIds.length, 0)
  return Math.max(600, skus * W.masterSecPerSku + Object.keys(s.slots).length * W.masterSecPerSlot)
}

/** WMS を使っている時に新しい荷主と契約した：その荷主の商品マスタを登録するまで、WMS はその商品を知らない */
export function needMaster(s: GameState, customerId: string): void {
  if (!subscribed(s, 'core')) return
  s.wms.masterPending = [...(s.wms.masterPending ?? []), customerId]
  s.tasks.push({ id: `t${s.idSeq++}`, type: 'master', status: 'open', assignee: null, createdT: s.time, priority: 1, customerId })
  notify(s, '新しい荷主の商品マスタを WMS に登録します（事務所で）。登録が済むまで、その商品は AI や端末の案内に乗りません', 'info')
  card(s, 'masterAdd')
}

export function onMasterDone(s: GameState, customerId?: string): void {
  if (customerId) {
    s.wms.masterPending = (s.wms.masterPending ?? []).filter((x) => x !== customerId)
    const c = s.customers.find((x) => x.id === customerId)
    notify(s, `${c?.name ?? '荷主'} の商品マスタを登録しました`, 'good')
    return
  }
  s.wms.masterDone = true
  notify(s, '商品マスタと棚マスタの登録が終わりました', 'good')
  maybeStartStocktake(s)
}

export function onSetupDone(s: GameState): void {
  if (s.company.wms !== 'installing') return
  s.wms.setupDone = true
  notify(s, 'WMS のベンダー設定が終わりました', 'info')
  maybeStartStocktake(s)
}

/** 準備がそろったら、導入の棚卸（実際の数を WMS に登録）。stocktake.ts が終わりで稼働にする */
let startStocktakeRef: ((s: GameState, priority: number) => boolean) | null = null
let finishStocktakeRef: ((s: GameState) => void) | null = null
export function bindStocktake(start: (s: GameState, p: number) => boolean, finish: (s: GameState) => void): void {
  startStocktakeRef = start
  finishStocktakeRef = finish
}

function maybeStartStocktake(s: GameState): void {
  if (!s.wms.masterDone || !s.wms.setupDone || s.company.wms !== 'installing') return
  s.company.wms = 'stocktake'
  notify(s, '準備がそろいました。最初に全部の棚卸をして、実際の在庫を WMS に登録します', 'info')
  if (!startStocktakeRef!(s, 1)) {
    if (s.stocktake?.active) {
      for (const t of s.tasks) if (t.type === 'stocktake') t.priority = 1
    } else finishStocktakeRef!(s)
  }
}

// ───────────── 循環棚卸 ─────────────

/** 毎朝：循環棚卸の仕事を 1 ラック分つくる（手が空いた時にやる） */
export function dailyCycle(s: GameState): void {
  if (!has(s, 'cycleCount') || s.racks.length === 0) return
  if (s.tasks.some((t) => t.type === 'cycle')) return
  const rack = s.racks[s.wms.cycleIdx % s.racks.length]
  s.wms.cycleIdx++
  s.tasks.push({ id: `t${s.idSeq++}`, type: 'cycle', status: 'open', assignee: null, createdT: s.time, rackId: rack.id, priority: 6 })
}

/** 1 ラックを数えてズレを直す。足りない分は弁償 */
export function cycleCountRack(s: GameState, task: Task): void {
  const rack = s.racks.find((r) => r.id === task.rackId)
  if (!rack) return
  let fixed = 0
  let missingValue = 0
  const offs = rack.slotIds.map((id) => s.slots[id]).filter((sl) => !sl.hold && (sl.book !== sl.actual || (sl.actual > 0 && sl.bookSkuId !== sl.skuId)))
  // WMS の事務所に承認を回す（在庫調整は承認制）。任せる設定なら、今までどおりその場で直す
  if (onCountDiff(s, rack.code, offs)) {
    addEffect(s, 'cycleCount', 0, offs.length)
    notify(s, `循環棚卸（ラック ${rack.code}）：${offs.length}区画が帳簿と違います。承認まで、その区画は引当を止めます（WMS 画面 → 要対応）`, 'warn')
    return
  }
  if (offs.length === 0 && task.priority <= 2) notify(s, `棚卸指示（ラック ${rack.code}）：帳簿と実物は合っていました`, 'info')
  for (const sl of offs) {
    fixed++
    s.kpi.stocktakeDiff++
    if (sl.bookSkuId && sl.bookSkuId === sl.skuId && sl.book > sl.actual) missingValue += (sl.book - sl.actual) * s.skus[sl.bookSkuId].value
    sl.book = sl.actual
    sl.bookSkuId = sl.actual > 0 ? sl.skuId : null
  }
  if (missingValue > 0) post(s, `循環棚卸で足りなかった顧客の商品を弁償（ラック ${rack.code}）`, [['expCompensation', missingValue, 0], ['cash', 0, missingValue]], { tag: '商品の弁償' })
  // 見つけて直したズレ＝あとで「帳簿にあるのに棚にない」騒ぎになるはずだったもの
  addEffect(s, 'cycleCount', 0, fixed)
  if (fixed > 0) notify(s, `循環棚卸（ラック ${rack.code}）：${fixed}区画のズレを見つけて直しました`, 'info')
}
