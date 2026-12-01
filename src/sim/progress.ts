/** ステージ・目標・まとめ（docs/02 §8） */
import { config, DAY } from './config'
import { cash, plForMonth } from './ledger'
import { card, notify } from './notify'
import type { GameState, Objective } from './types'
import { skuCountInWarehouse } from './warehouse'
import { startPart2 } from './career'

type ObjDef = { id: string; stage: number; text: string; done: (s: GameState) => boolean }

const active = (s: GameState) => s.customers.filter((c) => c.status === 'active')

export const OBJECTIVES: ObjDef[] = [
  { id: 'rack', stage: 0, text: '保管ラックを置く', done: (s) => s.racks.length > 0 },
  { id: 'table', stage: 0, text: '梱包台を置く', done: (s) => s.tables.length > 0 },
  { id: 'cart', stage: 0, text: '台車をそろえる', done: (s) => s.company.carts > 0 },
  { id: 'office', stage: 0, text: '事務所を整える', done: (s) => s.company.office },
  { id: 'sales', stage: 0, text: '営業に出て、見込み客を見つける', done: (s) => s.company.salesCount > 0 },
  { id: 'contract', stage: 0, text: '最初の顧客と契約する', done: (s) => s.customers.some((c) => c.startT !== null) },
  { id: 'inbound', stage: 1, text: '入荷を検品して、棚に入れる', done: (s) => s.inbounds.some((i) => i.status === 'done') },
  { id: 'ship', stage: 1, text: '最初の荷物を出荷する', done: (s) => s.kpi.ordersShipped > 0 || s.months.some((m) => m.kpi.ordersShipped > 0) },
  { id: 'invoice', stage: 1, text: '月末を迎えて、最初の請求書を出す', done: (s) => s.invoices.length > 0 },
  { id: 'payment', stage: 1, text: '最初の入金を受け取る', done: (s) => s.invoices.some((i) => i.paidT !== null) },
  { id: 'second', stage: 1, text: '2社目と契約する（1社だけだと赤字）', done: (s) => s.customers.filter((c) => c.startT !== null).length >= 2 },
  { id: 'hire', stage: 2, text: '人を雇って、処理能力を増やす', done: (s) => s.staff.some((w) => w.kind !== 'founder') },
  { id: 'profit', stage: 2, text: '月の利益を黒字にする', done: (s) => !!s.progress.flags.monthProfit },
  { id: 'stocktake', stage: 3, text: '棚卸をして、帳簿と実際の在庫を比べる', done: (s) => !!s.progress.flags.stocktakeDone },
  { id: 'labels', stage: 3, text: '棚番号ラベルを導入する', done: (s) => s.company.labelsDone },
  { id: 'wms', stage: 4, text: 'WMS を導入する', done: (s) => s.company.wms === 'active' },
  { id: 'wmsMonth', stage: 4, text: 'WMS で 1 か月運用して、前後を比べる', done: (s) => s.progress.cleared },
]

export const STAGE_NAMES = ['創業', '一人で物流会社を運営', '従業員の採用', 'アナログ管理の限界', 'WMS 導入', '第2部：終わりのない経営']

export function refreshObjectives(s: GameState): void {
  const list: Objective[] = []
  for (const d of OBJECTIVES) {
    if (d.stage > s.progress.stage) continue
    const prev = s.progress.objectives.find((o) => o.id === d.id)
    list.push({ id: d.id, text: d.text, done: prev?.done || d.done(s) })
  }
  s.progress.objectives = list
}

function setStage(s: GameState, n: number, why: string): void {
  if (s.progress.stage >= n) return
  const since = s.progress.stageT[s.progress.stage] ?? 0
  if (s.time - since < (config.stages.minDaysInStage[n] ?? 0) * DAY) return
  s.progress.stage = n
  s.progress.stageT[n] = s.time
  if (n === 4) s.progress.incidents = 0
  notify(s, `Stage ${n}「${STAGE_NAMES[n]}」になりました。${why}`, 'good')
  card(s, `stage${n}`)
}

/** 1日の終わりと操作のあとに呼ぶ */
export function checkProgress(s: GameState): void {
  const p = s.progress
  const contracted = s.customers.filter((c) => c.startT !== null).length
  if (p.stage < 1 && contracted >= 1) setStage(s, 1, '最初のお客さんができました')
  if (p.stage < 2 && (contracted >= 2 || s.kpi.overtimeHours > 10)) setStage(s, 2, '仕事が増えて、一人では手が回らなくなってきました')
  if (p.stage < 3 && p.stage >= 2 && (skuCountInWarehouse(s) > config.stages.stage3SkuCount || contracted >= 3))
    setStage(s, 3, '商品の種類が増えて、倉庫の中が複雑になってきました')
  // Stage 3 になってからのミスだけを数える（棚番号を付けたあとも残るミス）
  if (p.stage === 3 && !p.flags.incidentsReset && s.company.labelsDone) {
    p.flags.incidentsReset = true
    p.incidents = 0
  }
  if (p.stage === 3 && s.company.labelsDone && p.incidents >= config.stages.stage4Incidents)
    setStage(s, 4, '棚番号を付けてもミスが減りきりません。仕組みで防ぐ時です')
  if (!p.cleared && s.company.wms === 'active' && p.wmsSinceT !== null && s.time - p.wmsSinceT >= config.stages.clearAfterDays * DAY) {
    p.cleared = true
    p.clearedT = s.time
    p.stage = 5
    notify(s, '第1部 完了！ WMS 導入の前後を比べてみましょう（システム → KPI）。ここから第2部が始まります', 'good')
    card(s, 'clear')
    startPart2(s)
  }
  refreshObjectives(s)
}

/** 月末に、その月の数字を見て出すカード */
export function monthCards(s: GameState, month: string, cashBefore: number): void {
  const pl = plForMonth(s, month)
  if (pl.totalRevenue > 0 && cash(s) < cashBefore) card(s, 'workingCapital')
  if (pl.totalRevenue > 0 && pl.profit < 0 && active(s).length === 1) card(s, 'breakEven')
  if (pl.profit > 0 && active(s).length > 0) {
    if (!s.progress.flags.monthProfit) notify(s, `${Number(month.slice(5))}月は黒字でした（利益 ${pl.profit.toLocaleString()}円）`, 'good')
    s.progress.flags.monthProfit = true
  }
  const w = s.kpi.workSec
  const total = Object.values(w).reduce((a, b) => a + b, 0)
  if (total > 0 && w.search / total > 0.12 && !s.company.labelsDone) card(s, 'searchTime')
}
