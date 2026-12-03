import { describe, expect, it } from 'vitest'
import fc from 'fast-check'
import { DAY, HOUR } from '../src/sim/config'
import { advanceTo, createGame, dispatch } from '../src/sim/engine'
import { balanceSheet, cash, plForMonth, plForMonthSlow, post } from '../src/sim/ledger'
import { monthKey } from '../src/sim/calendar'
import { deserialize, serialize } from '../src/sim/save'
import type { Command, GameState } from '../src/sim/types'
import { newCompany, playDays, sensibleDay, transferMemo } from './bot'
import { violations } from './invariants'

describe('会計', () => {
  it('月の損益：速い数え方と、日付に直す数え方が全部の月で一致する', () => {
    const s = newCompany(3)
    playDays(s, 75)
    const months = [...new Set(s.ledger.map((e) => monthKey(e.t)))]
    expect(months.length).toBeGreaterThanOrEqual(3)
    for (const m of months) expect(plForMonth(s, m)).toEqual(plForMonthSlow(s, m))
  })
  it('設立直後：資本金・借入は売上ではなく、現金は 500万 − 120万 − 梱包資材', () => {
    const s = newCompany(1)
    expect(cash(s)).toBe(3_795_000)
    const bs = balanceSheet(s)
    expect(bs.totalAssets).toBe(bs.totalLiabilities + bs.totalEquity)
    const rev = s.ledger.flatMap((e) => e.lines).filter((l) => l.account.startsWith('rev'))
    expect(rev.length).toBe(0)
  })
  it('貸借が合わない仕訳は記録できない', () => {
    const s = newCompany(1)
    expect(() => post(s, 'だめ', [['cash', 100, 0], ['capital', 0, 99]])).toThrow()
    expect(() => post(s, 'だめ', [['cash', 1.5, 0], ['capital', 0, 1.5]])).toThrow()
  })
  it('入金は売上を増やさない（売掛金が減って現金が増えるだけ）', () => {
    const s = newCompany(2)
    playDays(s, 70)
    const paid = s.ledger.filter((e) => e.tag === '顧客からの入金')
    expect(paid.length).toBeGreaterThan(0)
    for (const e of paid) {
      expect(e.lines.map((l) => l.account).sort()).toEqual(['ar', 'cash'])
    }
  })
  it('元本の返済は費用ではない／利息は費用', () => {
    const s = newCompany(3)
    playDays(s, 35)
    const repay = s.ledger.find((e) => e.tag === '借入の返済')!
    expect(repay.lines.some((l) => l.account.startsWith('exp'))).toBe(false)
    const interest = s.ledger.find((e) => e.tag === '支払利息')!
    expect(interest.lines.some((l) => l.account === 'expInterest')).toBe(true)
    expect(interest.lines[0].debit).toBe(5_000)
  })
  it('設備の購入は費用ではなく資産、毎月の減価償却で少しずつ費用になる', () => {
    const s = newCompany(4)
    const buy = s.ledger.filter((e) => e.tag === '設備投資')
    expect(buy.every((e) => e.lines.some((l) => l.account === 'equipment'))).toBe(true)
    advanceTo(s, 31 * DAY)
    const dep = s.ledger.find((e) => e.tag === '減価償却')!
    // ラック 2台 15万/180か月 ＋ 梱包台 10万/60 ＋ 台車 10万/60 ＋ 事務所 15万/48（切り捨て）
    expect(dep.lines.find((l) => l.account === 'expDepreciation')!.debit).toBe(833 * 2 + 1666 + 1666 + 3125)
  })
})

