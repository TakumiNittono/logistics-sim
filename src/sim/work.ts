/**
 * 作業（入荷検品・棚入れ・ピッキング梱包・棚卸・ラベル貼り）の割り当てと実行。
 * 作業は「手順（歩く・探す・取る・梱包する…）」の列に分け、手順が終わるたびに出来事（step）で次へ進む。
 * 物の数の増減は手順が終わった瞬間にだけ起きる（docs/03 §6）。
 */
import { config } from './config'
import { dayIndex, nextBusinessDay, secOfDay } from './calendar'
import { record } from './billing'
import { changeSatisfaction } from './customers'
import { post } from './ledger'
import { card, notify, once } from './notify'
import { schedule } from './queue'
import * as rng from './rng'
import type { GameState, Order, Slot, PickMethod, StageLot, Step, Task, Vec2, Worker } from './types'
import { MAIN_AISLE_Z, rowOf, route, skuCountInWarehouse, slotList, stagingCell, walkSeconds, orderById } from './warehouse'
import { afterTask, clockOut } from './staff'
import { finishStocktake } from './stocktake'
import { addEffect, cycleCountRack, has, masterSeconds, onMasterDone, scanOn, W } from './wms'
import { b2bPaperSec, checkShippedExpiry, inspectReturn, maybeReturn, mergeExp, returnInspectSec, shippable, takeExp } from './part2'
import { amrAvailable, amrWrongShelf, relocate } from './ai'
import { asnNo, carrierOf, fmtTracking, itfOf, janOf, locCode, orderNo } from './codes'
import { issueLabel, keepShipped, trail, tx, wmsOn } from './trace'
import { asrsRack, techWorks } from './tech'
import { pickupSec } from './flow'
import { allocByOffice, clerkAllocate, released } from './alloc'
import { afterShip, blockedAtPickup, checkDateReverse, onBackorder, unpack } from './office'
import { reservedSlots, allocWhy, CLERK_WAIT, clerkPlan, dateOf, fmtC, minutesLeft, needsPlan, outMinutes, probeTemp, ruleOf, sortByRule, tempOk, zoneName, zoneOk } from './cold'

/** 記録の送り元（ハンディか紙か）と送り先（WMS か紙の在庫表か） */
function dev(s: GameState, w: Worker) {
  return { from: w.scanner ? ('handy' as const) : ('paper' as const), to: wmsOn(s) ? ('wms' as const) : ('paper' as const) }
}

const O = config.operations

export type Mode = 'analog' | 'labels' | 'wms'

/** 探し方：端末が棚まで案内（wms）／棚番号で分かる（labels：ラベルか、WMS の紙のリスト）／探す（analog） */
export function modeOf(s: GameState, w: Worker): Mode {
  if (s.company.wms === 'active' && w.scanner) return 'wms'
  if (s.company.labelsDone || s.company.wms === 'active') return 'labels'
  return 'analog'
}

/** WMS がなかったら：ラベルがあれば棚番号、なければ探す（効果の比べる相手） */
function baseMode(s: GameState): Mode {
  return s.company.labelsDone ? 'labels' : 'analog'
}

export function searchSeconds(s: GameState, m: Mode): number {
  if (m === 'wms') return O.search.wms
  if (m === 'labels') return O.search.labels
  return Math.round(O.search.base + Math.min(O.search.max, skuCountInWarehouse(s) * O.search.perSku))
}

function dur(w: Worker, sec: number): number {
  return Math.max(1, Math.round(sec / (w.skill)))
}

// ───────────── 割り当て ─────────────

export function dispatchWork(s: GameState): void {
  if (s.phase !== 'running') return
  let orders: Order[] | null = null
  // 今は取れない注文（ほかの人が同じ商品を取りに行っている等）。全員がそこで止まらないよう、飛ばして次を取る
  const skip = new Set<string>()
  for (const w of s.staff) {
    if (w.state !== 'idle') continue
    // 待っている注文の一覧は 1 回だけ作る（人ごとに全部の注文をなめない）
    orders ??= waitingOrders(s)
    for (let tries = 0; tries < 8; tries++) {
      const job = findJob(s, w, orders.filter((o) => o.status === 'waiting' && !skip.has(o.id)), skip)
      if (!job || startTask(s, w, job)) break
      // 始められなかった仕事（注文・入荷の山・指示）は、この回は飛ばして次の仕事を探す。
      // 1 つの仕事で全員が止まらないように（注文だけでなく、棚入れ・棚卸・配置替えも同じ）
      for (const id of job.orderIds ?? []) skip.add(id)
      if (job.lotId) skip.add(job.lotId)
      skip.add(job.id)
      if (job.rackId) skip.add(`rack:${job.rackId}`)
    }
  }
  // 仕事が見つからなかった人：なぜ手が空いているかを出す（「待機中」だけだと、本当に何もないのか分からない）
  let why: string | null = null
  for (const w of s.staff) {
    if (w.state !== 'idle') continue
    why ??= idleWhy(s, orders ?? [])
    w.doing = why
  }
}

/** WMS が仕事を渡す順番（上から順に探して、最初に見つかった仕事を渡す）。Task.rule の番号 */
export const JOB_RULES = [
  { name: '冷凍・冷蔵の山', why: '外に置ける時間が短い（冷凍 45 分・冷蔵 90 分）ので最優先' },
  { name: '今日の集荷に乗せる注文', why: '集荷の時刻を過ぎると、今日出せない（締めが早い順 → 先に来た順）' },
  { name: '指示された優先の作業', why: '社長・事務所が「先にやって」と出した作業（WMS 導入時の棚卸など）' },
  { name: '入荷検品', why: '検品しないと在庫にならず、出荷にも使えない' },
  { name: '棚入れ', why: '入荷場が空かないと、次のトラックを降ろせない' },
  { name: '明日以降の注文', why: '手が空いたら先に進めておく' },
  { name: '棚卸・配置替え・ラベル貼り', why: '急がない仕事。定時の中で手が空いた時だけ' },
]

/** 手待ちの理由 */
function idleWhy(s: GameState, orders: Order[]): string {
  const waiting = orders.filter((o) => o.status === 'waiting').length
  const picking = s.tasks.filter((t) => t.type === 'pickpack' && t.status === 'active').length
  const notRel = allocByOffice(s) ? s.orders.filter((o) => o.status === 'waiting' && !o.rel).length : 0
  if (waiting === 0 && notRel > 0) return `手待ち：注文 ${notRel} 件が事務所の「引当」待ち（WMS → 受注一覧・引当で引当ボタンを押すと動ける）`
  if (waiting > 0 && picking >= s.tables.length + 1)
    return `手待ち：注文 ${waiting} 件あるが、梱包台 ${s.tables.length} 台が埋まっている（ピッキングは台数＋1 人まで）→ 梱包台を増やせば動ける`
  if (waiting > 0) return `手待ち：注文 ${waiting} 件あるが、今は取れない（ほかの人が同じ棚へ行っている）`
  if (s.staging.some((l) => l.state === 'checked' && l.hold)) return '手待ち：入荷場の山は事務所の確認待ち'
  if (s.staging.some((l) => l.state === 'checked')) return '手待ち：入荷場の山を入れる棚の空きがない'
  const bo = s.orders.filter((o) => o.status === 'backorder').length
  return `手待ち：今ある仕事は全部終わった（次の注文・入荷を待っている${bo ? `。欠品 ${bo} 件は在庫が入るまで出せない` : ''}）`
}

/** 今ある仕事（誰かが手をつけられるもの）があるか */
export function hasWork(s: GameState): boolean {
  const today = dayIndex(s.time)
  if (s.staging.some((l) => l.state === 'unchecked' || (l.state === 'checked' && !l.hold))) return true
  if (s.tasks.some((t) => t.status === 'open' && t.type !== 'cycle' && t.type !== 'relocate')) return true
  return s.orders.some((o) => o.status === 'waiting' && o.dueDay <= nextBusinessDay(today + 1) && released(s, o))
}

function freeTable(s: GameState) {
  return s.tables.find((t) => t.busyBy === null)
}

function ensureBoxes(s: GameState, need: number): boolean {
  if (s.company.boxes >= need) return true
  if (s.settings.autoReorderBoxes) {
    buyBoxes(s, 1)
    return s.company.boxes >= need
  }
  if (once(s, 'noBoxes', dayIndex(s.time))) notify(s, '梱包資材（段ボール）がありません。建設・設備から買ってください', 'bad')
  return false
}

export function buyBoxes(s: GameState, packs: number): void {
  const b = config.equipment.boxes
  post(s, `梱包資材 ${b.qty * packs}箱を購入`, [['expSupplies', b.price * packs, 0], ['cash', 0, b.price * packs]], { tag: '梱包資材の購入' })
  s.company.boxes += b.qty * packs
}

function waitingOrders(s: GameState): Order[] {
  clerkAllocate(s)
  const office = allocByOffice(s)
  return s.orders
    .filter((o) => o.status === 'waiting' && (!office || o.rel))
    .sort((a, b) => a.dueDay - b.dueDay || a.receivedT - b.receivedT)
}

function findJob(s: GameState, w: Worker, orders: Order[], skip: Set<string> = new Set()): Task | null {
  const today = dayIndex(s.time)
  const beforePickup = secOfDay(s.time) < pickupSec(s, today)
  const urgent = orders.filter((o) => o.dueDay <= today && beforePickup)

  // 0. 冷凍・冷蔵の山（外に置いておける時間が短い。荷受けしたらすぐ検品して庫内へ。ADR-0058）
  const cold = coldOn(s) ? s.staging.filter((l) => !l.ret && !skip.has(l.id) && s.skus[l.skuId]?.temp) : []
  if (cold.length > 0) {
    const u = cold.find((l) => l.state === 'unchecked')
    if (u) return { id: `t${s.idSeq++}`, type: 'inspect', status: 'open', assignee: null, createdT: s.time, lotId: u.id, priority: 0, rule: 0 }
    for (const lot of cold.filter((l) => l.state === 'checked' && !l.hold))
      if (readyToPut(s, lot) && canPutaway(s, lot, w)) return { id: `t${s.idSeq++}`, type: 'putaway', status: 'open', assignee: null, createdT: s.time, lotId: lot.id, priority: 0, rule: 0 }
  }
  // 1. 今日の集荷に乗せる注文
  if (urgent.length > 0) {
    const t = pickpackTask(s, w, urgent, orders)
    if (t) return ((t.rule = 1), t)
  }
  // 2. 指示された優先の作業（WMS 導入時の棚卸など）
  const pri = s.tasks.find((t) => t.status === 'open' && t.priority <= 1 && !skip.has(t.id))
  if (pri) return ((pri.rule = 2), pri)
  // 3. 入荷検品
  const unchecked = s.staging.find((l) => l.state === 'unchecked' && !skip.has(l.id))
  if (unchecked) return { id: `t${s.idSeq++}`, type: 'inspect', status: 'open', assignee: null, createdT: s.time, lotId: unchecked.id, priority: 3, rule: 3 }
  // 4. 棚入れ
  for (const lot of s.staging.filter((l) => l.state === 'checked' && !l.hold && !skip.has(l.id))) {
    if (!readyToPut(s, lot)) continue
    if (canPutaway(s, lot, w))
      return { id: `t${s.idSeq++}`, type: 'putaway', status: 'open', assignee: null, createdT: s.time, lotId: lot.id, priority: 4, rule: 4 }
    if (once(s, 'full', today)) {
      notify(s, '保管ラックがいっぱいで棚入れできません。ラックを増やしてください', 'bad')
      card(s, 'capacity')
    }
  }
  // 5. 明日以降の注文
  if (orders.length > 0) {
    const t = pickpackTask(s, w, orders, orders)
    if (t) return ((t.rule = 5), t)
  }
  // 6. 棚卸・ラベル貼り（循環棚卸・AI の配置替えは、定時の中で手が空いた時だけ）
  const late = secOfDay(s.time) >= config.staff.shift.end
  const rest = s.tasks.filter((t) => t.status === 'open' && !skip.has(t.id) && !(late && (t.type === 'cycle' || t.type === 'relocate'))).sort((a, b) => a.priority - b.priority)[0] ?? null
  if (rest) rest.rule = 6
  return rest
}

