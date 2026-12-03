/** 顧客（荷主）：見込み客の生成・見積・契約・満足度・補充の発注 */
import { asnNo } from './codes'
import { tx, wmsOn } from './trace'
import { config, DAY, HOUR } from './config'
import { addBusinessDays, dayIndex, nextBusinessDay, toDate } from './calendar'
import { schedule } from './queue'
import * as rng from './rng'
import type { Customer, GameState, Inbound, PriceList, Sku, Worker } from './types'
import { notify } from './notify'
import { hasCold, totalSlots, usedSlots } from './warehouse'
import { inboundExp, peakOf } from './part2'

type Template = {
  key: string
  names: string[]
  industry: string
  description: string
  skus: number
  monthlyOrders: number
  unitsPerOrder: number
  unitsPerCase: number
  unitsPerSlot: number
  value: number
  priceFactor: number
  payTerms: Customer['payTerms']
  itemNames: string[]
  minStage: number
  /** 第2部（docs/07） */
  shelfDays?: number
  returnRate?: number
  b2b?: boolean
  /** この会社ランクから来る */
  minRank?: number
  /** 名前を使い切ったあと、作る名前の後ろにつける言葉 */
  suffixes?: string[]
  /** 料金の上書き（法人など） */
  pickPack?: number
  extraUnit?: number
  /** 冷凍・冷蔵の商品（商品名 → 温度帯）。保管料は storageMult 倍（ADR-0058） */
  temps?: Record<string, import('./types').Zone>
  storageMult?: number
}

const MONTH_END = { monthsAfter: 1, day: 0, label: '月末締め・翌月末払い' }

