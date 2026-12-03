/**
 * WMS「要対応（TOP010）」：事務所の仕事（例外処理・承認）。
 * 流れが止まった時だけ、ここに仕事が来る。対応を選ぶと、その結果と「本物の現場ならどうするか」が出る。
 */
import { orderById } from '../../sim/warehouse'
import { useGame } from '../../game/store'
import { fmtTime } from '../../sim/calendar'
import { orderNo } from '../../sim/codes'
import { choicesOf, LESSON, type OfficeItem, openItems, title } from '../../sim/office'
import type { GameState } from '../../sim/types'
import { dateOf } from '../../sim/cold'

const ICON: Record<OfficeItem['kind'], string> = { importError: '📥', linkDown: '🔌', cancelReq: '✋', allocShort: '📦', adjust: '🧮', labelError: '🏷️', dateRev: '📅', recall: '🚨' }
const WHAT: Record<OfficeItem['kind'], string> = {
  importError: '通販サイトから届いた注文データの商品コードが、WMS の商品マスタにありません。このままでは引当もピッキングもできず、注文は止まったままです。',
  linkDown: 'いつもなら 1 時間に何件も来る注文が、しばらく 1 件も来ていません。エラーは出ていません。通販サイトと WMS のつながり（API 連携）が止まっているようです。',
  cancelReq: '荷主から「お客さんが注文を取り消したので、出荷を止めてほしい」と依頼が来ました。集荷までに止めないと、そのまま出ていきます。',
  allocShort: '帳簿の在庫が足りず、引当できない（出荷に回せない）注文があります。荷主の在庫切れです。倉庫だけでは決められないので、荷主に相談します。',
  adjust: '循環棚卸で数えたら、帳簿と棚の数が違う区画がありました。帳簿を直す（在庫調整）には承認が要ります。承認までその区画は引当・棚入れを止めています（ロケーションロック）。',
  labelError: '梱包は済んだのに、運送会社のシステムが送り状を受け付けません。住所に番地がないためです。送り状がない荷物は集荷に積めません。',
  dateRev: '検品で期限を読んだら、いま棚にある同じ商品より期限が古い物が届いていました（日付逆転）。棚に入れると、次にお店へ届く物の日付が前より古くなります。WMS がこの山の棚入れを止めています。',
  recall: '荷主から「この期限のロットに異物が入っているかもしれない。出荷を止めて、どこに送ったか教えて」と連絡が来ました。急いで止めないと、対象の商品がお客さんに出ていきます。',
}

function left(g: GameState, t: number): string {
  const m = Math.round((t - g.time) / 60)
  if (m <= 0) return '期限切れ'
  if (m < 60) return `あと ${m} 分`
  if (m < 24 * 60) return `あと ${Math.floor(m / 60)} 時間 ${m % 60} 分`
  return `あと ${Math.floor(m / 1440)} 日`
}

