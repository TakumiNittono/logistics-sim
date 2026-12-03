/**
 * 右上の「見ている人」切り替え（本人の指示 2026-12-02「ログイン切り替え・誰がこの画面見えてるのか」）。
 * 社長・事務所・現場リーダーは WMS の PC 画面（開ける画面が違う）。
 * 作業員はハンディだけ、荷主は荷主ポータル、運送会社は集荷と出荷データだけを見る。
 * 倉庫はそのまま動き続ける（見る人を変えても、起きていることは同じ）。
 */
import { useState } from 'react'
import { fmtDate, fmtTime } from '../sim/calendar'
import { CARRIERS, asnNo, carrierOf, fmtTracking, janOf, orderNo } from '../sim/codes'
import { pickupSec } from '../sim/flow'
import { DEVICE, deviceOf, scanWord } from '../sim/trace'
import type { GameState } from '../sim/types'
import { useGame, type Viewer } from '../game/store'
import { Handy } from './wms/Handy'
import { Badge } from './wms/WmsScreen'
import { Table } from './wms/Grid'
import { ROLE } from './wms/roles'
import { yen } from './common'

const custName = (g: GameState, id: string) => g.customers.find((c) => c.id === id)?.name ?? id

export function viewerLabel(g: GameState, v: Viewer): string {
  if (v.kind === 'worker') return `作業員：${g.staff.find((w) => w.id === v.id)?.name ?? ''}`
  if (v.kind === 'client') return `荷主：${custName(g, v.id)}`
  return ROLE[v.kind].name
}

export function ViewerSwitch() {
  const g = useGame((s) => s.game)!
  const viewer = useGame((s) => s.viewer)
  const setViewer = useGame((s) => s.setViewer)
  const [open, setOpen] = useState(false)
  const staff = g.staff.filter((w) => w.firedT === null && !w.robot)
  const clients = g.customers.filter((c) => c.status === 'active')
  const pick = (v: Viewer) => {
    setViewer(v)
    setOpen(false)
  }
  return (
    <div className="relative">
      <button onClick={() => setOpen(!open)} aria-label="見ている人" className="mr-1 flex h-9 items-center gap-1 whitespace-nowrap rounded-lg bg-white px-2 text-xs ring-1 ring-slate-300 hover:bg-slate-50" title="見ている人（ログインの切り替え）：誰の立場で画面を見るか">
        <span>{ROLE[viewer.kind].icon}</span>
        <b className="max-w-[110px] truncate">{viewerLabel(g, viewer).replace('（管理者）', '')}</b>
        <span className="text-slate-400">▾</span>
      </button>
      {open && (
        <div className="absolute right-0 top-11 z-50 max-h-[75vh] w-80 overflow-auto rounded-xl bg-white p-2 shadow-2xl ring-1 ring-slate-300">
          <div className="px-2 pb-1 text-[11px] text-slate-500">ログインを切り替えると、その人に見える画面だけになります。倉庫はそのまま動いています。</div>
          <Opt cur={viewer} onPick={pick} v={{ kind: 'owner' }} label={`${ROLE.owner.icon} 社長（管理者）`} sub={ROLE.owner.sees} />
          <Opt cur={viewer} onPick={pick} v={{ kind: 'office' }} label={`${ROLE.office.icon} 事務所・出荷担当`} sub={`${ROLE.office.sees}。見えない：${ROLE.office.cannot}`} />
          <Opt cur={viewer} onPick={pick} v={{ kind: 'leader' }} label={`${ROLE.leader.icon} 現場リーダー`} sub={`${ROLE.leader.sees}。見えない：${ROLE.leader.cannot}`} />
          <div className="mt-1 px-2 text-[11px] font-bold text-slate-500">📟 作業員（ハンディの画面）</div>
          {staff.map((w) => (
            <Opt cur={viewer} onPick={pick} key={w.id} v={{ kind: 'worker', id: w.id }} label={`${DEVICE[deviceOf(g, w)].icon} ${w.name}`} sub={w.state === 'busy' ? w.doing : { off: '退勤中', idle: '待機中', lunch: '休憩中', sales: '外出中', away: '移動中', busy: '' }[w.state]} />
          ))}
          <div className="mt-1 px-2 text-[11px] font-bold text-slate-500">🏢 荷主（荷主ポータル）</div>
          {clients.length === 0 && <div className="px-2 text-xs text-slate-400">契約中の荷主はまだいません</div>}
          {clients.map((c) => (
            <Opt cur={viewer} onPick={pick} key={c.id} v={{ kind: 'client', id: c.id }} label={c.name} sub={ROLE.client.sees} />
          ))}
          <Opt cur={viewer} onPick={pick} v={{ kind: 'carrier' }} label={`${ROLE.carrier.icon} 運送会社（こぐま便・ハヤテ運輸）`} sub={ROLE.carrier.sees} />
        </div>
      )}
    </div>
  )
}