/** 顧客のひな形（すべて架空） */
export const TEMPLATES: Template[] = [
  {
    key: 'health',
    names: ['ひだまり健康食品'],
    industry: '健康食品の通販',
    description: '青汁やサプリをネットで売る小さな会社。社長が自分で発送していたが、手が回らなくなった。',
    skus: 24, monthlyOrders: 600, unitsPerOrder: 1.3, unitsPerCase: 24, unitsPerSlot: 48, value: 800, priceFactor: 1,
    payTerms: MONTH_END,
    itemNames: ['青汁', '黒酢', '乳酸菌', 'ビタミンC', 'コラーゲン', 'DHA', '酵素', 'しょうが湯'],
    minStage: 0,
    shelfDays: 180, returnRate: 0.02, suffixes: ['健康食品', 'ヘルスケア', '自然食品'],
  },
  {
    key: 'apparel',
    names: ['ノースリーフ', 'ことりのふく', 'アトリエ灯'],
    industry: 'アパレルのネットショップ',
    description: 'サイズと色の組み合わせで商品の種類が多い。1つずつの数は少ない。',
    skus: 60, monthlyOrders: 450, unitsPerOrder: 1.5, unitsPerCase: 20, unitsPerSlot: 30, value: 2500, priceFactor: 1.1,
    payTerms: MONTH_END,
    itemNames: ['Tシャツ', 'パーカー', 'デニム', 'スカート', 'シャツ', 'ニット'],
    minStage: 0,
    returnRate: 0.1, suffixes: ['ウェア', 'アパレル', 'ストア'],
  },
  {
    key: 'cosme',
    names: ['ルミエ化粧品', 'しずく堂コスメ'],
    industry: '化粧品メーカー',
    description: '小さくて似た見た目の商品が多い。取り間違いに厳しい。',
    skus: 40, monthlyOrders: 800, unitsPerOrder: 1.6, unitsPerCase: 48, unitsPerSlot: 72, value: 600, priceFactor: 1.05,
    payTerms: MONTH_END,
    itemNames: ['化粧水', '乳液', '美容液', 'クレンジング', 'リップ', 'ファンデ'],
    minStage: 1,
    shelfDays: 365, returnRate: 0.03, suffixes: ['コスメ', '化粧品', 'ビューティー'],
  },
  {
    key: 'zakka',
    names: ['こまち雑貨店', 'まるい生活道具'],
    industry: '雑貨のネットショップ',
    description: '商品の種類がとても多く、1つずつはあまり売れない。保管の場所を食う。',
    skus: 80, monthlyOrders: 300, unitsPerOrder: 1.4, unitsPerCase: 12, unitsPerSlot: 18, value: 900, priceFactor: 1,
    payTerms: MONTH_END,
    itemNames: ['マグカップ', '皿', 'タオル', 'ノート', 'キャンドル', '箸'],
    minStage: 1,
    returnRate: 0.03, suffixes: ['雑貨店', '生活道具', 'インテリア'],
  },
  {
    key: 'supple',
    names: ['げんき畑', 'あさやけ青汁'],
    industry: '健康食品メーカー',
    description: '商品の種類は少ないが、出荷が多い。手が速い倉庫を求めている。',
    skus: 15, monthlyOrders: 1000, unitsPerOrder: 1.2, unitsPerCase: 30, unitsPerSlot: 60, value: 700, priceFactor: 0.95,
    payTerms: MONTH_END,
    itemNames: ['青汁', '大麦若葉', 'ケール', '酵素', 'もち麦'],
    minStage: 1,
    shelfDays: 150, returnRate: 0.015, suffixes: ['ファーム', '青汁本舗', '食品'],
  },
  {
    key: 'big',
    names: ['メガマート通販（の一部）'],
    industry: '大手通販会社',
    description: '量はとても多いが、単価は安く、支払いも遅い。断るのも経営判断。',
    skus: 50, monthlyOrders: 2200, unitsPerOrder: 1.2, unitsPerCase: 30, unitsPerSlot: 60, value: 1000, priceFactor: 0.8,
    payTerms: { monthsAfter: 2, day: 10, label: '月末締め・翌々月10日払い' },
    itemNames: ['日用品', '洗剤', 'ティッシュ', '飲料', '食品'],
    minStage: 2,
    shelfDays: 150, returnRate: 0.02, suffixes: ['通販（の一部）'],
  },
  {
    key: 'wholesale',
    names: ['みなと食品卸', 'さくら薬局チェーン', 'あおぞらスーパー'],
    industry: '卸・店舗への補充（法人）',
    description: 'スーパーや薬局の店舗へ、ケース単位でまとめて納品する。注文は少ないが 1 件が大きく、納品書と納品期限（1/3 ルール）に厳しい。',
    skus: 30, monthlyOrders: 120, unitsPerOrder: 60, unitsPerCase: 12, unitsPerSlot: 96, value: 300, priceFactor: 1,
    payTerms: MONTH_END,
    itemNames: ['お茶', 'カップ麺', 'レトルトカレー', '洗剤', 'ティッシュ', 'のど飴'],
    minStage: 2,
    shelfDays: 120, b2b: true, minRank: 2, suffixes: ['食品卸', '商事', 'チェーン（店舗補充）'],
    pickPack: 3_000, extraUnit: 10,
  },
  {
    key: 'mega',
    names: ['ギャラクシー通販', 'ひかりマーケット'],
    industry: '急成長の大型ネット通販',
    description: '毎月の出荷がとても多い。WMS とロボットがないと回らない規模。単価は安く、支払いは翌々月。',
    skus: 120, monthlyOrders: 3500, unitsPerOrder: 1.3, unitsPerCase: 24, unitsPerSlot: 72, value: 1200, priceFactor: 0.85,
    payTerms: { monthsAfter: 2, day: 10, label: '月末締め・翌々月10日払い' },
    itemNames: ['日用品', 'コスメ', '食品', '家電小物', '本', 'おもちゃ', '文房具'],
    minStage: 2,
    shelfDays: 240, returnRate: 0.04, minRank: 4, suffixes: ['通販', 'マーケット', 'モール'],
  },
  {
    key: 'global',
    names: ['サクラ越境EC', 'ジャパンセレクト'],
    industry: '海外向けネット通販（越境EC）',
    description: '日本の商品を海外へ。種類がとても多く、返品も多い。海外の祝日で波がある。',
    skus: 160, monthlyOrders: 2500, unitsPerOrder: 1.8, unitsPerCase: 20, unitsPerSlot: 40, value: 2000, priceFactor: 1.15,
    payTerms: MONTH_END,
    itemNames: ['抹茶', '包丁', '文具', 'コスメ', 'お菓子', '手ぬぐい', '漫画'],
    minStage: 2,
    shelfDays: 300, returnRate: 0.06, minRank: 5, suffixes: ['越境EC', 'グローバル', 'セレクト'],
  },
]