export function OfficeTasks({ g }: { g: GameState }) {
  const command = useGame((s) => s.command)
  const say = useGame((s) => s.say)
  const open = useGame((s) => s.openScreen)
  const items = openItems(g)
  const waiting = (g.office?.items ?? []).filter((i) => i.status === 'waiting')
  const done = (g.office?.items ?? []).filter((i) => i.status === 'done').slice(-12).reverse()
  const st = g.office?.stats
  const doIt = (id: string, choice: string) => {
    const r = command({ type: 'officeAct', id, choice })
    if (!r.ok) say(r.msg ?? 'できませんでした')
  }
  const auto = !!g.settings.officeAuto
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3 rounded-lg bg-white px-3 py-2 text-xs ring-1 ring-slate-300">
        <span>
          未対応 <b className={items.length ? 'text-rose-600' : ''}>{items.length}</b> 件・結果待ち {waiting.length} 件
        </span>
        {st && (
          <span className="text-slate-500">
            これまで：自分で {st.you}（よい対応 {st.good}）・事務員 {st.auto}・気づくのが遅れた {st.late}
          </span>
        )}
        <label className="ml-auto flex cursor-pointer items-center gap-1">
          <input type="checkbox" checked={g.settings.pauseOnOffice !== false} onChange={(e) => command({ type: 'setting', key: 'pauseOnOffice', value: e.target.checked })} />
          仕事が来たら時間を止める
        </label>
        <label className="flex cursor-pointer items-center gap-1" title="オンにすると、事務員がふつうの対応を 40 分ほどでします（自分では選びません）">
          <input type="checkbox" checked={auto} onChange={(e) => command({ type: 'setting', key: 'officeAuto', value: e.target.checked })} />
          事務員に任せる
        </label>
      </div>
      {g.company.wms !== 'active' && <p className="rounded bg-amber-50 p-3 text-sm text-amber-900">WMS が稼働すると、ここに事務所の仕事（取込エラー・取消依頼・在庫差異の承認など）が来ます。紙の時代は、そもそも「止まった」ことに気づけません。</p>}
      {items.length === 0 && g.company.wms === 'active' && (
        <p className="rounded-lg bg-white p-4 text-sm text-slate-500 ring-1 ring-slate-300">いまは対応する仕事はありません。WMS の事務所の仕事は、流れが止まった時だけ来ます（うまく流れている時は、ほとんど何もしない）。</p>
      )}
      {items.map((it) => (
        <div key={it.id} className="rounded-lg bg-white ring-2 ring-amber-300">
          <div className="flex items-center gap-2 border-b border-amber-200 bg-amber-50 px-3 py-1.5">
            <span>{ICON[it.kind]}</span>
            <b className="text-sm">{title(g, it)}</b>
            <span className="ml-auto text-[11px] text-slate-500">
              {fmtTime(it.visibleT)} 発生・期限 {fmtTime(it.due)}（<b className="text-rose-600">{left(g, it.due)}</b>）
            </span>
          </div>
          <div className="space-y-2 p-3 text-sm">
            <p className="text-slate-700">{WHAT[it.kind]}</p>
            <Detail g={g} it={it} onOrder={(id) => open('trace', id)} />
            <div className="grid gap-2">
              {choicesOf(g, it).map((c) => (
                <button key={c.id} onClick={() => doIt(it.id, c.id)} className="rounded-md bg-[#1f3a5f] px-3 py-2 text-left text-white hover:bg-[#2a4a75]">
                  <div className="font-bold">{c.label}</div>
                  <div className="text-[11px] text-sky-100">{c.desc}</div>
                </button>
              ))}
            </div>
            <p className="text-[11px] text-slate-400">期限までに選ばないと、事務所が遅れて気づいた時の対応になります。</p>
          </div>
        </div>
      ))}
      {waiting.length > 0 && (
        <div className="rounded-lg bg-white p-3 text-xs ring-1 ring-slate-300">
          <b>結果待ち</b>
          {waiting.map((it) => (
            <div key={it.id} className="mt-1 text-slate-600">
              ⏳ {ICON[it.kind]} {title(g, it)} → {choicesOf(g, it).find((c) => c.id === it.choice)?.label}
            </div>
          ))}
        </div>
      )}
      {done.length > 0 && (
        <div className="rounded-lg bg-white p-3 ring-1 ring-slate-300">
          <b className="text-sm">対応の記録（新しい順）</b>
          <div className="mt-2 space-y-2">
            {done.map((it) => (
              <div key={it.id} className={`rounded border-l-4 px-2 py-1 text-xs ${it.good ? 'border-emerald-500 bg-emerald-50' : 'border-rose-400 bg-rose-50'}`}>
                <div className="flex gap-2">
                  <b>
                    {it.good ? '○' : '△'} {ICON[it.kind]} {title(g, it)}
                  </b>
                  <span className="ml-auto shrink-0 text-slate-500">
                    {it.by === 'you' ? '自分で' : it.by === 'auto' ? '事務員' : '気づくのが遅れた'}・{fmtTime(it.doneT ?? it.t)}
                  </span>
                </div>
                <div className="mt-0.5">→ {it.result}</div>
                <div className="mt-0.5 text-slate-500">📘 {LESSON[it.kind]}</div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

function Detail({ g, it, onOrder }: { g: GameState; it: OfficeItem; onOrder: (id: string) => void }) {
  const st = (id: string) => {
    const o = orderById(g, id)
    return !o ? '（見つからない）' : { waiting: '受注（未引当）', picking: 'ピッキング中', packed: '梱包済・集荷待ち', shipped: '出荷済み', backorder: '欠品' }[o.status]
  }
  if (it.kind === 'importError' || it.kind === 'linkDown')
    return (
      <div className="rounded bg-slate-50 p-2 font-mono text-[11px]">
        {it.kind === 'importError' ? (
          <>
            <div className="text-rose-700">E-2104 商品コード未登録：{it.badCode}（荷主 {it.customerId.toUpperCase()}）</div>
            <div>止まっている注文：{it.held!.map((o) => orderNo(o.id)).join('・')}</div>
          </>
        ) : (
          <>
            <div>受注件数（{it.customerId.toUpperCase()}）：{fmtTime(it.t)} 以降 0 件　／　いつもは 1 時間に数件</div>
            <div className="text-slate-500">最後の受信：{fmtTime(it.t)}　状態：応答なし（認証の期限切れの可能性）</div>
          </>
        )}
      </div>
    )
  if (it.kind === 'cancelReq' || it.kind === 'labelError' || it.kind === 'allocShort')
    return (
      <div className="flex flex-wrap gap-1 text-[11px]">
        {it.orderIds!.slice(0, 12).map((id) => (
          <button key={id} onClick={() => onOrder(id)} className="rounded bg-slate-100 px-1.5 py-0.5 font-mono hover:bg-sky-100">
            {orderNo(id)}：{st(id)}
          </button>
        ))}
        {it.orderIds!.length > 12 && <span>ほか {it.orderIds!.length - 12} 件</span>}
      </div>
    )
  if (it.kind === 'dateRev')
    return (
      <div className="rounded bg-slate-50 p-2 font-mono text-[11px]">
        <div>届いた物の期限：<b className="text-rose-700">{dateOf(it.lotExp!)}</b>　／　棚にある一番新しい期限：<b>{dateOf(it.shelfExp!)}</b></div>
        <div className="text-slate-500">この山は入荷場で止めています（棚入れしない）</div>
      </div>
    )
  if (it.kind === 'recall')
    return (
      <div className="rounded bg-slate-50 p-2 font-mono text-[11px]">
        <div>対象：{g.skus[it.skuId!]?.name}　期限 <b className="text-rose-700">{dateOf(it.lotExp!)}</b> のロット</div>
        <div>このロットがある棚：{it.slots!.map((x) => x.id).join('・')}（{it.slots!.reduce((a, x) => a + x.counted, 0)} 個）</div>
        <div className="text-slate-500">この 30 日にこの商品を送った出荷：{it.shippedN} 件</div>
      </div>
    )
  if (it.kind === 'adjust')
    return (
      <table className="num w-full text-[11px]">
        <thead>
          <tr className="text-left text-slate-500">
            <th>区画</th>
            <th>商品</th>
            <th className="text-right">帳簿</th>
            <th className="text-right">1 回目に数えた数</th>
            <th className="text-right">差</th>
          </tr>
        </thead>
        <tbody>
          {it.slots!.map((x) => {
            const sl = g.slots[x.id]
            const sku = sl?.skuId ? g.skus[sl.skuId] : sl?.bookSkuId ? g.skus[sl.bookSkuId] : null
            return (
              <tr key={x.id} className="border-t border-slate-100">
                <td className="font-mono">{x.id}</td>
                <td>{sku?.name ?? '—'}</td>
                <td className="text-right">{x.book}</td>
                <td className="text-right">{x.counted}</td>
                <td className={`text-right font-bold ${x.counted < x.book ? 'text-rose-600' : 'text-sky-700'}`}>{x.counted - x.book > 0 ? `+${x.counted - x.book}` : x.counted - x.book}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    )
  return null
}
