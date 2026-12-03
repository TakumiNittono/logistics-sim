/** 作業実績 → 売上計上（未請求売掛金）→ 月末の請求（売掛金）→ 入金（ADR-0006） */
import { config, DAY, HOUR } from './config'
import * as rng from './rng'
import { addEffect, has } from './wms'
import { dateAfterMonths, dayIndex, monthKey, toDate } from './calendar'
import { plForMonth, post } from './ledger'
import { card, notify } from './notify'
import { schedule } from './queue'
import type { AccountId, GameState, WorkRecord } from './types'

const REV: Record<WorkRecord['kind'], AccountId> = {
  base: 'revBase',
  inbound: 'revInbound',
  storage: 'revStorage',
  pickpack: 'revPickPack',
  returns: 'revReturn',
}
const LABEL: Record<WorkRecord['kind'], string> = {
  base: '基本料',
  inbound: '入荷検品',
  storage: '保管料',
  pickpack: 'ピッキング・梱包',
  returns: '返品処理',
}

/** 作業実績を 1 件足す。同じ日・同じ顧客・同じ種類はまとめる */
export function record(s: GameState, customerId: string, kind: WorkRecord['kind'], qty: number, amount: number): void {
  if (amount <= 0) return
  // 紙の控えを集計する時の付け漏れ（請求データ連携があれば起きない）。基本料は契約書どおりなので漏れない
  if (kind !== 'base') {
    if (has(s, 'billing')) addEffect(s, 'billing', 0, amount * config.wms.billingLeakRate)
    else if (rng.chance(s, config.wms.billingLeakRate)) {
      s.wms.billingLeak += amount
      if (kind === 'pickpack') s.counters.leakedPickpack = (s.counters.leakedPickpack ?? 0) + qty
      return
    }
  }
  const day = dayIndex(s.time)
  // 今日の行は後ろの方にある（同じ荷主・種類・日の未計上の行は 1 つだけ）ので、後ろから探す
  let r: WorkRecord | undefined
  for (let i = s.workRecords.length - 1; i >= 0 && !r; i--) {
    const x = s.workRecords[i]
    if (!x.posted && x.customerId === customerId && x.kind === kind && x.day === day) r = x
  }
  if (r) {
    r.qty += qty
    r.amount += amount
  } else {
    s.workRecords.push({ id: `wr${s.idSeq++}`, customerId, day, kind, qty, amount, posted: false, invoiceId: null })
  }
}

/** まだ売上にしていない実績を仕訳にする（1日の終わり）。posted の印で二重計上を防ぐ */
export function postRecords(s: GameState): void {
  const groups = new Map<string, WorkRecord[]>()
  for (const r of s.workRecords) {
    if (r.posted) continue
    const k = r.customerId
    groups.set(k, [...(groups.get(k) ?? []), r])
  }
  for (const [cid, rs] of groups) {
    const c = s.customers.find((x) => x.id === cid)!
    const byKind = new Map<WorkRecord['kind'], number>()
    for (const r of rs) byKind.set(r.kind, (byKind.get(r.kind) ?? 0) + r.amount)
    const total = rs.reduce((a, r) => a + r.amount, 0)
    const lines: Array<[AccountId, number, number]> = [['unbilledAR', total, 0]]
    for (const [k, amt] of byKind) lines.push([REV[k], 0, amt])
    post(s, `${c.name}：${[...byKind.keys()].map((k) => LABEL[k]).join('・')}の売上`, lines, { tag: '売上の計上' })
    for (const r of rs) r.posted = true
    c.stats.revenue += total
  }
}

/** 月末：その月の売上を締めて請求書を出す。invoiceId の印で二重請求を防ぐ */
export function issueInvoices(s: GameState): void {
  const month = monthKey(s.time)
  const g = toDate(s.time)
  for (const c of s.customers) {
    const rs = s.workRecords.filter((r) => r.customerId === c.id && r.posted && r.invoiceId === null)
    const amount = rs.reduce((a, r) => a + r.amount, 0)
    if (amount <= 0) continue
    const dueT = dateAfterMonths(g.y, g.m, c.payTerms.monthsAfter, c.payTerms.day) + 10 * HOUR
    const inv = { id: `inv${s.idSeq++}`, customerId: c.id, month, amount, issuedT: s.time, dueT, paidT: null }
    s.invoices.push(inv)
    for (const r of rs) r.invoiceId = inv.id
    post(s, `${c.name} に ${g.m}月分を請求`, [['ar', amount, 0], ['unbilledAR', 0, amount]], { tag: '請求' })
    schedule(s, dueT, 'invoiceDue', { id: inv.id })
    const due = toDate(dueT)
    notify(s, `${c.name} に ${g.m}月分 ${amount.toLocaleString()}円を請求しました（入金は ${due.m}月${due.d}日）`, 'info')
  }
  card(s, 'firstInvoice')
}