/** 冷凍・冷蔵の荷主（ADR-0058。冷凍冷蔵庫を建てると来る。すべて架空） */
TEMPLATES.push(
  {
    key: 'frozen',
    names: ['しろくま冷凍食品', 'こおりやまフーズ'],
    industry: '冷凍食品の通販',
    description: '冷凍のぎょうざ・アイスなど。冷凍庫（−18℃以下）でしか預かれない。荷下ろしから冷凍庫に入れるまでが勝負で、外に置きすぎると溶けて弁償になる。',
    skus: 18, monthlyOrders: 450, unitsPerOrder: 1.6, unitsPerCase: 12, unitsPerSlot: 36, value: 900, priceFactor: 1.15,
    payTerms: MONTH_END,
    itemNames: ['冷凍ぎょうざ', 'アイスクリーム', '冷凍うどん', '冷凍パスタ', '冷凍えび', '冷凍ハンバーグ'],
    minStage: 2,
    shelfDays: 365, returnRate: 0.01, suffixes: ['冷凍食品', 'フローズン', 'アイス'],
    temps: { 冷凍ぎょうざ: 'frozen', アイスクリーム: 'frozen', 冷凍うどん: 'frozen', 冷凍パスタ: 'frozen', 冷凍えび: 'frozen', 冷凍ハンバーグ: 'frozen' },
    storageMult: 2.2,
  },
  {
    key: 'chilled',
    names: ['まきば乳業（直販）', 'こもれび洋菓子'],
    industry: 'チルド食品の通販（乳製品・洋菓子）',
    description: 'ヨーグルト・チーズケーキなど、冷蔵（0〜10℃）で期限の短い物。入荷日と期限の順番がよく入れ違うので、先入れ先出し（FIFO）か期限順（FEFO）かで出す物が変わる。',
    skus: 14, monthlyOrders: 400, unitsPerOrder: 1.5, unitsPerCase: 12, unitsPerSlot: 36, value: 700, priceFactor: 1.1,
    payTerms: MONTH_END,
    itemNames: ['ヨーグルト', 'チーズケーキ', 'プリン', '生ハム', 'モッツァレラ', '冷凍ピザ'],
    minStage: 2,
    shelfDays: 60, returnRate: 0.01, suffixes: ['乳業', '洋菓子', 'デリ'],
    temps: { ヨーグルト: 'chilled', チーズケーキ: 'chilled', プリン: 'chilled', 生ハム: 'chilled', モッツァレラ: 'chilled', 冷凍ピザ: 'frozen' },
    storageMult: 1.8,
  },
  {
    key: 'chilledStore',
    names: ['みなとチルド（スーパー向け）'],
    industry: 'スーパーへのチルド品の補充（法人）',
    description: 'スーパーの店舗へ冷蔵品をケースで納品。納品期限（1/3 ルール）があるので、期限の早い物でも残りが足りなければ出せない。',
    skus: 12, monthlyOrders: 90, unitsPerOrder: 48, unitsPerCase: 12, unitsPerSlot: 72, value: 300, priceFactor: 1.05,
    payTerms: MONTH_END,
    itemNames: ['ヨーグルト', '牛乳', 'チーズ', 'ハム', '豆腐', '納豆'],
    minStage: 2,
    shelfDays: 60, b2b: true, minRank: 2, suffixes: ['チルド', '日配'],
    temps: { ヨーグルト: 'chilled', 牛乳: 'chilled', チーズ: 'chilled', ハム: 'chilled', 豆腐: 'chilled', 納豆: 'chilled' },
    storageMult: 1.8, pickPack: 3_000, extraUnit: 10,
  },
)