/**
 * 事務所が指示する設定（ADR-0059）：指示が出るまで棚入れを始めない。
 * 30 分（冷凍・冷蔵は 10 分）たっても指示がなければ、事務員が WMS の提案のまま指示を出す（全員が止まらないように）
 */
/** どれかの入荷に事務所の指示があるか */
function planOn(s: GameState): boolean {
  return s.settings.putawayPlan === 'office' || s.inbounds.some((ib) => ib.plan && ib.status !== 'done')
}

/** 冷凍冷蔵庫がある会社か（配置が変わった時だけ数え直す） */
const coldMemo = new WeakMap<object, boolean>()
function coldOn(s: GameState): boolean {
  let v = coldMemo.get(s.layout.rackSpots)
  if (v === undefined) coldMemo.set(s.layout.rackSpots, (v = s.layout.rackSpots.some((sp) => sp.zone)))
  return v
}

function readyToPut(s: GameState, lot: StageLot): boolean {
  if (!needsPlan(s, lot)) return true
  const wait = s.skus[lot.skuId]?.temp ? 10 * 60 : CLERK_WAIT
  if (s.time - (lot.checkedT ?? s.time) < wait) return false
  clerkPlan(s, lot)
  const ib = s.inbounds.find((x) => x.id === lot.inboundId)
  const plan = ib?.plan?.[lot.skuId]
  if (plan?.length) {
    tx(s, { kind: 'alloc', who: '事務員', from: 'pc', to: 'handy', ref: lot.inboundId, table: '入庫指示', before: '指示待ち', after: plan.map((id) => locCode(s, s.slots[id])).join('・'), text: `${asnNo(lot.inboundId)} ${s.skus[lot.skuId].name}：${Math.round(wait / 60)} 分たっても指示がないので、事務員が WMS の提案のまま入庫指示を出した（${plan.map((id) => locCode(s, s.slots[id])).join('・')}）` })
  }
  return !!plan?.length
}

/** 今のピッキング方式。まとめ取り・トータルは WMS の「順路・まとめ取り」がある時だけ */
export function pickMethod(s: GameState): PickMethod {
  if (!has(s, 'pickRoute')) return 'single'
  return s.settings.pickMethod ?? 'batch'
}
export const SORT_PER_UNIT = 4
export const BATCH_SLOT_SEC = 3

function pickpackTask(s: GameState, _w: Worker, first: Order[], all: Order[]): Task | null {
  if (s.tables.length === 0) return null
  // 梱包台の数より多くの人がピッキングしても、待つだけで意味がない（台数 ＋ 1 人まで）
  const picking = s.tasks.filter((t) => t.type === 'pickpack' && t.status === 'active').length
  if (picking >= s.tables.length + 1) return null
  const method = pickMethod(s)
  const batch = method === 'single' ? 1 : Math.max(2, s.settings.batchSize ?? O.batchPickWms)
  const chosen: Order[] = []
  for (const o of [...first, ...all]) {
    if (chosen.length >= batch) break
    if (!chosen.includes(o)) chosen.push(o)
  }
  if (!ensureBoxes(s, chosen.length)) return null
  return { id: `t${s.idSeq++}`, type: 'pickpack', status: 'open', assignee: null, createdT: s.time, orderIds: chosen.map((o) => o.id), priority: 2, method }
}

// ───────────── 作業の開始 ─────────────

function startTask(s: GameState, w: Worker, task: Task): boolean {
  // ハンディ端末：WMS 稼働中は、空いている端末があれば持っていく
  const scannersInUse = s.staff.filter((x) => x.scanner && x.state === 'busy').length
  w.scanner = s.company.wms === 'active' && scannersInUse < s.company.handhelds
  const steps = buildSteps(s, w, task)
  if (!steps) {
    // 配置替えの指示が古くなった（移す先が埋まった・移す物を取り出し中）→ 捨てて、次の仕事を探せるようにする
    if (task.type === 'relocate') s.tasks = s.tasks.filter((t) => t !== task)
    return false
  }
  task.status = 'active'
  task.assignee = w.id
  if (!s.tasks.includes(task)) s.tasks.push(task)
  w.taskId = task.id
  w.state = 'busy'
  runSteps(s, w, steps)
  return true
}

/** 手順を始める（作業以外の「帰る」「昼休み」でも使う） */
export function runSteps(s: GameState, w: Worker, steps: Step[]): void {
  w.steps = steps
  w.stepIndex = -1
  nextStep(s, w)
}

function nextStep(s: GameState, w: Worker): void {
  w.stepIndex++
  if (w.stepIndex >= w.steps.length) {
    finishSteps(s, w)
    return
  }
  const st = w.steps[w.stepIndex]
  w.doing = st.label
  if (st.kind === 'walk' && st.path) {
    w.move = { path: st.path, t0: s.time, t1: s.time + st.dur }
  } else {
    w.move = null
  }
  w.stepEndT = s.time + st.dur
  schedule(s, w.stepEndT, 'step', { w: w.id, i: w.stepIndex, task: w.taskId ?? '' })
}

export function onStep(s: GameState, data: Record<string, number | string>): void {
  const w = s.staff.find((x) => x.id === data.w)
  if (!w || w.stepIndex !== data.i || (w.taskId ?? '') !== data.task) return
  const st = w.steps[w.stepIndex]
  if (st.kind === 'walk' && st.path) {
    w.pos = { ...st.path[st.path.length - 1] }
    w.move = null
  }
  addWorkSec(s, st)
  const task = w.taskId ? s.tasks.find((t) => t.id === w.taskId) : undefined
  if (task && st.dur > 0) addCustSec(s, task, st.dur)
  if (task?.type === 'pickpack') addPickStat(s, task, st)
  applyEffect(s, w, st)
  nextStep(s, w)
}

function addPickStat(s: GameState, task: Task, st: Step): void {
  // 方式を比べるのは WMS が動いてから（紙の頃の「探す」が混ざると比べられない）
  if (s.company.wms !== 'active') return
  const m = task.method ?? 'single'
  s.pickStats ??= {}
  const x = (s.pickStats[m] ??= { orders: 0, walk: 0, search: 0, pick: 0, sort: 0, pack: 0 })
  if (st.kind === 'walk') x.walk += st.dur
  else if (st.kind === 'search') x.search += st.dur
  else if (st.kind === 'pick') x.pick += st.dur
  else if (st.kind === 'sort') x.sort += st.dur
  else if (st.kind === 'pack' || st.kind === 'wait') x.pack += st.dur
  else if (st.kind === 'drop') x.orders += task.orderIds?.length ?? 0
}

/** 荷主別の作業時間（荷主別の採算用）。いくつもの荷主の注文をまとめて取った時は、件数で割る */
function addCustSec(s: GameState, task: Task, sec: number): void {
  const m = (s.kpi.custSec ??= {})
  if (task.lotId) {
    const lot = s.staging.find((l) => l.id === task.lotId)
    if (lot) m[lot.customerId] = (m[lot.customerId] ?? 0) + sec
    return
  }
  if (task.orderIds?.length) {
    const per = sec / task.orderIds.length
    for (const id of task.orderIds) {
      const o = orderById(s, id)
      if (o) m[o.customerId] = (m[o.customerId] ?? 0) + per
    }
    return
  }
  if (task.customerId) m[task.customerId] = (m[task.customerId] ?? 0) + sec
}

function addWorkSec(s: GameState, st: Step): void {
  const k = s.kpi.workSec
  switch (st.kind) {
    case 'walk': k.walk += st.dur; break
    case 'search': k.search += st.dur; break
    case 'pick': k.pick += st.dur; break
    case 'pack': k.pack += st.dur; break
    case 'sort': k.pack += st.dur; break
    case 'inspect': k.inspect += st.dur; break
    case 'take': case 'put': k.putaway += st.dur; break
    case 'wait': s.kpi.waitSec = (s.kpi.waitSec ?? 0) + st.dur; break
    default: k.other += st.dur
  }
}

function finishSteps(s: GameState, w: Worker): void {
  const task = s.tasks.find((t) => t.id === w.taskId)
  if (task) {
    s.tasks = s.tasks.filter((t) => t !== task)
    if (task.type === 'stocktake' && !s.tasks.some((t) => t.type === 'stocktake')) finishStocktake(s)
    if (task.type === 'master') onMasterDone(s, task.customerId)
    if (task.type === 'labels' && !s.tasks.some((t) => t.type === 'labels')) {
      s.company.labelsDone = true
      notify(s, 'すべての棚に棚番号ラベルを貼りました。商品の場所が番号で分かるようになりました', 'good')
      card(s, 'labels')
    }
  }
  w.taskId = null
  w.steps = []
  w.stepIndex = 0
  w.move = null
  w.carrying = 0
  w.scanner = false
  w.amr = false
  if (!task) {
    // 作業以外の手順（帰宅・昼休み・営業に出る）の終わり
    if (w.state === 'away' && w.leaving) return clockOut(s, w)
    if (w.state === 'lunch') {
      if (secOfDay(s.time) >= config.staff.shift.lunchEnd) afterTask(s, w)
      else w.doing = '昼休み'
      return
    }
    if (w.state === 'sales') {
      w.doing = '営業に出かけている'
      return
    }
  }
  afterTask(s, w)
}

function walk(from: Vec2, to: Vec2, w: Worker, label: string): Step {
  const path = route(from, to)
  return { kind: 'walk', path, dur: dur(w, walkSeconds(path)), label }
}

// ───────────── 手順を組み立てる ─────────────

