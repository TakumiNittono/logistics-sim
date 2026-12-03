/**
 * ハンディ端末の画面（docs/08 §7.2）。作業員の「今の手順」から、端末に出ているはずの指示を作る。
 * ハンディを持っていない人は、紙のリストを見ている様子を出す。
 */
import { orderById } from '../../sim/warehouse'
import { fmtTime } from '../../sim/calendar'
import { asnNo, itfOf, janOf, locCode, orderNo } from '../../sim/codes'
import { outSteps } from '../../sim/orderflow'
import type { GameState, Step, Tx, Worker } from '../../sim/types'
import { Barcode } from '../Barcode'
import { deviceOf, scanWord } from '../../sim/trace'
import { useEffect, useRef } from 'react'
import { useGame } from '../../game/store'
import { stepSim } from '../../game/clock'
import { config } from '../../sim/config'
import { dateOf, fmtC, minutesLeft, outMinutes, probeTemp, ruleOf, zoneName } from '../../sim/cold'

export type HandyView = {
  title: string
  lines: { k: string; v: string; big?: boolean }[]
  /** 次に読むバーコード */
  scan?: { kind: 'ean13' | 'itf14' | 'code128'; value: string; label: string }
  prompt: string
  progress?: string
}

function stepOf(w: Worker): Step | null {
  return w.steps[w.stepIndex] ?? null
}

/** これから先の手順で、最初に出てくる種類のもの */
function ahead(w: Worker, kinds: Step['kind'][]): Step | null {
  for (let i = Math.max(0, w.stepIndex); i < w.steps.length; i++) if (kinds.includes(w.steps[i].kind)) return w.steps[i]
  return null
}

/** ハンディのキー。止めている間は ENT（次の手順まで）と F1（この作業が終わるまで）が押せる */
function Keys({ w }: { w: Worker }) {
  const paused = useGame((s) => s.speed === 0)
  const live = paused && w.state !== 'off'
  const key = (k: string) => {
    if (!live) return
    if (k === 'ENT') stepSim({ worker: w.id, until: 'step' })
    if (k === 'F1') stepSim({ worker: w.id, until: 'task' })
  }
  return (
    <>
      <div className="mt-2 grid grid-cols-4 gap-1">
        {['F1', 'F2', 'F3', 'ENT', '1', '2', '3', 'CLR'].map((k) => {
          const on = live && (k === 'ENT' || k === 'F1')
          return (
            <button
              key={k}
              disabled={!on}
              onClick={() => key(k)}
              title={k === 'ENT' ? 'この人の次の手順まで進める（読む・確定）' : k === 'F1' ? 'この人の今の作業が終わるまで進める' : undefined}
              className={`rounded py-0.5 text-center text-[9px] ${on ? (k === 'ENT' ? 'bg-amber-400 font-bold text-slate-900 hover:bg-amber-300' : 'bg-sky-500 font-bold text-white hover:bg-sky-400') : 'bg-slate-700 text-slate-300'}`}
            >
              {k}
            </button>
          )
        })}
      </div>
      <div className="mt-1 text-center text-[9px] text-slate-400">{live ? 'ENT：次の手順まで ／ F1：この作業の終わりまで' : '⏸ 止めると ENT・F1 で 1 手順ずつ動かせます'}</div>
    </>
  )
}

function PaperStep({ w }: { w: Worker }) {
  const paused = useGame((s) => s.speed === 0)
  if (!paused || w.state === 'off') return null
  return (
    <div className="mt-2 flex gap-1">
      <button onClick={() => stepSim({ worker: w.id, until: 'step' })} className="rounded bg-amber-400 px-2 py-0.5 text-[11px] font-bold text-slate-900 hover:bg-amber-300">▶ 次の手順まで</button>
      <button onClick={() => stepSim({ worker: w.id, until: 'task' })} className="rounded bg-white px-2 py-0.5 text-[11px] ring-1 ring-amber-300 hover:bg-amber-100">▶▶ この作業の終わりまで</button>
    </div>
  )
}

