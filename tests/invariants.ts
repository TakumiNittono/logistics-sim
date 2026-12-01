/** すべての時点で成り立つはずのこと（docs/01 §6・指示書 20）。破れていたら理由の一覧を返す */
import { ACCOUNTS, balanceSheet, balances } from '../src/sim/ledger'
import { unitsInCustody } from '../src/sim/reports'
import type { GameState } from '../src/sim/types'

export function violations(s: GameState): string[] {
  const out: string[] = []
  // 1. 仕訳はすべて貸借一致
  for (const e of s.ledger) {
    const d = e.lines.reduce((a, l) => a + l.debit, 0)
    const c = e.lines.reduce((a, l) => a + l.credit, 0)
    if (d !== c) out.push(`仕訳 ${e.id} が貸借不一致`)
  }
  // 2. 資産 ＝ 負債 ＋ 純資産
  const bs = balanceSheet(s)
  if (bs.totalAssets !== bs.totalLiabilities + bs.totalEquity) out.push(`BS 不一致 ${bs.totalAssets} vs ${bs.totalLiabilities + bs.totalEquity}`)
  const b = balances(s)
  // 3. 売上は作業実績からだけ生まれる（入金や請求で増えない・二重に計上しない）
  const revenue = (Object.keys(ACCOUNTS) as (keyof typeof ACCOUNTS)[]).filter((k) => ACCOUNTS[k].kind === 'revenue').reduce((a, k) => a + b[k], 0)
  const posted = s.workRecords.filter((r) => r.posted).reduce((a, r) => a + r.amount, 0) + (s.counters.archivedRevenue ?? 0)
  if (revenue !== posted) out.push(`売上 ${revenue} ≠ 計上済みの作業実績 ${posted}`)
  // 4. 未請求売掛金 ＝ 計上済みで未請求の実績、売掛金 ＝ 未入金の請求書
  const unbilled = s.workRecords.filter((r) => r.posted && r.invoiceId === null).reduce((a, r) => a + r.amount, 0)
  if (b.unbilledAR !== unbilled) out.push(`未請求売掛金 ${b.unbilledAR} ≠ ${unbilled}`)
  const unpaid = s.invoices.filter((i) => i.paidT === null && !i.factored).reduce((a, i) => a + i.amount, 0)
  if (b.ar !== unpaid) out.push(`売掛金 ${b.ar} ≠ 未入金の請求 ${unpaid}`)
  for (const inv of s.invoices) {
    const sum = s.workRecords.filter((r) => r.invoiceId === inv.id).reduce((a, r) => a + r.amount, 0)
    // 入金が終わった古い請求書の実績は消している（flow.ts pruneRecords）
    if (sum !== inv.amount && !(inv.paidT !== null && sum === 0)) out.push(`請求書 ${inv.id} の金額が実績と違う`)
  }
  // 5. 借入金の残高
  const loans = s.loans.reduce((a, l) => a + l.balance, 0)
  if (b.loan !== loans) out.push(`借入金 ${b.loan} ≠ ${loans}`)
  // 6. 物の数：入った数 − 出た数 − 引き取られた数 ＝ 倉庫の中にある数（SKU ごと）
  const custody = unitsInCustody(s)
  const skus = new Set([...Object.keys(s.counters.unitsIn), ...Object.keys(custody)])
  for (const id of skus) {
    const expect = (s.counters.unitsIn[id] ?? 0) - (s.counters.unitsOut[id] ?? 0) - (s.counters.unitsRemoved[id] ?? 0)
    if ((custody[id] ?? 0) !== expect) out.push(`数が合わない ${id}: 中にある ${custody[id] ?? 0} / 計算 ${expect}`)
  }
  // 7. 区画：マイナスにならない・容量を超えない・予約もマイナスにならない
  for (const sl of Object.values(s.slots)) {
    if (sl.actual < 0 || sl.incoming < 0 || sl.outgoing < 0 || sl.book < 0) out.push(`区画 ${sl.id} がマイナス`)
    if (sl.skuId && sl.actual + sl.incoming > s.skus[sl.skuId].unitsPerSlot) out.push(`区画 ${sl.id} が容量オーバー`)
    if (sl.actual > 0 && !sl.skuId) out.push(`区画 ${sl.id} に物があるのに商品が空`)
  }
  for (const l of s.staging) if (l.actual < 0 || l.cases < 0) out.push(`入荷場 ${l.id} がマイナス`)
  // 8. 同じ注文を二度出荷しない（出荷作業料の件数 ＝ 出荷した注文の数）
  const pickpackQty = s.workRecords.filter((r) => r.kind === 'pickpack').reduce((a, r) => a + r.qty, 0) + (s.counters.archivedPickpack ?? 0) + (s.counters.leakedPickpack ?? 0)
  if (pickpackQty !== s.counters.shippedOrders) out.push(`出荷作業料 ${pickpackQty}件 ≠ 出荷した注文 ${s.counters.shippedOrders}件`)
  const ids = new Set<string>()
  for (const o of s.orders) {
    if (ids.has(o.id)) out.push(`注文 ${o.id} が重複`)
    ids.add(o.id)
  }
  // 9. 梱包台を二人が使っていない
  const busy = s.tables.map((t) => t.busyBy).filter(Boolean)
  if (new Set(busy).size !== busy.length) out.push('梱包台の取り合い')
  return out
}
