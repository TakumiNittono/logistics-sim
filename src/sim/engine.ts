/**
 * シミュレーションの入口。
 *  createGame(seed)        … 新しいゲーム（会社設立の前）
 *  dispatch(state, command) … プレイヤーの操作（UI からはこれだけを呼ぶ）
 *  advanceTo(state, T)      … 時刻 T まで出来事を順に処理する（ADR-0002）
 */
import { config, DAY, HOUR } from './config'
import { dayIndex, secOfDay } from './calendar'
import { accept, makeProspect } from './customers'
import { addLoan, checkShortage, payday, payTax } from './finance'
import { dayClose, dayStart, emptyKpi, inboundArrive, inboundUnloaded, monthEnd, orderArrive, pickupArrive, scheduleDay } from './flow'
import { receivePayment } from './billing'
import { cash, post } from './ledger'
import { card, notify, once } from './notify'
import { monthlyOutflow } from './advice'
import { checkProgress, refreshObjectives } from './progress'
import { peek, pop } from './queue'
import { buyHandhelds, buyWmsPackage, startLabels, startStocktake } from './stocktake'
import { emptyWms, has, MOD, needMaster, onSetupDone, subscribe, subscribed, unlocked, unsubscribe, W } from './wms'
import { autoFund, emptyFunding, fund, repayFounder } from './funding'
import { emptyCareer, maxExpansions, maxStaff } from './career'
import { hireTemp, returnArrive } from './part2'
import { clockIn, fire, founder, hire, inquiry, leaveAll, lunchEnd, newWorker, salesReturn, shiftEnd, startSales } from './staff'
import type { Command, GameEvent, GameState } from './types'
import { buyTech, stopTech } from './tech'
import { MAX_WIDTH, buildLayout, coldSpotsFor, hasCold, makeRack, orderById, rebuildLayout, rowsOf } from './warehouse'
import { forgetReserved, planCheck } from './cold'
import { allocByOffice, allocate } from './alloc'
import { buyBoxes, complaint, dispatchWork, onStep, pickup } from './work'
import { act, cancelFromList, manualImport, markSeen, onOfficeEvent, orderCount, splitOrder } from './office'

export const SAVE_VERSION = 4

export function createGame(seed: number): GameState {
  const s: GameState = {
    version: SAVE_VERSION,
    seed,
    rng: seed | 0,
    time: 8 * HOUR,
    seq: 0,
    idSeq: 1,
    queue: [],
    phase: 'setup',
    company: {
      name: '', warehouseId: 'small', expansions: 0, office: false, carts: 0, boxes: config.start.packingBoxesStart,
      labels: false, labelsDone: false, wms: 'none', handhelds: 0, salesCount: 0, shortageCount: 0, emergencyUsed: false,
    },
    layout: buildLayout(config.warehouses[0].width),
    racks: [],
    slots: {},
    tables: [],
    customers: [],
    skus: {},
    inbounds: [],
    staging: [],
    orders: [],
    parcels: [],
    tasks: [],
    staff: [],
    trucks: [],
    ledger: [],
    workRecords: [],
    invoices: [],
    loans: [],
    assets: [],
    kpi: emptyKpi(),
    months: [],
    progress: { stage: 0, objectives: [], cardsSeen: [], cardQueue: [], cleared: false, clearedT: null, wmsSinceT: null, incidents: 0, flags: {}, stageT: [0] },
    settings: { autoSkip: true, pauseOnCard: true, overtime: true, autoReorderBoxes: true },
    notifications: [],
    commandLog: [],
    fiscal: { startT: 0, year: 1 },
    stocktake: null,
    daily: {},
    txlog: [],
    txSeq: 0,
    flows: {},
    shipped: [],
    voices: [],
    tech: {},
    era: 1,
    counters: { unitsIn: {}, unitsOut: {}, unitsRemoved: {}, shippedOrders: 0 },
    wms: emptyWms(),
    funding: emptyFunding(),
    career: emptyCareer(),
  }
  return s
}

// ───────────── 時間を進める ─────────────

