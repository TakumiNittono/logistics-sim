/**
 * ハンディ端末の画面（docs/08 §7.2）。作業員の「今の手順」から、端末に出ているはずの指示を作る。
 * ハンディを持っていない人は、紙のリストを見ている様子を出す。
 */
import { orderById } from '../../sim/warehouse'
import { fmtTime } from '../../sim/calendar'
import { asnNo, itfOf, janOf, locCode, orderNo } from '../../sim/codes'
import type { GameState, Step, Tx, Worker } from '../../sim/types'
import { Barcode } from '../Barcode'
import { deviceOf, scanWord } from '../../sim/trace'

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
              ]
            : [{ k: '商品', v: '（まだ読んでいません）' }]),
        ],
        scan: st.kind === 'walk' ? { kind: 'itf14', value: itfOf(sku.id), label: 'ケースのバーコード' } : undefined,
        prompt: read ? (ret ? '状態を見て、良品か不良かを入力してください' : '数えて入力 → 予定と同じなら「確定」で OK。違えば差異になり、荷主に報告') : '入荷場でケースのバーコードをスキャン',
        progress: read ? `検品中… ${fmtTime(w.stepEndT)} 完了予定` : undefined,
      }
    }
    case 'putaway': {
      const put = ahead(w, ['put'])
      const sku = put?.skuId ? s.skus[put.skuId] : null
      return {
        title: '棚入れ',
        lines: [
          { k: '商品', v: sku?.name ?? '' },
          { k: '指示ロケ', v: loc(put?.slotId), big: true },
          { k: '数量', v: `${put?.qty ?? ''}個` },
        ],
        scan: st.kind === 'put' ? { kind: 'code128', value: loc(put?.slotId), label: '棚番のラベル' } : st.kind === 'take' && sku ? { kind: 'itf14', value: itfOf(sku.id), label: '入荷場のケース' } : undefined,
        prompt: st.kind === 'walk' ? `${loc(put?.slotId) || '入荷場'} へ移動` : st.kind === 'take' ? '台車に積んでケースをスキャン' : '棚番 → 商品の順にスキャン',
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
          ],
          scan: st.kind === 'pack' && o ? { kind: 'ean13', value: janOf(o.lines[0].skuId), label: '商品のバーコード（出荷検品）' } : undefined,
          prompt: st.kind === 'wait' ? '梱包台が空くのを待っています' : st.kind === 'pack' ? '商品をスキャンして注文と照合 → 梱包 → 送り状を貼る' : '移動してください',
        }
      }
      const next = ahead(w, ['pick'])
      const sku = next?.skuId ? s.skus[next.skuId] : null
      return {
        title: orders.length > 1 ? `ピッキング（${orders.length}件まとめ）` : 'ピッキング',
        lines: [
          { k: '注文', v: next?.orderId ? orderNo(next.orderId) : '' },
          { k: 'ロケ', v: loc(next?.slotId), big: true },
          { k: '商品', v: sku?.name ?? '' },
          { k: '数量', v: `${next?.qty ?? ''}`, big: true },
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

export function Handy({ s, w, last }: { s: GameState; w: Worker; last?: Tx }) {
  const v = handyView(s, w)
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
        <div className={`mt-2 rounded-md px-2 py-1 text-[10px] ${last.ok === false ? 'bg-rose-600 text-white' : 'bg-emerald-600 text-white'}`}>
          {scanWord(last)}{' '}
          {fmtTime(last.t)} {last.text.slice(0, 60)}
        </div>
      )}
      <div className="mt-2 grid grid-cols-4 gap-1">
        {['F1', 'F2', 'F3', 'ENT', '1', '2', '3', 'CLR'].map((k) => (
          <div key={k} className="rounded bg-slate-700 py-0.5 text-center text-[9px] text-slate-300">
            {k}
          </div>
        ))}
      </div>
    </div>
  )
}
