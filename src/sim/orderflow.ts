/**
 * 注文の「今どこ」（ADR-0056）。注文の状態（5 つ）と、担当の作業員の手順から、細かい工程を割り出す。
 * 読むだけで、シミュレーションの結果は変えない。
 */
import { fmtDate, fmtTime, secOfDay } from './calendar'
import { asnNo, carrierOf } from './codes'
import { pickupSec } from './flow'
import type { GameState, Order, Step, Task, Worker } from './types'
import { slotList } from './warehouse'
import { has } from './wms'
import { shippable } from './part2'

export type Phase = 'waiting' | 'alloc' | 'pick' | 'table' | 'pack' | 'carry' | 'packed' | 'shipped' | 'backorder' | 'hold' | 'stop'

/** 正常な流れの順番 */
export const FLOW: Phase[] = ['waiting', 'alloc', 'pick', 'table', 'pack', 'carry', 'packed', 'shipped']
/** 流れから外れて止まっているもの */
export const STUCK: Phase[] = ['backorder', 'hold', 'stop']

export const PHASE: Record<Phase, { icon: string; label: string; short: string; hint: string; color: string }> = {
  waiting: { icon: '🧾', label: '受注（引当待ち）', short: '引当待ち', hint: '注文データは届いた。まだ在庫を押さえておらず、誰も取りに行っていない', color: 'bg-slate-100 text-slate-700' },
  alloc: { icon: '🔒', label: '引当済（これから取る）', short: '引当済', hint: '「この棚のこの在庫はこの注文の分」と押さえ、作業員に指示が出た。手の空いた人が棚へ向かう', color: 'bg-sky-100 text-sky-800' },
  pick: { icon: '🚶', label: 'ピッキング中', short: 'ピッキング', hint: '作業員が棚を回って商品を取っている', color: 'bg-cyan-100 text-cyan-800' },
  table: { icon: '⏳', label: '梱包待ち・仕分け', short: '梱包待ち', hint: '全部取り終わった。梱包台へ運ぶ・台が空くのを待つ・注文ごとに分ける・自分の番を待つ', color: 'bg-amber-100 text-amber-800' },
  pack: { icon: '🔎', label: '検品・梱包中', short: '検品・梱包', hint: '注文と商品が合っているか確かめ、箱に入れて送り状を貼っている', color: 'bg-violet-100 text-violet-800' },
  carry: { icon: '🛒', label: '梱包済・出荷場へ', short: '出荷場へ', hint: '箱はできた。同じまとめの残りを待って、出荷場へ運ぶ', color: 'bg-teal-100 text-teal-800' },
  packed: { icon: '📦', label: '集荷待ち', short: '集荷待ち', hint: '出荷場に置いてある。運送会社のトラックを待っている', color: 'bg-emerald-100 text-emerald-800' },
  shipped: { icon: '✅', label: '出荷済', short: '今日の出荷', hint: '運送会社に渡した。「出荷確定」を荷主に送り、在庫が確定で減った', color: 'bg-green-100 text-green-800' },
  backorder: { icon: '⛔', label: '欠品（入荷待ち）', short: '欠品', hint: '在庫が足りず、引当できない', color: 'bg-rose-100 text-rose-800' },
  hold: { icon: '🏷️', label: '送り状エラー', short: '送り状エラー', hint: '梱包は済んだが、送り状が出せず集荷に積めない', color: 'bg-rose-100 text-rose-700' },
  stop: { icon: '✋', label: '取消（作業中止）', short: '取消', hint: '出荷を止めた。取った商品を棚に戻す', color: 'bg-slate-300 text-slate-700' },
}

export type Job = { task: Task; w?: Worker }

/** 注文 → 担当の作業と人（一覧のたびに全部の作業をなめないための索引） */
export function jobsByOrder(s: GameState): Map<string, Job> {
  const staff = new Map(s.staff.filter((w) => w.taskId).map((w) => [w.taskId!, w]))
  const m = new Map<string, Job>()
  for (const task of s.tasks) for (const id of task.orderIds ?? []) m.set(id, { task, w: staff.get(task.id) })
  return m
}

/**
 * 今の工程。office を付けると「事務所の WMS で分かる範囲」にする：
 * ハンディを持っていない人（紙のリスト）の作業は、引当した後の細かい工程が見えない。
 */
