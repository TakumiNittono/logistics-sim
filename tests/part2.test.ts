/** 第2部（docs/07）：返品・賞味期限・繁忙期・法人・AI・ランクと挑戦・古いセーブ */
import { describe, expect, it } from 'vitest'
import { DAY } from '../src/sim/config'
import { dispatch, SAVE_VERSION } from '../src/sim/engine'
import { deserialize, serialize } from '../src/sim/save'
import type { GameState } from '../src/sim/types'
import { has } from '../src/sim/wms'
import { demandMult } from '../src/sim/part2'
import { accuracy, aiFactor } from '../src/sim/ai'
import { checkRank, newChallenges, rankRevenue, startAiEra, startPart2 } from '../src/sim/career'
import { advise } from '../src/sim/advice'
import { balances, cash, plForMonth } from '../src/sim/ledger'
import { compactLedger } from '../src/sim/compact'
import { newCompany, playDays } from './bot'
import { violations } from './invariants'

/** WMS が動いて第1部を終えたところ（自動プレイヤー） */
function cleared(seed: number): GameState {
  const s = newCompany(seed)
  for (let i = 0; i < 500 && !s.career.part2 && s.phase !== 'bankrupt'; i += 10) playDays(s, 10)
  return s
}

const base = cleared(11)
const fresh = () => deserialize(serialize(base))

describe('第2部が始まる', () => {
  it('学習完了のあと、第2部とランク・挑戦が始まる', () => {
    expect(base.progress.cleared).toBe(true)
    expect(base.career.part2).toBe(true)
    expect(base.career.rank).toBeGreaterThanOrEqual(1)
    expect(base.career.challenges.filter((c) => c.state === 'open').length).toBe(3)
    expect(violations(base)).toEqual([])
  })

  it('月末に挑戦が判定され、次の 3 つが出る', () => {
    const s = fresh()
    const before = s.months.length
    playDays(s, 35)
    expect(s.months.length).toBeGreaterThan(before)
    expect(s.career.achieved + s.career.failed).toBeGreaterThan(0)
    expect(s.career.challenges.filter((c) => c.state === 'open').length).toBe(3)
  })
})

describe('返品', () => {
  it('戻ってきた物を検品して、良品は棚へ・不良は荷主へ。数と売上が合う', () => {
    const s = fresh()
    for (const c of s.customers) c.returnRate = 0.3
    playDays(s, 30)
    expect(s.kpi.returns! + s.months.at(-1)!.kpi.returns!).toBeGreaterThan(0)
    expect(s.ledger.some((e) => e.lines.some((l) => l.account === 'revReturn'))).toBe(true)
    expect(violations(s)).toEqual([])
  })

  it('返品管理があると、検品が速く、在庫に戻した記録を書き忘れない', () => {
    const s = fresh()
    for (const c of s.customers) c.returnRate = 0.3
    // 全員がハンディを持つように（人数は自動プレイの進み方で変わる）
    dispatch(s, { type: 'buyHandhelds', n: Math.max(4, s.staff.filter((w) => w.firedT === null).length + 3) })
    expect(dispatch(s, { type: 'wmsSubscribe', module: 'returns' }).ok).toBe(true)
    // 契約した後の書き忘れだけを数える（契約前に締めた月の分は除く）
    const mb = s.months.length
    const b0 = s.kpi.returnsLost ?? 0
    playDays(s, 30)
    const lost = s.months.slice(mb).reduce((a, m) => a + (m.kpi.returnsLost ?? 0), 0) - b0 + (s.kpi.returnsLost ?? 0)
    expect(lost).toBe(0)
    expect((s.wms.effect.returns?.sec ?? 0) + (s.months.at(-1)!.wmsEffect?.returns?.sec ?? 0)).toBeGreaterThan(0)
    expect(violations(s)).toEqual([])
  })
})

