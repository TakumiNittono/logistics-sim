/** 画面に出す集計（KPI・前後比較・在庫の総数） */
import type { GameState, Kpi, MonthStat } from './types'

export type KpiView = {
  ordersShipped: number
  onTimeRate: number
  misShipRate: number
  perOrderMin: number
  searchShare: number
  walkShare: number
  overtimeHours: number
  laborHours: number
  shortageFound: number
  stocktakeDiff: number
  caughtAtCheck: number
  inspectSecPerUnit: number
}

export function kpiView(k: Kpi): KpiView {
  const total = Object.values(k.workSec).reduce((a, b) => a + b, 0)
  const orderWork = k.workSec.walk + k.workSec.search + k.workSec.pick + k.workSec.pack
  return {
    ordersShipped: k.ordersShipped,
    onTimeRate: k.ordersShipped ? k.onTime / k.ordersShipped : 1,
    misShipRate: k.ordersShipped ? k.misShip / k.ordersShipped : 0,
    perOrderMin: k.ordersShipped ? orderWork / 60 / k.ordersShipped : 0,
    searchShare: total ? k.workSec.search / total : 0,
    walkShare: total ? k.workSec.walk / total : 0,
    overtimeHours: k.overtimeHours,
    laborHours: k.laborHours,
    shortageFound: k.shortageFound,
    stocktakeDiff: k.stocktakeDiff,
    caughtAtCheck: k.caughtAtCheck,
    inspectSecPerUnit: k.unitsInspected ? k.workSec.inspect / k.unitsInspected : 0,
  }
}

/**
 * 3つの段階を比べる：アナログ（棚番号なし）の最後の月・棚番号だけの最後の月・WMS の最初の丸1か月。
 * 導入した月は途中で切り替わっているので使わない。
 */
export function wmsCompare(s: GameState): { analog: MonthStat | null; labels: MonthStat | null; wms: MonthStat | null } {
  const full = s.months.filter((m) => m.kpi.ordersShipped > 0)
  const wmsIdx = full.findIndex((m) => m.wms)
  // 月末に WMS が動いていた最初の月は、途中で導入した月なので、その次の月を使う
  const wms = wmsIdx >= 0 ? (full[wmsIdx + 1]?.wms ? full[wmsIdx + 1] : null) : null
  const before = wmsIdx >= 0 ? full.slice(0, wmsIdx) : full
  const analog = [...before].reverse().find((m) => !m.labels) ?? null
  const labels = [...before].reverse().find((m) => m.labels) ?? null
  return { analog, labels, wms }
}

/** 顧客・SKU ごとの、倉庫の中にある実物の数（入荷場・棚・運搬中・梱包済み） */
export function unitsInCustody(s: GameState): Record<string, number> {
  const out: Record<string, number> = {}
  const add = (sku: string, n: number) => (out[sku] = (out[sku] ?? 0) + n)
  for (const l of s.staging) add(l.skuId, l.actual)
  for (const sl of Object.values(s.slots)) if (sl.skuId) add(sl.skuId, sl.actual)
  for (const w of s.staff) {
    // 手順の効果は、その手順が終わった時に起きる。今の手順（stepIndex）はまだ終わっていない
    const takeDone = w.steps.some((x, i) => x.kind === 'take' && i < w.stepIndex)
    for (const st of w.steps.slice(w.stepIndex)) {
      if (st.kind === 'put' && takeDone && st.skuId) add(st.skuId, st.qty!)
      if (st.kind === 'putback' && st.skuId) add(st.skuId, st.qty!)
    }
  }
  for (const o of s.orders) if (o.status === 'picking' || o.status === 'packed') for (const p of o.picked) add(p.skuId, p.qty)
  return out
}