function buildSteps(s: GameState, w: Worker, task: Task): Step[] | null {
  const m = modeOf(s, w)
  switch (task.type) {
    case 'inspect': {
      const lot = s.staging.find((l) => l.id === task.lotId)!
      lot.state = 'checking'
      const cell = stagingCell(lot.cell)
      if (lot.ret) {
        const sec = returnInspectSec(s, w)
        return [
          walk(w.pos, cell, w, '入荷場へ（返品）'),
          { kind: 'inspect', dur: dur(w, lot.actual * sec), label: sec < 60 ? `返品の検品（端末で元の注文を照会・${s.skus[lot.skuId].name}）` : `返品の検品（紙の控えから元の注文を探す・${s.skus[lot.skuId].name}）`, skuId: lot.skuId },
        ]
      }
      const per = scanOn(s, w, 'inboundScan') ? O.inspectPerUnitScan : O.inspectPerUnit
      const sku = s.skus[lot.skuId]
      // 冷凍・冷蔵（ADR-0058）：品温を測る・期限が印字だけなら手で入力・壊れた箱を分ける
      let extra = 0
      const what: string[] = []
      if (sku.temp) {
        extra += config.temp.probeSec
        what.push('品温')
        if (lot.exp !== undefined && sku.expInCode === false) {
          extra += config.temp.typeExpSec
          what.push('期限を手入力')
        }
        if (lot.broken) {
          extra += 30
          what.push('破損を分ける')
        }
      }
      return [
        walk(w.pos, cell, w, sku.temp ? `入荷場へ（${zoneName(sku.temp)}品・最優先）` : '入荷場へ'),
        { kind: 'inspect', dur: dur(w, lot.actual * per + extra), label: `検品中（${sku.name} ${lot.cases}箱${what.length ? `・${what.join('・')}` : ''}）`, skuId: lot.skuId },
      ]
    }
    case 'putaway': {
      const lot = s.staging.find((l) => l.id === task.lotId)!
      const sku = s.skus[lot.skuId]
      if (sku.temp && warmCheck(s, w, lot, '棚入れを始める時')) return null
      const withCart = s.staff.filter((x) => x.state === 'busy' && s.tasks.find((t) => t.id === x.taskId)?.type === 'putaway').length
      const cap = withCart < s.company.carts ? O.carryCasesCart : O.carryCasesNoCart
      const want = Math.min(lot.actual, cap * sku.unitsPerCase)
      // 事務所の入庫指示があれば、その棚から（ADR-0059）。埋まっていたら、着いてから置き場を変える
      const ib = s.inbounds.find((x) => x.id === lot.inboundId)
      const plan = (ib?.plan?.[lot.skuId] ?? []).map((id) => s.slots[id]).filter(Boolean)
      const dests = plan.length ? planDests(s, lot, plan, want, m) : findPutawaySlots(s, lot, want, m)
      const room = dests.reduce((a, d) => a + d.room, 0)
      let cases = Math.min(lot.cases, cap)
      let qa = 0
      for (; cases > 0; cases--) {
        qa = cases === lot.cases ? lot.actual : Math.min(lot.actual, cases * sku.unitsPerCase)
        if (qa <= room) break
      }
      if (cases === 0) return null
      const qb = cases === lot.cases ? (lot.book ?? 0) : Math.min(lot.book ?? 0, cases * sku.unitsPerCase)
      lot.state = 'moving'
      const steps: Step[] = [
        walk(w.pos, stagingCell(lot.cell), w, '入荷場へ'),
        { kind: 'take', dur: dur(w, 10 * cases), label: `台車に積む（${cases}箱）`, cases, qty: qa, bookQty: qb },
      ]
      let pos = stagingCell(lot.cell)
      let leftA = qa
      let leftB = qb
      const used = dests.filter((_, i) => dests.slice(0, i).reduce((a, d) => a + d.room, 0) < qa)
      const rcv = dayIndex(lot.t ?? s.time)
      for (let i = 0; i < used.length; i++) {
        const d = used[i]
        const a = Math.min(leftA, d.room)
        const b = i === used.length - 1 ? leftB : Math.min(leftB, a)
        leftA -= a
        leftB -= b
        s.slots[d.slot.id].incoming += a
        s.slots[d.slot.id].skuId = sku.id
        if (d.planned) {
          // 指示された棚へ行ってみたら埋まっていた → その場で WMS に空き棚を聞いて、置き場を変える
          const ps = s.slots[d.planned]
          steps.push(walk(pos, ps.access, w, `棚へ運ぶ（指示：${ps.id}）`))
          steps.push({ kind: 'search', dur: dur(w, 25), label: `指示の棚 ${ps.id} が埋まっている → 置き場変更（WMS で空き棚を検索）` })
          pos = ps.access
        }
        const zone = d.slot.zone
        const cold = zone === 'frozen' ? config.temp.frozenWork : 1
        steps.push(walk(pos, d.slot.access, w, `棚へ運ぶ（${d.slot.id}${zone ? `・${zoneName(zone)}庫` : ''}${plan.length && !d.planned ? '・事務所の指示' : ''}）`))
        steps.push({
          kind: 'put', dur: dur(w, O.putawayPerCase * Math.max(1, Math.ceil(a / sku.unitsPerCase)) * cold),
          label: `棚に入れる（${d.slot.id}${zone === 'frozen' ? '・−22℃ の冷凍庫で防寒着' : zone ? '・冷蔵庫' : ''}）`,
          slotId: d.slot.id, qty: a, bookQty: b, skuId: sku.id, exp: lot.exp, rcv, ...(d.planned ? { planned: d.planned } : {}), ...(lot.t !== undefined && sku.temp ? { lotT: lot.t } : {}),
        })
        pos = d.slot.access
      }
      return steps
    }
    case 'pickpack':
      return buildPickpack(s, w, task, m)
    case 'master':
      return [
        walk(w.pos, s.layout.office, w, '事務所へ（WMS のマスタ登録）'),
        { kind: 'master', dur: dur(w, masterSeconds(s, task.customerId)), label: task.customerId ? 'WMS に新しい荷主の商品マスタを登録中' : 'WMS に商品マスタ・棚マスタを登録中' },
      ]
    case 'relocate': {
      const a = s.slots[task.fromSlotId!]
      const b = s.slots[task.toSlotId!]
      if (!a || !b || b.skuId !== null || b.actual > 0 || a.outgoing > 0 || a.incoming > 0) return null
      return [
        walk(w.pos, a.access, w, `AI の配置替え（${a.id} → ${b.id}）`),
        { kind: 'search', dur: dur(w, 20), label: `移す物を確かめる（${a.id}）` },
        walk(a.access, b.access, w, `運ぶ（→ ${b.id}）`),
        { kind: 'relocate', dur: dur(w, 30), label: `棚に入れる（${b.id}）`, slotId: a.id },
      ]
    }
    case 'cycle': {
      const rack = s.racks.find((r) => r.id === task.rackId)
      if (!rack) return null
      const access = s.slots[rack.slotIds[1]].access
      return [walk(w.pos, access, w, `循環棚卸へ（${rack.code}）`), { kind: 'count', dur: dur(w, rack.slotIds.length * O.stocktakePerSlot * (w.scanner ? 0.5 : 1)), label: `循環棚卸（ラック ${rack.code}）` }]
    }
    case 'stocktake':
    case 'labels': {
      const rack = s.racks.find((r) => r.id === task.rackId)!
      const access = s.slots[rack.slotIds[1]].access
      const n = rack.slotIds.length
      return task.type === 'stocktake'
        ? [walk(w.pos, access, w, `棚卸へ（${rack.code}）`), { kind: 'count', dur: dur(w, n * O.stocktakePerSlot), label: `棚卸中（ラック ${rack.code}）` }]
        : [walk(w.pos, access, w, `ラベル貼りへ（${rack.code}）`), { kind: 'label', dur: dur(w, n * config.equipment.labels.secondsPerSlot), label: `棚番号ラベル貼り（${rack.code}）` }]
    }
  }
}

/** 棚入れできる場所があるか。同じ時刻の中では結果を使い回す（棚がいっぱいの時、人ごと・出来事ごとに全部の区画をなめない） */
const putMemo = new WeakMap<GameState, { t: number; ok: Map<string, boolean>; bySku: Map<string, Slot[]>; empty: Slot[] }>()
function canPutaway(s: GameState, lot: StageLot, w: Worker): boolean {
  let m = putMemo.get(s)
  if (!m || m.t !== s.time) {
    // 商品ごとの区画と、空の区画を 1 回だけ調べておく（入荷の山ごとに全部の区画をなめない）
    putMemo.set(s, (m = { t: s.time, ok: new Map(), bySku: new Map(), empty: [] }))
    for (const x of slotList(s)) {
      if (x.hold) continue
      if (x.skuId !== null) (m.bySku.get(x.skuId) ?? m.bySku.set(x.skuId, []).get(x.skuId)!).push(x)
      else if (x.actual === 0 && x.incoming === 0 && x.book === 0) m.empty.push(x)
    }
  }
  const key = `${lot.skuId}|${lot.exp ?? ''}|${Math.min(lot.actual, s.skus[lot.skuId].unitsPerCase)}`
  let ok = m.ok.get(key)
  if (ok === undefined) {
    // 棚入れの手順は「箱ごと」に運ぶので、少なくとも 1 箱（山が 1 箱より小さければ山ごと）入る場所が要る。
    // 1 個分の空きで「入る」と答えると、始めようとして失敗し、その間ほかの仕事も止まっていた
    const need = Math.min(lot.actual, s.skus[lot.skuId].unitsPerCase)
    ok = findPutawaySlots(s, lot, need, modeOf(s, w), m).reduce((a, d) => a + d.room, 0) >= need
    m.ok.set(key, ok)
  }
  return ok
}

type Dest = { slot: Slot; room: number; /** 指示された棚が埋まっていて、代わりに入れる時の元の棚 */ planned?: string }

/** 指示された棚の順に入れる。入らない分は、指示の棚に行ってから WMS の空き棚へ（置き場変更） */
function planDests(s: GameState, lot: StageLot, plan: Slot[], qty: number, m: Mode): Dest[] {
  const sku = s.skus[lot.skuId]
  const out: Dest[] = []
  let left = qty
  let full: string | undefined
  for (const sl of plan) {
    if (left <= 0) break
    const ok = !sl.hold && zoneOk(sku, sl) && (sl.skuId === null || sl.skuId === sku.id)
    const room = ok ? sku.unitsPerSlot - sl.actual - sl.incoming : 0
    if (room <= 0) {
      full ??= sl.id
      continue
    }
    out.push({ slot: sl, room })
    left -= room
  }
  if (left > 0) {
    const taken = new Set(out.map((d) => d.slot.id))
    const more = findPutawaySlots(s, lot, left, m).filter((d) => !taken.has(d.slot.id))
    more.forEach((d, i) => out.push(i === 0 && full ? { ...d, planned: full } : d))
  }
  return out
}

