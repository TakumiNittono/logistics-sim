/** 事務所の仕事（例外処理）：取消・連携停止・取込エラー・在庫差異の承認・送り状エラー・引当不足（ADR-0047） */
import { describe, expect, it } from 'vitest'
import { DAY, HOUR } from '../src/sim/config'
import { advanceTo, dispatch } from '../src/sim/engine'
import { act, interceptOrder, OFFICE, onOfficeEvent, openItems, unseenItems } from '../src/sim/office'
import { deserialize, serialize } from '../src/sim/save'
import type { GameState, Order } from '../src/sim/types'
import { cycleCountRack } from '../src/sim/wms'
import { newCompany, playDays } from './bot'
import { violations } from './invariants'

let base: string | null = null
/** WMS が動いていて、注文が流れている会社（毎回同じ状態から） */
function company(): GameState {
  if (!base) {
    const s = newCompany(1)
    for (let i = 0; i < 400 && s.company.wms !== 'active'; i += 10) playDays(s, 10)
    playDays(s, 3)
    base = serialize(s)
  }
  const s = deserialize(base)
  s.settings.officeAuto = false
  s.settings.pauseOnCard = false
  // 平日の 11 時（作業中）まで進める
  for (let i = 0; i < 20; i++) {
    const day = Math.floor(s.time / DAY)
    const dow = new Date(day * DAY * 1000).getUTCDay()
    if (dow >= 1 && dow <= 5 && s.time % DAY < 11 * HOUR) break
    advanceTo(s, (day + 1) * DAY + 9 * HOUR)
  }
  advanceTo(s, Math.floor(s.time / DAY) * DAY + 11 * HOUR)
  return s
}

/** いちばん新しい項目（自動プレイで前に起きた項目と区別する） */
function newest(s: GameState, kind: string) {
  return [...s.office!.items].reverse().find((x) => x.kind === kind)!
}

function forceCancel(s: GameState, o: Order) {
  onOfficeEvent(s, { a: 'gen', k: 'cancelReq' })
  const it = newest(s, 'cancelReq')
  it.orderIds = [o.id]
  return it
}

