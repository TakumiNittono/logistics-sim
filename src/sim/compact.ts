/**
 * ずっと遊んでもセーブが大きくなりすぎないように、月末に古いデータを小さくまとめる（docs/07 §8）。
 * 消すのは「もう使わない細かい記録」だけ。月ごと・年ごとの PL・BS・CF の数字は 1 円も変わらない。
 *  - 仕訳：前の期より古いものは「月 × 出来事の種類 × CF の区分」ごとに 1 本にまとめる（科目ごとの差し引き）
 *  - 断った・期限切れの見積：60 日たったら、その見積の商品の情報ごと消す（一度も物を預かっていない）
 *  - 入荷：終わってから 30 日たったものは消す
 */
import { DAY } from './config'
import { monthKey } from './calendar'
import type { AccountId, GameState, JournalEntry, JournalLine } from './types'

const KEEP_LEDGER_DAYS = 400

export function compact(s: GameState): void {
  compactLedger(s)
  dropOldProspects(s)
  dropEndedSkus(s)
  s.inbounds = s.inbounds.filter((i) => i.status !== 'done' || s.time - i.arriveT < 30 * DAY)
}

/** cut より前の仕訳をまとめる（ふだんは：今の期より前で、しかも 400 日より前） */
export function compactLedger(s: GameState, cut = Math.min(s.fiscal.startT, s.time - KEEP_LEDGER_DAYS * DAY)): number {
  if (cut <= 0) return 0
  const old: JournalEntry[] = []
  const rest: JournalEntry[] = []
  for (const e of s.ledger) (e.t < cut && !e.memo.endsWith('（まとめ）') ? old : rest).push(e)
  if (old.length < 50) return 0
  const groups = new Map<string, { first: JournalEntry; n: number; net: Map<AccountId, number> }>()
  for (const e of old) {
    const key = `${monthKey(e.t)}|${e.tag ?? e.memo}|${e.cf ?? ''}`
    let g = groups.get(key)
    if (!g) groups.set(key, (g = { first: e, n: 0, net: new Map() }))
    g.n++
    for (const l of e.lines) g.net.set(l.account, (g.net.get(l.account) ?? 0) + l.debit - l.credit)
  }
  const merged: JournalEntry[] = []
  for (const g of groups.values()) {
    const lines: JournalLine[] = []
    for (const [account, v] of g.net) if (v !== 0) lines.push({ account, debit: v > 0 ? v : 0, credit: v < 0 ? -v : 0 })
    if (lines.length === 0) continue
    const e = g.first
    merged.push({ id: e.id, t: e.t, memo: g.n > 1 ? `${e.tag ?? e.memo} ${g.n}件（まとめ）` : e.memo, lines, cf: e.cf, tag: e.tag })
  }
  merged.sort((a, b) => a.t - b.t || a.id - b.id)
  s.ledger = [...merged, ...rest]
  return old.length - merged.length
}

function dropOldProspects(s: GameState): void {
  const gone = s.customers.filter((c) => (c.status === 'declined' || c.status === 'expired') && c.startT === null && s.time - c.offeredT > 60 * DAY)
  if (gone.length === 0) return
  const ids = new Set(gone.map((c) => c.id))
  for (const c of gone) for (const id of c.skuIds) delete s.skus[id]
  s.customers = s.customers.filter((c) => !ids.has(c.id))
}

/** 契約が終わって半年たった荷主の商品マスタを消す（棚・入荷場・注文・入荷予定に残っていない物だけ）。荷主の名前と請求の記録は残す */
function dropEndedSkus(s: GameState): void {
  const ended = s.customers.filter((c) => c.status === 'ended' && c.endT !== null && s.time - c.endT > 180 * DAY && c.skuIds.length > 0)
  if (ended.length === 0) return
  const used = new Set<string>()
  for (const sl of Object.values(s.slots)) {
    if (sl.skuId) used.add(sl.skuId)
    if (sl.bookSkuId) used.add(sl.bookSkuId)
  }
  for (const l of s.staging) used.add(l.skuId)
  for (const o of s.orders) for (const l of o.lines) used.add(l.skuId)
  for (const ib of s.inbounds) for (const l of ib.lines) used.add(l.skuId)
  for (const c of ended) {
    const keep = c.skuIds.filter((id) => used.has(id))
    for (const id of c.skuIds) if (!used.has(id)) delete s.skus[id]
    c.skuIds = keep
  }
}