function handle(s: GameState, e: GameEvent): void {
  const d = e.data ?? {}
  switch (e.kind) {
    case 'dayStart': return dayStart(s)
    case 'shiftStart': return clockIn(s, ['founder', 'fulltime'])
    case 'partStart': return clockIn(s, ['parttime'])
    case 'lunchStart': return dispatchWork(s)
    case 'lunchEnd': return lunchEnd(s)
    case 'partEnd': return leaveAll(s, ['parttime'])
    case 'cutoff': return
    case 'pickupArrive': return pickupArrive(s)
    case 'pickup': return pickup(s)
    case 'shiftEnd': return shiftEnd(s)
    case 'overtimeEnd': return leaveAll(s, ['founder', 'fulltime'])
    case 'dayClose': return dayClose(s)
    case 'payday': return payday(s)
    case 'monthEnd': return monthEnd(s)
    case 'orderArrive': return orderArrive(s, String(d.c))
    case 'inboundArrive': return inboundArrive(s, String(d.id))
    case 'inboundUnloaded': return inboundUnloaded(s, String(d.id))
    case 'truckLeave': return
    case 'step': return onStep(s, d)
    case 'salesReturn': return salesReturn(s, String(d.w))
    case 'invoiceDue': return receivePayment(s, String(d.id))
    case 'complaint': return complaint(s, String(d.id))
    case 'hireArrive': return
    case 'wmsReady': return onSetupDone(s)
    case 'taxDue': return payTax(s, Number(d.amount), Number(d.year))
    case 'inquiry': return inquiry(s)
    case 'returnArrive': return returnArrive(s, String(d.c), String(d.lines))
    case 'office': return onOfficeEvent(s, d)
  }
}

/**
 * 時刻 T まで進める。止まった場合（資金ショートなど）はそこで返す。
 * maxEvents を超えたら途中で返す（画面が固まらないように）。戻り値は処理した出来事の数。
 */
export function advanceTo(s: GameState, T: number, maxEvents = Infinity): number {
  let n = 0
  if (s.phase !== 'running') return 0
  for (;;) {
    const e = peek(s)
    if (!e || e.t > T) break
    if (n >= maxEvents) return n
    pop(s)
    s.time = Math.max(s.time, e.t)
    handle(s, e)
    n++
    checkShortage(s)
    if (s.phase !== 'running') return n
  }
  s.time = Math.max(s.time, T)
  return n
}

export function nextEventT(s: GameState): number {
  return peek(s)?.t ?? s.time + DAY
}

/** 誰も出勤していない（夜・休日・出勤前） */
export function nobodyOnShift(s: GameState): boolean {
  return s.staff.every((w) => w.state === 'off' || w.state === 'sales')
}

/** 誰も動いていない（自動早送りしてよい） */
export function isQuiet(s: GameState): boolean {
  for (const w of s.staff) {
    if (w.state === 'busy' || w.state === 'away') return false
    if (w.move && w.move.t1 > s.time) return false
  }
  for (const t of s.trucks) if (s.time >= t.arriveT && s.time <= t.leaveT + t.driveSec) return false
  return true
}

// ───────────── 操作 ─────────────

export type Result = { ok: boolean; msg?: string }

const ok: Result = { ok: true }
const ng = (msg: string): Result => ({ ok: false, msg })

function canPay(s: GameState, amount: number): boolean {
  return cash(s) >= amount
}

function buyAsset(s: GameState, name: string, price: number, lifeMonths: number): void {
  post(s, `${name}を購入`, [['equipment', price, 0], ['cash', 0, price]], { cf: 'investing', tag: '設備投資' })
  s.assets.push({ id: `a${s.idSeq++}`, name, account: 'equipment', cost: price, lifeMonths, acquiredT: s.time, depreciated: 0 })
  card(s, 'assets')
}