function Opt({ v, label, sub, cur, onPick }: { v: Viewer; label: string; sub: string; cur: Viewer; onPick: (v: Viewer) => void }) {
  const on = JSON.stringify(v) === JSON.stringify(cur)
  return (
    <button onClick={() => onPick(v)} className={`block w-full rounded-lg px-2 py-1.5 text-left ${on ? 'bg-sky-600 text-white' : 'hover:bg-slate-100'}`}>
      <div className="text-sm font-bold">{label}</div>
      <div className={`text-[11px] ${on ? 'text-sky-100' : 'text-slate-500'}`}>{sub}</div>
    </button>
  )
}

/** 作業員・荷主・運送会社として見ている時の画面 */
export function RoleView() {
  const viewer = useGame((s) => s.viewer)
  const g = useGame((s) => s.game)
  useGame((s) => s.version)
  if (!g) return null
  if (viewer.kind === 'worker') return <WorkerView g={g} id={viewer.id} />
  if (viewer.kind === 'client') return <ClientPortal g={g} id={viewer.id} />
  if (viewer.kind === 'carrier') return <CarrierView g={g} />
  return null
}

function Frame({ title, sub, children, dark }: { title: string; sub: string; children: React.ReactNode; dark?: boolean }) {
  const setViewer = useGame((s) => s.setViewer)
  return (
    <div className={`pointer-events-auto absolute inset-x-3 bottom-3 top-[84px] z-30 flex flex-col overflow-hidden rounded-xl shadow-2xl ring-1 ${dark ? 'bg-slate-900 ring-slate-700' : 'bg-white ring-slate-300'}`}>
      <div className={`flex items-center gap-3 px-4 py-2 ${dark ? 'bg-slate-800 text-white' : 'bg-emerald-700 text-white'}`}>
        <b>{title}</b>
        <span className="text-xs opacity-80">{sub}</span>
        <button onClick={() => setViewer({ kind: 'owner' })} className="ml-auto rounded bg-white/15 px-3 py-1 text-xs hover:bg-white/25">
          ログアウト（社長に戻る）
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-auto p-4">{children}</div>
    </div>
  )
}

// ───────────── 作業員 ─────────────

function WorkerView({ g, id }: { g: GameState; id: string }) {
  const w = g.staff.find((x) => x.id === id)
  if (!w) return null
  const log = (g.txlog ?? []).filter((t) => t.who === w.name)
  const last = log[log.length - 1]
  const today = Math.floor(g.time / 86400)
  const mine = log.filter((t) => Math.floor(t.t / 86400) === today).slice(-25).reverse()
  return (
    <Frame title={`📟 ${w.name} さんのハンディ`} sub={`HT-${w.id.replace(/\D/g, '').padStart(3, '0')}・作業員に見えるのはこの端末だけ（お金・ほかの人の作業・PC の画面は見えません）`} dark>
      <div className="grid grid-cols-[auto_1fr_1fr] gap-6 text-slate-100">
        <div className="w-[370px] overflow-hidden pb-4">
          <div className="w-[250px] origin-top-left scale-[1.45] pb-36">
            <Handy s={g} w={w} last={last} />
          </div>
        </div>
        <div>
          <b className="text-sm">今の作業の手順</b>
          <ol className="mt-2 space-y-1 text-xs">
            {w.steps.length === 0 && <li className="text-slate-400">次の指示を待っています</li>}
            {w.steps.map((st, i) => (
              <li key={i} className={`rounded px-2 py-1 ${i === w.stepIndex ? 'bg-amber-400 font-bold text-amber-950' : i < w.stepIndex ? 'text-slate-500 line-through' : 'bg-slate-800'}`}>
                {i + 1}. {st.label}
                {i === w.stepIndex && <span className="ml-2 font-normal">（{fmtTime(w.stepEndT)} まで）</span>}
              </li>
            ))}
          </ol>
        </div>
        <div>
          <b className="text-sm">今日読んだ・送った記録</b>
          <div className="mt-2 space-y-1 text-xs">
            {mine.length === 0 && <div className="text-slate-400">まだありません</div>}
            {mine.map((t) => (
              <div key={t.id} className={`rounded px-2 py-1 ${t.ok === false ? 'bg-rose-900/60' : 'bg-slate-800'}`}>
                <span className="num text-slate-400">{fmtTime(t.t)}</span> <Badge kind={t.kind} /> {t.text}
                {t.code && <div className="font-mono text-[10px] text-emerald-300">{scanWord(t)} {t.code}</div>}
              </div>
            ))}
          </div>
        </div>
      </div>
    </Frame>
  )
}