describe('賞味期限', () => {
  /** 期限を短くして、古い物が残りやすくする */
  function shortShelf(s: GameState) {
    for (const sku of Object.values(s.skus)) sku.shelfDays = 70
    const day = Math.floor(s.time / DAY)
    for (const sl of Object.values(s.slots)) if (sl.skuId && sl.actual > 0) sl.exp = day + 25 + (sl.actual % 30)
  }

  it('期限管理なし：古い物を出して苦情や廃棄が起きる（帳簿は合う）', () => {
    const s = fresh()
    shortShelf(s)
    playDays(s, 40)
    const k = [s.kpi, ...s.months.slice(-2).map((m) => m.kpi)]
    expect(k.reduce((a, x) => a + (x.expiryComplaints ?? 0) + (x.expired ?? 0), 0)).toBeGreaterThan(0)
    expect(violations(s)).toEqual([])
  })

  it('期限管理あり：出せない物は先に荷主へ返し、苦情はなしの時よりずっと少ない', () => {
    // 苦情は確率で起きるので「0〜1 件」とは決めず、同じ状態から期限管理なしで遊んだ時と比べる（期限切れの引き上げは、期限管理ありの方が多くて正しい）
    const bad = (s: GameState) => [s.kpi, ...s.months.slice(-2).map((m) => m.kpi)].reduce((a, x) => a + (x.expiryComplaints ?? 0), 0)
    const without = fresh()
    shortShelf(without)
    playDays(without, 40)
    const s = fresh()
    shortShelf(s)
    expect(dispatch(s, { type: 'wmsSubscribe', module: 'lot' }).ok).toBe(true)
    playDays(s, 40)
    const k = [s.kpi, ...s.months.slice(-2).map((m) => m.kpi)]
    expect(k.reduce((a, x) => a + (x.expiryComplaints ?? 0), 0)).toBeLessThanOrEqual(3)
    expect(bad(s)).toBeLessThan(bad(without))
    expect(violations(s)).toEqual([])
  })
})

describe('繁忙期と派遣', () => {
  it('第2部では 12 月の注文が増える', () => {
    const s = fresh()
    const dec = Date.UTC(2027, 11, 10) - Date.UTC(2027, 3, 1)
    expect(demandMult(s, (dec / 1000) | 0)).toBeGreaterThan(1.5)
  })
  it('派遣は期間が終わると来なくなる', () => {
    const s = fresh()
    const n = s.staff.length
    expect(dispatch(s, { type: 'hireTemp', days: 10 }).ok).toBe(true)
    expect(s.staff.length).toBe(n + 1)
    playDays(s, 16)
    const t = s.staff.find((w) => w.tempUntilT !== undefined)
    expect(!t || t.firedT !== null).toBe(true)
    expect(violations(s)).toEqual([])
  })
})

describe('法人出荷', () => {
  it('法人の荷主の注文は、ケースでまとめて出る。法人出荷の機能で書類が速くなる', () => {
    const s = fresh()
    const c = s.customers.find((x) => x.status === 'active')!
    c.b2b = true
    c.monthlyOrders = 120
    dispatch(s, { type: 'wmsSubscribe', module: 'b2b' })
    playDays(s, 20)
    expect((s.kpi.b2bOrders ?? 0) + (s.months.at(-1)?.kpi.b2bOrders ?? 0)).toBeGreaterThan(0)
    expect(has(s, 'b2b')).toBe(true)
    expect(violations(s)).toEqual([])
  })
})