/** 名前を使い切ったあとに作る名前の頭（すべて架空） */
const PREFIX = ['あおば', 'かもめ', 'ひなた', 'みどり', 'そよかぜ', 'つばさ', 'こはる', 'あかね', 'ゆずは', 'しろくま', 'ほしぞら', 'わかば', 'すずらん', 'あさひ', 'はやて', 'もみじ', 'いろは', 'みなも', 'くすのき', 'なごみ']

/** 期限のない商品（同じ荷主の中でも、食品・化粧品だけに期限がある） */
const NO_EXPIRY = new Set(['包丁', '文具', '手ぬぐい', '漫画', '日用品', '洗剤', 'ティッシュ', '家電小物', '本', 'おもちゃ', '文房具'])
export const noExpiry = (name: string): boolean => NO_EXPIRY.has(name.replace(/ \d+$/, ''))

/** 前の版のセーブ：期限のないはずの商品（包丁など）に付いていた期限を外す */
export function dropWrongExpiry(s: GameState): void {
  // 期限のない商品の棚に、前に入っていた食品の期限が残っていたら外す（その期限で「出せない」と判断され、欠品のままになっていた）
  for (const sl of Object.values(s.slots)) if (sl.skuId && !s.skus[sl.skuId]?.shelfDays && (sl.exp != null || sl.exp2 != null)) {
    sl.exp = null
    sl.expQty = 0
    sl.exp2 = null
  }
  const bad = new Set(Object.values(s.skus).filter((k) => k.shelfDays && noExpiry(k.name)).map((k) => k.id))
  if (bad.size === 0) return
  for (const id of bad) delete s.skus[id].shelfDays
  for (const sl of Object.values(s.slots)) if (sl.skuId && bad.has(sl.skuId)) {
    sl.exp = null
    sl.expQty = 0
    sl.exp2 = null
  }
  for (const l of s.staging) if (bad.has(l.skuId)) delete l.exp
  for (const ib of s.inbounds) for (const l of ib.lines) if (bad.has(l.skuId)) delete l.exp
}

const COLORS = ['#e07a5f', '#3d85c6', '#81b29a', '#f2cc8f', '#9b72cf', '#e6739f', '#5fb3b3', '#d4a373']

function vary(s: GameState, base: number, pct: number): number {
  return base * (1 + (rng.next(s) * 2 - 1) * pct)
}

function freshName(s: GameState, t: Template, used: Set<string>): string | null {
  const own = t.names.find((n) => !used.has(n))
  if (own) return own
  // 第2部：名前を作る（ずっと新しい荷主が来るように）
  if (!s.career?.part2 || !t.suffixes) return null
  for (let i = 0; i < 12; i++) {
    const n = `${rng.pick(s, PREFIX)}${rng.pick(s, t.suffixes)}`
    if (!used.has(n)) return n
  }
  return null
}