// ───────────── 荷主ポータル ─────────────

function ClientPortal({ g, id }: { g: GameState; id: string }) {
  const [tab, setTab] = useState<'stock' | 'orders' | 'inbound' | 'bill'>('stock')
  const c = g.customers.find((x) => x.id === id)
  if (!c) return null
  const on = g.company.wms === 'active'
  const stock: Record<string, number> = {}
  for (const sl of Object.values(g.slots)) {
    const sid = sl.bookSkuId ?? sl.skuId
    if (sid && g.skus[sid]?.customerId === id) stock[sid] = (stock[sid] ?? 0) + sl.book
  }
  const alloc: Record<string, number> = {}
  for (const sl of Object.values(g.slots)) {
    const sid = sl.bookSkuId ?? sl.skuId
    if (sid && g.skus[sid]?.customerId === id) alloc[sid] = (alloc[sid] ?? 0) + sl.outgoing
  }
  const orders = g.orders.filter((o) => o.customerId === id && o.status !== 'shipped')
  const shipped = (g.shipped ?? []).filter((r) => r.customerId === id).slice(-50).reverse()
  const ibs = g.inbounds.filter((i) => i.customerId === id).slice(-30).reverse()
  const bills = g.invoices.filter((i) => i.customerId === id).slice().reverse()
  const ST = { waiting: '受付済', picking: '出荷作業中', packed: '出荷準備完了', shipped: '出荷済', backorder: '在庫不足で保留' } as const
  return (
    <Frame title={`🏢 荷主ポータル：${c.name} 様`} sub={`${g.company.name} の倉庫に預けている商品の状況（自分の会社の分だけが見えます）`}>
      {!on && (
        <p className="mb-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
          倉庫がまだ WMS を入れていないので、この画面の数字は、夕方に事務所が紙の在庫表から手で入れたものです。今どこまで進んでいるかは、電話で聞くしかありません。
        </p>
      )}
      <div className="mb-3 flex gap-2 text-sm">
        {(
          [
            ['stock', '在庫一覧'],
            ['orders', '出荷状況'],
            ['inbound', '入荷予定'],
            ['bill', '請求'],
          ] as const
        ).map(([k, l]) => (
          <button key={k} onClick={() => setTab(k)} className={`rounded-full px-4 py-1 ${tab === k ? 'bg-emerald-700 font-bold text-white' : 'bg-slate-100'}`}>
            {l}
          </button>
        ))}
        <span className="ml-auto text-xs text-slate-500">
          最終更新 {fmtDate(g.time)} {fmtTime(on ? g.time : Math.floor(g.time / 86400) * 86400 - 6 * 3600)}
        </span>
      </div>
      {tab === 'stock' && (
        <Table
          head={['商品', 'JAN', '在庫数', 'うち出荷予定', '出荷できる数']}
          rows={c.skuIds.map((sid) => [g.skus[sid]?.name ?? sid, <span className="font-mono">{janOf(sid)}</span>, stock[sid] ?? 0, alloc[sid] ?? 0, <b>{Math.max(0, (stock[sid] ?? 0) - (alloc[sid] ?? 0))}</b>])}
        />
      )}
      {tab === 'orders' && (
        <Table
          head={['注文番号', '受付', '状態', '運送会社', 'お問い合わせ番号']}
          rows={[
            ...orders.map((o) => [<span className="font-mono">{orderNo(o.id)}</span>, `${fmtDate(o.receivedT)} ${fmtTime(o.receivedT)}`, on ? ST[o.status] : '（倉庫に確認中）', carrierOf(o).short, o.tracking ? fmtTracking(o.tracking) : '−']),
            ...shipped.map((r) => [<span className="font-mono">{orderNo(r.id)}</span>, '', <span className="text-emerald-700">出荷済 {fmtDate(r.shippedT)}</span>, carrierOf(r).short, <span className="font-mono">{fmtTracking(r.tracking)}</span>]),
          ]}
        />
      )}
      {tab === 'inbound' && <Table head={['入荷予定番号', '到着予定', '品目', '箱数', '状態']} rows={ibs.map((i) => [<span className="font-mono">{asnNo(i.id)}</span>, `${fmtDate(i.arriveT)} ${fmtTime(i.arriveT)}`, i.lines.length, i.lines.reduce((a, l) => a + l.cases, 0), { scheduled: '予定', arrived: '到着', unloaded: '検品・棚入れ中', done: '入庫完了' }[i.status]])} />}
      {tab === 'bill' && (
        <Table
          head={['対象月', '請求額', '発行日', '支払期限', '状態']}
          rows={bills.map((b) => [b.month, yen(b.amount), fmtDate(b.issuedT), fmtDate(b.dueT), b.paidT !== null ? <span className="text-emerald-700">入金済</span> : '未入金'])}
        />
      )}
      <p className="mt-3 text-xs text-slate-500">荷主は、倉庫の中の作業や作業員・ほかの荷主のデータは見られません。WMS から届く「在庫データ」と「出荷実績（お問い合わせ番号）」を、自分の通販サイトや基幹システムで使います。</p>
    </Frame>
  )
}

