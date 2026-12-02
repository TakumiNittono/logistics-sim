/**
 * 現場の声とやる気（docs/08 §10）。
 * 声はランダムに出さない。先週 1 週間の実際の記録（作業時間・ミス・残業…）から、困っていることを判定して出す。
 * 手を打って数字が良くなれば「解決」。放っておくとやる気が下がり、ミスが増え、最後は辞めてしまう。
 */
import { monthKey, toDate } from './calendar'
import { notify } from './notify'
import { fire } from './staff'
import { maxExpansions } from './career'
import { has } from './wms'
import { config, DAY } from './config'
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
  /** 作業の中身（秒） */
  work: Kpi['workSec']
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
  return { orders: d.orders, total, walk: d.work.walk, search: d.work.search, wait: d.wait, mistakes: d.caught + d.mis, shortage: d.short, late: d.late, overtime: d.ot, b2b: d.b2b, work: d.work }
}

type Rule = {
  key: VoiceKey
  /** 困っている度合い（大きいほど困っている） */
  metric: (w: Week, s: GameState) => number
  /** これを超えたら声が出る／これより下がったら解決 */
  on: number
  off: number
  /** 何に困っているか（気持ちではなく、足りない物・時間がかかっている事） */
  say: string
  cause: (v: number, w: Week, s: GameState) => string
  /** 打てる手（数字つき）。上から効く順 */
  hints: (w: Week, s: GameState) => string[]
  thanks: string
  when?: (s: GameState) => boolean
  /** 誰が言うか（その困りごとに関わった人だけ） */
  who?: (s: GameState) => Worker[]
}

const LABEL: Record<keyof Kpi['workSec'] | 'wait', string> = { walk: '歩く', search: '探す', pick: '取る', pack: '梱包', inspect: '検品', putaway: '棚入れ', other: 'その他', wait: '梱包台待ち' }
const H = (sec: number) => `${(sec / 3600).toFixed(1)} 時間`
const pct = (v: number) => `${Math.round(v * 100)}%`

