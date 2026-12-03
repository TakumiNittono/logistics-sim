/**
 * 番号とバーコードの中身（docs/08 §5）。規格は本物と同じ計算。会社・商品は架空。
 *  - 商品：JAN（EAN-13）。インストアコード（20〜29 始まり）なので実在の商品とぶつからない
 *  - ケース：ITF-14（インジケータ 1 ＋ JAN の 12 桁 ＋ チェックデジット）
 *  - ロット・期限：GS1-128 の (01)(17)(10)
 *  - 棚番：Code128（列-連-段）
 *  - 送り状：架空の運送会社ごとの追跡番号（11 桁 ＋ 7 で割った余り）
 */
import { toDate } from './calendar'
import type { GameState, Order, Slot } from './types'

const num = (id: string): number => Number(id.replace(/\D+/g, ' ').trim().split(' ').pop() ?? 0) || 0
const pad = (n: number, w: number): string => String(n).padStart(w, '0').slice(-w)

/** GS1 のチェックデジット（モジュラス 10・右から 3,1,3,1…の重み）。EAN-13・ITF-14・GTIN-14 共通 */
export function gs1Check(body: string): number {
  let sum = 0
  for (let i = 0; i < body.length; i++) {
    const d = Number(body[body.length - 1 - i])
    sum += i % 2 === 0 ? d * 3 : d
  }
  return (10 - (sum % 10)) % 10
}

/** 商品の JAN（13 桁）。sku の id は `c12-s3` の形 */
export function janOf(skuId: string): string {
  const [c, sk] = skuId.split('-')
  const cn = num(c)
  const body = '2' + String(cn % 10) + pad(cn, 5) + pad(num(sk ?? '0'), 5)
  return body + gs1Check(body)
}

/** ケースの ITF-14 */
export function itfOf(skuId: string): string {
  const body = '1' + janOf(skuId).slice(0, 12)
  return body + gs1Check(body)
}

/** 期限（日の番号）を YYMMDD に */
export function yymmdd(day: number): string {
  const d = toDate(day * 86400)
  return pad(d.y % 100, 2) + pad(d.m, 2) + pad(d.d, 2)
}

/** ロット番号：同じ時に作った物のまとまり。商品ごと・入荷ごとに違う */
export function lotNo(inboundId: string, skuId: string): string {
  const k = Number(/(\d+)$/.exec(skuId)?.[1] ?? 0)
  return 'L' + pad((num(inboundId) * 31 + k * 977) % 1_000_000, 6)
}

/** GS1-128 の中身（人が読む形）。期限・ロットがない商品は (01) だけ */
export function gs1Text(skuId: string, exp?: number | null, lot?: string): string {
  let t = `(01)0${janOf(skuId)}`
  if (exp != null) t += `(17)${yymmdd(exp)}`
  if (lot) t += `(10)${lot}`
  return t
}

export function asnNo(inboundId: string): string {
  return 'ASN-' + pad(num(inboundId), 6)
}

export function orderNo(orderId: string): string {
  return 'ORD-' + pad(num(orderId), 7)
}

/** 棚番（ロケーションコード）：列-連-段。例 C-03-2 */
export function locCode(s: GameState, sl: Slot): string {
  const rack = s.racks.find((r) => r.id === sl.rackId)
  return `${rack?.code ?? '?'}-${pad(sl.bay + 1, 2)}-${sl.level + 1}`
}

/** 架空の運送会社 */
export const CARRIERS = [
  { id: 'hayate', name: 'ハヤテ運輸', short: 'ハヤテ', color: '#0ea5e9', prefix: '3' },
  { id: 'koguma', name: 'こぐま便', short: 'こぐま', color: '#f59e0b', prefix: '5' },
] as const

export type CarrierId = (typeof CARRIERS)[number]['id']

/** 注文をどの運送会社が運ぶか（法人はハヤテ、個人向けは注文番号で振り分け） */
export function carrierOf(o: Pick<Order, 'id' | 'b2b'>): (typeof CARRIERS)[number] {
  return o.b2b ? CARRIERS[0] : CARRIERS[num(o.id) % 2]
}

/** 追跡番号（12 桁）：運送会社の頭の 1 桁 ＋ 10 桁 ＋ チェック（11 桁を 7 で割った余り） */
export function trackingNo(o: Pick<Order, 'id' | 'b2b'>): string {
  const c = carrierOf(o)
  const body = c.prefix + pad((num(o.id) * 7919 + 1_000_003) % 10_000_000_000, 10)
  return body + String(Number(BigInt(body) % 7n))
}

export function fmtTracking(t: string): string {
  return `${t.slice(0, 4)}-${t.slice(4, 8)}-${t.slice(8)}`
}