describe('AI 時代', () => {
  it('AI の効き目は在庫精度で決まる（90% で 0、98.5% で 100%）', () => {
    expect(aiFactor(base, 0.9)).toBe(0)
    expect(aiFactor(base, 0.95)).toBeGreaterThan(0.5)
    expect(aiFactor(base, 0.99)).toBe(1)
  })

  it('AI 時代の前は契約できない', () => {
    const s = fresh()
    expect(dispatch(s, { type: 'wmsSubscribe', module: 'aiSlotting' }).ok).toBe(false)
  })

  it('AI 配置・予測・ロボット・自動梱包が動き、数と帳簿は合う', () => {
    const s = fresh()
    s.career.rank = 3
    startAiEra(s)
    for (const id of ['aiSlotting', 'aiForecast', 'amr', 'autoPack'] as const) expect(dispatch(s, { type: 'wmsSubscribe', module: id }).ok).toBe(true)
    playDays(s, 25)
    const eff = { ...s.months.at(-1)?.wmsEffect, ...s.wms.effect }
    expect((eff.amr?.sec ?? 0) + (s.wms.effect.amr?.sec ?? 0)).toBeGreaterThan(0)
    expect((eff.autoPack?.sec ?? 0) + (s.wms.effect.autoPack?.sec ?? 0)).toBeGreaterThan(0)
    expect(violations(s)).toEqual([])
  })

  it('帳簿がずれていると、AI 配置はズレを広げ、外れとして数える', () => {
    const s = fresh()
    s.career.rank = 3
    startAiEra(s)
    // 帳簿を半分くらい壊す
    let i = 0
    for (const sl of Object.values(s.slots)) if (sl.book > 1 && i++ % 2 === 0) sl.book -= 1
    expect(accuracy(s)).toBeLessThan(0.9)
    expect(aiFactor(s)).toBe(0)
    dispatch(s, { type: 'wmsSubscribe', module: 'aiSlotting' })
    playDays(s, 15)
    expect((s.kpi.aiMiss ?? 0) + (s.months.at(-1)?.kpi.aiMiss ?? 0)).toBeGreaterThan(0)
    expect(violations(s)).toEqual([])
  })
})

describe('ランク', () => {
  it('ランクの必要売上は上がり続ける（終わりがない）', () => {
    for (let n = 1; n < 30; n++) expect(rankRevenue(n + 1)).toBeGreaterThan(rankRevenue(n))
  })
  it('売上が届くとランクが上がり、ランク 3 で AI 時代', () => {
    const s = fresh()
    s.career.rank = 1
    checkRank(s, rankRevenue(3))
    expect(s.career.rank).toBe(3)
    expect(s.career.aiEra).toBe(true)
  })
  it('挑戦はいつでも 3 つ作れる', () => {
    const s = fresh()
    newChallenges(s)
    expect(s.career.challenges.filter((c) => c.state === 'open').length).toBe(3)
  })
  it('アドバイスは第2部でも空にならない', () => {
    expect(advise(base, cash(base)).length).toBeGreaterThan(0)
  })
})

describe('データを消さない（v2 → v3）', () => {
  it('v2 のセーブ（学習完了ずみ）を読むと、第2部から続けられる', () => {
    const old = JSON.parse(serialize(base))
    delete old.career
    delete old.wms.masterPending
    old.version = 2
    const s = deserialize(JSON.stringify(old))
    expect(s.version).toBe(SAVE_VERSION)
    expect(s.career.part2).toBe(true)
    expect(s.career.rank).toBeGreaterThanOrEqual(1)
    playDays(s, 10)
    expect(violations(s)).toEqual([])
  })
  it('v2 のセーブ（序盤）は第2部にならない', () => {
    const s0 = newCompany(12)
    playDays(s0, 20)
    const old = JSON.parse(serialize(s0))
    delete old.career
    old.version = 2
    const s = deserialize(JSON.stringify(old))
    expect(s.career.part2).toBe(false)
    playDays(s, 5)
    expect(violations(s)).toEqual([])
  })
})

it('第2部を半年遊んでも帳簿と物の数が合い続ける', () => {
  const s = fresh()
  playDays(s, 180)
  expect(violations(s)).toEqual([])
  expect(s.phase).not.toBe('bankrupt')
}, 600_000)

describe('長く遊んでも軽い（古いデータをまとめる）', () => {
  it('古い仕訳をまとめても、月ごとの損益・残高・帳簿のルールは 1 円も変わらない', () => {
    const s = fresh()
    const months = s.months.map((m) => m.month)
    const before = months.map((m) => plForMonth(s, m))
    const bal = balances(s)
    const c = cash(s)
    const n0 = s.ledger.length
    const removed = compactLedger(s, s.time - 20 * DAY)
    expect(removed).toBeGreaterThan(0)
    expect(s.ledger.length).toBeLessThan(n0)
    expect(months.map((m) => plForMonth(s, m))).toEqual(before)
    expect(balances(s)).toEqual(bal)
    expect(cash(s)).toBe(c)
    expect(violations(s)).toEqual([])
    playDays(s, 10)
    expect(violations(s)).toEqual([])
  })
})