export function phaseOf(o: Order, job?: Job, office = false): Phase {
  // 事務所が引当ボタンで引当した注文は、まだ誰も取りに行っていなくても「引当済」
  if (o.status === 'waiting' && o.rel) return 'alloc'
  if (o.status === 'shipped' || o.status === 'backorder' || o.status === 'waiting') return o.status
  if (o.stop) return 'stop'
  if (o.hold) return 'hold'
  if (o.status === 'packed') return 'packed'
  const w = job?.w
  if (!w) return 'alloc'
  if (office && !w.scanner) return o.tracking ? 'carry' : 'alloc'
  const i = w.stepIndex
  const mine = (st: Step) => st.orderId === o.id
  const rest = w.steps.slice(Math.max(0, i))
  if (rest.some((st) => st.kind === 'pick' && mine(st))) {
    // 自分の分をまだ 1 つも取っておらず、棚へ歩いている途中か、次の棚がほかの注文の分なら、まだ「これから」
    const next = rest.find((st) => st.kind === 'pick')
    return o.picked.length > 0 || (next && mine(next) && w.steps[i]?.kind !== 'walk') ? 'pick' : 'alloc'
  }
  const cur = w.steps[i]
  if (cur?.kind === 'pack' && mine(cur)) return 'pack'
  if (rest.some((st) => st.kind === 'pack' && mine(st))) return 'table'
  return o.tracking ? 'carry' : 'table'
}

/** 在庫の内訳（なぜ欠品か・いつ解けるか） */
export type Short = { skuId: string; name: string; need: number; free: number; /** 期限のルールで出せる分 */ ok: number; staging: number; next?: { no: string; t: number; qty: number } }
export function shortages(s: GameState, o: Order): Short[] {
  return o.lines.map((l) => {
    let free = 0
    let ok = 0
    const fefo = has(s, 'lot')
    for (const x of slotList(s)) if (x.bookSkuId === l.skuId && !x.hold) {
      const n = Math.max(0, x.book - x.outgoing)
      free += n
      if (!fefo || shippable(s, x, o)) ok += n
    }
    const staging = s.staging.filter((x) => x.skuId === l.skuId).reduce((a, x) => a + (x.book ?? 0), 0)
    const ib = s.inbounds
      .filter((i) => i.status === 'scheduled' && i.lines.some((x) => x.skuId === l.skuId))
      .sort((a, b) => a.arriveT - b.arriveT)[0]
    return {
      skuId: l.skuId, name: s.skus[l.skuId]?.name ?? l.skuId, need: l.qty, free, ok, staging,
      next: ib && { no: asnNo(ib.id), t: ib.arriveT, qty: ib.lines.filter((x) => x.skuId === l.skuId).reduce((a, x) => a + x.declared, 0) },
    }
  })
}

/** なぜ今ここで止まっているか・次に何が起きるか */
export function whyHere(s: GameState, o: Order, p: Phase, job?: Job): { why: string; next: string } {
  const w = job?.w
  const today = Math.floor(s.time / 86400)
  if (p === 'waiting') {
    const ahead = s.orders.filter((x) => x.status === 'waiting' && (x.dueDay < o.dueDay || (x.dueDay === o.dueDay && x.receivedT < o.receivedT))).length
    const on = s.staff.filter((x) => x.firedT === null && x.state !== 'off' && x.state !== 'away')
    const why =
      on.length === 0
        ? '今は誰も出勤していません（夜・休日も注文だけは届きます）'
        : `${ahead ? `先に出す注文が ${ahead} 件あります（締めが早い順 → 先に来た順）` : '順番は先頭です'}。出勤中 ${on.length} 人のうち ${on.filter((x) => x.state === 'busy').length} 人が作業中`
    return { why, next: o.dueDay > today ? `${fmtDate(o.dueDay * 86400)} の集荷に乗せる予定。手が空けば先に取りかかります` : '手が空いた人に割り当てられ、在庫を引き当てます' }
  }
  if (p === 'alloc') return { why: w ? `${w.name} に指示済み。今は「${w.doing}」` : '担当の作業員に指示済み', next: '棚に着いたら、棚番と商品を確かめて取ります' }
  if (p === 'pick') {
    const left = w?.steps.slice(w.stepIndex).filter((st) => st.kind === 'pick' && st.orderId === o.id).length ?? 0
    return { why: `${w?.name ?? ''} が棚を回っています（この注文の残り ${left} か所）。今は「${w?.doing ?? ''}」`, next: '全部取ったら梱包台へ運びます' }
  }
  if (p === 'table') return { why: `取り終わって、梱包の順番を待っています。今は「${w?.doing ?? ''}」`, next: '梱包台で、注文と商品が合っているか検品します' }
  if (p === 'pack') return { why: `${w?.name ?? ''} が「${w?.doing ?? ''}」（${fmtTime(w?.stepEndT ?? s.time)} に終わる予定）`, next: '送り状の追跡番号が決まり、箱ができます' }
  if (p === 'carry') return { why: `箱はできました。今は「${w?.doing ?? ''}」`, next: '出荷場に置くと「集荷待ち」になります' }
  if (p === 'packed') {
    const at = pickupSec(s, today)
    const todayOk = secOfDay(s.time) < at
    return { why: '出荷場に置いてあります', next: `運送会社の集荷は ${fmtTime(at)}。${todayOk ? '営業日なら今日のトラックに乗ります' : '今日の集荷は終わったので、次の営業日のトラックに乗ります'}` }
  }
  if (p === 'shipped') return { why: '運送会社に渡しました', next: 'お客さんに届きます。荷主には出荷確定のデータ（追跡番号つき）を送りました' }
  if (p === 'hold') return { why: '住所の不備などで、運送会社のシステムが送り状を受け付けません', next: '事務所が「要対応」で直すと、集荷に積めます' }
  if (p === 'stop') return { why: '出荷取消の指示が出ました', next: '梱包台で止めて、商品を棚入れ待ちに戻します' }
  const all = shortages(s, o)
  const old = all.filter((x) => x.free >= x.need && x.ok < x.need)
  const bad = all.filter((x) => x.free < x.need)
  if (bad.length === 0 && old.length) {
    const b = old[0]
    return {
      why: `${b.name} は棚に ${b.free} 個あるが、期限が近くて出せない（${o.b2b ? '法人は納品期限 1/3 ルール' : 'お客さんに届く時に期限が短すぎる'}）。出せるのは ${b.ok} 個`,
      next: '新しい期限の物が入荷すれば出せます。急ぐなら「要対応 → 引当できない注文」で荷主に急ぎの入荷を頼みます',
    }
  }
  if (bad.length === 0) return { why: '在庫は足りています', next: '次の見直し（毎朝・棚入れの時）で引当待ちに戻ります' }
  const b = bad[0]
  return {
    why: `${b.name} が足りません（必要 ${b.need}・使える在庫 ${b.free}）。${bad.some((x) => x.staging > 0) ? '入荷場には届いていて、棚入れ待ちです＝倉庫の作業待ち' : '倉庫に物がありません＝荷主の入荷待ち'}`,
    next: b.staging > 0 ? '棚に入れば、引当待ちに戻ります' : b.next ? `${b.next.no}（${fmtDate(b.next.t)} ${fmtTime(b.next.t)} 着・${b.next.qty}個）が入れば出せます` : '入荷予定がまだありません。荷主に補充の予定を聞きます',
  }
}

