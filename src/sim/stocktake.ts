/** 棚卸・棚番号ラベル・WMS 導入 */
import { config } from './config'
import { changeSatisfaction } from './customers'
import { post } from './ledger'
import { card, notify } from './notify'
import type { GameState } from './types'
import { dispatchWork } from './work'
import { bindStocktake, subscribe } from './wms'

export function startStocktake(s: GameState, priority = 5): boolean {
  if (s.stocktake?.active || s.racks.length === 0) return false
  s.stocktake = { active: true, diffs: {}, startedT: s.time }
  for (const r of s.racks)
    s.tasks.push({ id: `t${s.idSeq++}`, type: 'stocktake', status: 'open', assignee: null, createdT: s.time, rackId: r.id, priority })
  notify(s, `棚卸を始めます（ラック ${s.racks.length} 台。手が空いた人から数えます）`, 'info')
  dispatchWork(s)
  return true
}

/** すべてのラックを数え終わった：足りない分は顧客に弁償する */
export function finishStocktake(s: GameState): void {
  const st = s.stocktake
  if (!st) return
  st.active = false
  let missingUnits = 0
  let surplusUnits = 0
  let compensation = 0
  const hurt = new Set<string>()
  for (const [skuId, net] of Object.entries(st.diffs)) {
    if (net > 0) {
      const sku = s.skus[skuId]
      missingUnits += net
      compensation += net * sku.value
      hurt.add(sku.customerId)
    } else surplusUnits += -net
  }
  if (compensation > 0) {
    post(s, `棚卸で足りなかった顧客の商品 ${missingUnits}個を弁償`, [['expCompensation', compensation, 0], ['cash', 0, compensation]], { tag: '商品の弁償' })
    for (const id of hurt) {
      const c = s.customers.find((x) => x.id === id)
      if (c) changeSatisfaction(c, -1)
    }
  }
  const msg =
    missingUnits === 0 && surplusUnits === 0
      ? '棚卸が終わりました。帳簿と実際の在庫はぴったり一致しました'
      : `棚卸が終わりました。帳簿より ${missingUnits}個少なく、${surplusUnits}個多い商品がありました${compensation > 0 ? `（弁償 ${compensation.toLocaleString()}円）` : ''}。帳簿を実際の数に直しました`
  notify(s, msg, missingUnits + surplusUnits === 0 ? 'good' : 'warn')
  if (missingUnits + surplusUnits > 0) {
    s.progress.incidents++
    card(s, 'stocktake')
  }
  s.progress.flags.stocktakeDone = true
  if (s.company.wms === 'stocktake') {
    s.company.wms = 'active'
    s.progress.wmsSinceT = s.time
    notify(s, 'WMS が動き始めました。在庫は WMS の帳簿で管理し、端末を持つ人は棚番号とバーコードを読みながら作業します', 'good')
    card(s, 'wmsActive')
  }
  s.stocktake = null
}

export function startLabels(s: GameState): void {
  const p = config.equipment.labels.price
  post(s, '棚番号ラベルを購入', [['expSupplies', p, 0], ['cash', 0, p]], { tag: '棚番号ラベル' })
  s.company.labels = true
  for (const r of s.racks)
    s.tasks.push({ id: `t${s.idSeq++}`, type: 'labels', status: 'open', assignee: null, createdT: s.time, rackId: r.id, priority: 5 })
  notify(s, '棚番号ラベルを買いました。手が空いた人から貼っていきます', 'info')
  dispatchWork(s)
}

/** おすすめセット（旧版の WMS と同じ効果）を一度に契約し、端末も買う */
export function buyWmsPackage(s: GameState, handhelds: number): void {
  buyHandhelds(s, handhelds)
  for (const id of config.wms.recommended) subscribe(s, id)
}

export function buyHandhelds(s: GameState, n: number): void {
  if (n <= 0) return
  const amt = config.equipment.handheld.price * n
  // 1台 5万円（10万円未満）なので資産にせず、その場で費用（ADR-0012）
  post(s, `ハンディ端末 ${n}台`, [['expSupplies', amt, 0], ['cash', 0, amt]], { tag: '設備投資（少額）' })
  s.company.handhelds += n
  card(s, 'smallAsset')
}

bindStocktake(startStocktake, finishStocktake)
