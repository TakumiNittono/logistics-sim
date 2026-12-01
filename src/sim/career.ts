/**
 * 第2部の「終わらない」部分（docs/07 §6）：
 *  - 会社のランク：先月の売上で上がる。上がると借り増し・雇える人数・大きな荷主が増え、ランク 3 で AI 時代。
 *  - 毎月の挑戦：今の会社の状態から 3 つ作る。達成すると評判と信用が上がる。ずっと続く。
 */
import { config } from './config'
import { monthKey } from './calendar'
import { changeCredit } from './funding'
import { card, notify } from './notify'
import * as rng from './rng'
import type { Career, Challenge, GameState, MonthStat } from './types'
import { accuracy } from './ai'
import { effectYen, MODULE_IDS } from './wms'

const C = config.career

export function emptyCareer(): Career {
  return { rank: 0, rankT: [0], challenges: [], achieved: 0, failed: 0, fame: 0, part2: false, aiEra: false }
}

/** ランク n に必要な、ひと月の売上 */
export function rankRevenue(n: number): number {
  const r = C.ranks
  if (n < r.length) return r[n].revenue
  return Math.round(r[r.length - 1].revenue * Math.pow(C.beyond, n - r.length + 1) / 100_000) * 100_000
}

export function rankName(n: number): string {
  const r = C.ranks
  return n < r.length ? r[n].name : `業界のトップ Lv.${n - r.length + 2}`
}

export function maxExpansions(s: GameState): number {
  if (!s.career?.part2) return config.expansion.max
  return config.expansion.max + Math.max(0, s.career.rank - 1) * C.expansionsPerRank
}

export function maxStaff(s: GameState): number {
  if (!s.career?.part2) return C.staffBase
  return C.staffBase + Math.max(0, s.career.rank - 2) * C.staffPerRank
}

/** 第2部を始める（WMS で 1 か月運用して学習完了した時） */
export function startPart2(s: GameState): void {
  if (s.career.part2) return
  s.career.part2 = true
  notify(s, '第2部：ここからは終わりのない経営です。返品・賞味期限・繁忙期・法人の荷主…新しい困りごとが来ます。会社のランクを上げていきましょう', 'good')
  card(s, 'part2')
  // 今いる食品・化粧品の荷主の商品にも期限を付ける（今ある在庫は、まだ十分新しいことにする）
  for (const sl of Object.values(s.slots)) {
    if (!sl.skuId || sl.actual <= 0) continue
    const sku = s.skus[sl.skuId]
    if (sku.shelfDays) {
      sl.exp = Math.floor(s.time / 86400) + Math.round(sku.shelfDays * (0.5 + rng.next(s) * 0.3))
      sl.expQty = sl.actual
      sl.exp2 = null
    }
  }
  newChallenges(s)
  if (s.career.rank >= C.aiRank) startAiEra(s)
}

/** 月末：ランクを確かめる */
export function checkRank(s: GameState, revenue: number): void {
  const c = s.career
  while (revenue >= rankRevenue(c.rank + 1) && c.rank >= 1) {
    c.rank++
    c.rankT[c.rank] = s.time
    notify(s, `会社のランクが「${rankName(c.rank)}」になりました！（先月の売上 ${Math.round(revenue / 10000).toLocaleString()}万円）${unlockText(s, c.rank)}`, 'good')
    card(s, 'rankUp')
    if (c.rank >= C.aiRank && !c.aiEra && c.part2) startAiEra(s)
  }
  if (c.rank === 0 && s.customers.some((x) => x.startT !== null)) c.rank = 1
}

function unlockText(s: GameState, n: number): string {
  const parts: string[] = []
  if (n >= 2 && s.career.part2) parts.push(`借り増しは ${maxExpansions(s)}区画まで・人は ${maxStaff(s)}人まで`)
  if (n === 2) parts.push('法人の荷主（店舗・卸向け）から声がかかるようになります')
  if (n === C.aiRank) parts.push('AI 時代が来ます')
  if (n >= 4) parts.push('大口の荷主が来るようになります')
  return parts.length ? `。${parts.join('。')}` : ''
}

