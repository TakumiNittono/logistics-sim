/**
 * 引当を事務所が自分で押す（ADR-0063）。
 * 設定「引当の出し方」を「事務所が引当ボタンを押す」にすると、注文は引当されるまで誰も取りに行かない。
 * 引当：在庫が足りるか（期限のルール込み）を確かめ、足りる注文だけ「引当済」にしてピッキングの指示を出す。
 * 押し忘れても出荷が止まりきらないよう、今日の集荷の 2 時間前になると、事務員が代わりに引当する。
 * 「事務所の仕事を事務員に任せる」がオンでも、引当は自分で押す（自分で押したくて選ぶ設定なので）。
 */
import { secOfDay } from './calendar'
import { orderNo } from './codes'
import { pickupSec } from './flow'
import { shortages } from './orderflow'
import { tx } from './trace'
import type { GameState, Order } from './types'

export const CLERK_ALLOC_BEFORE = 2 * 3600

/** 事務所が引当ボタンを押す設定か */
export function allocByOffice(s: GameState): boolean {
  return s.settings.allocPlan === 'office' && s.company.wms === 'active'
}

/** この注文を作業員が取りに行ってよいか */
export function released(s: GameState, o: Order): boolean {
  return !allocByOffice(s) || !!o.rel
}

/** 在庫が足りるか（期限のルールで出せる分で数える）。足りなければ、足りない商品の名前 */
export function allocShort(s: GameState, o: Order): string | null {
  const bad = shortages(s, o).filter((x) => x.ok < x.need)
  return bad.length ? bad.map((x) => `${x.name}（あと ${x.need - x.ok} 個）`).join('・') : null
}

export type AllocResult = { ok: number; short: { id: string; why: string }[] }

/**
 * 引当ボタン：選んだ注文を引当する。
 * 在庫が足りない注文も引当には回す（WMS が「引当不足」とし、欠品＝入荷待ちになる。入荷したら自動で引当し直す）
 */
export function allocate(s: GameState, ids: string[], who: string): AllocResult {
  const r: AllocResult = { ok: 0, short: [] }
  const want = new Set(ids)
  // 同じ在庫を 2 つの注文に回さないよう、ここで押さえた分を数えておく
  const used = new Map<string, number>()
  for (const o of s.orders) {
    if (!want.has(o.id) || o.status !== 'waiting' || o.rel) continue
    o.rel = true
    const short = shortages(s, o).filter((x) => x.ok - (used.get(x.skuId) ?? 0) < x.need)
    if (short.length) {
      const why = short.map((x) => `${x.name}（使える ${Math.max(0, x.ok - (used.get(x.skuId) ?? 0))} 個／必要 ${x.need} 個）`).join('・')
      r.short.push({ id: o.id, why })
      tx(s, { kind: 'alloc', who, from: 'pc', to: 'wms', ref: o.id, table: '受注（引当）', before: '引当待ち', after: '引当不足', text: `${orderNo(o.id)} を引当 → 在庫が足りない：${why}。欠品（入荷待ち）になり、入荷したら WMS が引当し直す` })
      continue
    }
    for (const l of o.lines) used.set(l.skuId, (used.get(l.skuId) ?? 0) + l.qty)
    r.ok++
    tx(s, { kind: 'alloc', who, from: 'pc', to: 'wms', ref: o.id, table: '受注（引当）', before: '引当待ち', after: '引当済', text: `${orderNo(o.id)} を引当：在庫を押さえ、ピッキングの指示を作った（手の空いた人のハンディに出る）` })
  }
  return r
}

/** 押し忘れの代わり：今日の集荷の 2 時間前を過ぎた、今日締めの注文は事務員が引当する */
export function clerkAllocate(s: GameState): void {
  if (!allocByOffice(s)) return
  const today = Math.floor(s.time / 86400)
  const late = secOfDay(s.time) >= pickupSec(s, today) - CLERK_ALLOC_BEFORE
  const ids = s.orders.filter((o) => o.status === 'waiting' && !o.rel && late && o.dueDay <= today).map((o) => o.id)
  if (ids.length === 0) return
  const r = allocate(s, ids, '事務員')
  if (r.ok > 0)
    tx(s, { kind: 'alloc', who: '事務員', from: 'pc', to: 'wms', ref: 'alloc', table: '受注（引当）', before: '引当待ち', after: `引当済 ${r.ok} 件`, text: `今日の集荷まで 2 時間を切ったのに引当されていない注文 ${r.ok} 件を、事務員が代わりに引当した（出荷に間に合わせるため）` })
}
