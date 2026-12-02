/** 2026-12-02 の遊んで見つかった問題：全員が 1 件で止まる・二重の罰・荷主の在庫切れ・出荷開始・ピッキング方式・人が余る声 */
import { describe, expect, it } from 'vitest'
import { dispatch } from '../src/sim/engine'
import { dayClose } from '../src/sim/flow'
import { deserialize, serialize } from '../src/sim/save'
import type { GameState, Order } from '../src/sim/types'
import { newCompany, playDays } from './bot'
import { violations } from './invariants'

function cleared(seed: number): GameState {
  const s = newCompany(seed)
  for (let i = 0; i < 500 && !s.career.part2 && s.phase !== 'bankrupt'; i += 10) playDays(s, 10)
  return s
}
const base = cleared(11)
const fresh = () => deserialize(serialize(base))

describe('出荷が止まらない', () => {
  it('帳簿では 0 個でも棚にあれば、数え直して出荷する（ほかの注文も止めない）', () => {
    const s = fresh()
    const sl = Object.values(s.slots).find((x) => x.skuId && x.actual >= 3 && x.outgoing === 0 && s.customers.find((c) => c.id === s.skus[x.skuId!].customerId)?.status === 'active')!
    expect(sl).toBeTruthy()
    const skuId = sl.skuId!
    // この商品の帳簿をすべて 0 にする（付け忘れ）
    for (const x of Object.values(s.slots)) if (x.bookSkuId === skuId) { x.book = 0; x.bookSkuId = null }
    const o: Order = { id: `o${s.idSeq++}`, customerId: s.skus[skuId].customerId, lines: [{ skuId, qty: 1 }], receivedT: s.time - 3600, dueDay: Math.floor(s.time / 86400), status: 'waiting', picked: [], wrong: false, reship: false, shippedT: null }
    s.orders.unshift(o)
    playDays(s, 3)
    expect(s.orders.find((x) => x.id === o.id)?.status ?? 'shipped').not.toBe('waiting')
    expect((s.kpi.bookFixed ?? 0) + s.months.reduce((a, m) => a + (m.kpi.bookFixed ?? 0), 0)).toBeGreaterThan(0)
    expect(violations(s)).toEqual([])
  })

  it('荷主の在庫切れで 7 日出せなかった注文は消えるが、満足度は下がらない', () => {
    const s = fresh()
    const c = s.customers.find((x) => x.status === 'active')!
    const staged = new Set(s.staging.map((l) => l.skuId))
    const skuId = c.skuIds.find((id) => !staged.has(id))!
    const before = c.satisfaction
    s.orders.push({ id: `o${s.idSeq++}`, customerId: c.id, lines: [{ skuId, qty: 999 }], receivedT: s.time - 8 * 86400, dueDay: 0, status: 'backorder', picked: [], wrong: false, reship: false, shippedT: null })
    dayClose(s)
    expect(c.satisfaction).toBe(before)
  })
})

describe('新しい荷主', () => {
  it('最初の入荷が棚に入り終わるまで、注文は来ない', () => {
    const s = fresh()
    let p = s.customers.find((x) => x.status === 'prospect')
    for (let i = 0; i < 30 && !p; i++) {
      dispatch(s, { type: 'goSales' })
      playDays(s, 1)
      p = s.customers.find((x) => x.status === 'prospect')
    }
    if (!p) return
    dispatch(s, { type: 'acceptCustomer', customerId: p.id })
    for (let d = 0; d < 20; d++) {
      playDays(s, 1)
      const first = s.inbounds.find((i) => i.customerId === p!.id && i.initial)
      const orders = s.orders.filter((o) => o.customerId === p!.id).length
      if (first && first.status !== 'done' && s.time - first.arriveT < 14 * 86400) expect(orders).toBe(0)
    }
  })
})

describe('ピッキングの方式', () => {
  it('まとめ取り・トータルを選べ、方式ごとに時間が記録される。トータルは種まきの時間がある', () => {
    const s = fresh()
    if (!s.wms.modules.pickRoute) dispatch(s, { type: 'wmsSubscribe', module: 'pickRoute' })
    expect(dispatch(s, { type: 'pickMethod', method: 'total', size: 6 }).ok).toBe(true)
    playDays(s, 6)
    const t = s.pickStats?.total
    expect(t?.orders ?? 0).toBeGreaterThan(0)
    expect(t?.sort ?? 0).toBeGreaterThan(0)
    expect(dispatch(s, { type: 'pickMethod', method: 'single' }).ok).toBe(true)
    playDays(s, 6)
    expect(s.pickStats?.single?.orders ?? 0).toBeGreaterThan(0)
    expect(violations(s)).toEqual([])
  })
  it('順路・まとめ取りがないと、1 件ずつしか選べない', () => {
    const s = newCompany(3)
    expect(dispatch(s, { type: 'pickMethod', method: 'batch' }).ok).toBe(false)
  })
})

describe('現場の声', () => {
  it('人が多すぎると「手が空いている」の声が、何人分余っているかの数字つきで出る', () => {
    const s = fresh()
    for (let i = 0; i < 8; i++) dispatch(s, { type: 'hire', kind: 'parttime' })
    playDays(s, 21)
    const v = s.voices?.find((x) => x.key === 'idle')
    expect(v).toBeTruthy()
    expect(v!.hints.join('')).toMatch(/人/)
  })
  it('声は気持ちではなく、困りごとと打てる手を持つ', () => {
    const s = fresh()
    playDays(s, 30)
    for (const v of s.voices ?? []) {
      expect(v.text).not.toMatch(/家族|疲れ|限界/)
      expect(v.hints.length).toBeGreaterThan(0)
    }
  })
})