export function startAiEra(s: GameState): void {
  if (s.career.aiEra) return
  s.career.aiEra = true
  notify(s, 'AI 時代が来ました。WMS・業務 → 機能 に「AI・自動化」が出ています。ただし AI の効き目は、在庫データの正確さで決まります', 'good')
  card(s, 'aiEra')
}

// ───────────── 毎月の挑戦 ─────────────

type Def = {
  kind: string
  ok: (s: GameState) => boolean
  make: (s: GameState, last: MonthStat | undefined) => { text: string; target: number } | null
  check: (s: GameState, m: MonthStat, target: number) => boolean
}

const pct = (x: number) => `${(x * 100).toFixed(1)}%`
const man = (x: number) => `${Math.round(x / 10000).toLocaleString()}万円`

const DEFS: Def[] = [
  {
    kind: 'revenue', ok: () => true,
    make: (_s, last) => { const t = Math.max(500_000, Math.round(((last?.revenue ?? 0) * 1.12) / 100_000) * 100_000); return { text: `ひと月の売上 ${man(t)} 以上`, target: t } },
    check: (_s, m, t) => (m.revenue ?? 0) >= t,
  },
  {
    kind: 'profit', ok: () => true,
    make: (_s, last) => { const t = Math.max(100_000, Math.round(((last?.profit ?? 0) * 1.1) / 50_000) * 50_000); return { text: `ひと月の利益 ${man(t)} 以上（税引前）`, target: t } },
    check: (_s, m, t) => (m.profit ?? 0) >= t,
  },
  {
    kind: 'zeroMis', ok: (s) => s.kpi.ordersShipped + (s.months.at(-1)?.kpi.ordersShipped ?? 0) > 100,
    make: () => ({ text: '誤出荷 0 件の月にする', target: 0 }),
    check: (_s, m) => m.kpi.misShip === 0 && m.kpi.ordersShipped > 50,
  },
  {
    kind: 'onTime', ok: () => true,
    make: () => ({ text: '締めどおりの出荷 99% 以上', target: 0.99 }),
    check: (_s, m, t) => m.kpi.ordersShipped > 50 && m.kpi.onTime / m.kpi.ordersShipped >= t,
  },
  {
    kind: 'accuracy', ok: (s) => s.company.wms === 'active',
    make: (s) => { const t = Math.min(0.995, Math.max(0.97, Math.floor((accuracy(s) + 0.01) * 200) / 200)); return { text: `月末の在庫精度 ${pct(t)} 以上（帳簿と棚が一致）`, target: t } },
    check: (_s, m, t) => (m.accuracy ?? 0) >= t,
  },
  {
    kind: 'perOrder', ok: (s) => (s.months.at(-1)?.kpi.ordersShipped ?? 0) > 100,
    make: (_s, last) => {
      const k = last!.kpi
      const now = (k.workSec.walk + k.workSec.search + k.workSec.pick + k.workSec.pack) / 60 / Math.max(1, k.ordersShipped)
      const t = Math.round(now * 0.92 * 10) / 10
      return { text: `1件あたりの作業 ${t}分 以下（先月 ${now.toFixed(1)}分）`, target: t }
    },
    check: (_s, m, t) => {
      const k = m.kpi
      return k.ordersShipped > 50 && (k.workSec.walk + k.workSec.search + k.workSec.pick + k.workSec.pack) / 60 / k.ordersShipped <= t
    },
  },
  {
    kind: 'wmsRoi', ok: (s) => s.company.wms === 'active',
    make: () => ({ text: 'WMS の効果の合計が、月額の 1.5 倍以上', target: 1.5 }),
    check: (_s, m, t) => {
      const eff = MODULE_IDS.reduce((a, id) => a + effectYen(m.wmsEffect?.[id], id), 0)
      return (m.wmsFee ?? 0) > 0 && eff >= (m.wmsFee ?? 0) * t
    },
  },
  {
    kind: 'returns', ok: (s) => s.career.part2 && s.customers.some((c) => c.status === 'active' && (c.returnRate ?? 0) > 0),
    make: () => ({ text: '返品の記録漏れ 0 件で、返品を全部さばく', target: 0 }),
    check: (s, m) => (m.kpi.returns ?? 0) > 0 && (m.kpi.returnsLost ?? 0) === 0 && !s.staging.some((l) => l.ret && l.state === 'unchecked' && s.time - (l.t ?? s.time) > 3 * 86400),
  },
  {
    kind: 'expiry', ok: (s) => s.career.part2 && s.customers.some((c) => c.status === 'active' && c.skuIds.some((id) => s.skus[id].shelfDays)),
    make: () => ({ text: '期限の苦情・期限切れの廃棄 0 件', target: 0 }),
    check: (_s, m) => (m.kpi.expiryComplaints ?? 0) === 0 && (m.kpi.b2bRejected ?? 0) === 0 && m.kpi.ordersShipped > 50,
  },
  {
    kind: 'newCustomer', ok: (s) => s.customers.filter((c) => c.status === 'active').length < 12,
    make: () => ({ text: '新しい荷主と 1 社契約する', target: 1 }),
    check: (s) => s.customers.some((c) => c.startT !== null && s.time - c.startT < 31 * 86400 && c.status === 'active'),
  },
  {
    kind: 'aiMiss', ok: (s) => s.career.aiEra && MODULE_IDS.some((id) => (config.wms.modules as Record<string, { ai?: boolean }>)[id].ai && s.wms.modules[id] !== undefined),
    make: () => ({ text: 'AI の外れ（予測ミス・配置のズレ）0 件', target: 0 }),
    check: (_s, m) => (m.kpi.aiMiss ?? 0) === 0,
  },
  {
    kind: 'overtime', ok: (s) => (s.months.at(-1)?.kpi.overtimeHours ?? 0) > 10,
    make: (_s, last) => { const t = Math.round((last?.kpi.overtimeHours ?? 0) * 0.6); return { text: `残業を ${t}時間 以下に（先月 ${Math.round(last?.kpi.overtimeHours ?? 0)}時間）`, target: t } },
    check: (_s, m, t) => m.kpi.overtimeHours <= t,
  },
]