// ───────── 梱包 → 出荷の細かい手順（ADR-0062。見るだけ：梱包の 1 手順の進み具合を、本物の作業の順に割り当てる） ─────────

export type SubStep = { label: string; state: 'done' | 'now' | 'todo'; bad?: boolean }

export function outSteps(s: GameState, o: Order, p: Phase, job?: Job): SubStep[] {
  const w = job?.w
  const scan = has(s, 'shipScan') && !!w?.scanner
  const cold = o.lines.some((l) => s.skus[l.skuId]?.temp)
  const car = carrierOf(o)
  const pack = [
    scan ? '商品を 1 個ずつスキャンして、注文と照合（出荷検品）' : '商品を目で見て、注文と照合（出荷検品）',
    o.b2b ? 'ケースのまま、まとめて台に載せる' : '商品の大きさに合う箱を選び、緩衝材と一緒に詰める',
    o.b2b ? '納品書・出荷案内を付ける' : '納品明細書を入れる',
    ...(cold ? ['保冷剤を入れて、クール便のシールを貼る'] : []),
    has(s, 'shipLabel') ? '封をして、WMS が印刷した送り状を貼る（ここで追跡番号が決まる）' : '封をして、送り状を手で書いて貼る',
  ]
  const all = [
    '取った物を梱包台に置く',
    ...pack,
    `出荷場の「${car.name}」の置き場へ運ぶ`,
    `集荷 ${fmtTime(pickupSec(s, Math.floor(s.time / 86400)))}：ドライバーが個数を数えて積む`,
    'WMS が出荷確定のデータ（追跡番号つき）を荷主へ送る',
  ]
  const n = all.length
  let at: number
  if (p === 'table' || p === 'stop') at = 0
  else if (p === 'pack') {
    const st = w?.steps[w.stepIndex]
    const f = st && st.dur > 0 ? Math.min(0.999, Math.max(0, (s.time - (w!.stepEndT - st.dur)) / st.dur)) : 0
    at = 1 + Math.floor(f * pack.length)
  } else if (p === 'carry') at = n - 3
  else if (p === 'hold') at = n - 4
  else if (p === 'packed') at = n - 2
  else if (p === 'shipped') at = n
  else return []
  return all.map((label, i) => ({ label, state: i < at ? 'done' : i === at ? 'now' : 'todo', bad: p === 'hold' && i === at }))
}

/** 今していること（梱包中は、梱包のどの手順か。手が空いている人は、その理由） */
export function doingNow(s: GameState, w: Worker): string {
  const st = w.steps[w.stepIndex]
  if (w.state === 'busy' && st?.kind === 'pack' && st.orderId) {
    const o = s.orders.find((x) => x.id === st.orderId)
    const task = w.taskId ? s.tasks.find((t) => t.id === w.taskId) : undefined
    if (o && task) {
      const now = outSteps(s, o, 'pack', { task, w }).find((x) => x.state === 'now')
      if (now) return `梱包：${now.label}`
    }
  }
  return w.doing
}
