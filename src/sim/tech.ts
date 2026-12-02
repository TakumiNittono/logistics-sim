/**
 * 時代と技術ツリー（docs/08 §3・§9）。
 * 技術は「月額を払うと何％速くなる」ではなく、入れる条件・置き換える作業・新しく困ることを持つ。
 * 効き目は必ず作業の手順（歩く・探す・梱包…）を変える形で出す。ユーモアのある未来の技術もここ。
 */
import { dayIndex, toDate } from './calendar'
import { DAY } from './config'
import { post, cash } from './ledger'
import { card, notify, once } from './notify'
import * as rng from './rng'
import type { GameState, Worker } from './types'
import { accuracy } from './ai'
import { has, subscribed } from './wms'
import { newWorker } from './staff'

export type EraDef = { n: number; name: string; years: number; rank: number; theme: string; problems: string }

export const ERAS: EraDef[] = [
  { n: 1, name: '創業', years: 0, rank: 0, theme: '一人で回す・アナログ', problems: '探す・数え間違い・帳簿のズレ・資金繰り' },
  { n: 2, name: 'WMS', years: 0, rank: 1, theme: '仕組みで回す', problems: '人が増えて情報が回らない・誤出荷' },
  { n: 3, name: '拡大', years: 0, rank: 1, theme: 'お客さんの種類が増える', problems: '返品・期限・繁忙期・法人出荷' },
  { n: 4, name: '自動化', years: 3, rank: 3, theme: '機械と人の分担', problems: '人が集まらない・歩く時間・梱包の山' },
  { n: 5, name: 'AI', years: 6, rank: 4, theme: 'データで回す', problems: 'データが汚いと AI が外れる' },
  { n: 6, name: '未来', years: 10, rank: 5, theme: '人と機械の共生', problems: '機械の言い分・地域との関係' },
  { n: 7, name: '革新', years: 15, rank: 6, theme: '物流の常識を疑う', problems: '「在庫ってそもそも要る？」' },
]

/** ゲームが始まってからの年数（0 始まり） */
export function yearsPlayed(s: GameState): number {
  return Math.floor(s.time / (365 * DAY))
}

/** 今の時代（条件がそろっている一番先の時代） */
export function eraOf(s: GameState): number {
  let n = 1
  if (s.company.wms === 'active' || s.progress.stage >= 4) n = 2
  if (n === 2 && s.career.part2) n = 3
  for (const e of ERAS) if (e.n > 3 && n >= e.n - 1 && yearsPlayed(s) >= e.years && s.career.rank >= e.rank) n = e.n
  return n
}

export type TechId = 'conveyor' | 'asrs' | 'aiCall' | 'autoTruck' | 'humanoid' | 'drone' | 'prefetch' | 'space' | 'ceoIdea'

export type TechDef = {
  id: TechId
  name: string
  era: number
  icon: string
  /** 入れる時に払う（設備は資産として減価償却） */
  price: number
  monthly: number
  life?: number
  replaces: string
  problem: string
  desc: string
  /** 入れられない理由（入れられるなら null） */
  needs: (s: GameState) => string | null
  /** 何度でも買える（社長の思いつき） */
  oneShot?: boolean
}