/** 買い物・採用のあと、1 か月の資金繰りが回るかを確かめて、回らないなら知らせる（黒字でも現金が尽きる＝黒字倒産を防ぐ） */
function cashCheck(s: GameState, what: string): void {
  const out = monthlyOutflow(s)
  const inflow = s.invoices.filter((i) => i.paidT === null && !i.factored && i.dueT - s.time < 31 * DAY).reduce((a, i) => a + i.amount, 0)
  const have = cash(s) + inflow
  if (have >= out) return
  if (!once(s, 'cashCheck', dayIndex(s.time))) return
  const ar = s.invoices.filter((i) => i.paidT === null && !i.factored).reduce((a, i) => a + i.amount, 0)
  notify(
    s,
    `⚠️ 資金繰り注意（${what}のあと）：これから 1 か月の支払い 約${Math.round(out / 10000)}万円に対して、現金＋1 か月以内の入金は 約${Math.round(have / 10000)}万円。` +
      `売掛金（まだ入金されていない代金）が 約${Math.round(ar / 10000)}万円あり、入金は 1〜2 か月後です。黒字でも現金が尽きると倒産します → 買い物・採用を控えるか、財務 → 資金調達で先に用意`,
    'bad',
  )
}

export function dispatch(s: GameState, cmd: Command): Result {
  if (s.phase === 'bankrupt') return ng('会社は倒産しました')
  if (cmd.type !== 'start' && s.phase === 'setup') return ng('先に会社を設立してください')
  const r = apply(s, cmd)
  if (r.ok) {
    s.commandLog.push({ t: s.time, cmd })
    if (s.phase === 'running') {
      checkShortage(s)
      refreshObjectives(s)
    }
  }
  return r
}