const REWARDS = ['評判 +3・信用 +2', '評判 +5', '信用 +4']

/** 月末（判定のあと）：新しい月の挑戦を 3 つ作る */
export function newChallenges(s: GameState): void {
  const c = s.career
  const last = s.months[s.months.length - 1]
  const month = monthKey(s.time + 86400)
  const pool = DEFS.filter((d) => d.ok(s))
  const chosen: Challenge[] = []
  const tries = [...pool]
  while (chosen.length < C.challengesPerMonth && tries.length > 0) {
    const d = tries.splice(rng.int(s, 0, tries.length - 1), 1)[0]
    const m = d.make(s, last)
    if (!m) continue
    chosen.push({ id: `ch${s.idSeq++}`, kind: d.kind, text: m.text, target: m.target, month, state: 'open', reward: REWARDS[chosen.length % REWARDS.length] })
  }
  c.challenges = [...c.challenges.filter((x) => x.state !== 'open').slice(-9), ...chosen]
}

/** 月末：その月の挑戦を判定する */
export function judgeChallenges(s: GameState, m: MonthStat): void {
  const c = s.career
  let won = 0
  for (const ch of c.challenges) {
    if (ch.state !== 'open') continue
    const d = DEFS.find((x) => x.kind === ch.kind)
    const ok = !!d && d.check(s, m, ch.target)
    ch.state = ok ? 'done' : 'failed'
    if (ok) {
      won++
      c.achieved++
      if (ch.reward.includes('評判 +3')) c.fame += 3
      if (ch.reward.includes('評判 +5')) c.fame += 5
      if (ch.reward.includes('信用 +2')) changeCredit(s, 2)
      if (ch.reward.includes('信用 +4')) changeCredit(s, 4)
    } else c.failed++
  }
  c.fame = Math.min(30, c.fame)
  if (won > 0) notify(s, `今月の挑戦：${won}つ達成しました（通算 ${c.achieved}）`, 'good')
}