export function handyView(s: GameState, w: Worker): HandyView {
  const task = s.tasks.find((t) => t.id === w.taskId)
  const st = stepOf(w)
  if (w.state === 'off') return { title: '電源オフ', lines: [], prompt: '勤務時間外' }
  if (w.state === 'lunch') return { title: '休憩中', lines: [], prompt: '昼休み' }
  if (w.state === 'sales') return { title: '外出中', lines: [], prompt: '営業に出ています' }
  if (!task || !st) return { title: 'メニュー', lines: [{ k: '状態', v: '待機中' }], prompt: '次の作業を待っています' }
  const loc = (id?: string) => (id && s.slots[id] ? locCode(s, s.slots[id]) : '')
  const picks = w.steps.filter((x) => x.kind === 'pick')
  const pickDone = w.steps.slice(0, w.stepIndex).filter((x) => x.kind === 'pick').length
  switch (task.type) {
    case 'inspect': {
      const lot = s.staging.find((l) => l.id === task.lotId)
      const sku = lot ? s.skus[lot.skuId] : null
      if (!lot || !sku) return { title: '入荷検品', lines: [], prompt: '' }
      const ret = lot.ret
      // 読む前：端末は「何を読むか」だけ。読むと、番号でマスタと入荷予定を引いて、商品名と予定数が出る
      const read = st.kind === 'inspect'
      const line = s.inbounds.find((i) => i.id === lot.inboundId)?.lines.find((l) => l.skuId === lot.skuId)
      return {
        title: ret ? '返品検品' : '入荷検品',
        lines: [
          { k: ret ? '返品' : '入荷予定', v: ret ? '元の注文を照会' : asnNo(lot.inboundId) },
          ...(read
            ? [
                { k: '読んだ番号', v: janOf(sku.id) },
                { k: '商品（マスタ）', v: sku.name, big: true },
                { k: '入数（マスタ）', v: `${sku.unitsPerCase}個` },
                ...(ret ? [] : [{ k: '予定（ASN）', v: `${line?.cases ?? lot.cases}箱・${line?.declared ?? ''}個` }]),
                { k: 'この山', v: `${lot.cases}箱`, big: true },
                ...(sku.temp
                  ? [
                      { k: '温度帯', v: `${zoneName(sku.temp)}（${config.temp[sku.temp].label}）` },
                      { k: '品温', v: `${fmtC(probeTemp(sku.temp, outMinutes(s, lot), Number(lot.id.replace(/\D/g, '')) || 0))}` },
                      ...(lot.exp !== undefined ? [{ k: sku.expInCode === false ? '期限（手入力）' : '期限 (17)', v: dateOf(lot.exp) }] : []),
                      ...(line?.exp2 !== undefined ? [{ k: '期限の内訳', v: `${dateOf(line.exp!)}・${dateOf(line.exp2)} → 分けて登録` }] : []),
                      ...(lot.broken ? [{ k: '破損', v: `1箱（${lot.broken}個）→ 分ける` }] : []),
                    ]
                  : []),
              ]
            : [
                { k: '商品', v: '（まだ読んでいません）' },
                ...(sku.temp ? [{ k: '温度帯', v: `${zoneName(sku.temp)}・あと ${Math.max(0, minutesLeft(s, lot) ?? 0)} 分で庫内へ`, big: true }] : []),
              ]),
        ],
        scan: st.kind === 'walk' ? { kind: 'itf14', value: itfOf(sku.id), label: 'ケースのバーコード' } : undefined,
        prompt: read
          ? ret
            ? '状態を見て、良品か不良かを入力してください'
            : sku.temp
              ? `品温を測る → ${sku.expInCode === false ? '期限を箱の印字から入力' : '期限を読む'} → ${lot.broken ? '破損を分ける → ' : ''}数えて「確定」`
              : '数えて入力 → 予定と同じなら「確定」で OK。違えば差異になり、荷主に報告'
          : '入荷場でケースのバーコードをスキャン',
        progress: read ? `検品中… ${fmtTime(w.stepEndT)} 完了予定` : undefined,
      }
    }
    case 'putaway': {
      const put = ahead(w, ['put'])
      const sku = put?.skuId ? s.skus[put.skuId] : null
      const lot = s.staging.find((l) => l.id === task.lotId)
      const ib = s.inbounds.find((x) => x.id === (lot?.inboundId ?? ''))
      const by = sku ? ib?.planBy?.[sku.id] : undefined
      const moved = st.kind === 'search' && put?.planned
      return {
        title: moved ? '棚入れ（置き場変更）' : '棚入れ',
        lines: [
          { k: '商品', v: sku?.name ?? '' },
          ...(put?.planned ? [{ k: '指示の棚', v: `${loc(put.planned)}（埋まっている）` }] : []),
          { k: put?.planned ? '実際の棚' : '指示ロケ', v: loc(put?.slotId), big: true },
          { k: '指示', v: by === 'you' ? '事務所' : by === 'clerk' ? '事務員' : 'WMS' },
          { k: '数量', v: `${put?.qty ?? ''}個` },
          ...(sku?.temp ? [{ k: '温度帯', v: `${zoneName(sku.temp)}庫${put?.exp != null ? `・期限 ${dateOf(put.exp)}` : ''}` }] : []),
        ],
        scan: st.kind === 'put' ? { kind: 'code128', value: loc(put?.slotId), label: '棚番のラベル' } : st.kind === 'take' && sku ? { kind: 'itf14', value: itfOf(sku.id), label: '入荷場のケース' } : undefined,
        prompt: moved
          ? `${loc(put!.planned)} が埋まっています → 空き棚 ${loc(put?.slotId)} に変更して登録`
          : st.kind === 'walk' ? `${loc(put?.slotId) || '入荷場'} へ移動` : st.kind === 'take' ? '台車に積んでケースをスキャン' : '棚番 → 商品の順にスキャン → 「ここに置いた」で確定',
      }
    }
    case 'pickpack': {
      const orders = (task.orderIds ?? []).map((id) => orderById(s, id)).filter(Boolean)
      if (st.kind === 'pack' || st.kind === 'claim' || st.kind === 'wait' || st.kind === 'drop' || (st.kind === 'walk' && pickDone === picks.length)) {
        const o = orderById(s, (st.orderId ?? task.orderIds?.[0]))
        return {
          title: '出荷検品・梱包',
          lines: [
            { k: '注文', v: o ? orderNo(o.id) : '' },
            { k: '件数', v: `${orders.length}件` },
            { k: '状態', v: st.kind === 'wait' ? '梱包台の空き待ち' : st.kind === 'drop' ? '出荷場へ' : st.kind === 'pack' ? '検品・梱包中' : '梱包台へ移動', big: true },
            ...(st.kind === 'pack' && o ? [{ k: '今', v: outSteps(s, o, 'pack', { task, w }).find((x) => x.state === 'now')?.label ?? '' }] : []),
          ],
          scan: st.kind === 'pack' && o ? { kind: 'ean13', value: janOf(o.lines[0].skuId), label: '商品のバーコード（出荷検品）' } : undefined,
          prompt: st.kind === 'wait' ? '梱包台が空くのを待っています' : st.kind === 'pack' ? '商品をスキャンして注文と照合 → 梱包 → 送り状を貼る' : '移動してください',
        }
      }
      const next = ahead(w, ['pick'])
      const sku = next?.skuId ? s.skus[next.skuId] : null
      const ps = next?.slotId ? s.slots[next.slotId] : null
      const o0 = next?.orderId ? orderById(s, next.orderId) : null
      // 取っている間は、読んだ数だけ数量が進む（合っていれば緑で 1 つずつ）
      const got = st.kind === 'pick' && next ? Math.min(next.qty ?? 0, Math.floor(((s.time - (w.stepEndT - st.dur)) / Math.max(1, st.dur)) * (next.qty ?? 0))) : null
      return {
        title: orders.length > 1 ? `ピッキング（${orders.length}件まとめ）` : 'ピッキング',
        lines: [
          { k: '注文', v: next?.orderId ? orderNo(next.orderId) : '' },
          { k: 'ロケ', v: loc(next?.slotId), big: true },
          { k: '商品', v: sku?.name ?? '' },
          ...(ps?.exp != null && sku?.shelfDays ? [{ k: 'ロット（期限）', v: `${dateOf(ps.exp)}${ps.rcv != null ? `・入荷 ${dateOf(ps.rcv)}` : ''}` }] : []),
          ...(ps?.exp != null && sku?.shelfDays && o0 && s.wms.modules.lot !== undefined ? [{ k: '引当ルール', v: ruleOf(s, o0.customerId) === 'fifo' ? 'FIFO（入荷順）' : 'FEFO（期限順）' }] : []),
          { k: '数量', v: got !== null ? `${got} / ${next?.qty}` : `${next?.qty ?? ''}`, big: true },
        ],
        scan: st.kind === 'search' ? { kind: 'code128', value: loc(next?.slotId), label: '棚番のラベル' } : st.kind === 'pick' && sku ? { kind: 'ean13', value: janOf(sku.id), label: '商品のバーコード' } : undefined,
        prompt: st.kind === 'walk' ? `${loc(next?.slotId)} へ移動` : st.kind === 'search' ? '棚番をスキャンしてください' : st.kind === 'pick' ? `商品をスキャン ×${next?.qty}` : st.label,
        progress: `${pickDone + 1} / ${picks.length} 行`,
      }
    }
    case 'stocktake':
    case 'cycle': {
      const rack = s.racks.find((r) => r.id === task.rackId)
      return { title: task.type === 'cycle' ? '循環棚卸' : '棚卸', lines: [{ k: '列', v: rack?.code ?? '', big: true }, { k: '区画', v: `${rack?.slotIds.length ?? 0}` }], prompt: '棚番 → 商品 → 数量の順に入力' }
    }
    case 'master':
      return { title: 'マスタ登録', lines: [{ k: '作業', v: '商品マスタ・棚マスタ' }], prompt: '事務所の PC で登録中' }
    case 'labels':
      return { title: 'ラベル貼り', lines: [], prompt: '棚番ラベルを貼っています' }
    case 'relocate':
      return { title: 'ロケ移動', lines: [{ k: '移動元', v: loc(task.fromSlotId) }, { k: '移動先', v: loc(task.toSlotId), big: true }], prompt: '移動元 → 移動先の順にスキャン' }
  }
}