export const TECHS: TechDef[] = [
  {
    id: 'conveyor', name: 'コンベア（梱包 → 出荷場）', era: 4, icon: '🛤️', price: 2_000_000, monthly: 30_000, life: 120,
    replaces: '梱包台から出荷場まで箱を運んで歩く時間（8 割減）',
    problem: '毎月 15 日は点検で止まる（その日は手で運ぶ）',
    desc: '梱包した箱をベルトに乗せると出荷場まで流れていく。人は梱包台から離れなくてよくなる。',
    needs: (s) => (s.tables.length >= 2 ? null : '梱包台が 2 台以上いります'),
  },
  {
    id: 'asrs', name: '自動倉庫（AS/RS）', era: 4, icon: '🏗️', price: 8_000_000, monthly: 80_000, life: 180,
    replaces: '最初の 2 列のラックが自動倉庫になり、棚が人の前まで来る（歩く・探すがほぼ 0）',
    problem: '毎月 20 日は保守で止まる。帳簿が正しくないと入れられない（在庫精度 95% 以上）',
    desc: '高い棚をクレーンが動き、頼んだ商品の箱を出口まで運んでくる（GTP：Goods to Person）。場所はすべて WMS が覚えている。',
    needs: (s) => (!has(s, 'core') ? 'WMS（在庫・ロケーション管理）がいります' : s.racks.length < 4 ? 'ラックが 4 台以上いります' : accuracy(s) < 0.95 ? `在庫精度が 95% 以上いります（今 ${Math.round(accuracy(s) * 1000) / 10}%）。棚卸をしてから` : null),
  },
  {
    id: 'aiCall', name: 'AI 問い合わせ係', era: 5, icon: '🤖', price: 300_000, monthly: 60_000,
    replaces: '「荷物どこ？」の電話とクレーム対応（誤出荷の時の満足度の下がり方が半分）',
    problem: 'たまに変な答えをして笑われる（実害は小さい）',
    desc: '追跡番号と WMS の記録を見て、お客さんの問い合わせに 24 時間答える。記録が正しいほど正しく答える。',
    needs: (s) => (has(s, 'core') ? null : 'WMS の記録がいります'),
  },
  {
    id: 'autoTruck', name: '自動運転トラック（幹線）', era: 5, icon: '🚛', price: 0, monthly: 120_000,
    replaces: '集荷の締めが 17 時 → 18 時 30 分に（夜のうちに幹線を走るので遅くまで受けられる）',
    problem: '冬（12〜2 月）の 10 日は雪で走れず、その日はふつうの 17 時集荷に戻る',
    desc: '高速道路の長い区間を無人で走るトラックと契約する。運転手不足でも夜に走れる。',
    needs: () => null,
  },
  {
    id: 'humanoid', name: '人型ロボット「ロボ太」', era: 6, icon: '🦾', price: 3_000_000, monthly: 50_000, life: 60,
    replaces: '人を 1 人増やすのと同じ（正社員の時間に働く・給料なし・やる気は下がらない）',
    problem: '最初は不器用（能力 70%）。たまに独特なことを言い出す',
    desc: '何でも少しずつできる汎用ロボット。慣れれば速くなる。',
    needs: (s) => (s.tech?.humanoid ? 'もう 1 台います' : null),
  },
  {
    id: 'drone', name: 'ドローン配送（近距離）', era: 6, icon: '🛸', price: 1_500_000, monthly: 40_000, life: 60,
    replaces: '近くのお客さんへの配送（個人向けの出荷 1 件ごとに速達料 150 円の売上）',
    problem: '近所から音のクレームが来ることがある（近隣対策費）。カラスとの攻防',
    desc: '倉庫の屋上から、半径 10km の個人のお客さんへ飛ばす。',
    needs: () => null,
  },
  {
    id: 'prefetch', name: '先読み出荷', era: 6, icon: '🔮', price: 0, monthly: 100_000,
    replaces: '注文の締めが 14 時 → 16 時に（予測で先に箱を用意しておく）',
    problem: '外れた分は戻ってくる（返品が 2% 増える）',
    desc: 'AI の需要予測で「明日来そうな注文」を先に引き当てておく。',
    needs: (s) => (subscribed(s, 'aiForecast') ? null : 'WMS の「AI 需要予測」がいります'),
  },
  {
    id: 'space', name: '宇宙倉庫（試験）', era: 7, icon: '🚀', price: 30_000_000, monthly: 0,
    replaces: '……何も置き換えない',
    problem: '打ち上げ費用。でも記念にはなる（評判が大きく上がる）',
    desc: '低軌道に小さな倉庫を打ち上げて、無重力での保管を試す。物流の未来を真剣にふざけて考える。',
    needs: (s) => (s.tech?.space ? 'もう打ち上げました' : null),
  },
  {
    id: 'ceoIdea', name: '社長の思いつき装置', era: 4, icon: '💡', price: 300_000, monthly: 0, oneShot: true,
    replaces: '？？？（やってみないと分からない）',
    problem: '大体は役に立たない',
    desc: '週末に社長がホームセンターで買ってきた部品で作った装置。たまに当たる。',
    needs: () => null,
  },
]

export const TECH: Record<TechId, TechDef> = Object.fromEntries(TECHS.map((t) => [t.id, t])) as Record<TechId, TechDef>

export function hasTech(s: GameState, id: TechId): boolean {
  return !!s.tech?.[id]
}

/** 止まっている日（点検・保守・雪） */
export function techDown(s: GameState, id: TechId, t = s.time): boolean {
  if (!hasTech(s, id)) return true
  const g = toDate(t)
  if (id === 'conveyor') return g.d === 15
  if (id === 'asrs') return g.d === 20
  if (id === 'autoTruck') return [12, 1, 2].includes(g.m) && g.d === 10
  return false
}

export function techWorks(s: GameState, id: TechId, t = s.time): boolean {
  return hasTech(s, id) && !techDown(s, id, t)
}

/** 自動倉庫になっているラック（最初の 2 列） */
export function asrsRack(s: GameState, rackId: string): boolean {
  if (!techWorks(s, 'asrs')) return false
  return s.racks[0]?.id === rackId || s.racks[1]?.id === rackId
}