// ───────────── 運送会社 ─────────────

function CarrierView({ g }: { g: GameState }) {
  const today = Math.floor(g.time / 86400)
  const pick = Math.floor(g.time / 86400) * 86400 + pickupSec(g, today)
  const packed = g.orders.filter((o) => o.status === 'packed')
  const shipTx = (g.txlog ?? []).filter((t) => t.kind === 'ship' && Math.floor(t.t / 86400) === today).slice(-40).reverse()
  return (
    <Frame title="🚚 運送会社の集荷システム" sub="倉庫から見えるのは「何個・どの送り状番号」だけ（在庫・注文の中身・荷主の単価は見えません）">
      <div className="grid grid-cols-2 gap-4">
        {CARRIERS.map((cr) => {
          const mine = packed.filter((o) => carrierOf(o).id === cr.id)
          return (
            <div key={cr.id} className="rounded-lg p-3 ring-1 ring-slate-200">
              <b>{cr.name}</b>
              <div className="mt-1 text-sm">
                本日の集荷 {fmtTime(pick)}・集荷予定 <b>{mine.length}</b> 個
              </div>
              <div className="mt-2 max-h-48 space-y-0.5 overflow-auto font-mono text-xs">
                {mine.slice(0, 40).map((o) => (
                  <div key={o.id}>{o.tracking ? fmtTracking(o.tracking) : '（送り状発行待ち）'}</div>
                ))}
              </div>
            </div>
          )
        })}
      </div>
      <div className="mt-4">
        <b className="text-sm">倉庫の WMS から届いた出荷データ（今日）</b>
        <div className="mt-2 space-y-1 text-xs">
          {shipTx.length === 0 && <div className="text-slate-400">まだありません（集荷の時に届きます）</div>}
          {shipTx.map((t) => (
            <div key={t.id} className="rounded bg-slate-50 px-2 py-1">
              <span className="num text-slate-400">{fmtTime(t.t)}</span> 出荷確定 <span className="font-mono">{t.code ? fmtTracking(t.code) : ''}</span>
            </div>
          ))}
        </div>
      </div>
    </Frame>
  )
}
