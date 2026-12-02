/**
 * 現場の声とやる気（docs/08 §10）。
 * 声はランダムに出さない。先週 1 週間の実際の記録（作業時間・ミス・残業…）から、困っていることを判定して出す。
 * 手を打って数字が良くなれば「解決」。放っておくとやる気が下がり、ミスが増え、最後は辞めてしまう。
 */
import { monthKey, toDate } from './calendar'
import { notify } from './notify'
import { fire } from './staff'
import { has } from './wms'
import type { GameState, Kpi, VoiceKey, Worker } from './types'

type Week = {
  orders: number
  total: number
  walk: number
  search: number
  wait: number
  mistakes: number
  shortage: number
  late: number
  overtime: number
  b2b: number
}

const ZERO: Kpi['workSec'] = { walk: 0, search: 0, pick: 0, pack: 0, inspect: 0, putaway: 0, other: 0 }

function snap(k: Kpi) {
  return {
    work: { ...k.workSec }, wait: k.waitSec ?? 0, orders: k.ordersShipped, late: k.late, caught: k.caughtAtCheck, mis: k.misShip,
    short: k.shortageFound, ot: k.overtimeHours, b2b: k.b2bOrders ?? 0,
  }
}
type Snap = ReturnType<typeof snap>

function diff(a: Snap, b: Snap): Snap {
  const work = { ...ZERO }
  for (const k of Object.keys(work) as (keyof Kpi['workSec'])[]) work[k] = a.work[k] - b.work[k]
  return { work, wait: a.wait - b.wait, orders: a.orders - b.orders, late: a.late - b.late, caught: a.caught - b.caught, mis: a.mis - b.mis, short: a.short - b.short, ot: a.ot - b.ot, b2b: a.b2b - b.b2b }
}

function add(a: Snap, b: Snap): Snap {
  const work = { ...ZERO }
  for (const k of Object.keys(work) as (keyof Kpi['workSec'])[]) work[k] = a.work[k] + b.work[k]
  return { work, wait: a.wait + b.wait, orders: a.orders + b.orders, late: a.late + b.late, caught: a.caught + b.caught, mis: a.mis + b.mis, short: a.short + b.short, ot: a.ot + b.ot, b2b: a.b2b + b.b2b }
}

/** 先週 1 週間（前の月曜の朝から今まで）の記録。月をまたいだら、先月末の分を足す */
function lastWeek(s: GameState): Week | null {
  const base = s.voiceBase
  if (!base) return null
  const now = snap(s.kpi)
  let d: Snap
  if (base.month === monthKey(s.time)) d = diff(now, base.snap as Snap)
  else {
    const m = s.months.find((x) => x.month === base.month)
    d = m ? add(diff(snap(m.kpi), base.snap as Snap), now) : now
  }
  const total = Object.values(d.work).reduce((a, b) => a + b, 0) + d.wait
  return { orders: d.orders, total, walk: d.work.walk, search: d.work.search, wait: d.wait, mistakes: d.caught + d.mis, shortage: d.short, late: d.late, overtime: d.ot, b2b: d.b2b }
}

type Rule = {
  key: VoiceKey
  /** 困っている度合い（大きいほど困っている） */
  metric: (w: Week, s: GameState) => number
  /** これを超えたら声が出る／これより下がったら解決 */
  on: number
  off: number
  say: string[]
  cause: (v: number) => string
  hints: string[]
  thanks: string
  when?: (s: GameState) => boolean
}