export function buyTech(s: GameState, id: TechId): string | null {
  const t = TECH[id]
  if (!t) return '見つかりません'
  if (eraOf(s) < t.era) return `「${ERAS[t.era - 1].name}」の時代から（今は「${ERAS[eraOf(s) - 1].name}」）`
  if (hasTech(s, id) && !t.oneShot) return 'もう入れています'
  const why = t.needs(s)
  if (why) return why
  if (cash(s) < t.price) return '現金が足りません'
  s.tech ??= {}
  if (t.price > 0) {
    if (t.life) {
      post(s, `${t.name}を導入`, [['equipment', t.price, 0], ['cash', 0, t.price]], { cf: 'investing', tag: '設備投資' })
      s.assets.push({ id: `a${s.idSeq++}`, name: t.name, account: 'equipment', cost: t.price, lifeMonths: t.life, acquiredT: s.time, depreciated: 0 })
    } else post(s, t.name, [['expSystem', t.price, 0], ['cash', 0, t.price]], { tag: '技術・研究' })
  }
  if (id === 'ceoIdea') {
    ceoIdea(s)
    return null
  }
  s.tech[id] = s.time
  if (id === 'humanoid') {
    const w = newWorker(s, 'fulltime', 'ロボ太', s.time)
    w.robot = true
    w.skill = 0.7
    w.color = '#94a3b8'
    w.morale = 75
    s.staff.push(w)
  }
  if (id === 'space') s.career.fame += 30
  notify(s, `${t.icon} ${t.name}を導入しました。${t.replaces}`, 'good')
  card(s, `tech_${id}`)
  return null
}

export function stopTech(s: GameState, id: TechId): string | null {
  if (!hasTech(s, id)) return '入れていません'
  if (id === 'space') return '宇宙からは戻せません'
  delete s.tech![id]
  if (id === 'humanoid') for (const w of s.staff) if (w.robot && w.firedT === null) w.firedT = s.time
  notify(s, `${TECH[id].name}をやめました`, 'info')
  return null
}

function ceoIdea(s: GameState): void {
  const r = rng.next(s)
  if (r < 0.45) notify(s, '💡 社長の思いつき装置：棚の横で光って回るだけだった。社長室の飾りになりました', 'info')
  else if (r < 0.7) {
    for (const w of s.staff) if (w.firedT === null && !w.robot) w.morale = Math.min(100, (w.morale ?? 72) + 6)
    notify(s, '💡 社長の思いつき装置：みんなで笑ったので、職場の雰囲気が良くなった（やる気 +6）', 'good')
  } else if (r < 0.9) {
    s.company.boxes += 150
    notify(s, '💡 社長の思いつき装置：段ボールを自動で組み立てた！…150 箱だけ作って壊れた', 'good')
  } else {
    s.career.fame += 5
    notify(s, '💡 社長の思いつき装置：地元のニュースに取り上げられた（評判が上がった）', 'good')
  }
}

/** 月末：技術の月額と、ユーモアのある出来事 */
export function techMonth(s: GameState): void {
  if (!s.tech) return
  let fee = 0
  for (const id of Object.keys(s.tech) as TechId[]) fee += TECH[id]?.monthly ?? 0
  if (fee > 0) post(s, '技術・設備の月額（保守・契約）', [['expSystem', fee, 0], ['cash', 0, fee]], { tag: '技術の月額' })
  if (hasTech(s, 'drone') && rng.chance(s, 0.3)) {
    post(s, 'ドローンの近隣対策費（説明会・防音）', [['expCompensation', 50_000, 0], ['cash', 0, 50_000]], { tag: '近隣対策' })
    notify(s, rng.chance(s, 0.5) ? '🛸 近所から「ドローンの音がうるさい」と苦情。説明会を開きました（5 万円）' : '🛸 ドローンがカラスに追いかけられて引き返した。近所の子どもには大人気（対策費 5 万円）', 'warn')
  }
  if (hasTech(s, 'aiCall') && rng.chance(s, 0.25))
    notify(s, rng.pick(s, ['🤖 AI 問い合わせ係「お荷物は現在、配送員の心の中にあります」…あとで直しました', '🤖 AI 問い合わせ係が、クレームのお客さんを褒めちぎって逆に感謝された', '🤖 AI 問い合わせ係「その商品は宇宙倉庫にございます」（ありません）']), 'info')
  const robo = s.staff.find((w) => w.robot && w.firedT === null)
  if (robo && rng.chance(s, 0.4))
    notify(s, rng.pick(s, ['🦾 ロボ太「充電休憩を 15 分ください。人間の昼休みと同じ権利を主張します」', '🦾 ロボ太が佐藤さんにピッキングのコツを教わっていた', '🦾 ロボ太「段ボールの角が 0.3mm ずれています」（誰も気にしていない）', '🦾 ロボ太が誕生日会を開いてほしいと言い出した']), 'info')
  if (hasTech(s, 'space') && once(s, 'spaceMonth', dayIndex(s.time)) && rng.chance(s, 0.2)) notify(s, '🚀 宇宙倉庫から「在庫：ボールペン 1 本・異常なし」と報告が届いた', 'info')
}

/** ロボットか */
export function isRobot(w: Worker): boolean {
  return !!w.robot
}