function apply(s: GameState, cmd: Command): Result {
  const E = config.equipment
  switch (cmd.type) {
    case 'start': {
      if (s.phase !== 'setup') return ng('もう設立しています')
      const wh = config.warehouses.find((w) => w.id === cmd.warehouseId)
      if (!wh) return ng('倉庫が見つかりません')
      const st = config.start
      if (cmd.capital < st.capital.min || cmd.capital > st.capital.max) return ng('資本金の範囲外です')
      if (cmd.loan < st.loan.min || cmd.loan > st.loan.max) return ng('借入の範囲外です')
      if (cmd.capital + cmd.loan < wh.deposit + st.openingCost + 650_000) return ng('資金が足りません（敷金・開業費・最低限の設備）')
      s.company.name = cmd.companyName.trim() || '架空ロジスティクス株式会社'
      s.company.warehouseId = wh.id
      s.layout = buildLayout(wh.width)
      s.phase = 'running'
      s.fiscal = { startT: s.time, year: 1 }
      post(s, '資本金の払い込み', [['cash', cmd.capital, 0], ['capital', 0, cmd.capital]], { cf: 'financing', tag: '資本金' })
      if (cmd.loan > 0) addLoan(s, '銀行借入', cmd.loan, st.loan.annualRate, st.loan.months)
      post(s, `${wh.name}の敷金・保証金`, [['deposit', wh.deposit, 0], ['cash', 0, wh.deposit]], { cf: 'investing', tag: '敷金' })
      post(s, '開業費用（登記・備品・挨拶回りなど）', [['expOpening', st.openingCost, 0], ['cash', 0, st.openingCost]], { tag: '開業費' })
      s.staff.push(newWorker(s, 'founder', '社長（あなた）', 0))
      scheduleDay(s, dayIndex(s.time), s.time)
      notify(s, `${s.company.name} を設立しました。${wh.name}を借りました`, 'good')
      card(s, 'capital')
      card(s, 'deposit')
      refreshObjectives(s)
      return ok
    }
    case 'placeRack': {
      const spot = s.layout.rackSpots.find((x) => x.id === cmd.spotId)
      if (!spot || spot.used) return ng('そこには置けません')
      if (!canPay(s, E.rack.price)) return ng('現金が足りません')
      buyAsset(s, E.rack.name, E.rack.price, E.rack.lifeMonths)
      spot.used = true
      s.racks.push(makeRack(s, spot))
      cashCheck(s, 'ラックの購入')
      if (s.company.labelsDone) s.tasks.push({ id: `t${s.idSeq++}`, type: 'labels', status: 'open', assignee: null, createdT: s.time, rackId: s.racks[s.racks.length - 1].id, priority: 5 })
      dispatchWork(s)
      return ok
    }
    case 'placeTable': {
      const spot = s.layout.tableSpots.find((x) => x.id === cmd.spotId)
      if (!spot || spot.used) return ng('そこには置けません')
      if (!canPay(s, E.table.price)) return ng('現金が足りません')
      buyAsset(s, E.table.name, E.table.price, E.table.lifeMonths)
      spot.used = true
      s.tables.push({ id: `table-${spot.id}`, spotId: spot.id, pos: { ...spot.pos }, busyBy: null })
      dispatchWork(s)
      return ok
    }
    case 'buyCart': {
      if (!canPay(s, E.cart.price)) return ng('現金が足りません')
      buyAsset(s, E.cart.name, E.cart.price, E.cart.lifeMonths)
      s.company.carts += E.cart.carts
      return ok
    }
    case 'buyOffice': {
      if (s.company.office) return ng('事務所はもうあります')
      if (!canPay(s, E.office.price)) return ng('現金が足りません')
      buyAsset(s, E.office.name, E.office.price, E.office.lifeMonths)
      s.company.office = true
      return ok
    }
    case 'placeRecommended': {
      const need = 2 * E.rack.price + E.table.price + (s.company.carts ? 0 : E.cart.price) + (s.company.office ? 0 : E.office.price)
      if (!canPay(s, need)) return ng('現金が足りません')
      for (const sp of s.layout.rackSpots.filter((x) => !x.used).slice(0, Math.max(0, 2 - s.racks.length))) apply(s, { type: 'placeRack', spotId: sp.id })
      if (s.tables.length === 0) apply(s, { type: 'placeTable', spotId: s.layout.tableSpots[0].id })
      if (s.company.carts === 0) apply(s, { type: 'buyCart' })
      if (!s.company.office) apply(s, { type: 'buyOffice' })
      if (s.company.boxes === 0) buyBoxes(s, 1)
      return ok
    }
    case 'buyBoxes': {
      if (cmd.packs < 1 || !canPay(s, E.boxes.price * cmd.packs)) return ng('現金が足りません')
      buyBoxes(s, cmd.packs)
      dispatchWork(s)
      return ok
    }
    case 'expand':
    case 'expandBack': {
      const x = config.expansion
      const back = cmd.type === 'expandBack'
      if (!back && s.layout.width + x.width > MAX_WIDTH) return ng(`横はもう広げられません（幅 ${MAX_WIDTH}m まで）。奥に増築しましょう`)
      if (s.company.expansions >= maxExpansions(s)) return ng(`今の会社のランクでは、これ以上は借りられません（${maxExpansions(s)}区画まで）`)
      if (!canPay(s, x.deposit)) return ng('現金が足りません')
      post(s, `${back ? '奥' : '隣'}の区画の敷金・保証金`, [['deposit', x.deposit, 0], ['cash', 0, x.deposit]], { cf: 'investing', tag: '敷金' })
      s.company.expansions++
      s.layout = back ? rebuildLayout(s.layout, s.layout.width, rowsOf(s.layout) + 1, 2) : rebuildLayout(s.layout, s.layout.width + x.width)
      notify(s, back
        ? `奥に増築しました。ラックの ${rowsOf(s.layout)} 列目が置けます。奥は遠いので、よく出る商品は手前に置くのがコツ（家賃 +${x.rent.toLocaleString()}円/月）`
        : `隣の区画を借り増ししました（家賃 +${x.rent.toLocaleString()}円/月）`, 'good')
      cashCheck(s, back ? '奥に増築' : '借り増し')
      return ok
    }
    case 'goSales': {
      const f = founder(s)
      if (f.state === 'sales' || f.pendingSales) return ng('もう営業に出ています')
      if (f.state === 'off' || f.leaving || secOfDay(s.time) >= 17 * HOUR) return ng('営業は平日の勤務時間（9〜17時）にだけ出られます')
      if (f.state === 'idle') startSales(s, f)
      else {
        f.pendingSales = true
        notify(s, '今の作業が終わったら営業に出ます', 'info')
      }
      return ok
    }
    case 'acceptCustomer': {
      const c = s.customers.find((x) => x.id === cmd.customerId)
      if (!c || c.status !== 'prospect') return ng('この見積はもう選べません')
      if (s.racks.length === 0 || s.tables.length === 0 || !s.company.office) return ng('契約の前に、ラック・梱包台・事務所をそろえましょう')
      if (c.cold && !hasCold(s)) return ng('冷凍・冷蔵の商品は、冷凍冷蔵庫がないと預かれません（建設・設備から建てられます）')
      accept(s, c)
      if (s.wms.masterDone) needMaster(s, c.id)
      card(s, 'customerGoods')
      checkProgress(s)
      return ok
    }
    case 'declineCustomer': {
      const c = s.customers.find((x) => x.id === cmd.customerId)
      if (!c || c.status !== 'prospect') return ng('この見積はもう選べません')
      c.status = 'declined'
      return ok
    }
    case 'hire': {
      const cost = cmd.kind === 'fulltime' ? config.staff.fulltime.hireCost : config.staff.parttime.hireCost
      if (!s.company.office) return ng('先に事務所を整えましょう')
      if (!canPay(s, cost)) return ng('現金が足りません')
      if (s.staff.filter((w) => w.firedT === null).length >= maxStaff(s)) return ng(`今の会社のランクでは、${maxStaff(s)}人までです`)
      hire(s, cmd.kind)
      cashCheck(s, '採用')
      checkProgress(s)
      return ok
    }
    case 'fire': {
      const w = s.staff.find((x) => x.id === cmd.workerId)
      if (!w || w.kind === 'founder') return ng('この人は退職できません')
      fire(s, w)
      return ok
    }
    case 'buyLabels': {
      if (s.company.labels) return ng('もう導入しています')
      if (!canPay(s, E.labels.price)) return ng('現金が足りません')
      startLabels(s)
      return ok
    }
    case 'buyWms': {
      // おすすめセット（土台＋入荷検品＋ピッキング照合＋出荷検品＋ピッキング最適化＋ロケーション最適化）
      if (subscribed(s, 'core')) return ng('もう導入しています')
      if (s.progress.stage < 3) return ng('WMS は、倉庫が複雑になってから（Stage 3 から）導入できます')
      const price = W.initialFee + E.handheld.price * cmd.handhelds + (s.company.labels ? 0 : E.labels.price)
      if (!canPay(s, price)) return ng('現金が足りません')
      if (!s.company.labels) startLabels(s)
      buyWmsPackage(s, cmd.handhelds)
      return ok
    }
    case 'wmsSubscribe': {
      if (subscribed(s, cmd.module)) return ng('もう契約しています')
      if (!unlocked(s, cmd.module)) return ng(MOD[cmd.module].part === 3 ? 'AI・自動化は、会社が大きくなって AI 時代が来てから（ランク 3）' : 'この機能は第2部（WMS の学習完了のあと）から')
      if (cmd.module === 'core') {
        if (s.progress.stage < 3) return ng('WMS は、倉庫が複雑になってから（Stage 3 から）導入できます')
        const price = W.initialFee + (s.company.labels ? 0 : E.labels.price) + E.handheld.price * (cmd.handhelds ?? 0)
        if (!canPay(s, price)) return ng('現金が足りません')
        // 棚番号（ロケーション）がないと WMS は場所を持てない。ラベルも一緒に貼る
        if (!s.company.labels) startLabels(s)
        buyHandhelds(s, cmd.handhelds ?? 0)
      } else if (!subscribed(s, 'core')) return ng('先に土台（在庫・ロケーション管理）を契約してください')
      subscribe(s, cmd.module)
      return ok
    }
    case 'wmsUnsubscribe': {
      if (!subscribed(s, cmd.module)) return ng('契約していません')
      if (s.company.wms === 'stocktake' && cmd.module === 'core') return ng('導入の棚卸中は解約できません')
      unsubscribe(s, cmd.module)
      return ok
    }
    case 'buyHandhelds': {
      if (cmd.n < 1) return ng('1台以上')
      if (!canPay(s, E.handheld.price * cmd.n)) return ng('現金が足りません')
      buyHandhelds(s, cmd.n)
      return ok
    }
    case 'fund':
      return fund(s, cmd.kind, cmd.amount)
    case 'repayFounder':
      return repayFounder(s, cmd.amount)
    case 'stocktake': {
      if (s.company.wms === 'stocktake' || s.company.wms === 'installing') return ng('WMS の導入中です')
      if (!startStocktake(s)) return ng('棚卸はもう始めています（またはラックがありません）')
      return ok
    }
    case 'emergencyLoan': {
      // 自動プレイヤー用：使える資金調達を安い順に使う
      if (s.phase !== 'shortage') return ng('資金ショートの時だけ使えます')
      return autoFund(s) ? ok : ng('どの手段を使っても足りません')
    }
    case 'declareBankruptcy': {
      if (s.phase !== 'shortage') return ng('資金ショートの時だけ選べます')
      s.phase = 'bankrupt'
      notify(s, '会社は倒産しました', 'bad')
      return ok
    }
    case 'officeAct': {
      const r = act(s, cmd.id, cmd.choice, 'you')
      if (r.ok) dispatchWork(s)
      return r.ok ? ok : ng(r.reason!)
    }
    case 'officeSeen':
      markSeen(s)
      return ok
    case 'cancelOrder': {
      const r = cancelFromList(s, cmd.orderId)
      if (r.ok && r.text) notify(s, r.text, 'info')
      return r.ok ? ok : ng(r.reason!)
    }
    case 'splitOrder': {
      const o = orderById(s, cmd.orderId)
      if (!o || !splitOrder(s, o)) return ng('分けて出せません（欠品中で 2 行以上、かつ先に出せる商品がある注文だけ）')
      dispatchWork(s)
      return ok
    }
    case 'countSlot': {
      const r = orderCount(s, cmd.slotId)
      if (r.ok) dispatchWork(s)
      return r.ok ? ok : ng(r.reason!)
    }
    case 'manualImport': {
      const r = manualImport(s, cmd.customerId)
      return r.ok ? ok : ng(r.reason!)
    }
    case 'setting': {
      s.settings[cmd.key] = cmd.value
      if (cmd.key === 'overtime' && !cmd.value) dispatchWork(s)
      return ok
    }
    case 'pickMethod': {
      if (cmd.method !== 'single' && !has(s, 'pickRoute')) return ng('まとめ取り・トータルピッキングは、WMS の「順路・まとめ取り」を契約すると選べます')
      s.settings.pickMethod = cmd.method
      if (cmd.size) s.settings.batchSize = Math.max(2, Math.min(20, Math.round(cmd.size)))
      const name = { single: '1 件ずつ（シングル）', batch: 'まとめ取り（バッチ）', total: 'トータルピッキング（種まき）' }[cmd.method]
      notify(s, `ピッキングの方式を「${name}」にしました${cmd.method === 'single' ? '' : `（一度に ${s.settings.batchSize ?? config.operations.batchPickWms} 件）`}。数日たったら WMS → 時間分析で比べてみましょう`, 'info')
      return ok
    }
    case 'buildCold': {
      const C = E.cold
      if (!s.career.part2) return ng('冷凍冷蔵庫は第2部（賞味期限の記録が始まってから）建てられます')
      const spots = coldSpotsFor(s, C.spots, cmd.spotId)
      if (!spots) return ng(cmd.spotId ? `ここから右へ ${C.spots} か所、空きのラック置き場が並んでいません` : `横に並んだ空きのラック置き場が ${C.spots} か所要ります。借り増しか、奥に増築してください`)
      if (!canPay(s, C.price)) return ng('現金が足りません')
      const first = !hasCold(s)
      buyAsset(s, C.name, C.price, C.lifeMonths)
      spots.forEach((sp, i) => {
        sp.zone = i < C.chilled ? 'chilled' : 'frozen'
        sp.used = true
        s.racks.push(makeRack(s, sp))
        if (s.company.labelsDone) s.tasks.push({ id: `t${s.idSeq++}`, type: 'labels', status: 'open', assignee: null, createdT: s.time, rackId: s.racks[s.racks.length - 1].id, priority: 5 })
      })
      s.layout = { ...s.layout, rackSpots: [...s.layout.rackSpots] } // 形が変わったことを、覚えておいた計算に知らせる
      const codes = s.racks.slice(-C.spots).map((r) => r.code)
      notify(s, `冷凍冷蔵庫ができました：冷蔵（${config.temp.chilled.label}）は ${codes.slice(0, C.chilled).join('・')}、冷凍（${config.temp.frozen.label}）は ${codes.slice(C.chilled).join('・')}。電気代・保守で毎月 ${C.monthly.toLocaleString()}円`, 'good')
      if (first) {
        const c = makeProspect(s, false, ['frozen', 'chilled'])
        if (c) notify(s, `さっそく ${c.name}（${c.industry}）から見積の依頼が届きました`, 'good')
      }
      cashCheck(s, '冷凍冷蔵庫')
      dispatchWork(s)
      return ok
    }
    case 'planPutaway': {
      const why = planCheck(s, cmd.inboundId, cmd.skuId, cmd.slotIds)
      if (why) return ng(why)
      const ib = s.inbounds.find((x) => x.id === cmd.inboundId)!
      ib.plan ??= {}
      ib.planBy ??= {}
      if (cmd.slotIds.length === 0) {
        delete ib.plan[cmd.skuId]
        delete ib.planBy[cmd.skuId]
      } else {
        ib.plan[cmd.skuId] = [...cmd.slotIds]
        ib.planBy[cmd.skuId] = 'you'
      }
      forgetReserved(s)
      dispatchWork(s)
      return ok
    }
    case 'putawayMode': {
      if (cmd.mode === 'office' && s.company.wms !== 'active') return ng('入庫指示の画面は WMS が稼働してから使えます')
      s.settings.putawayPlan = cmd.mode
      dispatchWork(s)
      return ok
    }
    case 'allocMode': {
      if (cmd.mode === 'office' && s.company.wms !== 'active') return ng('引当ボタンは WMS が稼働してから使えます')
      s.settings.allocPlan = cmd.mode
      // 切り替えた時に、もう引当待ちの注文は「事務所の引当待ち」にそろえる
      for (const o of s.orders) if (o.status === 'waiting' || o.status === 'backorder') o.rel = false
      dispatchWork(s)
      return ok
    }
    case 'allocate': {
      if (!allocByOffice(s)) return ng('今は WMS が自動で引当しています（受注一覧の上で「事務所が引当ボタンを押す」にすると使えます）')
      const r = allocate(s, cmd.orderIds, 'あなた（事務所の PC）')
      if (r.ok + r.short.length === 0) return ng('引当待ちの注文がありません')
      dispatchWork(s)
      return { ok: true, msg: `引当 ${r.ok} 件${r.short.length ? `・在庫不足で欠品 ${r.short.length} 件（入荷したら自動で引当し直す）` : ''}` }
    }
    case 'allocRule': {
      const c = s.customers.find((x) => x.id === cmd.customerId)
      if (!c) return ng('荷主が見つかりません')
      c.rule = cmd.rule
      return ok
    }
    case 'hireTemp': {
      const t = config.part2.temp
      if (!s.career.part2) return ng('派遣は第2部から使えます')
      if (cmd.days < t.minDays) return ng(`派遣は ${t.minDays}日から`)
      if (!canPay(s, t.fee)) return ng('現金が足りません')
      if (s.staff.filter((w) => w.firedT === null).length >= maxStaff(s)) return ng(`今の会社のランクでは、${maxStaff(s)}人までです`)
      hireTemp(s, cmd.days)
      return ok
    }
    case 'buyTech': {
      const why = buyTech(s, cmd.id)
      return why ? ng(why) : ok
    }
    case 'stopTech': {
      const why = stopTech(s, cmd.id)
      return why ? ng(why) : ok
    }
    case 'hearVoice': {
      const v = s.voices?.find((x) => x.id === cmd.id)
      if (!v || v.heard) return ng('もう聞きました')
      v.heard = true
      return ok
    }
    case 'ackCard': {
      const id = s.progress.cardQueue.shift()
      if (id) s.progress.cardsSeen.push(id)
      return ok
    }
  }
}