/** 棚入れ先。同じ商品の区画に空きがあればそこ、なければ空いている区画（帳簿上も空のもの） */
export function findPutawaySlots(s: GameState, lot: StageLot, qty: number, _m: Mode, pre?: { bySku: Map<string, Slot[]>; empty: Slot[] }): Dest[] {
  const sku = s.skus[lot.skuId]
  // 在庫差異の承認待ちの区画（ロック中）には入れない
  const out: Dest[] = []
  let left = qty
  // 期限管理があれば、期限の違う物は同じ区画に混ぜない（混ぜるとどれが古いか分からなくなる）
  const sep = has(s, 'lot') && lot.exp !== undefined
  // 期限管理では、1 つの区画に入れてよいのは「奥の古い層」と「手前の新しい層」の 2 ロットまで（どちらの期限も記録できる）。
  // 1 ロット 1 区画にすると、棚が半分空のまま埋まってしまう
  const fits = (x: Slot) => {
    if (!sep || x.exp === lot.exp || (x.actual === 0 && x.incoming === 0)) return true
    if (x.incoming > 0) return false
    // 入れた後の期限が 2 種類までなら、奥と手前の 2 層で正しく記録できる（返品のように古い物でもよい）
    return new Set([x.exp, x.exp2, lot.exp].filter((e) => e != null)).size <= 2
  }
  // 温度帯が同じ区画だけ（冷凍品は冷凍庫・常温品は常温の棚。ADR-0058）
  const same = (pre ? (pre.bySku.get(sku.id) ?? []) : slotList(s)).filter((x) => !x.hold && x.skuId === sku.id && x.actual + x.incoming < sku.unitsPerSlot && fits(x) && zoneOk(sku, x))
  for (const x of same) {
    if (left <= 0) break
    const room = sku.unitsPerSlot - x.actual - x.incoming
    out.push({ slot: x, room })
    left -= room
  }
  if (left > 0) {
    // 事務所がほかの入荷に指示した空き棚は使わない（予約。指示がなければ前と同じ）
    const res = planOn(s) ? reservedSlots(s) : null
    const mine = `${lot.inboundId}|${lot.skuId}`
    const empty = (pre ? pre.empty : slotList(s)).filter((x) => !x.hold && x.skuId === null && x.actual === 0 && x.incoming === 0 && x.book === 0 && zoneOk(sku, x) && (!res || !res.has(x.id) || res.get(x.id) === mine))
    if (has(s, 'slotting') || has(s, 'aiSlotting')) {
      // 売れ筋ほど梱包台に近い・取りやすい段へ（ロケーション最適化の指示）
      const tx = s.tables[0]?.pos.x ?? 15
      empty.sort((a, b) => far(a, tx) + a.level * 1.5 - (far(b, tx) + b.level * 1.5))
      if (sku.weight < 0.2) empty.reverse()
    } else {
      empty.sort((a, b) => rowOf(a.access.z) - rowOf(b.access.z) || a.access.x - b.access.x || a.level - b.level || a.bay - b.bay)
    }
    for (const x of empty) {
      if (left <= 0) break
      out.push({ slot: x, room: sku.unitsPerSlot })
      left -= sku.unitsPerSlot
    }
  }
  return out
}

/** 梱包台からの遠さ（横の距離 ＋ 奥の列の分） */
const far = (x: Slot, tx: number) => Math.abs(x.access.x - tx) + rowOf(x.access.z) * 6

function buildPickpack(s: GameState, w: Worker, task: Task, m: Mode): Step[] | null {
  const orders = task.orderIds!.map((id) => orderById(s, id)!)
  type Visit = { slot: Slot; qty: number; order: Order; skuId: string }
  const visits: Visit[] = []
  const reserved: Record<string, number> = {}
  const ok: Order[] = []
  const fefo = has(s, 'lot')
  // 商品ごとの区画の索引（帳簿で探す／実物で探す）。注文の行ごとに全部の区画をなめない
  const byBook = new Map<string, Slot[]>()
  const byReal = new Map<string, Slot[]>()
  const want = new Set(orders.flatMap((o) => o.lines.map((l) => l.skuId)))
  for (const x of slotList(s)) {
    if (!(x.bookSkuId && want.has(x.bookSkuId)) && !(x.skuId && want.has(x.skuId))) continue
    if (x.bookSkuId) (byBook.get(x.bookSkuId) ?? byBook.set(x.bookSkuId, []).get(x.bookSkuId)!).push(x)
    if (x.skuId) (byReal.get(x.skuId) ?? byReal.set(x.skuId, []).get(x.skuId)!).push(x)
  }
  for (const o of orders) {
    const plan: Visit[] = []
    let feasible = true
    for (const line of o.lines) {
      let left = line.qty
      // 場所が分かっている（ラベル・WMS）なら帳簿で、分からないなら探して見つかる実物で
      const cands = ((m === 'analog' ? byReal : byBook).get(line.skuId) ?? []).filter((x) =>
        !x.hold &&
        (m === 'analog'
          ? x.skuId === line.skuId && x.actual - x.outgoing - (reserved[x.id] ?? 0) > 0
          : x.bookSkuId === line.skuId && x.book - x.outgoing - (reserved[x.id] ?? 0) > 0) &&
        (!fefo || shippable(s, x, o)),
      )
      // 期限管理：荷主のルールで並べる（FEFO＝期限の近い物から・FIFO＝先に入荷した物から。ADR-0058）
      if (fefo) sortByRule(cands, ruleOf(s, o.customerId))
      for (const x of cands) {
        if (left <= 0) break
        const have = (m === 'analog' ? x.actual : x.book) - x.outgoing - (reserved[x.id] ?? 0)
        const q = Math.min(have, left)
        plan.push({ slot: x, qty: q, order: o, skuId: line.skuId })
        left -= q
      }
      if (left > 0) feasible = false
    }
    if (!feasible) {
      const real = (l: { skuId: string }) => (byReal.get(l.skuId) ?? []).filter((x) => !x.hold && x.skuId === l.skuId && (!fefo || shippable(s, x, o)))
      const physical = o.lines.every((l) => real(l).reduce((a, x) => a + x.actual, 0) >= l.qty)
      if (!physical) {
        backorder(s, o, '在庫が足りないため')
        continue
      }
      // 帳簿では足りないのに、棚には（ほかの人の取り出し予定を引いても）ある＝帳簿の付け忘れ・数え間違い。
      // 現場で棚を数えて帳簿を実物に合わせ、出荷する（放っておくと、この注文で全員が止まってしまう）
      const free = (x: Slot) => x.actual - x.outgoing - (reserved[x.id] ?? 0)
      if (m !== 'analog' && o.lines.every((l) => real(l).reduce((a, x) => a + Math.max(0, free(x)), 0) >= l.qty)) {
        for (const l of o.lines)
          for (const x of real(l)) {
            if (x.bookSkuId === l.skuId && x.book === x.actual) continue
            const before = x.bookSkuId === l.skuId ? x.book : 0
            x.bookSkuId = l.skuId
            x.book = x.actual
            byBook.get(l.skuId)?.includes(x) || (byBook.get(l.skuId) ?? byBook.set(l.skuId, []).get(l.skuId)!).push(x)
            tx(s, {
              kind: 'count', who: w.name, from: 'paper', to: wmsOn(s) ? 'wms' : 'paper', ref: o.id, table: `在庫（${locCode(s, x)}）`, before: `${before}個`, after: `${x.book}個`,
              text: `${locCode(s, x)}：帳簿では ${before} 個なのに棚には ${x.actual} 個 → 数え直して帳簿を直した`,
              truth: '前に棚入れ・ピッキングで帳簿の付け忘れがあった',
            })
          }
        s.kpi.bookFixed = (s.kpi.bookFixed ?? 0) + 1
        if (once(s, 'bookFix', dayIndex(s.time)))
          notify(s, `📋 帳簿では「足りない」のに、棚には商品がありました（帳簿の付け忘れ）。数え直して帳簿を直し、出荷します。棚卸・バーコードで防げます`, 'warn')
        // 直した帳簿で、もう一度この注文の取り方を決める
        const again: Visit[] = []
        let ok2 = true
        for (const line of o.lines) {
          let left = line.qty
          const cands = (byBook.get(line.skuId) ?? []).filter((x) => !x.hold && x.bookSkuId === line.skuId && x.book - x.outgoing - (reserved[x.id] ?? 0) > 0 && (!fefo || shippable(s, x, o)))
          if (fefo) sortByRule(cands, ruleOf(s, o.customerId))
          for (const x of cands) {
            if (left <= 0) break
            const q = Math.min(x.book - x.outgoing - (reserved[x.id] ?? 0), left)
            again.push({ slot: x, qty: q, order: o, skuId: line.skuId })
            left -= q
          }
          if (left > 0) ok2 = false
        }
        if (ok2) {
          for (const v of again) reserved[v.slot.id] = (reserved[v.slot.id] ?? 0) + v.qty
          visits.push(...again)
          ok.push(o)
        }
      }
      // それ以外（実物はあるが、ほかの人が取りに行く予定の分）→ 今回は見送るだけ
      continue
    }
    for (const v of plan) reserved[v.slot.id] = (reserved[v.slot.id] ?? 0) + v.qty
    visits.push(...plan)
    ok.push(o)
  }
  if (ok.length === 0) return null
  task.orderIds = ok.map((o) => o.id)
  for (const o of ok) o.status = 'picking'
  for (const o of ok) {
    const where = visits.filter((v) => v.order === o).map((v) => `${locCode(s, v.slot)}×${v.qty}`).join('・')
    // なぜその棚か（期限のある商品で、ほかにも棚がある時だけ）
    const why = fefo ? o.lines.map((l) => allocWhy(s, o, l.skuId, visits.filter((v) => v.order === o && v.skuId === l.skuId).map((v) => v.slot), byBook.get(l.skuId) ?? [])).filter(Boolean).join(' ／ ') : ''
    tx(s, {
      kind: 'alloc', who: wmsOn(s) ? 'WMS' : '事務所', from: wmsOn(s) ? 'wms' : 'paper', to: w.scanner ? 'handy' : 'paper', ref: o.id,
      table: '受注（状態）', before: '受注', after: '引当済・ピッキング中',
      text: `${orderNo(o.id)} を引当（${where}）→ ${w.scanner ? `${w.name}さんのハンディへ指示` : `${w.name}さんに紙のピッキングリスト`}${ok.length > 1 ? `（${ok.length}件まとめ取り）` : ''}${why ? `。${why}` : ''}`,
    })
    trail(o, s.time, 'alloc', w.name, `引当：${where}${ok.length > 1 ? `（${ok.length}件まとめ取り）` : ''}${why ? `。${why}` : ''}`)
  }
  for (const v of visits) v.slot.outgoing += v.qty
  const tableIn = { x: s.tables[0].pos.x, z: MAIN_AISLE_Z }
  if (has(s, 'pickRoute')) {
    // 効果：注文ごとに1回ずつ往復した場合と比べて、歩く時間がどれだけ減ったか
    let single = 0
    for (const o of ok) {
      let p = w.pos
      for (const v of visits.filter((x) => x.order === o)) {
        single += walkSeconds(route(p, v.slot.access))
        p = v.slot.access
      }
      single += walkSeconds(route(p, tableIn))
    }
    visits.sort((a, b) => rowOf(a.slot.access.z) - rowOf(b.slot.access.z) || a.slot.access.x - b.slot.access.x || a.slot.access.z - b.slot.access.z || (a.slot.id < b.slot.id ? -1 : a.slot.id > b.slot.id ? 1 : 0))
    let batched = 0
    let p = w.pos
    for (const v of visits) {
      batched += walkSeconds(route(p, v.slot.access))
      p = v.slot.access
    }
    batched += walkSeconds(route(p, tableIn))
    addEffect(s, 'pickRoute', single - batched)
  }
  if (has(s, 'slotting') || has(s, 'aiSlotting')) {
    // 効果：商品のある棚の平均より梱包台に近ければ、その分の往復が減った（見込み）。AI 配置があれば AI の効果に数える
    const stocked = slotList(s).filter((x) => x.actual > 0)
    const avg = stocked.reduce((a, x) => a + far(x, tableIn.x), 0) / Math.max(1, stocked.length)
    let saved = 0
    for (const v of visits) saved += Math.max(0, avg - far(v.slot, tableIn.x))
    addEffect(s, has(s, 'aiSlotting') ? 'aiSlotting' : 'slotting', (saved * 2) / O.walkSpeed)
  }
  // ロボット：取った物を運んでくれるので、人の歩きが減る。棚の場所の帳簿が違うと、違う棚へ行って待たされる
  const robot = amrAvailable(s)
  if (robot) w.amr = true
  const cut = robot ? 1 - config.ai.amr.walkCut : 1
  const steps: Step[] = []
  let pos = w.pos
  const search = searchSeconds(s, m)
  if (s.company.wms === 'active') addEffect(s, 'core', (searchSeconds(s, baseMode(s)) - search) * visits.length)
  const method = task.method ?? 'single'
  let prevSlot: string | null = null
  for (const v of visits) {
    // トータルピッキング：同じ棚の 2 件目からは、歩かず・探さず、数を足して取るだけ
    if (method === 'total' && prevSlot === v.slot.id) {
      steps.push({ kind: 'pick', dur: dur(w, O.pickPerUnit * v.qty), label: `同じ棚でまとめて取る（${s.skus[v.skuId].name} ×${v.qty}・合計に足す）`, slotId: v.slot.id, qty: v.qty, orderId: v.order.id, skuId: v.skuId })
      continue
    }
    prevSlot = v.slot.id
    if (asrsRack(s, v.slot.rackId)) {
      // 自動倉庫：棚が人の前（出口）まで来る。歩く・探すがほぼいらない
      steps.push({ kind: 'search', dur: dur(w, 25), label: `自動倉庫が ${locCode(s, v.slot)} の箱を出口まで運んでくる` })
      steps.push({ kind: 'pick', dur: dur(w, O.pickPerLine + O.pickPerUnit * v.qty), label: `自動倉庫の出口で取る（${s.skus[v.skuId].name} ×${v.qty}）`, slotId: v.slot.id, qty: v.qty, orderId: v.order.id, skuId: v.skuId })
      continue
    }
    const wk = walk(pos, v.slot.access, w, robot ? `ピッキングへ（${v.slot.id}・ロボットと一緒）` : `ピッキングへ（${v.slot.id}）`)
    if (robot) {
      const d = Math.max(1, Math.round(wk.dur * cut))
      addEffect(s, 'amr', wk.dur - d)
      wk.dur = d
    }
    steps.push(wk)
    if (robot && amrWrongShelf(s)) {
      s.kpi.aiMiss = (s.kpi.aiMiss ?? 0) + 1
      steps.push({ kind: 'search', dur: config.ai.amr.wrongShelfSec, label: 'ロボットが違う棚へ行った（帳簿の場所が違う）' })
    }
    steps.push({ kind: 'search', dur: dur(w, search), label: m === 'analog' ? `商品を探している（${s.skus[v.skuId].name}）` : `棚番号で確認（${v.slot.id}）` })
    const pickSec = (v.order.b2b ? O.pickPerLine + config.part2.b2b.pickPerCase * Math.ceil(v.qty / s.skus[v.skuId].unitsPerCase) : O.pickPerLine + O.pickPerUnit * v.qty) + (method === 'batch' && ok.length > 1 ? BATCH_SLOT_SEC : 0)
    const fz = v.slot.zone === 'frozen'
    steps.push({ kind: 'pick', dur: dur(w, fz ? Math.round(pickSec * config.temp.frozenWork) : pickSec), label: `${v.order.b2b ? `ケースで取る（${s.skus[v.skuId].name} ×${v.qty}` : `ピッキング（${s.skus[v.skuId].name} ×${v.qty}`}${v.slot.zone ? `・${zoneName(v.slot.zone)}庫${fz ? '・防寒着' : ''}` : ''}）`, slotId: v.slot.id, qty: v.qty, orderId: v.order.id, skuId: v.skuId })
    pos = v.slot.access
  }
  // 梱包台は、着いた時に空いているものを使う（空いていなければ待つ）
  const toTable = walk(pos, tableIn, w, robot ? '梱包台へ（荷物はロボットが運ぶ）' : '梱包台へ')
  if (robot) {
    const d = Math.max(1, Math.round(toTable.dur * cut))
    addEffect(s, 'amr', toTable.dur - d)
    toTable.dur = d
  }
  steps.push(toTable)
  steps.push({ kind: 'claim', dur: 1, label: '空いている梱包台を探す' })
  return steps
}

