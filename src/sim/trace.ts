/**
 * 記録（WMS の履歴）と荷物の道のり（docs/08 §7・§8）。
 * シミュレーションの結果は変えない（乱数も使わない）。見せるためだけの記録。
 */
import type { GameState, Order, SysId, Tx, TxKind, Worker } from './types'
import { carrierOf, trackingNo } from './codes'

export const SYS: Record<SysId, { name: string; icon: string }> = {
  ec: { name: '通販サイト', icon: '🛒' },
  client: { name: '荷主の基幹システム', icon: '🏢' },
  wms: { name: 'WMS', icon: '🗄️' },
  handy: { name: 'ハンディ端末', icon: '📟' },
  pc: { name: '事務所の PC', icon: '🖥️' },
  printer: { name: 'ラベルプリンター', icon: '🖨️' },
  carrier: { name: '運送会社', icon: '🚚' },
  billing: { name: '請求・会計', icon: '💴' },
  paper: { name: '紙（伝票・在庫表）', icon: '📄' },
}

const KEEP_TX = 800
const KEEP_SHIPPED = 300
const KEEP_TRAIL = 24

/** 記録の読み方の言葉：ハンディで読んだ「ピッ」・紙に書いた「手書き」・システムが送った「データ」 */
export function scanWord(t: Pick<Tx, 'ok' | 'from' | 'code'>): string {
  if (t.ok === false) return 'ブブー'
  if (t.from === 'handy') return 'ピッ'
  if (t.from === 'paper') return '✍ 手書き'
  if (t.from === 'printer' || t.from === 'pc') return '🖨 印刷'
  return t.code ? '📨 データ' : '✓'
}

/** WMS が動いているか（記録がシステムに入るか、紙か） */
export function wmsOn(s: GameState): boolean {
  return s.company.wms === 'active'
}

export function tx(s: GameState, e: Omit<Tx, 'id' | 't'>): Tx {
  s.txlog ??= []
  s.flows ??= {}
  const r: Tx = { id: (s.txSeq = (s.txSeq ?? 0) + 1), t: s.time, ...e }
  s.txlog.push(r)
  if (s.txlog.length > KEEP_TX * 1.25) s.txlog.splice(0, s.txlog.length - KEEP_TX)
  const k = `${e.from}>${e.to}`
  s.flows[k] = (s.flows[k] ?? 0) + 1
  return r
}

/**
 * その人の端末。ハンディは共用で、作業を始める時に空いていれば持ち、終わると充電台に戻す。
 * handy：持っている／dock：今は作業していない（端末は充電台）／list：全部使用中なので、WMS が印刷した紙のリスト／paper：WMS がない
 */
export function deviceOf(s: GameState, w: Worker): 'handy' | 'dock' | 'list' | 'paper' {
  if (s.company.wms !== 'active') return 'paper'
  if (w.scanner) return 'handy'
  if (w.taskId) return 'list'
  return s.company.handhelds > 0 ? 'dock' : 'list'
}
export const DEVICE = {
  handy: { icon: '📟', label: 'ハンディ' },
  dock: { icon: '🔌', label: '端末は充電台' },
  list: { icon: '📄', label: '紙のリスト（端末が足りない）' },
  paper: { icon: '📄', label: '紙' },
}

/** 注文の道のりに 1 歩足す */
export function trail(o: Order, t: number, kind: TxKind, who: string, text: string, loc?: string): void {
  const tr = (o.trail ??= [])
  tr.push({ t, kind, who, text, loc })
  if (tr.length > KEEP_TRAIL) tr.splice(1, tr.length - KEEP_TRAIL)
}

/** 送り状を発行（追跡番号が決まる） */
export function issueLabel(o: Order): string {
  o.tracking ??= trackingNo(o)
  return o.tracking
}

/** 出荷した注文を控えに残す */
export function keepShipped(s: GameState, o: Order): void {
  s.shipped ??= []
  s.shipped.push({
    id: o.id, customerId: o.customerId, lines: o.lines, tracking: o.tracking ?? trackingNo(o), carrier: carrierOf(o).name,
    shippedT: o.shippedT ?? s.time, wrong: o.wrong, b2b: o.b2b, trail: o.trail ?? [],
  })
  if (s.shipped.length > KEEP_SHIPPED * 1.2) s.shipped.splice(0, s.shipped.length - KEEP_SHIPPED)
}