export function makeProspect(s: GameState, tutorial = false, only?: string[]): Customer | null {
  const stage = s.progress.stage
  const rank = s.career?.rank ?? 0
  const used = new Set(s.customers.filter((c) => c.status === 'active' || c.status === 'prospect').map((c) => c.name))
  // 冷凍・冷蔵の荷主は、冷凍冷蔵庫を建ててから来る（建てていない会社の見込み客の出方は前と同じ）
  const cold = hasCold(s)
  const pool = tutorial
    ? TEMPLATES.filter((t) => t.key === 'health')
    : TEMPLATES.filter((t) => (only ? only.includes(t.key) : t.minStage <= stage && (t.minRank ?? 0) <= rank && (!t.minRank || s.career?.part2)) && (!t.temps || cold) && freshName(s, t, used) !== null)
  if (pool.length === 0) return null
  const t = rng.pick(s, pool)
  const name = tutorial ? t.names[0] : freshName(s, t, used)!
  const id = `c${s.idSeq++}`
  const f = tutorial ? 1 : vary(s, t.priceFactor, 0.08)
  const p = config.pricing
  const prices: PriceList = {
    baseFee: Math.round((p.baseFee * f) / 1000) * 1000,
    inboundPerUnit: Math.max(10, Math.round(p.inboundPerUnit * f)),
    storagePerSlotDay: Math.max(50, Math.round(p.storagePerSlotDay * f * (t.storageMult ?? 1))),
    pickPackPerOrder: Math.round(((t.pickPack ?? p.pickPackPerOrder) * f) / 10) * 10,
    extraUnit: t.extraUnit ?? p.extraUnit,
  }
  // 会社が大きくなると、来る荷主も大きくなる（第2部）
  const scale = s.career?.part2 ? 1 + 0.15 * Math.max(0, rank - 2) : 1
  const nSku = tutorial ? t.skus : Math.round(vary(s, t.skus, 0.2))
  const color = COLORS[s.customers.length % COLORS.length]
  const c: Customer = {
    id,
    name,
    industry: t.industry,
    description: t.description,
    color,
    status: 'prospect',
    prices,
    monthlyOrders: tutorial ? t.monthlyOrders : Math.round((vary(s, t.monthlyOrders, 0.2) * scale) / 10) * 10,
    unitsPerOrder: t.unitsPerOrder,
    skuIds: [],
    payTerms: t.payTerms,
    contractMonths: config.customers.contractMonths,
    offeredT: s.time,
    expiresT: s.time + config.customers.prospectDays * DAY,
    startT: null,
    endT: null,
    satisfaction: config.customers.satisfaction.start,
    growth: 1,
    ordersFromT: null,
    stats: { shipped: 0, late: 0, misShip: 0, revenue: 0 },
    monthMisShip: 0,
    b2b: t.b2b,
    returnRate: t.returnRate,
    returnFee: config.part2.returns.fee,
  }
  if (t.temps) c.cold = true
  for (let i = 0; i < nSku; i++) {
    const item = t.itemNames[i % t.itemNames.length]
    const variant = Math.floor(i / t.itemNames.length) + 1
    const sku: Sku = {
      id: `${id}-s${i + 1}`,
      customerId: id,
      name: variant > 1 ? `${item} ${variant}` : item,
      unitsPerCase: t.unitsPerCase,
      unitsPerSlot: t.unitsPerSlot,
      value: Math.round(vary(s, t.value, 0.3) / 10) * 10,
      // 売れ筋は一部に集中する（上位 20% で約 6 割）
      weight: Math.round(1000 / Math.pow(i + 1, 0.9)) / 1000,
      color,
      shelfDays: noExpiry(item) ? undefined : t.shelfDays,
    }
    if (t.temps) {
      sku.temp = t.temps[item]
      // 期限をバーコードに入れている商品と、箱に印字しているだけの商品がある（印字だけなら手で入力）
      sku.expInCode = rng.chance(s, 0.6)
    }
    s.skus[sku.id] = sku
    c.skuIds.push(sku.id)
  }
  s.customers.push(c)
  return c
}

export function weeklyDemand(s: GameState, c: Customer, sku: Sku): number {
  const totalW = c.skuIds.reduce((a, id) => a + s.skus[id].weight, 0)
  return (c.monthlyOrders * c.growth * c.unitsPerOrder * (sku.weight / totalW) * 12) / 52
}

export type Quote = {
  revenue: number
  breakdown: { label: string; amount: number }[]
  units: number
  slots: number
  hours: number
  freeSlots: number
  capacityHours: number
  usedHours: number
  /** 作業時間の見積の根拠：先月の実際の作業時間で補正した倍率（実績がなければ 1） */
  factor: number
  basis: 'actual' | 'formula'
  /** 契約期間に繁忙期が来るなら、その月と倍率 */
  peak: { name: string; mult: number } | null
  /** いちばん忙しい日（月曜）：集荷までに要る作業時間と、集荷までに使える時間（契約した後） */
  monday: { need: number; have: number }
}