function tableFront(t: { pos: Vec2 }): Vec2 {
  return { x: t.pos.x, z: t.pos.z - 0.8 }
}

/** 梱包台を確保して、梱包 → 出荷場までの手順を足す。空いていなければ少し待ってもう一度 */
function claimTable(s: GameState, w: Worker): void {
  const task = s.tasks.find((t) => t.id === w.taskId)
  if (!task) return
  const table = freeTable(s)
  if (!table) {
    w.steps.splice(w.stepIndex + 1, 0, { kind: 'wait', dur: 30, label: '梱包台が空くのを待っている' }, { kind: 'claim', dur: 1, label: '空いている梱包台を探す' })
    return
  }
  table.busyBy = w.id
  task.tableId = table.id
  const front = tableFront(table)
  const steps: Step[] = [walk(w.pos, front, w, '梱包台へ')]
  // トータルピッキング：合計で取ってきた物を、梱包台で注文ごとに分ける（種まき）
  if (task.method === 'total' && (task.orderIds?.length ?? 0) > 1) {
    const units = (task.orderIds ?? []).reduce((a, id) => a + (orderById(s, id)?.lines.reduce((b, l) => b + l.qty, 0) ?? 0), 0)
    steps.push({ kind: 'sort', dur: dur(w, units * SORT_PER_UNIT), label: `種まき：取ってきた ${units} 個を ${task.orderIds!.length} 件の注文ごとに仕分け` })
  }
  for (const id of task.orderIds ?? []) {
    const o = orderById(s, id)
    if (!o || o.status !== 'picking') continue
    const units = o.lines.reduce((a, l) => a + l.qty, 0)
    const scan = scanOn(s, w, 'shipScan')
    const check = scan ? O.shipCheck.scan : O.shipCheck.visual
    if (scan) addEffect(s, 'shipScan', O.shipCheck.visual - O.shipCheck.scan)
    const label = has(s, 'shipLabel') ? -W.shipLabelSec : 0
    if (label) addEffect(s, 'shipLabel', W.shipLabelSec)
    // 法人：ケースのまま。そのかわり納品書・出荷案内がいる
    let pack = o.b2b ? O.packPerOrder + 20 * Math.ceil(units / 12) : O.packPerOrder + O.packPerUnit * units
    if (has(s, 'autoPack')) {
      const cut = Math.round(pack * config.ai.autoPack.packCut)
      addEffect(s, 'autoPack', cut)
      pack -= cut
    }
    const paper = o.b2b ? b2bPaperSec(s) : 0
    steps.push({
      kind: 'pack', dur: dur(w, pack + check + label + paper),
      label: `${has(s, 'autoPack') ? '自動梱包機で梱包' : '梱包'}${coolOf(s, o)}（${scan ? 'バーコードで検品' : '目で検品'}${o.b2b ? (paper < 300 ? '・納品書は自動' : '・納品書を手で作成') : label ? '・送り状は自動印刷' : '・送り状を手書き'}）`,
      orderId: o.id,
    })
  }
  if (techWorks(s, 'conveyor')) {
    steps.push({ kind: 'drop', dur: dur(w, 6 * Math.max(1, steps.length - 1)), label: 'コンベアに乗せる（出荷場まで流れていく）' })
  } else {
    steps.push(walk(front, s.layout.outbound, w, s.tech?.conveyor ? '出荷場へ（今日はコンベアの点検日）' : '出荷場へ'))
    steps.push({ kind: 'drop', dur: dur(w, 8 * Math.max(1, steps.length - 2)), label: '出荷場に置く' })
  }
  w.steps.splice(w.stepIndex + 1, 0, ...steps)
}

/** 冷凍・冷蔵の商品が入った注文は、保冷箱に入れてクール便 */
function coolOf(s: GameState, o: Order): string {
  const z = o.lines.map((l) => s.skus[l.skuId]?.temp)
  return z.includes('frozen') ? '・保冷箱でクール便（冷凍）' : z.includes('chilled') ? '・保冷箱でクール便（冷蔵）' : ''
}

function backorder(s: GameState, o: Order, why: string): void {
  // 足りない商品が入荷場（検品待ち・棚入れ待ち）や着いたトラックにあるなら、倉庫の作業が追いついていないせい
  const arrived = (skuId: string) =>
    s.staging.some((l) => l.skuId === skuId && l.actual > 0) || slotList(s).some((x) => x.hold && x.skuId === skuId && x.actual > 0) || s.inbounds.some((i) => (i.status === 'arrived' || i.status === 'unloaded') && i.lines.some((l) => l.skuId === skuId))
  if (o.lines.some((l) => arrived(l.skuId))) o.boWh = true
  if (o.status !== 'backorder') {
    onBackorder(s, o)
    // 同じ注文は 1 回だけ数える（毎朝「出せるか」を試し直すため、何度もここに来る）
    if (!o.bo) s.kpi.backorders++
    o.bo = true
    const c = s.customers.find((x) => x.id === o.customerId)!
    if (once(s, `bo:${c.id}`, dayIndex(s.time))) notify(s, `${c.name} の注文が欠品で出せません（${why}）。入荷を待ちます`, 'warn')
  }
  o.status = 'backorder'
}

/** 毎朝：欠品の注文のうち、今なら出せるものを戻す */
export function retryBackorders(s: GameState): void {
  const have: Record<string, number> = {}
  for (const sl of slotList(s)) if (sl.skuId) have[sl.skuId] = (have[sl.skuId] ?? 0) + sl.actual - sl.outgoing
  for (const o of s.orders) {
    if (o.status !== 'backorder') continue
    if (o.lines.every((l) => (have[l.skuId] ?? 0) >= l.qty)) {
      o.status = 'waiting'
      for (const l of o.lines) have[l.skuId] -= l.qty
    }
  }
}

/** 入荷で在庫が増えたら、欠品の注文をもう一度出せるようにする */
export function releaseBackorders(s: GameState, skuId: string): void {
  for (const o of s.orders) if (o.status === 'backorder' && o.lines.some((l) => l.skuId === skuId)) o.status = 'waiting'
}

function errorRate(s: GameState, w: Worker, kind: 'count' | 'pick' | 'forget', withoutWms = false): number {
  return baseErrorRate(s, w, kind, withoutWms)
}

function baseErrorRate(s: GameState, w: Worker, kind: 'count' | 'pick' | 'forget', withoutWms = false): number {
  const e = config.errors
  const core = s.company.wms === 'active' && !withoutWms
  if (kind === 'count') return !withoutWms && scanOn(s, w, 'inboundScan') ? e.countPerCase.wms : e.countPerCase.analog
  if (kind === 'forget') return core ? (w.scanner ? 0 : W.coreForget) : e.forgetRecord[baseMode(s)]
  if (!withoutWms && scanOn(s, w, 'pickScan')) return e.pickPerLine.wms
  if (core || s.company.labelsDone) return e.pickPerLine.labels
  return e.pickPerLine.analog + e.pickPerLine.perSku * skuCountInWarehouse(s)
}

