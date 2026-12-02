import { describe, expect, it } from 'vitest'
import { gs1Check, itfOf, janOf, trackingNo, gs1Text } from '../src/sim/codes'

describe('バーコードの番号（本物の規格どおり）', () => {
  it('GS1 のチェックデジット：よく知られた例と一致', () => {
    expect(gs1Check('400638133393')).toBe(1) // 4006381333931
    expect(gs1Check('490123456789')).toBe(4) // 4901234567894
    expect(gs1Check('1490123456789')).toBe(1) // ITF-14 の例
  })
  it('JAN はインストアコード（2 始まり 13 桁）で、チェックデジットが正しい', () => {
    for (const id of ['c1-s1', 'c12-s3', 'c999-s40']) {
      const j = janOf(id)
      expect(j).toMatch(/^2\d{12}$/)
      expect(Number(j[12])).toBe(gs1Check(j.slice(0, 12)))
    }
    expect(janOf('c12-s3')).not.toBe(janOf('c12-s4'))
  })
  it('ITF-14 は 1 ＋ JAN の 12 桁 ＋ チェック', () => {
    const i = itfOf('c12-s3')
    expect(i).toMatch(/^1\d{13}$/)
    expect(i.slice(1, 13)).toBe(janOf('c12-s3').slice(0, 12))
    expect(Number(i[13])).toBe(gs1Check(i.slice(0, 13)))
  })
  it('追跡番号は 12 桁で、最後の 1 桁は 7 で割った余り', () => {
    const t = trackingNo({ id: 'o123', b2b: false })
    expect(t).toMatch(/^\d{12}$/)
    expect(Number(t[11])).toBe(Number(BigInt(t.slice(0, 11)) % 7n))
  })
  it('GS1-128 の中身', () => {
    expect(gs1Text('c1-s1')).toMatch(/^\(01\)02\d{12}$/)
    expect(gs1Text('c1-s1', 400, 'L000042')).toMatch(/\(17\)\d{6}\(10\)L000042$/)
  })
})