describe('事務所の仕事（例外処理）', () => {
  it('出荷取消：引当前なら取り消すだけ、梱包済みなら箱を開けて棚入れ待ちへ（物の数は合ったまま）', () => {
    const s = company()
    expect(s.company.wms).toBe('active')
    const w = s.orders.find((o) => o.status === 'waiting')!
    const it = forceCancel(s, w)
    expect(unseenItems(s).length).toBeGreaterThan(0)
    expect(dispatch(s, { type: 'officeAct', id: it.id, choice: 'cancel' }).ok).toBe(true)
    expect(s.orders.some((o) => o.id === w.id)).toBe(false)
    expect(it.good).toBe(true)
    // 梱包済みになるまで進めて、取り消す
    for (let i = 0; i < 40 && !s.orders.some((o) => o.status === 'packed'); i++) advanceTo(s, s.time + 600)
    const p = s.orders.find((o) => o.status === 'packed')!
    expect(p).toBeTruthy()
    const lots = s.staging.length
    expect(dispatch(s, { type: 'cancelOrder', orderId: p.id }).ok).toBe(true)
    expect(s.orders.some((o) => o.id === p.id)).toBe(false)
    expect(s.parcels.some((x) => x.orderId === p.id)).toBe(false)
    expect(s.staging.length).toBeGreaterThan(lots)
    expect(violations(s)).toEqual([])
    advanceTo(s, s.time + DAY)
    expect(violations(s)).toEqual([])
  })

  it('出荷取消：ピッキング中なら梱包台で止めて、出荷しない', () => {
    const s = company()
    for (let i = 0; i < 40 && !s.orders.some((o) => o.status === 'picking'); i++) advanceTo(s, s.time + 300)
    const o = s.orders.find((x) => x.status === 'picking')!
    expect(dispatch(s, { type: 'cancelOrder', orderId: o.id }).ok).toBe(true)
    expect(o.stop).toBe(true)
    advanceTo(s, Math.floor(s.time / DAY) * DAY + 18 * HOUR)
    expect(s.orders.some((x) => x.id === o.id)).toBe(false)
    expect((s.shipped ?? []).some((x) => x.id === o.id)).toBe(false)
    expect(s.staging.some((l) => l.inboundId === `cancel-${o.id}`) || s.slots).toBeTruthy()
    expect(violations(s)).toEqual([])
  })

  it('受注連携が止まると注文は来ないだけ。90 分後に気づき、CSV 手取込で全部入る', () => {
    const s = company()
    onOfficeEvent(s, { a: 'gen', k: 'linkDown' })
    const it = newest(s, 'linkDown')
    expect(openItems(s).includes(it)).toBe(false) // まだ気づいていない
    advanceTo(s, it.visibleT + 1)
    expect(openItems(s).includes(it)).toBe(true)
    // 注文の少ない荷主だと 90 分で 1 件も来ないことがある（期限の 2 時間の中で待つ）
    for (let i = 0; i < 3 && it.held!.length === 0; i++) advanceTo(s, s.time + 30 * 60)
    const held = it.held!.length
    expect(held).toBeGreaterThan(0)
    expect(s.orders.some((o) => it.held!.includes(o))).toBe(false)
    expect(dispatch(s, { type: 'manualImport', customerId: it.customerId }).ok).toBe(true)
    advanceTo(s, s.time + 31 * 60)
    expect(it.status).toBe('done')
    expect(it.good).toBe(true)
    expect(it.held!.every((o) => s.orders.includes(o) || o.status === 'shipped')).toBe(true)
    expect(s.office!.down[it.customerId]).toBeUndefined()
    expect(violations(s)).toEqual([])
  })

  it('取込エラー：推測で直すと、検品では気づけない誤出荷になることがある。確認すれば対応表に入る', () => {
    const s = company()
    const old = OFFICE.importError
    OFFICE.importError = 1
    const c = s.customers.find((x) => x.status === 'active' && !x.b2b)!
    const o: Order = { id: `o${s.idSeq++}`, customerId: c.id, lines: [{ skuId: c.skuIds[0], qty: 1 }], receivedT: s.time, dueDay: Math.floor(s.time / DAY), status: 'waiting', picked: [], wrong: false, reship: false, shippedT: null }
    expect(interceptOrder(s, c, o)).toBe(true)
    OFFICE.importError = old
    const it = newest(s, 'importError')
    expect(it.badCode).toBeTruthy()
    act(s, it.id, 'ask')
    expect(it.status).toBe('waiting')
    advanceTo(s, s.time + HOUR + 60)
    expect(it.status).toBe('done')
    expect(s.orders.includes(o)).toBe(true)
    expect(s.office!.mapped[c.id]).toBeGreaterThan(0)
  })

  it('在庫差異は承認制：承認までその区画から引当しない。2 回数えると帳簿が実物に合う', () => {
    const s = company()
    const sl = Object.values(s.slots).find((x) => x.actual > 3 && x.bookSkuId === x.skuId && x.outgoing === 0)!
    sl.book += 2
    const rack = s.racks.find((r) => r.id === sl.rackId)!
    cycleCountRack(s, { id: 't-x', type: 'cycle', status: 'active', assignee: null, createdT: s.time, rackId: rack.id, priority: 2 })
    const it = newest(s, 'adjust')
    expect(it).toBeTruthy()
    expect(sl.hold).toBe(true)
    expect(sl.book).not.toBe(sl.actual)
    act(s, it.id, 'recount')
    advanceTo(s, s.time + 21 * 60)
    expect(it.status).toBe('done')
    expect(sl.hold).toBe(false)
    expect(sl.book).toBe(sl.actual)
    expect(violations(s)).toEqual([])
  })

  it('送り状エラーの荷物は集荷に積めない。住所を確かめれば出せる', () => {
    const s = company()
    for (let i = 0; i < 40 && !s.orders.some((o) => o.status === 'packed'); i++) advanceTo(s, s.time + 600)
    onOfficeEvent(s, { a: 'gen', k: 'labelError' })
    const it = newest(s, 'labelError')
    const o = s.orders.find((x) => x.id === it.orderIds![0])!
    expect(o.hold).toBe(it.id)
    act(s, it.id, 'ask')
    advanceTo(s, s.time + 46 * 60)
    expect(o.hold).toBeUndefined()
    expect(violations(s)).toEqual([])
  })

  it('対応しないで放っておいても、期限で事務所が遅れて対応し、物とお金の数は合ったまま', () => {
    const s = company()
    const n0 = s.office!.items.length
    for (const k of ['cancelReq', 'linkDown', 'labelError']) onOfficeEvent(s, { a: 'gen', k })
    const mine = s.office!.items.slice(n0)
    expect(mine.length).toBeGreaterThan(0)
    advanceTo(s, s.time + 4 * DAY)
    for (const it of mine) expect(it.status).toBe('done')
    expect(mine.some((x) => x.by === 'late')).toBe(true)
    expect(violations(s)).toEqual([])
  })

  it('事務所に任せると、時間は止まらず事務員がふつうの対応をする', () => {
    const s = company()
    s.settings.officeAuto = true
    onOfficeEvent(s, { a: 'gen', k: 'cancelReq' })
    const it = newest(s, 'cancelReq')
    expect(unseenItems(s)).toEqual([])
    advanceTo(s, s.time + HOUR)
    expect(it.status).not.toBe('open')
    expect(it.by).toBe('auto')
  })

  it('古いセーブ（事務所の項目がない）でも読み込んで続けられる', () => {
    const s = company()
    const raw = JSON.parse(serialize(s))
    delete raw.office
    const t = deserialize(JSON.stringify(raw))
    advanceTo(t, t.time + 2 * DAY)
    expect(violations(t)).toEqual([])
  })
})