const RULES: Rule[] = [
  {
    key: 'walk', metric: (w) => (w.total ? w.walk / w.total : 0), on: 0.36, off: 0.28,
    say: ['奥の棚まで歩くのがしんどいです…1日で何キロ歩いてるんだろう', 'よく出る商品がいつも遠い棚にある気がします'],
    cause: (v) => `先週の作業時間のうち「歩く」が ${Math.round(v * 100)}%`,
    hints: ['WMS の「ABC 配置」：よく出る物を梱包台の近くへ', 'WMS の「ピッキング最適化」：歩く順に並べてまとめ取り', '自動化の時代になれば AMR（ロボット）'],
    thanks: '歩く距離、だいぶ減りました！足が楽です',
  },
  {
    key: 'search', metric: (w) => (w.total ? w.search / w.total : 0), on: 0.12, off: 0.07,
    say: ['どこに何があるか分からなくて、毎回探し回ってます', '「たしかこの辺…」で棚を一つずつ見てます'],
    cause: (v) => `先週の作業時間のうち「探す」が ${Math.round(v * 100)}%`,
    hints: ['棚番号ラベルを貼る（建設・設備）', 'WMS の在庫・ロケーション管理で、リストに棚番が出るようにする'],
    thanks: '棚番が分かるようになって、探さなくてよくなりました',
  },
  {
    key: 'table', metric: (w) => (w.total ? w.wait / w.total : 0), on: 0.05, off: 0.025,
    say: ['梱包台が空かなくて、商品を持ったまま待ってます', 'ピッキングは終わってるのに、梱包台の前で行列です'],
    cause: (v) => `先週、梱包台の空き待ちが作業時間の ${Math.round(v * 100)}%`,
    hints: ['梱包台を増やす（建設・設備）', '梱包を速くする：送り状連携・自動梱包機', 'ピッキングの人数を梱包台の数に合わせる'],
    thanks: '梱包台の待ちがなくなりました！',
  },
  {
    key: 'mispick', metric: (w) => w.mistakes, on: 3, off: 1,
    say: ['似た商品をよく取り間違えちゃって…すみません', 'ラベルの色が同じで、どれがどれか分かりにくいです'],
    cause: (v) => `先週の取り間違い（検品で発見＋誤出荷）が ${v} 件`,
    hints: ['WMS の「ピッキング照合」：取る時にバーコードで確かめる', 'WMS の「出荷検品」：箱に詰める前に照合する', 'まだ慣れていない人には教える時間をとる'],
    thanks: 'バーコードで確かめるようになって、間違いがほぼなくなりました',
  },
  {
    key: 'overtime', metric: (w, s) => w.overtime / Math.max(1, s.staff.filter((x) => x.firedT === null && x.kind !== 'parttime').length), on: 4, off: 2,
    say: ['毎日遅くまで残業で…家族に心配されてます', '残業続きで、正直ちょっと疲れてきました'],
    cause: (v) => `先週の残業が 1 人あたり ${v.toFixed(1)} 時間`,
    hints: ['人を採用する（パート・正社員）', '繁忙期は派遣を頼む', 'AI の需要予測で、忙しい日だけ人を増やす', '作業を速くする（時間分析で一番大きいところから）'],
    thanks: '最近は定時で帰れてます。ありがとうございます',
  },
  {
    key: 'mismatch', metric: (w) => w.shortage, on: 2, off: 0,
    say: ['在庫表には「ある」って書いてあるのに、棚にないんです', '帳簿と棚が合わなくて、毎回探すはめになってます'],
    cause: (v) => `先週「帳簿にあるのに棚にない」が ${v} 回`,
    hints: ['棚卸をして帳簿を実物に合わせる', 'WMS の「循環棚卸」で毎日少しずつ直す', '入荷検品・棚入れをバーコードにして、書き忘れ・数え間違いを止める'],
    thanks: '帳簿と棚が合うようになって、探し回らなくなりました',
  },
  {
    key: 'late', metric: (w) => (w.orders ? w.late / w.orders : 0), on: 0.04, off: 0.015,
    say: ['17時の集荷に間に合わない日が多くて、焦ります', '締めに間に合わなかった荷物が出荷場に残ってます'],
    cause: (v) => `先週の出荷のうち ${Math.round(v * 100)}% が締めに遅れた`,
    hints: ['人を増やす', 'ピッキング最適化（まとめ取り）', '時間分析で、どこで時間がかかっているか確かめる'],
    thanks: '最近は締めに余裕で間に合ってます',
  },
  {
    key: 'returns', metric: (_w, s) => s.staging.filter((l) => l.ret).length, on: 6, off: 2,
    say: ['返品の箱が入荷場に山になってます…', '返品の元の注文を探すのに時間がかかって、全然減りません'],
    cause: (v) => `入荷場に返品の山が ${v} 個`,
    hints: ['WMS の「返品管理」：バーコードで元の注文がすぐ出る', '返品の担当を決めて毎日少しずつ片付ける'],
    thanks: '返品の山がなくなりました！',
    when: (s) => s.career.part2,
  },
  {
    key: 'paperwork', metric: (w, s) => (has(s, 'b2b') ? 0 : w.b2b), on: 5, off: 1,
    say: ['法人の納品書を手で作るのが大変で、梱包が進みません'],
    cause: (v) => `先週の法人出荷が ${v} 件（納品書は 1 件 10 分の手作業）`,
    hints: ['WMS の「法人出荷」：納品書と出荷データ（ASN）を自動で作る'],
    thanks: '納品書が自動で出るようになって助かってます',
    when: (s) => s.career.part2,
  },
  {
    key: 'boxes', metric: (_w, s) => (s.company.boxes < 10 && !s.settings.autoReorderBoxes ? 1 : 0), on: 1, off: 0,
    say: ['段ボールがもうありません！梱包できないです'],
    cause: () => '梱包資材の在庫が 10 箱未満で、自動発注がオフ',
    hints: ['梱包資材を買う（建設・設備）', '自動発注をオンにする（システム）'],
    thanks: '段ボール、ちゃんと届いてます',
  },
]

const M = { start: 72, low: 40, quit: 18 }

export function morale(w: Worker): number {
  return w.morale ?? M.start
}

/** やる気が作業の速さに与える倍率（やる気 100 で 1.05、20 で 0.93） */
export function moraleSpeed(w: Worker): number {
  return 0.9 + 0.15 * (morale(w) / 100)
}

