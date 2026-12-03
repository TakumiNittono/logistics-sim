/**
 * 保存と読み込み。状態はただのデータなので JSON にするだけ（ADR-0003）。
 * 版が上がっても、前の版のセーブは migrate で新しい形に直して読む（データを消さない。docs/06 §5）。
 */
import { config } from './config'
import { SAVE_VERSION } from './engine'
import { emptyFunding } from './funding'
import type { GameState, WmsModuleId } from './types'
import { emptyWms } from './wms'
import { emptyCareer, rankRevenue } from './career'
import { TEMPLATES, dropWrongExpiry } from './customers'
import { notify } from './notify'
import { reshape } from './warehouse'

export function serialize(s: GameState): string {
  // 出荷済みの注文の道のりは s.shipped にもある。両方を保存するとセーブの半分がこれになり、クラウドの上限を超える
  // 棚の「入荷日」は空なら書かない（読む時に足す）
  const slots: Record<string, unknown> = {}
  for (const k in s.slots) {
    // 入荷日はいつも最後に書く（読み直した時と、続けて遊んだ時で、セーブの文字が同じになるように）
    const { rcv, ...rest } = s.slots[k]
    slots[k] = rcv == null ? rest : { ...rest, rcv }
  }
  return JSON.stringify({ ...s, slots, orders: s.orders.map((o) => (o.status === 'shipped' && o.trail ? { ...o, trail: undefined } : o)) })
}

export function deserialize(text: string): GameState {
  let s: GameState
  try {
    s = JSON.parse(text) as GameState
  } catch {
    throw new Error('このセーブデータは読み込めません（壊れています）')
  }
  if (typeof s !== 'object' || s === null || !Array.isArray(s.queue) || !Array.isArray(s.ledger)) {
    throw new Error('このセーブデータは読み込めません（壊れています）')
  }
  if (typeof s.version !== 'number' || s.version > SAVE_VERSION) {
    throw new Error('このセーブデータは新しい版のゲームで作られています')
  }
  migrate(s)
  dropWrongExpiry(s)
  if (reshape(s)) notify(s, '倉庫を、横長から奥行きのある形に引っ越しました。ラック・在庫・棚番・家賃はそのままです', 'good')
  // 棚の入荷日（FIFO 用）は全部の棚に最初から持たせる。途中で項目が増えると、計算が 1 割ほど遅くなる（JavaScript の形の変化）
  for (const k in s.slots) if (s.slots[k].rcv === undefined) s.slots[k].rcv = null
  return s
}

/** 古い版のセーブを、今の形に直す（1 版ずつ順に） */
export function migrate(s: GameState): void {
  if (s.version === 1) {
    // v1 → v2：WMS を機能ごとに・資金調達
    const wms = emptyWms()
    const c = s.company
    if (c.wms !== 'none') {
      // 旧版の WMS は「おすすめセット」と同じ効果だった。旧版にマスタ登録はないので済んだことにする
      const since = s.progress.wmsSinceT ?? s.time
      for (const id of config.wms.recommended) wms.modules[id as WmsModuleId] = since
      wms.masterDone = true
      wms.setupDone = c.wms !== 'installing'
    }
    s.wms = wms
    const f = emptyFunding()
    // 旧版で追加の借入を使っていたら、その分だけ信用を下げておく
    if (c.emergencyUsed) f.credit -= 10
    s.funding = f
    for (const l of s.loans) l.kind ??= l.name.includes('追加') ? 'emergency' : 'start'
    s.version = 2
  }
  if (s.version === 2) {
    // v2 → v3：第2部（返品・期限・法人・AI・ランク）。今の会社の状態からランクを決め、学習完了なら第2部を始めておく
    const c = emptyCareer()
    const contracted = s.customers.some((x) => x.startT !== null)
    const rev = s.months.length ? (s.months[s.months.length - 1].revenue ?? 0) : 0
    c.rank = contracted ? 1 : 0
    while (c.rank >= 1 && rev > 0 && rev >= rankRevenue(c.rank + 1)) c.rank++
    c.rankT = Array.from({ length: c.rank + 1 }, () => s.time)
    s.career = c
    s.wms.masterPending ??= []
    // 荷主の商品に、業種どおりの賞味期限と返品率を付ける（今の在庫は第2部が始まる時に十分新しいことにする）
    for (const cu of s.customers) {
      const t = TEMPLATES.find((x) => x.industry === cu.industry)
      if (!t) continue
      cu.returnRate ??= t.returnRate
      cu.returnFee ??= config.part2.returns.fee
      for (const id of cu.skuIds) if (s.skus[id] && t.shelfDays) s.skus[id].shelfDays ??= t.shelfDays
    }
    s.version = 3
    if (s.progress.cleared) {
      c.part2 = true
      const day = Math.floor(s.time / 86400)
      for (const sl of Object.values(s.slots)) if (sl.skuId && sl.actual > 0 && s.skus[sl.skuId].shelfDays) {
        sl.exp = day + Math.round(s.skus[sl.skuId].shelfDays! * 0.6)
        sl.expQty = sl.actual
      }
      if (c.rank >= config.career.aiRank) c.aiEra = true
    }
  }
  if (s.version === 3) {
    // v3 → v4：WMS の記録・現場の声・やる気・技術と時代（docs/08）
    s.txlog ??= []
    s.txSeq ??= 0
    s.flows ??= {}
    s.shipped ??= []
    s.voices ??= []
    s.tech ??= {}
    s.era ??= 1
    for (const w of s.staff) w.morale ??= 72
    s.version = 4
  }
}