/** 在庫表に書き忘れたか（WMS があれば、なかった場合との差を「防いだ見込み」に足す） */
function forgot(s: GameState, w: Worker): boolean {
  const p = errorRate(s, w, 'forget')
  if (s.company.wms === 'active') addEffect(s, 'core', 0, errorRate(s, w, 'forget', true) - p)
  return rng.chance(s, p)
}

// ───────────── 手順の効果 ─────────────

function applyEffect(s: GameState, w: Worker, st: Step): void {
  const task = s.tasks.find((t) => t.id === w.taskId)
  switch (st.kind) {
    case 'inspect': {
      const lot = s.staging.find((l) => l.id === task?.lotId)
      if (!lot) return
      if (lot.ret) return inspectReturn(s, w, lot)
      const sku = s.skus[lot.skuId]
      if (sku.temp) coldInspect(s, w, lot)
      if (!s.staging.includes(lot)) return
      if (scanOn(s, w, 'inboundScan')) addEffect(s, 'inboundScan', lot.actual * (O.inspectPerUnit - O.inspectPerUnitScan), lot.cases * (config.errors.countPerCase.analog - config.errors.countPerCase.wms))
      let counted = lot.actual
      for (let i = 0; i < lot.cases; i++) if (rng.chance(s, errorRate(s, w, 'count'))) counted += rng.chance(s, 0.5) ? 1 : -1
      counted = Math.max(0, counted)
      lot.book = counted
      lot.state = 'checked'
      if (sku.temp || s.settings.putawayPlan === 'office') lot.checkedT = s.time
      s.kpi.unitsInspected += lot.actual
      {
        const scan = scanOn(s, w, 'inboundScan')
        const was = s.inbounds.find((x) => x.id === lot.inboundId)?.lines.find((l) => l.skuId === lot.skuId)?.inspected ?? 0
        tx(s, {
          kind: 'inspect', who: w.name, ...dev(s, w), ref: lot.inboundId, ok: true,
          code: scan ? itfOf(sku.id) : undefined, codeKind: scan ? 'itf14' : undefined,
          table: '入荷予定（検品数）', before: `${was}個`, after: `${was + counted}個`,
          text: scan ? `${asnNo(lot.inboundId)}：ケースのバーコードを読んで検品 ${sku.name} ${lot.cases}箱 → ${counted}個` : `${asnNo(lot.inboundId)}：目で数えて伝票に記入 ${sku.name} ${lot.cases}箱 → ${counted}個`,
          truth: counted !== lot.actual ? `数え間違い：実物は ${lot.actual}個（${counted - lot.actual > 0 ? '+' : ''}${counted - lot.actual}）` : undefined,
        })
      }
      const c = s.customers.find((x) => x.id === lot.customerId)!
      record(s, c.id, 'inbound', counted, counted * c.prices.inboundPerUnit)
      const ib = s.inbounds.find((x) => x.id === lot.inboundId)
      const line = ib?.lines.find((l) => l.skuId === lot.skuId)
      if (line) line.inspected = (line.inspected ?? 0) + counted
      checkDateReverse(s, lot)
      if (line && line.actual < line.declared && counted === lot.actual && once(s, `short:${ib!.id}:${lot.skuId}`, 0))
        notify(s, `検品で数量不足を発見：${sku.name}（伝票 ${line.declared}個 → 実際 ${line.actual}個）。顧客に報告しました`, 'info')
      card(s, 'firstInbound')
      return
    }
    case 'take': {
      const lot = s.staging.find((l) => l.id === task?.lotId)
      if (!lot) return
      const qb = st.bookQty ?? 0
      lot.cases -= st.cases!
      lot.actual -= st.qty!
      lot.book = (lot.book ?? 0) - qb
      w.carrying = st.cases!
      if (lot.cases <= 0) {
        s.staging = s.staging.filter((l) => l !== lot)
        const ib = s.inbounds.find((x) => x.id === lot.inboundId)
        if (ib && !s.staging.some((l) => l.inboundId === ib.id)) ib.status = 'done'
      } else lot.state = 'checked'
      return
    }
    case 'put': {
      const sl = s.slots[st.slotId!]
      const bookBefore = sl.book
      // 先入れ先出し用：空の棚に入れた時だけ、入荷日を記録（入っている物より新しい物は手前に積まれる）
      if (st.rcv !== undefined && (sl.actual <= 0 || sl.rcv == null)) sl.rcv = st.rcv
      if (st.planned) {
        const was = s.slots[st.planned]
        tx(s, {
          kind: 'putaway', who: w.name, ...dev(s, w), ref: sl.id, ok: false, table: '入庫指示', before: was ? locCode(s, was) : st.planned, after: locCode(s, sl),
          text: `置き場変更：指示の棚 ${was ? locCode(s, was) : st.planned} が埋まっていた → ${locCode(s, sl)} を読んで、実際に置いた棚として登録`,
        })
      }
      mergeExp(sl, st.exp, st.qty!)
      sl.actual += st.qty!
      sl.incoming -= st.qty!
      sl.skuId = st.skuId!
      if (!forgot(s, w)) {
        sl.book += st.bookQty ?? 0
        sl.bookSkuId = st.skuId!
      } else if (sl.bookSkuId === null) sl.bookSkuId = st.skuId!
      w.carrying = Math.max(0, w.carrying - Math.ceil(st.qty! / s.skus[st.skuId!].unitsPerCase))
      {
        const loc = locCode(s, sl)
        const sku = s.skus[st.skuId!]
        tx(s, {
          kind: 'putaway', who: w.name, ...dev(s, w), ref: sl.id, ok: true,
          code: w.scanner ? loc : undefined, codeKind: w.scanner ? 'code128' : undefined,
          table: `在庫（${loc}）`, before: `${bookBefore}個`, after: `${sl.book}個`,
          text: w.scanner ? `棚番 ${loc} と商品 ${janOf(sku.id)} を読んで棚入れ：${sku.name} ${st.qty}個${sl.zone ? `（${zoneName(sl.zone)}庫）` : ''}${st.exp != null && sku.temp ? `・期限 ${dateOf(st.exp)}` : ''}` : `棚 ${loc} に入れて在庫表に記入：${sku.name} ${st.qty}個`,
          truth: sl.book - bookBefore !== st.qty ? `帳簿は +${sl.book - bookBefore}個、実物は +${st.qty}個（${sl.book - bookBefore === 0 ? '書き忘れ' : '検品の数え間違いがそのまま'}）` : undefined,
        })
      }
      releaseBackorders(s, st.skuId!)
      return
    }
    case 'claim':
      return claimTable(s, w)
    case 'pick':
      return pickEffect(s, w, st)
    case 'pack':
      return packEffect(s, w, st)
    case 'drop': {
      for (const id of task?.orderIds ?? []) {
        const o = orderById(s, id)
        if (!o || o.status !== 'picking') continue
        if (o.stop) {
          // 出荷取消：梱包しないで、取った物を棚入れ待ちへ
          unpack(s, o)
          continue
        }
        o.status = 'packed'
        s.parcels.push({ id: `p${s.idSeq++}`, orderId: o.id, cell: s.parcels.length })
        trail(o, s.time, 'pack', w.name, '出荷場に置いた（集荷待ち）')
      }
      w.carrying = 0
      const table = s.tables.find((t) => t.id === task?.tableId)
      if (table) table.busyBy = null
      return
    }
    case 'count':
      return task?.type === 'cycle' ? cycleCountRack(s, task) : countRack(s, task!)
    case 'relocate':
      if (task?.fromSlotId && task.toSlotId) relocate(s, task.fromSlotId, task.toSlotId)
      return
    case 'putback': {
      const sl = s.slots[st.slotId!]
      mergeExp(sl, st.exp, st.qty!)
      sl.actual += st.qty!
      if (sl.skuId === null) sl.skuId = st.skuId!
      return
    }
  }
}

/**
 * 冷凍・冷蔵の検品（ADR-0058）：品温を測る → 期限を読む（バーコードの (17) か、箱の印字を手で入力）→ 壊れた箱を分ける。
 * 外に置きすぎていたら（倉庫の遅れ）、溶けた分を弁償する。
 */
function coldInspect(s: GameState, w: Worker, lot: StageLot): void {
  const sku = s.skus[lot.skuId]
  const z = sku.temp!
  const mins = outMinutes(s, lot)
  const c = probeTemp(z, mins, Number(lot.id.replace(/\D/g, '')) || 0)
  const ok = tempOk(z, c)
  tx(s, {
    kind: 'inspect', who: w.name, ...dev(s, w), ref: lot.inboundId, ok,
    text: `${asnNo(lot.inboundId)} ${sku.name}：品温を測った ${fmtC(c)}（${zoneName(z)}品は ${fmtC(config.temp[z].limit)} 以下）→ ${ok ? 'OK' : 'NG・温度が上がっている'}${mins > 0 ? `（荷下ろしから ${mins} 分）` : ''}`,
  })
  if (!ok && warmCheck(s, w, lot, '検品の時')) return
  if (lot.exp !== undefined) {
    const code = sku.expInCode !== false
    const ib = s.inbounds.find((x) => x.id === lot.inboundId)
    const line = ib?.lines.find((l) => l.skuId === lot.skuId)
    const two = line?.exp2 !== undefined
    tx(s, {
      kind: 'inspect', who: w.name, ...dev(s, w), ref: lot.inboundId, ok: true,
      code: code && w.scanner ? `(01)${itfOf(sku.id)}(17)${expCode(lot.exp)}(10)${lot.inboundId.replace(/\D/g, '')}` : undefined, codeKind: code && w.scanner ? 'gs1128' : undefined,
      table: '入荷実績（ロット・期限）', after: dateOf(lot.exp),
      text: `${sku.name}：賞味期限 ${dateOf(lot.exp)} を${code ? 'ケースのバーコード（GS1-128 の (17)）から読み取り' : '箱の印字を見て手で入力'}${two ? `。同じ商品で期限が 2 種類（${dateOf(line!.exp!)}・${dateOf(line!.exp2!)}）→ 期限ごとに内訳を分けて登録` : ''}`,
    })
  }
  if (lot.broken && lot.broken > 0) {
    const n = Math.min(lot.broken, lot.actual)
    lot.actual -= n
    lot.broken = 0
    s.counters.unitsRemoved[lot.skuId] = (s.counters.unitsRemoved[lot.skuId] ?? 0) + n
    const ib = s.inbounds.find((x) => x.id === lot.inboundId)
    const line = ib?.lines.find((l) => l.skuId === lot.skuId)
    if (line) line.damaged = (line.damaged ?? 0) + n
    tx(s, {
      kind: 'inspect', who: w.name, ...dev(s, w), ref: lot.inboundId, ok: false, table: '入荷実績（破損）', after: `破損 ${n}個`,
      text: `${sku.name}：つぶれた箱が 1 箱（${n}個）→ 良品と分けて不良品の置き場へ。写真を撮って荷主に報告（運ぶ途中の破損なので倉庫の弁償ではない）`,
    })
    if (once(s, `broken:${lot.inboundId}`, 0)) notify(s, `🧊 ${sku.name} の入荷に、つぶれた箱がありました（${n}個）。検品で良品と分け、荷主に報告しました`, 'info')
    if (lot.actual <= 0) dropLot(s, lot)
  }
}