/** やる気が低いとミスが増える（40 を切ると、下がった分だけ増える） */
export function moraleErrorMult(w: Worker): number {
  const m = morale(w)
  return m >= M.low ? 1 : 1 + (M.low - m) / 40
}

function speaker(s: GameState, n: number): Worker | null {
  const xs = s.staff.filter((w) => w.firedT === null && w.kind !== 'founder' && !w.robot && s.time >= w.activeFromT)
  if (xs.length === 0) return null
  return xs[n % xs.length]
}

/** 月曜の朝に、先週の記録から声を出す・解決を判定する・やる気を動かす */
export function weeklyVoices(s: GameState): void {
  s.voices ??= []
  const w = lastWeek(s)
  s.voiceBase = { month: monthKey(s.time), snap: snap(s.kpi) }
  if (!w || w.orders + w.total === 0) return
  const week = Math.floor(s.time / 86400 / 7)
  let n = week
  for (const r of RULES) {
    if (r.when && !r.when(s)) continue
    const v = r.metric(w, s)
    const open = s.voices.find((x) => x.key === r.key && x.status === 'open')
    if (open) {
      if (v <= r.off) {
        open.status = 'resolved'
        open.resolvedT = s.time
        open.now = v
        const who = s.staff.find((x) => x.name === open.who && x.firedT === null)
        for (const x of s.staff) if (x.firedT === null && x.kind !== 'founder') x.morale = Math.min(100, morale(x) + (x === who ? 6 : 2))
        notify(s, `🙌 ${open.who}さん「${r.thanks}」（現場の声が解決）`, 'good')
      } else {
        open.now = v
        open.weeks = (open.weeks ?? 0) + 1
      }
      continue
    }
    if (v >= r.on) {
      const who = speaker(s, n++)
      if (!who) continue
      s.voices.push({ id: `v${s.idSeq++}`, key: r.key, t: s.time, who: who.name, text: r.say[week % r.say.length], cause: r.cause(v), hints: r.hints, status: 'open', first: v, now: v, weeks: 0, on: r.on, off: r.off })
      notify(s, `💬 ${who.name}さん「${r.say[week % r.say.length]}」（現場の声）`, 'warn')
    }
  }
  // やる気：未解決の声が長引くと下がる・残業が多いと下がる・何もなければ少しずつ戻る
  const opens = s.voices.filter((x) => x.status === 'open')
  const staleVs = opens.filter((x) => (x.weeks ?? 0) >= 2)
  const stale = staleVs.length
  // 話を聞いてもらえた声は、下がり方が半分。1 週で下がるのは最大 4（いきなり辞めない）
  const drain = Math.min(4, staleVs.reduce((a, v) => a + (v.heard ? 1 : 2), 0))
  for (const x of s.staff) {
    if (x.firedT !== null || x.kind === 'founder' || x.robot) continue
    let m = morale(x)
    m -= drain
    const ot = x.overtimeThisMonth
    if (ot > 12) m -= 3
    // 困りごとがなければ、ふつう（75）に向かってゆっくり戻る
    if (stale === 0 && ot <= 6) m += (75 - m) * 0.25
    else if (m > 75) m -= 2
    const before = morale(x)
    x.morale = Math.max(0, Math.min(100, Math.round(m)))
    if (before > 32 && x.morale <= 32 && x.tempUntilT === undefined)
      notify(s, `😟 ${x.name}さんの元気がありません（やる気 ${x.morale}）。このままだと辞めてしまうかも。人材 →「現場の声」で原因を見て、話を聞くか手を打ちましょう`, 'bad')
  }
  // やる気がとても低い人は辞める（派遣は期間が終われば帰るので除く）
  for (const x of s.staff) {
    if (x.firedT !== null || x.kind === 'founder' || x.robot || x.tempUntilT !== undefined) continue
    if (morale(x) <= M.quit) {
      const why = opens.find((v) => v.who === x.name) ?? opens[0]
      notify(s, `😢 ${x.name}さんが「もう限界です」と辞めました${why ? `（ずっと「${why.text}」と言っていた）` : ''}`, 'bad')
      s.voices.push({ id: `v${s.idSeq++}`, key: 'quit', t: s.time, who: x.name, text: 'もう限界です。今月いっぱいで辞めさせてください', cause: `やる気が ${morale(x)} まで下がった（未解決の声 ${opens.length} 件）`, hints: ['声が出たら早めに手を打つ', '残業を減らす'], status: 'resolved', first: 0, now: 0, weeks: 0, on: 0, off: 0, resolvedT: s.time })
      fire(s, x)
    }
  }
  if (s.voices.length > 60) s.voices.splice(0, s.voices.length - 60)
}

export function isMonday(s: GameState): boolean {
  return toDate(s.time).dow === 1
}

export const VOICE_RULES = RULES
export const MORALE = M