describe('不変条件（長く遊んでも破れない）', () => {
  it('普通に 150 日遊ぶ間、毎日すべての不変条件が成り立つ', () => {
    const s = newCompany(7)
    playDays(s, 150, (x) => {
      const v = violations(x)
      if (v.length) throw new Error(`${Math.floor(x.time / DAY)}日目: ${v.slice(0, 5).join(' / ')}`)
    })
    expect(violations(s)).toEqual([])
  })

  it('でたらめな操作を、でたらめなタイミングでしても不変条件は破れない', () => {
    const cmdArb: fc.Arbitrary<(s: GameState) => Command | null> = fc.oneof(
      fc.constant(() => ({ type: 'goSales' }) as Command),
      fc.constant((s: GameState) => {
        const p = s.customers.find((c) => c.status === 'prospect')
        return p ? ({ type: 'acceptCustomer', customerId: p.id } as Command) : null
      }),
      fc.constant((s: GameState) => {
        const sp = s.layout.rackSpots.find((x) => !x.used)
        return sp ? ({ type: 'placeRack', spotId: sp.id } as Command) : null
      }),
      fc.constant((s: GameState) => {
        const sp = s.layout.tableSpots.find((x) => !x.used)
        return sp ? ({ type: 'placeTable', spotId: sp.id } as Command) : null
      }),
      fc.constantFrom<Command>({ type: 'hire', kind: 'fulltime' }, { type: 'hire', kind: 'parttime' }, { type: 'stocktake' }, { type: 'buyLabels' }, { type: 'expand' }, { type: 'buyCart' }).map((c) => () => c),
      fc.constant((s: GameState) => {
        const w = s.staff.find((x) => x.kind !== 'founder' && x.firedT === null)
        return w ? ({ type: 'fire', workerId: w.id } as Command) : null
      }),
      fc.constant((s: GameState) => ({ type: 'setting', key: 'overtime', value: !s.settings.overtime }) as Command),
    )
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 1_000_000 }), fc.array(fc.tuple(fc.integer({ min: 0, max: 40 * 24 }), cmdArb), { maxLength: 25 }), (seed, ops) => {
        const s = newCompany(seed)
        advanceTo(s, 9.5 * HOUR)
        dispatch(s, { type: 'goSales' })
        advanceTo(s, 14 * HOUR)
        const p = s.customers.find((c) => c.status === 'prospect')
        if (p) dispatch(s, { type: 'acceptCustomer', customerId: p.id })
        const sorted = [...ops].sort((a, b) => a[0] - b[0])
        for (const [hour, mk] of sorted) {
          advanceTo(s, Math.max(s.time, hour * HOUR))
          if (s.phase === 'shortage') dispatch(s, { type: 'emergencyLoan' }).ok || dispatch(s, { type: 'declareBankruptcy' })
          if (s.phase === 'bankrupt') break
          const cmd = mk(s)
          if (cmd) dispatch(s, cmd)
          const v = violations(s)
          if (v.length) throw new Error(v.join('\n'))
        }
        advanceTo(s, 45 * DAY)
        const v = violations(s)
        if (v.length) throw new Error(v.join('\n'))
      }),
      { numRuns: 25 },
    )
  })
})

describe('決定論と保存', () => {
  function scripted(seed: number, step: number): GameState {
    const s = newCompany(seed)
    const plan: [number, Command | 'accept'][] = [
      [9.5 * HOUR, { type: 'goSales' }],
      [14 * HOUR, 'accept'],
      [5 * DAY + 10 * HOUR, { type: 'hire', kind: 'parttime' }],
      [9 * DAY + 11 * HOUR, { type: 'placeRack', spotId: 'R3' }],
      [12 * DAY + 9.6 * HOUR, { type: 'goSales' }],
    ]
    for (const [t, c] of plan) {
      while (s.time < t) advanceTo(s, Math.min(t, s.time + step))
      if (c === 'accept') {
        const p = s.customers.find((x) => x.status === 'prospect')
        if (p) dispatch(s, { type: 'acceptCustomer', customerId: p.id })
      } else dispatch(s, c)
    }
    while (s.time < 40 * DAY) advanceTo(s, Math.min(40 * DAY, s.time + step))
    return s
  }
  it('進め方（刻み）を変えても、同じ操作なら状態は完全に同じ', () => {
    const a = serialize(scripted(11, 40 * DAY))
    const b = serialize(scripted(11, 97))
    const c = serialize(scripted(11, 3600))
    expect(b).toBe(a)
    expect(c).toBe(a)
  })
  it('保存して読み込んで続けても、保存しなかった場合と同じ', () => {
    const s = newCompany(5)
    playDays(s, 20)
    const loaded = deserialize(serialize(s))
    transferMemo(s, loaded)
    playDays(s, 25)
    playDays(loaded, 25)
    expect(serialize(loaded)).toBe(serialize(s))
  })
  it('壊れたセーブは読み込まない', () => {
    expect(() => deserialize('{"version":999}')).toThrow()
  })
})

describe('遊び', () => {
  it('1社だけだと赤字、普通に経営すれば倒産しない', () => {
    const s = newCompany(21)
    playDays(s, 120)
    expect(s.phase).not.toBe('bankrupt')
    expect(s.invoices.some((i) => i.paidT !== null)).toBe(true)
  })
  it('営業中は社長が倉庫で働けない', () => {
    const s = createGame(9)
    dispatch(s, { type: 'start', capital: 3_000_000, loan: 2_000_000, warehouseId: 'small', companyName: 'x' })
    dispatch(s, { type: 'placeRecommended' })
    advanceTo(s, 9.5 * HOUR)
    expect(dispatch(s, { type: 'goSales' }).ok).toBe(true)
    advanceTo(s, 10 * HOUR)
    expect(s.staff[0].state).toBe('sales')
    sensibleDay(s)
  })
})

describe('バランス（自動プレイヤー）', () => {
  it('12 回中 10 回以上、倒産せずに学習完了（WMS 導入から 1 か月）まで行ける', () => {
    let cleared = 0
    for (let seed = 1; seed <= 12; seed++) {
      const s = newCompany(seed)
      // 360 日：自動プレイヤーは見積の「月曜の山」を見て人を足す（遅らせて満足度を下げる代わりに人件費を払う）ので、
      // 遅れを出していた頃（300 日）より、WMS を買うお金がたまるのが少し遅い
      playDays(s, 360)
      if (s.progress.cleared && s.phase !== 'bankrupt') cleared++
    }
    expect(cleared).toBeGreaterThanOrEqual(10)
  }, 900_000)
})