/** GS1-128 の (17) は YYMMDD */
function expCode(d: number): string {
  const dt = new Date(Date.UTC(config.start.date.y, config.start.date.m - 1, config.start.date.d) + d * 86400_000)
  return `${String(dt.getUTCFullYear()).slice(2)}${String(dt.getUTCMonth() + 1).padStart(2, '0')}${String(dt.getUTCDate()).padStart(2, '0')}`
}

/** 外に置いておける時間を過ぎていたら、その山は溶けた（弁償・荷主の満足が下がる）。1 つの山で 1 回だけ */
function warmCheck(s: GameState, w: Worker, lot: StageLot, when: string): boolean {
  const left = minutesLeft(s, lot)
  if (left === null || left >= 0 || lot.warm) return false
  lot.warm = true
  const sku = s.skus[lot.skuId]
  const n = lot.actual
  const loss = n * sku.value
  s.counters.unitsRemoved[lot.skuId] = (s.counters.unitsRemoved[lot.skuId] ?? 0) + n
  lot.actual = 0
  lot.book = 0
  s.kpi.coldLost = (s.kpi.coldLost ?? 0) + n
  s.progress.incidents++
  const c = s.customers.find((x) => x.id === lot.customerId)
  if (c) changeSatisfaction(c, -5)
  if (loss > 0) post(s, `${sku.name} ${n}個が温度管理の不備で溶けた（弁償）`, [['expCompensation', loss, 0], ['cash', 0, loss]], { tag: '商品の弁償' })
  const lim = config.temp[sku.temp!].outMin
  tx(s, {
    kind: 'inspect', who: w.name, ...dev(s, w), ref: lot.inboundId, ok: false, table: '在庫（廃棄）', after: `廃棄 ${n}個`,
    text: `${when}：${sku.name} ${lot.cases}箱が荷下ろしから ${outMinutes(s, lot)} 分（${zoneName(sku.temp)}品は ${lim} 分まで）外に出ていた → 温度が上がって売れない。廃棄して荷主に弁償 ${loss.toLocaleString()}円`,
  })
  notify(s, `🌡️ ${sku.name} が入荷場に ${outMinutes(s, lot)} 分置かれたままで溶けてしまいました。${n}個を廃棄して ${loss.toLocaleString()}円を弁償。冷凍・冷蔵品は ${lim} 分以内に庫内へ（人を空けておく・荷受けの時間を決める）`, 'bad')
  card(s, 'coldChain')
  dropLot(s, lot)
  return true
}

/** 入荷場の山を片付ける（中身がなくなった時）。入荷の山が全部なくなったら、その入荷は終わり */
function dropLot(s: GameState, lot: StageLot): void {
  s.staging = s.staging.filter((l) => l !== lot)
  const ib = s.inbounds.find((x) => x.id === lot.inboundId)
  if (ib && !s.staging.some((l) => l.inboundId === ib.id)) ib.status = 'done'
}

function freeIfEmpty(sl: Slot): void {
  if (sl.actual === 0 && sl.incoming === 0) {
    sl.skuId = null
    sl.exp = null
    sl.expQty = 0
    sl.exp2 = null
    if (sl.rcv != null) sl.rcv = null
  }
  if (sl.book <= 0) {
    sl.book = 0
    sl.bookSkuId = null
  }
}

function pickEffect(s: GameState, w: Worker, st: Step): void {
  const o = orderById(s, st.orderId)
  if (!o || o.status !== 'picking') return
  const sl = s.slots[st.slotId!]
  const need = st.qty!
  sl.outgoing = Math.max(0, sl.outgoing - need)
  // 取り間違い：隣の似た商品を取ってしまう（帳簿は頼まれた商品が減ったことになる）
  const pickP = errorRate(s, w, 'pick')
  if (scanOn(s, w, 'pickScan')) addEffect(s, 'pickScan', 0, errorRate(s, w, 'pick', true) - pickP)
  if (rng.chance(s, pickP)) {
    const wrong = slotList(s).find((x) => x.rackId === sl.rackId && x.skuId && x.skuId !== st.skuId && x.actual >= need && s.skus[x.skuId].customerId === o.customerId)
    if (wrong) {
      const wrongExp = takeExp(s, wrong, need)
      wrong.actual -= need
      const wrongSku = wrong.skuId!
      freeIfEmpty(wrong)
      if (!forgot(s, w)) sl.book -= need
      freeIfEmpty(sl)
      o.picked.push({ skuId: wrongSku, qty: need, slotId: wrong.id, exp: wrongExp })
      o.wrong = true
      w.carrying++
      tx(s, {
        kind: 'pick', who: w.name, ...dev(s, w), ref: o.id, ok: true, table: `在庫（${locCode(s, sl)}）`, before: `${sl.book + need}個`, after: `${sl.book}個`,
        text: `${orderNo(o.id)}：${locCode(s, sl)} から ${s.skus[st.skuId!].name} ×${need} を取った（つもり）`,
        truth: `取り間違い：実際は隣の ${s.skus[wrongSku].name}（${locCode(s, wrong)}）を取った`,
      })
      trail(o, s.time, 'pick', w.name, `ピッキング ${s.skus[st.skuId!].name} ×${need}（実は取り間違い）`, locCode(s, sl))
      return
    }
  }
  const take = sl.skuId === st.skuId ? Math.min(sl.actual, need) : 0
  const takenExp = takeExp(s, sl, take)
  sl.actual -= take
  if (take > 0) o.picked.push({ skuId: st.skuId!, qty: take, slotId: sl.id, exp: takenExp })
  if (take === need) {
    const before = sl.book
    if (!forgot(s, w)) sl.book -= need
    const loc = locCode(s, sl)
    const scan = scanOn(s, w, 'pickScan')
    if (scan) nearMiss(s, w, o, sl, st)
    tx(s, {
      kind: 'pick', who: w.name, ...dev(s, w), ref: o.id, ok: true, code: scan ? janOf(st.skuId!) : undefined, codeKind: scan ? 'ean13' : undefined,
      table: `在庫（${loc}）`, before: `${before}個`, after: `${sl.book}個`,
      text: scan ? `${orderNo(o.id)}：棚 ${loc} → 商品 ${janOf(st.skuId!)} を読んで照合 OK ×${need}` : `${orderNo(o.id)}：棚 ${loc} から ${s.skus[st.skuId!].name} ×${need} を取ってリストにチェック`,
      truth: before === sl.book ? '在庫表への書き忘れ（帳簿が減っていない）' : undefined,
    })
    trail(o, s.time, 'pick', w.name, `ピッキング ${s.skus[st.skuId!].name} ×${need}${scan ? '（バーコード照合）' : ''}`, loc)
    freeIfEmpty(sl)
    w.carrying++
    return
  }
  // 帳簿ではあるはずなのに棚にない → 倉庫中を探す
  sl.book = sl.actual
  freeIfEmpty(sl)
  s.kpi.shortageFound++
  s.progress.incidents++
  card(s, 'shortage')
  const c = s.customers.find((x) => x.id === o.customerId)!
  changeSatisfaction(c, config.customers.satisfaction.shortageFound)
  let left = need - take
  for (const x of slotList(s)) {
    if (left <= 0) break
    if (x.skuId !== st.skuId || x.actual <= 0 || x === sl) continue
    const q = Math.min(x.actual, left)
    const xe = takeExp(s, x, q)
    x.actual -= q
    x.book = Math.max(0, x.book - q)
    o.picked.push({ skuId: st.skuId!, qty: q, slotId: x.id, exp: xe })
    left -= q
    freeIfEmpty(x)
  }
  if (once(s, `sf:${st.skuId}`, dayIndex(s.time)))
    notify(s, `在庫表では ${sl.id} に ${s.skus[st.skuId!].name} があるはずなのに見つかりません。倉庫中を探しています`, 'warn')
  const extra: Step[] = [{ kind: 'search', dur: O.shortageSearch, label: '見つからない商品を倉庫中で探している' }]
  if (left > 0) {
    // 出せないので取った物を戻して欠品にする
    for (const p of o.picked) {
      const back = s.slots[p.slotId]
      mergeExp(back, p.exp, p.qty)
      back.actual += p.qty
      back.skuId = p.skuId
    }
    o.picked = []
    o.wrong = false
    backorder(s, o, '帳簿と実際の在庫が違っていた')
    const task = s.tasks.find((t) => t.id === w.taskId)
    if (task) task.orderIds = task.orderIds!.filter((id) => id !== o.id)
    // この注文の残りの手順を取り除く（取り出し予定も戻す）
    for (const x of w.steps.slice(w.stepIndex + 1)) if (x.orderId === o.id && x.kind === 'pick') s.slots[x.slotId!].outgoing = Math.max(0, s.slots[x.slotId!].outgoing - x.qty!)
    w.steps = w.steps.filter((x, i) => i <= w.stepIndex || x.orderId !== o.id || x.kind === 'walk')
  }
  w.steps.splice(w.stepIndex + 1, 0, ...extra)
}

/**
 * ハンディが止めた取り間違い（記録だけ。時間・数は変えない）：違う商品・違うロットを読むと、赤い画面とエラー音で数量が進まない。
 * 乱数は使わない（注文と棚の番号で決める）ので、ほかの結果は変わらない
 */
function nearMiss(s: GameState, w: Worker, o: Order, sl: Slot, st: Step): void {
  const h = hash(`${o.id}|${sl.id}`)
  const sku = s.skus[st.skuId!]
  // ロット違い：同じ棚に期限が 2 種類あって、手前の新しい方を読んだ（期限管理がある時）
  if (has(s, 'lot') && sl.exp2 != null && sl.exp != null && h % 41 === 0) {
    tx(s, {
      kind: 'pick', who: w.name, ...dev(s, w), ref: o.id, ok: false, code: `(17)${expCode(sl.exp2)}`, codeKind: 'gs1128',
      text: `ロット違い ✖ ピピッ：手前の新しい ${sku.name}（期限 ${dateOf(sl.exp2)}）を読んだ → 指示は期限 ${dateOf(sl.exp)} の物。数量は進まない → 奥の古い方を取り直して OK`,
    })
    return
  }
  if (h % 97 !== 0) return
  const other = slotList(s).find((x) => x.rackId === sl.rackId && x.skuId && x.skuId !== st.skuId)
  if (!other) return
  tx(s, {
    kind: 'pick', who: w.name, ...dev(s, w), ref: o.id, ok: false, code: janOf(other.skuId!), codeKind: 'ean13',
    text: `商品違い ✖ ピピッ：隣の ${s.skus[other.skuId!].name} を読んだ → 注文の商品と違うので数量は進まない → ${sku.name} を読み直して OK`,
  })
}

function hash(t: string): number {
  let h = 2166136261
  for (let i = 0; i < t.length; i++) h = Math.imul(h ^ t.charCodeAt(i), 16777619)
  return h >>> 0
}

