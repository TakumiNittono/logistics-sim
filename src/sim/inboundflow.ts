/**
 * 入荷した山（ふつう 4 箱ずつ）の「今どこ・誰が・なぜ・次は」（ADR-0057）。
 * 読むだけで、シミュレーションの結果は変えない。出荷側は orderflow.ts。
 */
import { fmtDate, fmtTime } from './calendar'
import { asnNo, locCode } from './codes'
import type { GameState, Inbound, InboundLine, Slot, StageLot, Task, Worker } from './types'
import { has } from './wms'
import { findPutawaySlots, modeOf } from './work'

export type InPhase = 'sched' | 'unload' | 'wait' | 'inspect' | 'ok' | 'move' | 'put' | 'stored'
/** 見ている物：どの便の・どの商品の・どの山か（荷下ろし前は山がない） */
export type Unit = { ib: string; sku: string; lot?: string }

export const IN_FLOW: InPhase[] = ['sched', 'unload', 'wait', 'inspect', 'ok', 'move', 'put', 'stored']

export const IN_PHASE: Record<InPhase, { icon: string; short: string; hint: string }> = {
  sched: { icon: '📋', short: '入荷予定', hint: '荷主から「いつ・何を・何個送る」が届いている。物はまだない' },
  unload: { icon: '🚚', short: '荷下ろし', hint: 'トラックから箱を降ろしている' },
  wait: { icon: '📥', short: '仮置き', hint: '入荷場に仮に置いてある。検品を待っている。まだ在庫ではない' },
  inspect: { icon: '🔎', short: '検品中', hint: 'ケースのバーコードを読み、数を数えている' },
  ok: { icon: '👍', short: '検品済み', hint: '数が確定した。棚入れを待っている。まだ出荷には使えない' },
  move: { icon: '🛒', short: '棚へ運ぶ', hint: '台車に積んで、決まった棚へ運んでいる' },
  put: { icon: '🗄️', short: '棚入れ中', hint: '棚に入れて「ここに置いた」を記録している' },
  stored: { icon: '✅', short: '保管中', hint: '棚に入った。ここで初めて、注文に引き当てられる在庫になる' },
}

/** 山が決まっていなければ、その商品の最初の山を選ぶ */
export function resolveUnit(s: GameState, u: Unit): Unit {
  if (u.lot) return u
  const l = lotsOf(s, u.ib, u.sku)[0]
  return l ? { ...u, lot: l.id } : u
}

export function lotsOf(s: GameState, ib: string, sku: string): StageLot[] {
  return s.staging.filter((l) => !l.ret && l.inboundId === ib && l.skuId === sku)
}

/** その商品の検品が全部終わったか（山ごとに進むので、1 山目が済んでも「済み」ではない） */
export function lineChecked(s: GameState, ib: Inbound, l: InboundLine): 'none' | 'part' | 'done' {
  if (l.inspected === undefined) return 'none'
  return lotsOf(s, ib.id, l.skuId).some((x) => x.state === 'unchecked' || x.state === 'checking') ? 'part' : 'done'
}

export type InJob = { task: Task; w?: Worker }
export function jobOfUnit(s: GameState, u: Unit): InJob | undefined {
  const task = u.lot ? s.tasks.find((t) => t.lotId === u.lot && t.status === 'active') : undefined
  return task && { task, w: s.staff.find((w) => w.taskId === task.id) }
}

/** office：事務所の WMS で分かる範囲（ハンディを持たない人の途中は見えない） */
export function inPhaseOf(s: GameState, u: Unit, office = false): InPhase {
  const ib = s.inbounds.find((i) => i.id === u.ib)
  if (ib?.status === 'scheduled') return 'sched'
  if (ib?.status === 'arrived') return 'unload'
  const lot = u.lot ? s.staging.find((l) => l.id === u.lot) : undefined
  const job = jobOfUnit(s, u)
  const unchecked = lot && (lot.state === 'unchecked' || lot.state === 'checking')
  const w = job?.w
  if (w && (!office || w.scanner)) {
    const cur = w.steps[w.stepIndex]?.kind
    if (job.task.type === 'inspect') return cur === 'inspect' ? 'inspect' : 'wait'
    if (cur === 'put') return 'put'
    if (cur === 'take') return 'move'
    return w.steps.slice(Math.max(0, w.stepIndex)).some((x) => x.kind === 'take') ? 'ok' : 'move'
  }
  if (unchecked) return 'wait'
  return lot || job ? 'ok' : 'stored'
}

export type Dest = { loc: string; qty: number; why: string; who: string; fixed: boolean }

/** どこに置くか。運び始めていれば決まった棚、まだなら「今決めるならここ」 */
export function destsOf(s: GameState, u: Unit): Dest[] {
  const sku = s.skus[u.sku]
  if (!sku) return []
  const wms = s.company.wms === 'active'
  const who = wms ? 'WMS が指示' : '作業員が空きを見て決める'
  const smart = has(s, 'slotting') || has(s, 'aiSlotting')
  const why = (sl: Slot) =>
    sl.actual > 0
      ? '同じ商品が入っている棚に、まだ空きがある'
      : !smart
        ? '同じ商品の棚に空きがないので、空いている棚を手前から順に'
        : sku.weight < 0.2
          ? 'あまり売れない商品なので、梱包台から遠い空き棚へ（近い棚は売れ筋に残す）'
          : 'よく売れる商品なので、梱包台に近く取りやすい空き棚へ'
  const job = jobOfUnit(s, u)
  if (job?.w && job.task.type === 'putaway')
    return job.w.steps
      .slice(Math.max(0, job.w.stepIndex))
      .filter((st) => st.kind === 'put')
      .map((st) => ({ loc: locCode(s, s.slots[st.slotId!]), qty: st.qty ?? 0, why: why(s.slots[st.slotId!]), who, fixed: true }))
  const lot = s.staging.find((l) => l.id === u.lot)
  if (!lot || !s.staff[0]) return []
  let left = lot.actual
  const out: Dest[] = []
  for (const d of findPutawaySlots(s, lot, lot.actual, modeOf(s, s.staff[0]))) {
    if (left <= 0) break
    out.push({ loc: locCode(s, d.slot), qty: Math.min(left, d.room), why: why(d.slot), who, fixed: false })
    left -= d.room
  }
  return out
}