/** 見積：毎月どれくらいの売上・作業・区画になるか */
export function quote(s: GameState, c: Customer): Quote {
  const units = Math.round(c.monthlyOrders * c.unitsPerOrder)
  let slots = 0
  for (const id of c.skuIds) {
    const sku = s.skus[id]
    const avgStock = weeklyDemand(s, c, sku) * 3
    slots += Math.max(1, Math.ceil(avgStock / sku.unitsPerSlot))
  }
  const extra = Math.round(c.monthlyOrders * (c.unitsPerOrder - 1))
  const breakdown = [
    { label: '基本料', amount: c.prices.baseFee },
    { label: `入荷検品（${units.toLocaleString()}個）`, amount: units * c.prices.inboundPerUnit },
    { label: `保管料（約${slots}区画）`, amount: slots * c.prices.storagePerSlotDay * 30 },
    { label: `ピッキング・梱包（${c.monthlyOrders.toLocaleString()}件）`, amount: c.monthlyOrders * c.prices.pickPackPerOrder + extra * c.prices.extraUnit },
  ]
  const f = workFactor(s)
  const hours = Math.round(rawHours(c, 1) * f.factor)
  const m0 = toDate(s.time).m
  let peak: Quote['peak'] = null
  for (let i = 0; i < 3 && !peak; i++) {
    const p = peakOf(((m0 - 1 + i) % 12) + 1)
    if (p) peak = { name: p.name, mult: p.mult }
  }
  return {
    revenue: breakdown.reduce((a, b) => a + b.amount, 0),
    breakdown,
    units,
    slots,
    hours,
    // 冷凍・冷蔵の荷主は冷凍冷蔵庫の空き、ほかは常温の棚の空き（冷凍冷蔵庫がなければ前と同じ）
    freeSlots: hasCold(s) ? Object.values(s.slots).filter((x) => x.actual <= 0 && !!x.zone === !!c.cold).length : totalSlots(s) - usedSlots(s),
    capacityHours: capacityHours(s),
    usedHours: committedHours(s),
    factor: f.factor,
    basis: f.basis,
    peak,
    monday: mondayLoad(s, c),
  }
}

/**
 * 月曜の山。注文は土日も毎日届くが、出荷は平日だけ。金曜の締め以降・土・日・月曜の締めまでの
 * 約 3 日分の注文を、月曜の集荷（17 時）までに出す必要がある。月の合計時間が足りていても、
 * この日に人が足りないと遅れる（見積で「人は足りるはず」なのに遅れる、の正体）。
 */
export function mondayLoad(s: GameState, extra?: Customer): { need: number; have: number } {
  const f = workFactor(s).factor
  const list = s.customers.filter((c) => c.status === 'active')
  if (extra && !list.includes(extra)) list.push(extra)
  const o = config.operations
  let need = 0
  for (const c of list) {
    const g = c.status === 'active' ? c.growth : 1
    const perDay = (c.monthlyOrders * g) / 30
    const outbound = perDay * 3 * orderSec(c)
    const inbound = ((c.monthlyOrders * g * c.unitsPerOrder) / 21) * (o.inspectPerUnit + o.putawayPerCase / 24 + 10)
    need += (outbound + inbound) * f
  }
  const sh = config.staff.shift
  const pickup = o.pickup
  let have = 0
  for (const w of s.staff) {
    if (w.firedT !== null) continue
    if (w.kind === 'parttime') have += (Math.min(pickup, config.staff.parttime.end) - config.staff.parttime.start) / HOUR
    else have += ((pickup - sh.start - (sh.lunchEnd - sh.lunchStart)) / HOUR) * (w.kind === 'founder' ? 0.85 : 1)
  }
  return { need: Math.round(need / HOUR), have: Math.round(have * USABLE) }
}

/** 勤務 1 日の時間（定時・昼休みを除く）。パートは昼休みなし */
export function shiftHours(kind: Worker['kind']): number {
  const sh = config.staff.shift
  if (kind === 'parttime') return (config.staff.parttime.end - config.staff.parttime.start) / HOUR
  return (sh.end - sh.start - (sh.lunchEnd - sh.lunchStart)) / HOUR
}

/** 勤務時間のうち、実際に作業に使える割合（作業と作業の間の移動・準備・梱包台の空き待ちを除く） */
export const USABLE = 0.85

/**
 * 今の人員で 1 か月（21 営業日）に作業に使える時間（残業なし）。
 * 払う勤務時間 × 85%。社長は営業や事務もあるので、さらに 85%。派遣・ロボ太も入れる。
 * 見積・アドバイス・自動プレイは、全部この 1 つの数字を使う（ばらばらに計算して食い違わないように）。
 */