function packEffect(s: GameState, w: Worker, st: Step): void {
  const o = orderById(s, st.orderId)
  if (!o || o.status !== 'picking') return
  s.company.boxes = Math.max(0, s.company.boxes - 1)
  const scanned = scanOn(s, w, 'shipScan')
  const tr = issueLabel(o)
  const auto = has(s, 'shipLabel')
  tx(s, {
    kind: 'check', who: w.name, ...dev(s, w), ref: o.id, ok: true, code: scanned ? janOf(o.picked[0]?.skuId ?? o.lines[0].skuId) : undefined, codeKind: scanned ? 'ean13' : undefined,
    table: '受注（状態）', before: 'ピッキング中', after: '検品済',
    text: scanned ? `${orderNo(o.id)}：出荷検品（商品のバーコードと注文を照合）` : `${orderNo(o.id)}：出荷検品（目で確認）`,
    truth: o.wrong ? '取り間違いが混ざっている' : undefined,
  })
  tx(s, {
    kind: 'label', who: auto ? 'WMS' : w.name, from: auto ? 'wms' : 'paper', to: auto ? 'printer' : 'paper', ref: o.id, code: tr, codeKind: 'code128',
    table: '出荷（追跡番号）', after: fmtTracking(tr),
    text: auto ? `${carrierOf(o).name} の送り状を自動印刷 ${fmtTracking(tr)}` : `${carrierOf(o).name} の送り状を手書き ${fmtTracking(tr)}`,
  })
  trail(o, s.time, 'pack', w.name, `検品（${scanned ? 'バーコード' : '目視'}）・梱包・送り状 ${fmtTracking(tr)}（${carrierOf(o).name}）`)
  if (!o.wrong) return
  const scan = scanOn(s, w, 'shipScan')
  const catchP = scan ? config.errors.shipCheckCatch.wms : config.errors.shipCheckCatch.analog
  if (scan) addEffect(s, 'shipScan', 0, config.errors.shipCheckCatch.wms - config.errors.shipCheckCatch.analog)
  if (!rng.chance(s, catchP)) return
  // 出荷前の検品で気づいた → 間違えた物を戻して正しい物を取り直す
  s.kpi.caughtAtCheck++
  tx(s, { kind: 'error', who: w.name, ...dev(s, w), ref: o.id, ok: false, text: `${orderNo(o.id)}：出荷検品で取り間違いを発見 → 取り直し${scan ? '（ハンディが「ブブー」）' : '（目で気づいた）'}` })
  trail(o, s.time, 'error', w.name, '出荷検品で取り間違いを発見 → 棚に戻して取り直し')
  const table = s.tables.find((t) => t.busyBy === w.id)
  const tablePos = table ? tableFront(table) : w.pos
  const fix: Step[] = []
  const wrongPicks = o.picked.filter((p) => !o.lines.some((l) => l.skuId === p.skuId))
  o.picked = o.picked.filter((p) => !wrongPicks.includes(p))
  o.wrong = false
  let pos = tablePos
  for (const p of wrongPicks) {
    const sl = s.slots[p.slotId]
    fix.push(walk(pos, sl.access, w, '間違えた商品を戻しに行く'))
    fix.push({ kind: 'putback', dur: dur(w, 15), label: '棚に戻す', slotId: sl.id, qty: p.qty, skuId: p.skuId, exp: p.exp ?? undefined })
    pos = sl.access
  }
  for (const line of o.lines) {
    const got = o.picked.filter((p) => p.skuId === line.skuId).reduce((a, p) => a + p.qty, 0)
    if (got >= line.qty) continue
    const sl = slotList(s).find((x) => x.skuId === line.skuId && x.actual - x.outgoing >= line.qty - got)
    if (!sl) continue
    sl.outgoing += line.qty - got
    fix.push(walk(pos, sl.access, w, '正しい商品を取りに行く'))
    fix.push({ kind: 'pick', dur: dur(w, O.pickPerLine), label: '取り直し', slotId: sl.id, qty: line.qty - got, orderId: o.id, skuId: line.skuId })
    pos = sl.access
  }
  fix.push(walk(pos, tablePos, w, '梱包台へ戻る'))
  fix.push({ kind: 'pack', dur: dur(w, 60), label: '詰め直し', orderId: o.id })
  w.steps.splice(w.stepIndex + 1, 0, ...fix)
  if (once(s, 'caught', dayIndex(s.time))) notify(s, '出荷前の検品で取り間違いに気づき、取り直しました', 'info')
}

function countRack(s: GameState, task: Task): void {
  const rack = s.racks.find((r) => r.id === task.rackId)
  if (!rack || !s.stocktake) return
  const diff = rack.slotIds.filter((id) => s.slots[id].book !== s.slots[id].actual).length
  tx(s, { kind: 'count', who: '棚卸', from: 'paper', to: wmsOn(s) ? 'wms' : 'paper', ref: rack.id, ok: diff === 0, table: `在庫（列 ${rack.code}）`, text: `棚卸：列 ${rack.code} の ${rack.slotIds.length}区画を数えた。帳簿と違った区画 ${diff}` })
  for (const id of rack.slotIds) {
    const sl = s.slots[id]
    if (sl.bookSkuId) s.stocktake.diffs[sl.bookSkuId] = (s.stocktake.diffs[sl.bookSkuId] ?? 0) + sl.book
    if (sl.skuId) s.stocktake.diffs[sl.skuId] = (s.stocktake.diffs[sl.skuId] ?? 0) - sl.actual
    if (sl.book !== sl.actual || (sl.actual > 0 && sl.bookSkuId !== sl.skuId)) s.kpi.stocktakeDiff++
    sl.book = sl.actual
    sl.bookSkuId = sl.actual > 0 ? sl.skuId : null
  }
}

/** 日付が変わる前に、出荷場の荷物を集荷する */
export function pickup(s: GameState): void {
  const today = dayIndex(s.time)
  let n = 0
  const byCustomer: Record<string, { n: number; late: number }> = {}
  const kept: typeof s.parcels = []
  for (const p of s.parcels) {
    const o = orderById(s, p.orderId)!
    if (blockedAtPickup(o)) {
      // 送り状が出ていない荷物は積めない（次の集荷まで残る）
      kept.push(p)
      continue
    }
    o.status = 'shipped'
    o.shippedT = s.time
    const c = s.customers.find((x) => x.id === o.customerId)!
    const units = o.picked.reduce((a, l) => a + l.qty, 0)
    for (const p of o.picked) s.counters.unitsOut[p.skuId] = (s.counters.unitsOut[p.skuId] ?? 0) + p.qty
    if (!o.reship) s.counters.shippedOrders++
    s.kpi.ordersShipped++
    s.kpi.unitsShipped += units
    c.stats.shipped++
    if (!o.reship) {
      const extra = Math.max(0, units - 1)
      record(s, c.id, 'pickpack', 1, c.prices.pickPackPerOrder + extra * c.prices.extraUnit + (techWorks(s, 'drone') && !o.b2b ? 150 : 0))
    }
    const day = (byCustomer[c.id] ??= { n: 0, late: 0 })
    day.n++
    if (o.dueDay >= today) s.kpi.onTime++
    else if (o.bo && !o.boWh) {
      // 荷主の在庫切れで待っていた注文：遅れたのは荷主の補充が来なかったから。倉庫の満足度は下げない
      s.kpi.lateSupplier = (s.kpi.lateSupplier ?? 0) + 1
    } else {
      s.kpi.late++
      c.stats.late++
      day.late++
      card(s, 'late')
    }
    if (o.wrong || o.wrongData) schedule(s, s.time + config.operations.complaintDelayDays * 86400, 'complaint', { id: o.id })
    if (o.b2b) {
      s.kpi.b2bOrders = (s.kpi.b2bOrders ?? 0) + 1
      card(s, 'b2b')
    }
    checkShippedExpiry(s, o, c)
    if (o.badAddress || o.refused) afterShip(s, o, c)
    else maybeReturn(s, o, c)
    const tr = issueLabel(o)
    tx(s, {
      kind: 'ship', who: carrierOf(o).name, from: wmsOn(s) ? 'wms' : 'paper', to: 'carrier', ref: o.id, ok: true, code: tr, codeKind: 'code128',
      table: '受注（状態）', before: '梱包済', after: '出荷済',
      text: wmsOn(s) ? `${orderNo(o.id)} 出荷確定 → ${carrierOf(o).name} へ出荷データを送信（${fmtTracking(tr)}）` : `${orderNo(o.id)} 集荷。控えを紙で保管（${fmtTracking(tr)}）`,
    })
    trail(o, s.time, 'ship', carrierOf(o).name, `${carrierOf(o).name} が集荷（${fmtTracking(tr)}）${o.dueDay >= today ? '' : o.bo && !o.boWh ? '・荷主の在庫切れで遅れた' : '・締めに遅れた'}`)
    keepShipped(s, o)
    n++
  }
  s.parcels = kept
  kept.forEach((p, i) => (p.cell = i))
  // 満足度：その日の遅れの割合で上下（1日で大きく動きすぎないように）
  const sat = config.customers.satisfaction
  for (const [cid, d] of Object.entries(byCustomer)) {
    const c = s.customers.find((x) => x.id === cid)!
    changeSatisfaction(c, d.late === 0 ? sat.onTimeDay : -sat.lateDayMax * Math.min(1, (2 * d.late) / d.n))
  }
  // 出荷済みの注文は 4 日たったら捨てる（クレームは 2 日後に来る）。保存と毎回の検索を軽くする
  // 誤出荷でない注文は、もう使わないので 1 日で捨てる（道のりは s.shipped に残る）
  s.orders = s.orders.filter((o) => o.status !== 'shipped' || o.shippedT! > s.time - (o.wrong || o.wrongData ? 4 : 1) * 86400)
  if (n > 0) {
    notify(s, `配送会社が ${n} 件の荷物を集荷しました`, 'info')
    card(s, 'firstShip')
  }
}

/** 誤出荷のクレーム：満足度が下がり、再発送の費用と作業がかかる（再発送は無料） */
export function complaint(s: GameState, orderId: string): void {
  const o = orderById(s, orderId)
  if (!o) return
  const c = s.customers.find((x) => x.id === o.customerId)!
  s.kpi.misShip++
  c.stats.misShip++
  c.monthMisShip++
  s.progress.incidents++
  changeSatisfaction(c, config.customers.satisfaction.misShip * (techWorks(s, 'aiCall') ? 0.5 : 1))
  post(s, `${c.name}：誤出荷の再発送費`, [['expMisship', config.operations.reshipCost, 0], ['cash', 0, config.operations.reshipCost]], { tag: '誤出荷の対応' })
  const today = dayIndex(s.time)
  s.orders.push({
    id: `o${s.idSeq++}`, customerId: c.id, lines: o.lines.map((l) => ({ ...l })), receivedT: s.time,
    dueDay: nextBusinessDay(today), status: 'waiting', picked: [], wrong: false, reship: true, shippedT: null,
    trail: [{ t: s.time, kind: 'order', who: c.name, text: `誤出荷の再発送（元の注文 ${orderNo(o.id)}）` }],
  })
  notify(s, `${c.name} から「頼んだ物と違う商品が届いた」とクレーム。無料で再発送します（満足度 ${Math.round(c.satisfaction)}）`, 'bad')
  tx(s, { kind: 'error', who: c.name, from: 'client', to: wmsOn(s) ? 'wms' : 'paper', ref: o.id, ok: false, text: `誤出荷のクレーム：${orderNo(o.id)}（${o.tracking ? fmtTracking(o.tracking) : ''}）→ 無料で再発送` })
  const rec = s.shipped?.find((x) => x.id === o.id)
  if (rec) rec.trail.push({ t: s.time, kind: 'error', who: c.name, text: 'お客さんから「違う商品が届いた」とクレーム' })
  card(s, 'misship')
}