/** 入荷場の仮置き場所の番号（3D の置き場と同じ 12 か所を、順に使う） */
export const spotOf = (lot: StageLot): string => `入荷場 ${(lot.cell % 12) + 1}番`

/** 工程ごとの「誰が・何をする・OK を決めるのは誰か」。大きい現場の分担も添える */
export function roles(s: GameState): Record<InPhase, { who: string; does: string; ok: string; big: string }> {
  const wms = s.company.wms === 'active'
  const scan = has(s, 'inboundScan')
  return {
    sched: { who: '荷主', does: wms ? '入荷予定（ASN）を送る。WMS が受け取る' : '入荷予定をメールで送る。倉庫は紙に印刷', ok: '確認だけ（OK は要らない）', big: '事務所の入荷担当が、来る量を見て人と場所を用意' },
    unload: { who: '運転手と倉庫の人', does: '箱を降ろして入荷場に並べる。1 山＝4 箱まで（ゲームでは自動で進む）', ok: '箱の数と外の傷を見て、受領書にサイン', big: '荷受け担当。パレットならフォークリフト（免許が要る）' },
    wait: { who: '（誰も触っていない）', does: '入荷場で検品の順番を待つ', ok: '−', big: '仮置き場を荷主ごと・便ごとに分けて、混ざらないようにする' },
    inspect: { who: '作業員', does: scan ? 'ハンディでケースのバーコードを読み、数を入れる' : '目で数えて伝票に記入する', ok: '検品した作業員。予定と合えば、その人の確定で OK', big: '検品担当。予定と違う時は、リーダーか事務所が確かめて荷主に連絡' },
    ok: { who: '（次の人を待つ）', does: '数は確定。棚入れの手が空くのを待つ', ok: '済んでいる', big: '「検品済み」の札や置き場で、未検品と混ざらないようにする' },
    move: { who: '作業員', does: `台車に積んで棚へ運ぶ。置く棚は${wms ? ' WMS が決める' : '作業員が空きを見て決める'}`, ok: '−', big: '棚入れ担当。重い物・高い段はフォークリフト' },
    put: { who: '作業員', does: wms ? '棚番と商品のバーコードを読んで棚に入れる' : '棚に入れて、在庫表に書く', ok: wms ? 'ハンディ。棚番が指示と違えばエラーになる（ゲームでは置き間違いは起きない）' : '書いた本人だけ（書き忘れても気づけない）', big: '棚入れ担当。決められた棚が使えない時はリーダーに聞く' },
    stored: { who: wms ? 'WMS' : '在庫表', does: '在庫として数える。注文に引き当てられる', ok: '−', big: '在庫担当が、循環棚卸でときどき数え直す' },
  }
}

export function whyIn(s: GameState, u: Unit, p: InPhase): { why: string; next: string } {
  const ib = s.inbounds.find((i) => i.id === u.ib)
  const w = jobOfUnit(s, u)?.w
  const lot = s.staging.find((l) => l.id === u.lot)
  const busy = () => {
    const on = s.staff.filter((x) => x.firedT === null && x.state !== 'off' && x.state !== 'away')
    return on.length === 0 ? '今は誰も出勤していません' : `出勤中 ${on.length} 人のうち ${on.filter((x) => x.state === 'busy').length} 人が作業中。今日の集荷に乗せる注文が先で、入荷検品、棚入れの順です`
  }
  switch (p) {
    case 'sched': return { why: `${ib ? `${asnNo(ib.id)} は ${fmtDate(ib.arriveT)} ${fmtTime(ib.arriveT)} に着く予定` : '予定'}です`, next: 'トラックが着いたら荷下ろしします' }
    case 'unload': return { why: 'トラックから降ろしています（箱が多いほど時間がかかる）', next: '4 箱ずつの山にして、入荷場に仮置きします' }
    case 'wait':
      if (w) return { why: `${w.name} が検品に向かっています`, next: 'ケースのバーコードを読んで数えます' }
      return { why: `${lot ? `${spotOf(lot)}に仮置き中。` : ''}${busy()}`, next: '手が空いた作業員が検品します' }
    case 'inspect': return { why: `${w?.name ?? '作業員'} が数えています（${fmtTime(w?.stepEndT ?? s.time)} に終わる予定）`, next: '数を確定すると「検品済み」。予定と違えば差異として残り、荷主に報告します' }
    case 'ok':
      if (w) return { why: `${w.name} が取りに向かっています`, next: '台車に積んで棚へ運びます' }
      return { why: `検品は済みました。${destsOf(s, u).length === 0 ? '入れられる棚がありません（保管がいっぱい）' : busy()}`, next: '棚入れの人が来ると、置く棚が決まります' }
    case 'move': return { why: `${w?.name ?? '作業員'}：${w?.doing ?? ''}`, next: '棚に着いたら、棚番を確かめて入れます' }
    case 'put': return { why: `${w?.name ?? '作業員'}：${w?.doing ?? ''}（${fmtTime(w?.stepEndT ?? s.time)} に終わる予定）`, next: '記録すると、出荷に使える在庫になります' }
    case 'stored': return { why: '棚入れが終わりました', next: '注文が来ると、この在庫を引き当てます' }
  }
}