/** 先週いちばん時間を使った作業（上位 3 つ） */
export function topTime(w: Week): string {
  const xs = [...(Object.entries(w.work) as [keyof Kpi['workSec'], number][]), ['wait', w.wait] as const]
    .filter(([, v]) => v > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
  return xs.map(([k, v]) => `${LABEL[k]} ${pct(v / Math.max(1, w.total))}`).join('・')
}

const people = (s: GameState) => s.staff.filter((x) => x.firedT === null && !x.robot && s.time >= x.activeFromT)
const hired = (s: GameState) => people(s).filter((x) => x.kind !== 'founder')
/** 先週、お金を払った勤務時間（秒）。社長も現場に出るので入れる。昼休みは除く */
function paidSec(s: GameState): number {
  const cf = config.staff
  const ft = (cf.shift.end - cf.shift.start - (cf.shift.lunchEnd - cf.shift.lunchStart)) * 5
  const pt = (cf.parttime.end - cf.parttime.start) * 5
  return people(s).reduce((a, x) => a + (x.kind === 'parttime' ? pt : ft), 0)
}
/** 1 人あたりの週の勤務時間（秒） */
const PT_WEEK = () => (config.staff.parttime.end - config.staff.parttime.start) * 5
const PT_MONTH = () => Math.round(((config.staff.parttime.end - config.staff.parttime.start) / 3600) * 21 * config.staff.parttime.hourly * (1 + config.staff.parttime.burden))
const yen = (n: number) => `${Math.round(n / 10000)}万円`
const wmsHint = (s: GameState, m: Parameters<typeof has>[1], text: string) => (has(s, m) ? null : text)
const clean = (xs: (string | null | false)[]) => {
  const ys = xs.filter((x): x is string => !!x)
  // 打てる手を全部打ってある時も、確かめ方は必ず 1 つ出す
  return ys.length ? ys : ['時間分析（W キー → 時間分析）で、どこで時間がかかっているか確かめる']
}

const RULES: Rule[] = [
  {
    key: 'idle', metric: (w, s) => {
      const p = paidSec(s)
      return p > 0 && hired(s).length >= 2 ? 1 - w.total / p : 0
    }, on: 0.55, off: 0.35,
    say: '手が空いている時間が長いです。仕事の量より人が多いです',
    cause: (v, w, s) => `先週、勤務時間 ${H(paidSec(s))} のうち作業していたのは ${H(w.total)}（空き ${pct(v)}）`,
    hints: (w, s) => {
      const need = Math.max(1, Math.ceil(w.total / 0.75 / PT_WEEK()))
      const extra = Math.max(0, people(s).length - need)
      return clean([
        extra > 0 && `今の仕事量なら、パート換算で約 ${need} 人分で回ります（今 ${people(s).length} 人）。パート 1 人＝月 約${yen(PT_MONTH())}`,
        '人材 → パートから辞めてもらう（正社員より先に）',
        '社長が営業に出て、荷主を増やす（人はそのまま、売上だけ増える）',
      ])
    },
    thanks: '仕事と人の数が釣り合ってきました',
    who: hired,
  },
  {
    key: 'overtime', metric: (w, s) => w.overtime / Math.max(1, hired(s).filter((x) => x.kind !== 'parttime').length), on: 4, off: 2,
    say: '人手が足りず、定時で終わりません',
    cause: (v, w) => `先週の残業が 1 人あたり ${v.toFixed(1)} 時間（全体 ${w.overtime.toFixed(1)} 時間）。時間を使った作業：${topTime(w)}`,
    hints: (w) => {
      const n = Math.max(1, Math.ceil((w.overtime * 3600) / PT_WEEK()))
      return clean([
        `パートをあと ${n} 人雇えば、残業はほぼなくなる見込み（1 人 週 ${H(PT_WEEK())}・月 約${yen(PT_MONTH())}）`,
        '時間分析で一番大きい作業から減らす（下の「時間分析で確かめる」）',
        '繁忙期だけなら派遣（期間限定）',
      ])
    },
    thanks: '定時で終わるようになりました',
    // 残業したのは正社員。残業が一番多い人が言う
    who: (s) => hired(s).filter((x) => x.kind !== 'parttime' && x.overtimeThisMonth > 0).sort((a, b) => b.overtimeThisMonth - a.overtimeThisMonth),
  },
  {
    key: 'late', metric: (w) => (w.orders ? w.late / w.orders : 0), on: 0.04, off: 0.015,
    say: '集荷の時間に間に合わない荷物が出ています',
    cause: (v, w) => `先週の出荷 ${w.orders} 件のうち ${w.late} 件（${pct(v)}）が締めに遅れた。時間を使った作業：${topTime(w)}`,
    hints: (w, s) => clean([
      paidSec(s) > 0 && w.total / paidSec(s) < 0.5
        ? `人手は足りている（作業は勤務時間の ${pct(w.total / paidSec(s))}）→ 原因は人数ではない。梱包台の数・14 時の締め直前の注文・止まっている注文（WMS 画面の受注）を確かめる`
        : w.overtime > 0
          ? `残業しても間に合っていない → 人を増やす（パート 1 人 月 約${yen(PT_MONTH())}）`
          : s.settings.overtime
            ? `人を増やす（パート 1 人 月 約${yen(PT_MONTH())}）`
            : '設定 → 残業をオンにする（今は定時で帰っている）',
      wmsHint(s, 'pickRoute', 'WMS の「ピッキング最適化」：まとめ取りで 1 件あたりの歩きが減る'),
      '時間分析で、どこで時間がかかっているか確かめる',
    ]),
    thanks: '締めに間に合うようになりました',
  },
  {
    key: 'inbound', metric: (_w, s) => s.staging.filter((l) => !l.ret && s.time - (s.inbounds.find((i) => i.id === l.inboundId)?.arriveT ?? s.time) > DAY).length, on: 4, off: 0,
    say: '入荷した荷物の検品・棚入れが追いつきません。棚に入るまで、その商品は出荷できません',
    cause: (v, w, s) => `入荷から 1 日以上たっても棚に入っていない山が ${v} 個（入荷場 全体 ${s.staging.length} 山）。先週の検品 ${H(w.work.inspect)}・棚入れ ${H(w.work.putaway)}`,
    hints: (_w, s) => clean([
      wmsHint(s, 'inboundScan', 'WMS の「入荷検品スキャン」：1 個 30 秒 → 6 秒'),
      s.company.carts === 0 && '台車を買う（棚入れで一度に 6 箱運べる）',
      `人を増やす（パート 1 人 月 約${yen(PT_MONTH())}）`,
      '一度にたくさんの荷主を受けない（契約直後は最初の入荷がまとめて来る）',
    ]),
    thanks: '入荷した物がその日のうちに棚に入るようになりました',
  },
  {
    key: 'full', metric: (_w, s) => {
      const xs = Object.values(s.slots)
      return xs.length ? xs.filter((x) => x.skuId || x.actual > 0 || x.book > 0 || x.incoming > 0).length / xs.length : 0
    }, on: 0.95, off: 0.85,
    say: '棚がいっぱいで、入荷した物・返品を棚に入れられません',
    cause: (v, _w, s) => {
      const xs = Object.values(s.slots)
      const free = xs.length - Math.round(v * xs.length)
      return `区画 ${xs.length} のうち使用中 ${pct(v)}（空き ${free}）。入荷場で棚入れ待ち ${s.staging.length} 山`
    },
    hints: (_w, s) => {
      const freeSpots = s.layout.rackSpots.filter((x) => !x.used).length
      return clean([
        freeSpots > 0 && `ラックを置く（建設・設備。置ける場所があと ${freeSpots} か所。1 台 16 区画）`,
        freeSpots === 0 && s.company.expansions < maxExpansions(s) && '隣の区画を借り増す（建設・設備）',
        freeSpots === 0 && s.career.part2 && !s.layout.back && '奥に増築する（建設・設備：2 列目のラック置き場）',
        freeSpots === 0 && s.company.expansions >= maxExpansions(s) && `借り増しは今のランクで上限（${maxExpansions(s)} 区画）。ランクを上げるか、新しい荷主を断る`,
        '1 つの区画に 1 種類しか置けない。ほとんど空の区画が多いなら、WMS の「ABC 配置」で寄せる',
      ])
    },
    thanks: '棚に空きができました',
  },
  {
    key: 'walk', metric: (w) => (w.total ? w.walk / w.total : 0), on: 0.36, off: 0.28,
    say: 'ピッキングで歩く距離が長いです。よく出る商品が梱包台から遠い棚にあります',
    cause: (v, w) => `先週の作業時間のうち「歩く」が ${pct(v)}（${H(w.walk)}）`,
    hints: (_w, s) => clean([
      wmsHint(s, 'slotting', 'WMS の「ABC 配置」：よく出る物を梱包台の近くへ'),
      wmsHint(s, 'pickRoute', 'WMS の「ピッキング最適化」：歩く順に並べてまとめ取り'),
      s.company.carts === 0 && '台車を買う（一度にたくさん運べる）',
      '自動化の時代になれば AMR（運ぶロボット）',
    ]),
    thanks: '歩く距離が減りました',
  },
  {
    key: 'search', metric: (w) => (w.total ? w.search / w.total : 0), on: 0.12, off: 0.07,
    say: '商品の置き場所が分からず、探す時間がかかっています',
    cause: (v, w) => `先週の作業時間のうち「探す」が ${pct(v)}（${H(w.search)}）`,
    hints: (_w, s) => clean([
      !s.company.labels && '棚番号ラベルを貼る（建設・設備）：場所が番号で分かる',
      s.company.wms === 'none' && 'WMS を入れる：ピッキングリストに棚番が出る',
    ]).concat(['棚卸をして、帳簿の場所を実物に合わせる']),
    thanks: '探す時間が減りました',
  },
  {
    key: 'table', metric: (w) => (w.total ? w.wait / w.total : 0), on: 0.05, off: 0.025,
    say: '梱包台が足りません。商品を持って空くのを待っています',
    cause: (v, w, s) => `先週、梱包台の空き待ちが ${H(w.wait)}（作業時間の ${pct(v)}）。梱包台 ${s.tables.length} 台・人 ${people(s).length} 人`,
    hints: (_w, s) => clean([
      `梱包台を ${Math.max(1, Math.ceil(people(s).length * 0.6) - s.tables.length)} 台増やす（建設・設備。目安は 2 人に 1 台強）`,
      wmsHint(s, 'shipLabel', 'WMS の「送り状連携」：梱包 1 件の時間が短くなる'),
    ]),
    thanks: '梱包台の待ちがなくなりました',
  },
  {
    key: 'mispick', metric: (w) => w.mistakes, on: 3, off: 1,
    say: '似た商品の取り間違いが出ています。目で見て確かめるだけでは防げません',
    cause: (v) => `先週の取り間違い（検品で発見＋誤出荷）が ${v} 件。誤出荷 1 件で送り直し・荷主の満足度が下がる`,
    hints: (_w, s) => clean([
      wmsHint(s, 'pickScan', 'WMS の「ピッキング照合」：取る時にバーコードで確かめる'),
      wmsHint(s, 'shipScan', 'WMS の「出荷検品」：箱に詰める前にバーコードで照合'),
      s.company.handhelds < people(s).length && `ハンディを足す（今 ${s.company.handhelds} 台・人 ${people(s).length} 人。持っていない人は目で確認）`,
    ]),
    thanks: '取り間違いがほぼなくなりました',
  },
  {
    key: 'mismatch', metric: (w) => w.shortage, on: 2, off: 0,
    say: '在庫表と棚の数が合いません。あるはずの商品がありません',
    cause: (v) => `先週「帳簿にあるのに棚にない」が ${v} 回（そのたびに倉庫中を探す）`,
    hints: (_w, s) => clean([
      '棚卸をして帳簿を実物に合わせる（設備・システム）',
      wmsHint(s, 'cycleCount', 'WMS の「循環棚卸」：毎日少しずつ数えてずれを止める'),
      wmsHint(s, 'inboundScan', 'WMS の「入荷検品スキャン」：入れる時の数え間違いを止める'),
    ]),
    thanks: '帳簿と棚が合うようになりました',
  },
  {
    key: 'returns', metric: (_w, s) => s.staging.filter((l) => l.ret).length, on: 6, off: 2,
    say: '返品の箱が入荷場にたまっています。元の注文を探すのに時間がかかります',
    cause: (v) => `入荷場に返品の山が ${v} 個`,
    hints: (_w, s) => clean([wmsHint(s, 'returns', 'WMS の「返品管理」：バーコードで元の注文がすぐ出る'), '返品の担当を決めて毎日片付ける']),
    thanks: '返品の山がなくなりました',
    when: (s) => s.career.part2,
  },
  {
    key: 'paperwork', metric: (w, s) => (has(s, 'b2b') ? 0 : w.b2b), on: 5, off: 1,
    say: '法人の納品書を手で作るのに時間がかかっています',
    cause: (v) => `先週の法人出荷が ${v} 件（納品書は 1 件 10 分の手作業＝${H(v * 600)}）`,
    hints: () => ['WMS の「法人出荷」：納品書と出荷データ（ASN）を自動で作る'],
    thanks: '納品書が自動で出るようになりました',
    when: (s) => s.career.part2,
  },
  {
    key: 'boxes', metric: (_w, s) => (s.company.boxes < 10 && !s.settings.autoReorderBoxes ? 1 : 0), on: 1, off: 0,
    say: '段ボールが足りません。梱包できません',
    cause: (_v, _w, s) => `梱包資材の在庫が ${s.company.boxes} 箱で、自動発注がオフ`,
    hints: () => ['梱包資材を買う（建設・設備）', '自動発注をオンにする（システム）'],
    thanks: '段ボールが足りています',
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

function speaker(s: GameState, r: Rule, n: number): Worker | null {
  if (r.who) return r.who(s)[0] ?? null
  const xs = hired(s)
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
        open.text = r.say
        open.cause = r.cause(v, w, s)
        open.hints = r.hints(w, s)
      }
      continue
    }
    if (v >= r.on) {
      const who = speaker(s, r, n++)
      if (!who) continue
      const hints = r.hints(w, s)
      s.voices.push({ id: `v${s.idSeq++}`, key: r.key, t: s.time, who: who.name, text: r.say, cause: r.cause(v, w, s), hints, status: 'open', first: v, now: v, weeks: 0, on: r.on, off: r.off })
      notify(s, `💬 ${who.name}さん「${r.say}」→ ${hints[0] ?? ''}（人材 → 現場の声）`, 'warn')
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
      notify(s, `😟 ${x.name}さんのやる気が ${x.morale} まで下がっています（18 以下で辞めます）。人材 →「現場の声」の困りごとを解決してください`, 'bad')
  }
  // やる気がとても低い人は辞める（派遣は期間が終われば帰るので除く）
  for (const x of s.staff) {
    if (x.firedT !== null || x.kind === 'founder' || x.robot || x.tempUntilT !== undefined) continue
    if (morale(x) <= M.quit) {
      const why = opens.find((v) => v.who === x.name) ?? opens[0]
      notify(s, `😢 ${x.name}さんが辞めました${why ? `（解決されなかった困りごと：「${why.text}」）` : ''}`, 'bad')
      s.voices.push({ id: `v${s.idSeq++}`, key: 'quit', t: s.time, who: x.name, text: '困りごとが解決されないので辞めます', cause: `やる気が ${morale(x)} まで下がった（未解決の声 ${opens.length} 件）`, hints: ['声が出たら早めに手を打つ', '残業を減らす'], status: 'resolved', first: 0, now: 0, weeks: 0, on: 0, off: 0, resolvedT: s.time })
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