export function capacityHours(s: GameState): number {
  let h = 0
  for (const w of s.staff) {
    if (w.firedT !== null) continue
    h += shiftHours(w.kind) * 21 * (w.kind === 'founder' ? 0.85 : 1)
  }
  return Math.round(h * USABLE)
}

/**
 * 見積の作業時間の補正。式（1 件・1 個あたりの標準の秒数）だけだと、倉庫の広さ・紙か WMS か・
 * 機械の有無で実際とずれる（測ると 0.5〜1.8 倍）。先月の「実際の作業時間 ÷ 式で出した時間」で直す。
 * 出荷が 100 件未満の月は当てにならないので、式のまま。
 */
export function workFactor(s: GameState): { factor: number; basis: 'actual' | 'formula' } {
  const m = s.months[s.months.length - 1]
  if (!m || m.kpi.ordersShipped < 100) return { factor: 1, basis: 'formula' }
  const active = s.customers.filter((c) => c.status === 'active' || (c.endT !== null && c.endT > s.time - 40 * DAY))
  const expOrders = active.reduce((a, c) => a + c.monthlyOrders * c.growth, 0)
  const expHours = active.reduce((a, c) => a + rawHours(c, c.growth), 0)
  if (expOrders <= 0 || expHours <= 0) return { factor: 1, basis: 'formula' }
  const actual = (Object.values(m.kpi.workSec).reduce((a, b) => a + b, 0) + (m.kpi.waitSec ?? 0)) / HOUR
  const factor = actual / m.kpi.ordersShipped / (expHours / expOrders)
  return { factor: Math.max(0.5, Math.min(2.5, Math.round(factor * 100) / 100)), basis: 'actual' }
}

/** 契約中の荷主の作業時間（月）。見積と同じ式・同じ補正 */
export function committedHours(s: GameState): number {
  const f = workFactor(s).factor
  return Math.round(s.customers.filter((c) => c.status === 'active').reduce((a, c) => a + rawHours(c, c.growth), 0) * f)
}

/** 1 件の出荷にかかる作業（秒）の見込み。法人はケースで取るが、行が多く納品書がいる */
function orderSec(c: Customer): number {
  const o = config.operations
  if (c.b2b) {
    const lines = 5
    const cases = c.unitsPerOrder / 12
    return 120 + lines * (o.pickPerLine + 25) + cases * config.part2.b2b.pickPerCase + o.packPerOrder + cases * 20 + config.part2.b2b.paperSec
  }
  return 60 + 25 + o.pickPerLine * 1.2 + o.pickPerUnit * c.unitsPerOrder + o.packPerOrder + o.packPerUnit * c.unitsPerOrder + o.shipCheck.visual
}

/** 式だけで出した月の作業時間（出荷 ＋ 入荷検品・棚入れ）。growth は注文の伸び */
function rawHours(c: Customer, growth: number): number {
  const o = config.operations
  const units = c.monthlyOrders * growth * c.unitsPerOrder
  return (c.monthlyOrders * growth * orderSec(c) + units * (o.inspectPerUnit + o.putawayPerCase / 24 + 10)) / HOUR
}

export function accept(s: GameState, c: Customer): void {
  c.status = 'active'
  c.startT = s.time
  c.endT = null
  const today = dayIndex(s.time)
  const arriveDay = addBusinessDays(today, config.customers.firstInboundDays)
  const arriveT = arriveDay * DAY + 10 * HOUR
  const lines = c.skuIds.map((id) => {
    const sku = s.skus[id]
    const want = weeklyDemand(s, c, sku) * config.customers.initialStockWeeks
    const cases = Math.max(1, Math.ceil(want / sku.unitsPerCase))
    return { skuId: id, cases, declared: cases * sku.unitsPerCase, actual: cases * sku.unitsPerCase }
  })
  addInbound(s, c, lines, arriveT, true)
  c.ordersFromT = addBusinessDays(arriveDay, config.customers.ordersAfterInboundDays) * DAY
  notify(s, `${c.name} と契約しました。${toDate(arriveT).m}月${toDate(arriveT).d}日 10時に最初の入荷が届きます`, 'good')
}