/** エラー音（ピピッ）。ハンディの画面が出ている時に、赤い記録が新しく来たら 1 回だけ鳴らす */
let audio: AudioContext | null = null
function beep(): void {
  try {
    audio ??= new AudioContext()
    for (const [i, f] of [880, 660].entries()) {
      const o = audio.createOscillator()
      const g = audio.createGain()
      o.type = 'square'
      o.frequency.value = f
      g.gain.value = 0.04
      o.connect(g).connect(audio.destination)
      const t0 = audio.currentTime + i * 0.13
      o.start(t0)
      o.stop(t0 + 0.1)
    }
  } catch {
    /* 音が出せない環境では鳴らさない */
  }
}

export function Handy({ s, w, last }: { s: GameState; w: Worker; last?: Tx }) {
  const v = handyView(s, w)
  const heard = useRef<number | null>(null)
  useEffect(() => {
    if (!last || heard.current === last.id) return
    const first = heard.current === null
    heard.current = last.id
    if (!first && last.ok === false && s.time - last.t < 120) beep()
  }, [last, s.time])
  const dev = deviceOf(s, w)
  if (dev === 'dock') {
    return (
      <div className="rounded-xl bg-slate-100 p-3 text-xs ring-1 ring-slate-300">
        <div className="mb-1 font-bold text-slate-700">🔌 ハンディは充電台にあります</div>
        <div className="text-slate-600">
          {v.title === 'メニュー' ? '待機中' : v.prompt}。会社のハンディは {s.company.handhelds} 台で、みんなで使います。作業を始める時に 1 台持ち、終わると充電台に戻します。
        </div>
      </div>
    )
  }
  if (!w.scanner) {
    return (
      <div className="rounded-xl bg-amber-50 p-3 text-xs ring-1 ring-amber-200">
        <div className="mb-1 font-bold text-amber-800">{dev === 'list' ? `📄 ハンディが足りない（${s.company.handhelds} 台が全部使用中）→ WMS が印刷したリストで作業` : '📄 WMS なし（紙のリストで作業）'}</div>
        <div className="font-mono leading-relaxed text-slate-700">
          <div>■ {v.title}</div>
          {v.lines.map((l) => (
            <div key={l.k}>
              {l.k}：{l.v}
            </div>
          ))}
          <div className="mt-1 text-slate-500">→ {v.prompt}</div>
        </div>
        <p className="mt-2 text-[11px] text-amber-700">紙では「読んで確かめる」がないので、取り間違い・書き忘れに気づけません。</p>
        <PaperStep w={w} />
      </div>
    )
  }
  return (
    <div className="mx-auto w-[250px] rounded-[26px] bg-slate-800 p-3 shadow-xl ring-4 ring-slate-700">
      <div className="mb-1 flex items-center justify-between px-1 text-[9px] text-slate-400">
        <span>HT-{w.id.replace(/\D/g, '').padStart(3, '0')}</span>
        <span>📶 Wi-Fi ・ 🔋 82%</span>
      </div>
      <div className="rounded-lg bg-slate-50 font-mono text-[11px] text-slate-800">
        <div className="rounded-t-lg bg-sky-700 px-2 py-1 text-[11px] font-bold text-white">
          {v.title}
          {v.progress && <span className="float-right font-normal">{v.progress}</span>}
        </div>
        <div className="space-y-0.5 px-2 py-1.5">
          {v.lines.map((l) => (
            <div key={l.k} className="flex justify-between gap-2">
              <span className="text-slate-500">{l.k}</span>
              <span className={`truncate text-right ${l.big ? 'text-[15px] font-black text-slate-900' : ''}`}>{l.v}</span>
            </div>
          ))}
        </div>
        {v.scan && (
          <div className="border-t border-dashed border-slate-300 px-2 py-1">
            <div className="text-[10px] text-slate-500">次に読む：{v.scan.label}</div>
            <div className="flex justify-center">
              <Barcode kind={v.scan.kind} value={v.scan.value} height={30} module={1.15} />
            </div>
          </div>
        )}
        <div className="rounded-b-lg bg-amber-100 px-2 py-1 text-[11px] font-bold text-amber-900">▶ {v.prompt}</div>
      </div>
      {last && (
        <div className={`mt-2 rounded-md px-2 py-1 text-[10px] ${last.ok === false ? 'bg-rose-600 text-white ring-2 ring-rose-300' : 'bg-emerald-600 text-white'}`}>
          {last.ok === false ? '✖ エラー ' : `${scanWord(last)} `}
          {fmtTime(last.t)} {last.text.slice(0, 90)}
        </div>
      )}
      <Keys w={w} />
    </div>
  )
}
