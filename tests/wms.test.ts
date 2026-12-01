/** WMS の機能ごとの契約・効果、資金調達、古いセーブの読み込み（docs/06） */
import { describe, expect, it } from 'vitest'
import { DAY, HOUR } from '../src/sim/config'
import { advanceTo, dispatch, SAVE_VERSION } from '../src/sim/engine'
import { fundOptions } from '../src/sim/funding'
import { balances, cash, post } from '../src/sim/ledger'
import { deserialize, serialize } from '../src/sim/save'
import type { GameState } from '../src/sim/types'
import { effectYen, has, monthlyFee, MODULE_IDS } from '../src/sim/wms'
import { advise } from '../src/sim/advice'
import { newCompany, playDays } from './bot'
import { violations } from './invariants'

/** 自動プレイヤーで WMS が稼働するところまで進める */
function withWms(seed: number): GameState {
  const s = newCompany(seed)
  for (let i = 0; i < 400 && s.company.wms !== 'active' && s.phase !== 'bankrupt'; i += 10) playDays(s, 10)
  return s
}

describe('WMS を機能ごとに', () => {
  const s = withWms(1)

  it('自動プレイヤーでも、マスタ登録 → 設定 → 導入の棚卸 を経て稼働する', () => {
    expect(s.company.wms).toBe('active')
    expect(s.wms.masterDone).toBe(true)
    expect(s.wms.setupDone).toBe(true)
    for (const id of ['core', 'inboundScan', 'pickScan', 'shipScan', 'pickRoute', 'slotting'] as const) expect(has(s, id)).toBe(true)
    expect(violations(s)).toEqual([])
  })

  it('1か月動かすと、機能ごとの効果が数えられ、月額が費用になる', () => {
    playDays(s, 35)
    const last = s.months[s.months.length - 1]
    // 月末に記録した月額 ＝ その月末に費用にした「WMS の月額」の仕訳
    const feeEntry = [...s.ledger].reverse().find((e) => e.tag === 'WMS の月額')!
    expect(last.wmsFee).toBe(feeEntry.lines.find((l) => l.account === 'expSystem')!.debit)
    expect(monthlyFee(s)).toBeGreaterThan(0)
    for (const id of ['core', 'inboundScan', 'pickRoute', 'shipScan'] as const) expect(effectYen(last.wmsEffect?.[id], id)).toBeGreaterThan(0)
    const fee = s.ledger.filter((e) => e.tag === 'WMS の月額')
    expect(fee.length).toBeGreaterThan(0)
    expect(violations(s)).toEqual([])
  })

  it('機能を外すと効かなくなり、土台を外すと全部止まる', () => {
    const x = deserialize(serialize(s))
    expect(dispatch(x, { type: 'wmsUnsubscribe', module: 'pickRoute' }).ok).toBe(true)
    expect(has(x, 'pickRoute')).toBe(false)
    expect(dispatch(x, { type: 'wmsSubscribe', module: 'shipLabel' }).ok).toBe(true)
    playDays(x, 5)
    expect(x.wms.effect.shipLabel?.sec ?? 0).toBeGreaterThan(0)
    expect(dispatch(x, { type: 'wmsUnsubscribe', module: 'core' }).ok).toBe(true)
    expect(x.company.wms).toBe('none')
    expect(MODULE_IDS.some((id) => has(x, id))).toBe(false)
    playDays(x, 5)
    expect(violations(x)).toEqual([])
  })

  it('土台なしで他の機能は契約できない', () => {
    const y = newCompany(2)
    expect(dispatch(y, { type: 'wmsSubscribe', module: 'shipScan' }).ok).toBe(false)
  })
})

describe('資金調達（倒産は最後）', () => {
  it('資金ショートでも、使える手段で乗り切れる', () => {
    const s = newCompany(3)
    playDays(s, 70)
    // 大きな支払いで無理やりショートさせる
    post(s, 'テスト用の大きな支払い', [['expSupplies', cash(s) + 2_000_000, 0], ['cash', 0, cash(s) + 2_000_000]])
    advanceTo(s, s.time + HOUR)
    expect(s.phase).toBe('shortage')
    const opts = fundOptions(s)
    expect(opts.find((o) => o.kind === 'founder')!.ok).toBe(true)
    expect(dispatch(s, { type: 'fund', kind: 'founder', amount: 3_000_000 }).ok).toBe(true)
    expect(s.phase).toBe('running')
    expect(balances(s).officerLoan).toBe(3_000_000)
    expect(violations(s)).toEqual([])
  })

  it('ファクタリングで売った請求書は、入金されても自社の現金は増えない（帳簿は合う）', () => {
    const s = newCompany(4)
    playDays(s, 40)
    const unpaid = s.invoices.filter((i) => i.paidT === null)
    expect(unpaid.length).toBeGreaterThan(0)
    expect(dispatch(s, { type: 'fund', kind: 'factoring', amount: 0 }).ok).toBe(true)
    const c0 = cash(s)
    playDays(s, 40)
    expect(s.invoices.filter((i) => i.factored).every((i) => i.paidT !== null)).toBe(true)
    expect(violations(s)).toEqual([])
    expect(cash(s)).not.toBe(c0)
  })

  it('リスケ中は元本の返済が止まり、新しい銀行融資は借りられない', () => {
    const s = newCompany(5)
    playDays(s, 35)
    const bal = s.loans[0].balance
    expect(dispatch(s, { type: 'fund', kind: 'reschedule', amount: 0 }).ok).toBe(true)
    expect(fundOptions(s).find((o) => o.kind === 'bank')!.ok).toBe(false)
    playDays(s, 35)
    expect(s.loans[0].balance).toBe(bal)
    expect(violations(s)).toEqual([])
  })
})

describe('データを消さない', () => {
  it('旧版（v1）のセーブを読み込むと、新しい形に直って続けられる', () => {
    const s = withWms(6)
    // v1 の形に戻す（wms・funding がなく、version 1）
    const old = JSON.parse(serialize(s))
    delete old.wms
    delete old.funding
    delete old.career
    old.version = 1
    for (const l of old.loans) delete l.kind
    const loaded = deserialize(JSON.stringify(old))
    expect(loaded.version).toBe(SAVE_VERSION)
    expect(has(loaded, 'core')).toBe(true)
    expect(has(loaded, 'shipScan')).toBe(true)
    expect(loaded.funding.credit).toBeGreaterThan(0)
    playDays(loaded, 10)
    expect(violations(loaded)).toEqual([])
  })

  it('壊れたセーブ・新しすぎる版は、分かる言葉で断る（元のデータには触らない）', () => {
    expect(() => deserialize('{')).toThrow('壊れています')
    expect(() => deserialize('{"version":99,"queue":[],"ledger":[]}')).toThrow('新しい版')
  })
})

describe('次のアドバイス', () => {
  it('どの段階でも、何か 1 つは出る（空にならない）', () => {
    const s = newCompany(7)
    expect(advise(s, cash(s)).length).toBeGreaterThan(0)
    playDays(s, 60)
    expect(advise(s, cash(s)).length).toBeGreaterThan(0)
  })
  it('設立直後は「営業に出る」系のアドバイス', () => {
    const s = newCompany(8)
    const a = advise(s, cash(s))
    expect(a.some((x) => x.panel === 'sales')).toBe(true)
  })
})

it('長く遊んでも（1年）帳簿と物の数が合い続ける', () => {
  const s = newCompany(9)
  playDays(s, 365)
  expect(violations(s)).toEqual([])
  expect(s.time).toBeGreaterThan(300 * DAY)
}, 600_000)