export function receivePayment(s: GameState, invoiceId: string): void {
  const inv = s.invoices.find((i) => i.id === invoiceId)
  if (!inv || inv.paidT !== null) return
  inv.paidT = s.time
  const c = s.customers.find((x) => x.id === inv.customerId)!
  if (inv.factored) {
    // ファクタリングで売った請求書：お客さんのお金は買い取った会社へ（自社の現金は増えない）
    notify(s, `${c.name} の ${inv.month.slice(5)}月分は、ファクタリング会社へ入金されました`, 'info')
    return
  }
  post(s, `${c.name} から ${inv.month.slice(5)}月分の入金`, [['cash', inv.amount, 0], ['ar', 0, inv.amount]], { cf: 'operating', tag: '顧客からの入金' })
  notify(s, `${c.name} から ${inv.amount.toLocaleString()}円が入金されました`, 'good')
  card(s, 'firstPayment')
}

/** 月末の基本料（契約した月は日割り） */
export function baseFees(s: GameState): void {
  const g = toDate(s.time)
  const monthStart = s.time - (g.d - 1) * DAY - (s.time % DAY)
  const days = g.d
  for (const c of s.customers) {
    if (c.status !== 'active' || c.startT === null) continue
    const from = Math.max(c.startT, monthStart)
    const activeDays = Math.max(0, Math.round((s.time - from) / DAY))
    const fee = Math.floor((c.prices.baseFee * Math.min(days, activeDays)) / days)
    record(s, c.id, 'base', 1, fee)
  }
}

// ───────── 荷主別の採算（ADR-0060） ─────────

export const KIND_LABEL = LABEL

export type ProfitRow = {
  customerId: string
  name: string
  revenue: number
  labor: number
  space: number
  material: number
  profit: number
  /** 作業時間（時間） */
  hours: number
  why: string
}

/**
 * 締めた月の、荷主ごとの もうけ。費用はその月の実際の費用を分ける（目安）：
 * 人の費用（給料・社会保険）は作業時間の割合、場所の費用（家賃・設備の償却・光熱費）は保管した区画×日の割合、資材は出荷件数の割合。
 * 社長の給料・WMS・保険・利息などの会社全体の費用は分けない（common に出す）
 */
export function clientProfit(s: GameState, month: string): { rows: ProfitRow[]; common: number } | null {
  const m = s.months.find((x) => x.month === month)
  if (!m?.clients) return null
  const pl = plForMonth(s, month)
  const ex = (ids: AccountId[]) => pl.expenses.filter((e) => ids.includes(e.id)).reduce((a, e) => a + e.amount, 0)
  const laborPool = ex(['expSalary', 'expSocial'])
  const spacePool = ex(['expRent', 'expDepreciation', 'expUtilities'])
  const matPool = ex(['expSupplies'])
  const cs = Object.entries(m.clients)
  const sum = (f: (x: (typeof cs)[number][1]) => number) => cs.reduce((a, [, x]) => a + f(x), 0)
  const totSec = sum((x) => x.sec)
  const totSlot = sum((x) => x.qty.storage ?? 0)
  const totShip = sum((x) => x.qty.pickpack ?? 0)
  const share = (pool: number, v: number, tot: number) => (tot > 0 ? Math.round((pool * v) / tot) : 0)
  const rows: ProfitRow[] = cs.map(([cid, x]) => {
    const revenue = Object.values(x.rev).reduce((a, v) => a + (v ?? 0), 0)
    const labor = share(laborPool, x.sec, totSec)
    const space = share(spacePool, x.qty.storage ?? 0, totSlot)
    const material = share(matPool, x.qty.pickpack ?? 0, totShip)
    const profit = revenue - labor - space - material
    const ship = x.qty.pickpack ?? 0
    let why: string
    if (profit >= 0) why = revenue > 0 && profit / revenue > 0.3 ? 'よく もうかっている' : '黒字'
    else if (labor >= space && labor >= material)
      why = ship > 0 ? `人の費用が多い（1 件に約 ${Math.round(x.sec / 60 / ship)} 分）→ 作業を速く／出荷の単価を上げる` : '人の費用が多い → 作業を速く／単価を上げる'
    else if (space >= material) why = '場所の費用が多い（棚をたくさん使うのに保管料が安い）→ 保管料を上げる／動かない在庫を減らしてもらう'
    else why = '資材の費用が多い → 資材代をもらう'
    return { customerId: cid, name: s.customers.find((c) => c.id === cid)?.name ?? cid, revenue, labor, space, material, profit, hours: Math.round(x.sec / 360) / 10, why }
  })
  rows.sort((a, b) => a.profit - b.profit)
  const common = pl.totalExpense - laborPool - spacePool - matPool
  return { rows, common }
}