export function addInbound(s: GameState, c: Customer, lines: Inbound['lines'], arriveT: number, initial = false): Inbound {
  for (const l of lines) {
    if (rng.chance(s, config.errors.supplierShortPerLine)) l.actual = Math.max(0, l.declared - rng.int(s, 1, 3))
    l.exp = inboundExp(s, l.skuId, arriveT)
    // 冷凍・冷蔵の商品（ADR-0058）：期限が 2 種類混ざる・壊れた箱が混ざることがある。前からの商品は前のまま（乱数も引かない）
    const sku = s.skus[l.skuId]
    if (sku.temp) {
      if (l.exp !== undefined && l.cases >= 2 && rng.chance(s, config.temp.mixedExpRate)) l.exp2 = l.exp + (rng.int(s, -9, 9) || 3)
      if (rng.chance(s, config.temp.brokenRate * Math.ceil(l.cases / 4))) l.broken = Math.min(l.actual, sku.unitsPerCase)
    }
  }
  const ib: Inbound = { id: `ib${s.idSeq++}`, customerId: c.id, lines, arriveT, status: 'scheduled', initial }
  s.inbounds.push(ib)
  schedule(s, arriveT, 'inboundArrive', { id: ib.id })
  const total = lines.reduce((a, l) => a + l.declared, 0)
  tx(s, {
    kind: 'asn', who: c.name, from: 'client', to: wmsOn(s) ? 'wms' : 'paper', ref: ib.id, table: '入荷予定', after: '予定',
    text: wmsOn(s) ? `入荷予定データ（ASN）を受信 ${asnNo(ib.id)}：${lines.length}品目・${total}個` : `入荷予定の FAX を受け取った ${asnNo(ib.id)}：${lines.length}品目・${total}個`,
  })
  return ib
}

/** 顧客が見ている在庫（＝倉庫の帳簿）が減ったら補充を送ってくる */
export function replenish(s: GameState, c: Customer, mult = 1): void {
  const bookBySku: Record<string, number> = {}
  for (const sl of Object.values(s.slots)) if (sl.bookSkuId) bookBySku[sl.bookSkuId] = (bookBySku[sl.bookSkuId] ?? 0) + sl.book
  for (const lot of s.staging) bookBySku[lot.skuId] = (bookBySku[lot.skuId] ?? 0) + (lot.book ?? lot.actual)
  for (const ib of s.inbounds)
    if (ib.status === 'scheduled' || ib.status === 'arrived') for (const l of ib.lines) bookBySku[l.skuId] = (bookBySku[l.skuId] ?? 0) + l.declared
  // 欠品で止まっている注文の数も「足りない分」に入れる
  const owed: Record<string, number> = {}
  for (const o of s.orders) if (o.status === 'backorder') for (const l of o.lines) owed[l.skuId] = (owed[l.skuId] ?? 0) + l.qty
  const lines: Inbound['lines'] = []
  for (const id of c.skuIds) {
    const sku = s.skus[id]
    const wk = weeklyDemand(s, c, sku)
    const have = (bookBySku[id] ?? 0) - (owed[id] ?? 0)
    if (have < Math.max(wk * config.customers.reorderBelowWeeks * mult, 3)) {
      const cases = Math.max(1, Math.ceil((wk * config.customers.reorderToWeeks * mult - have) / sku.unitsPerCase))
      lines.push({ skuId: id, cases, declared: cases * sku.unitsPerCase, actual: cases * sku.unitsPerCase })
    }
  }
  if (lines.length === 0) return
  const day = addBusinessDays(dayIndex(s.time), config.customers.inboundLeadDays)
  addInbound(s, c, lines, nextBusinessDay(day) * DAY + 10 * HOUR + rng.int(s, 0, 7200))
}

export function changeSatisfaction(c: Customer, delta: number): void {
  c.satisfaction = Math.max(0, Math.min(100, c.satisfaction + delta))
}

export function reputation(s: GameState): number {
  const act = s.customers.filter((c) => c.status === 'active' || c.status === 'ended')
  const fame = s.career?.fame ?? 0
  if (act.length === 0) return 70 + fame
  return act.reduce((a, c) => a + c.satisfaction, 0) / act.length + fame
}
