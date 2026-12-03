/**
 * 事務所の PC の WMS 画面（docs/08 §7.1）。業務用の画面に寄せる（表が多い・番号で探す・状態の色）。
 * WMS を入れていない時は、同じ形で「紙の帳簿」を見せる（ズレていても気づけない、を見せる）。
 */
import { useMemo, useState } from 'react'
import { fmtDate, fmtTime } from '../../sim/calendar'
import { asnNo, carrierOf, fmtTracking, gs1Text, itfOf, janOf, locCode, lotNo, orderNo, trackingNo } from '../../sim/codes'
import { SYS } from '../../sim/trace'
import type { GameState, Order, ShippedRecord, Slot, SysId, Tx, TxKind } from '../../sim/types'
import { useGame } from '../../game/store'
import { slotList } from '../../sim/warehouse'
import { Barcode } from '../Barcode'
import { Handy } from './Handy'
import { TimeView } from './TimeView'
import { ALL_ITEMS, MENU, ROLE, canOpen } from './roles'
import { Clients, Items, Locations, PickList, Shipping, Users } from './Screens2'
import { OfficeTasks } from './Office'
import { openItems } from '../../sim/office'

export const KIND: Record<TxKind, { label: string; color: string }> = {
  order: { label: '受注', color: 'bg-indigo-100 text-indigo-800' },
  asn: { label: '入荷予定', color: 'bg-violet-100 text-violet-800' },
  arrive: { label: '入荷', color: 'bg-violet-100 text-violet-800' },
  inspect: { label: '入荷検品', color: 'bg-purple-100 text-purple-800' },
  putaway: { label: '棚入れ', color: 'bg-teal-100 text-teal-800' },
  alloc: { label: '引当', color: 'bg-sky-100 text-sky-800' },
  pick: { label: 'ピッキング', color: 'bg-cyan-100 text-cyan-800' },
  check: { label: '出荷検品', color: 'bg-emerald-100 text-emerald-800' },
  pack: { label: '梱包', color: 'bg-emerald-100 text-emerald-800' },
  label: { label: '送り状', color: 'bg-lime-100 text-lime-800' },
  ship: { label: '出荷確定', color: 'bg-green-100 text-green-800' },
  count: { label: '棚卸', color: 'bg-amber-100 text-amber-800' },
  move: { label: 'ロケ移動', color: 'bg-amber-100 text-amber-800' },
  return: { label: '返品', color: 'bg-orange-100 text-orange-800' },
  error: { label: 'エラー', color: 'bg-rose-100 text-rose-800' },
  invoice: { label: '請求', color: 'bg-yellow-100 text-yellow-800' },
  stock: { label: '在庫', color: 'bg-slate-100 text-slate-700' },
}

export function WmsScreen() {
  const screen = useGame((s) => s.screen)
  const g = useGame((s) => s.game)
  useGame((s) => s.slow)
  const open = useGame((s) => s.openScreen)
  const closeScreen = useGame((s) => s.closeScreen)
  const viewer = useGame((s) => s.viewer)
  const setViewer = useGame((s) => s.setViewer)
  const xray = useGame((s) => s.xray)
  const setXray = useGame((s) => s.setXray)
  const client = useGame((s) => s.wmsClient)
  const setClient = useGame((s) => s.setWmsClient)
  const say = useGame((s) => s.say)
  if (!screen || !g) return null
  const on = g.company.wms === 'active'
  const item = ALL_ITEMS.find((t) => t.id === screen.tab) ?? ALL_ITEMS[0]
  const group = MENU.find((m) => m.items.includes(item))
  const allowed = canOpen(viewer, item.id)
  const role = ROLE[viewer.kind]
  // 事務所・リーダーとして見ている時に閉じたら、社長に戻る（ログアウト）
  const close = () => (viewer.kind === 'owner' ? closeScreen() : setViewer({ kind: 'owner' }))
  const clients = g.customers.filter((c) => c.startT !== null)
  const handies = g.staff.filter((w) => w.firedT === null && w.scanner && w.state !== 'off').length
  const nTasks = openItems(g).length
  const fkeys: { k: string; label: string; run: () => void }[] = [
    { k: 'F1', label: 'ヘルプ', run: () => say(`${item.code} ${item.label}：${item.desc}`) },
    { k: 'F5', label: '再表示', run: () => say('最新の状態を表示しました') },
    { k: 'F8', label: 'CSV出力', run: () => say(`${item.label} を CSV で出力しました（ゲームではファイルは作りません）`) },
    { k: 'F9', label: '印刷', run: () => say(`${item.label} をプリンターに送りました（ゲームでは印刷しません）`) },
    { k: 'F12', label: '閉じる', run: close },
  ]
  return (
    <div className="pointer-events-auto absolute inset-3 z-40 flex flex-col overflow-hidden rounded-lg bg-[#eef1f5] shadow-2xl ring-1 ring-slate-500">
      {/* システムのヘッダー：製品名・倉庫・荷主・業務日・ログイン中のユーザー */}
      <header className="flex items-center gap-3 bg-gradient-to-b from-[#2a4a75] to-[#1f3a5f] px-3 py-1.5 text-white">
        <b className="tracking-wider">LOGI-WMS</b>
        <span className="rounded bg-white/15 px-1.5 text-[10px]">Cloud 3.2（架空）</span>
        <span className="text-xs text-sky-100">
          倉庫：<b>WH01</b> {g.company.name} 本社倉庫
        </span>
        <label className="flex items-center gap-1 text-xs text-sky-100">
          荷主：
          <select value={client ?? ''} disabled={viewer.kind === 'client'} onChange={(e) => setClient(e.target.value || null)} className="rounded bg-white px-1 py-0.5 text-xs text-slate-800">
            <option value="">（全荷主）</option>
            {clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.id.toUpperCase()} {c.name}
              </option>
            ))}
          </select>
        </label>
        <span className="num text-xs text-sky-100">
          業務日 <b className="text-white">{fmtDate(g.time)}</b> {fmtTime(g.time)}
        </span>
        {!on && <span className="rounded bg-amber-400 px-2 py-0.5 text-[11px] font-bold text-amber-950">WMS 未導入：紙の帳簿を表示中</span>}
        <label className="ml-auto flex cursor-pointer items-center gap-1 text-[11px]" title="WMS が知らない本当のこと（数え間違い・取り間違い）と、書き換わった表を見せます">
          <input type="checkbox" checked={xray} onChange={(e) => setXray(e.target.checked)} />
          🔬 裏側を見る
        </label>
        <span className="rounded bg-white/10 px-2 py-0.5 text-xs" title={`見えるもの：${role.sees}\n見えないもの：${role.cannot}`}>
          {role.icon} {role.user}（{role.name}）
        </span>
        <button onClick={close} className="rounded bg-white/15 px-2 py-0.5 text-xs hover:bg-white/25">
          ログアウト
        </button>
      </header>
      <div className="flex min-h-0 flex-1">
        {/* メニュー（業務ごと・画面 ID つき）。権限のない画面は鍵 */}
        <nav className="w-52 shrink-0 overflow-auto border-r border-slate-300 bg-[#e3e8ef] py-1 text-[13px]">
          {MENU.map((m) => (
            <div key={m.name} className="mb-1">
              <div className="px-3 pb-0.5 pt-2 text-[11px] font-bold text-slate-500">▾ {m.name}</div>
              {m.items.map((t) => {
                const ok = canOpen(viewer, t.id)
                return (
                  <button
                    key={t.id}
                    onClick={() => open(t.id)}
                    title={ok ? t.desc : `${role.name}には権限がありません`}
                    className={`flex w-full items-center gap-1.5 py-1 pl-5 pr-2 text-left ${t.id === item.id ? 'bg-[#1f3a5f] font-bold text-white' : ok ? 'text-slate-800 hover:bg-white/70' : 'text-slate-400'}`}
                  >
                    <span className="w-4 text-center">{ok ? t.icon : '🔒'}</span>
                    <span className="flex-1 truncate">{t.label}</span>
                    {t.id === 'tasks' && nTasks > 0 && <span className="rounded-full bg-rose-500 px-1.5 text-[10px] font-bold text-white">{nTasks}</span>}
                  </button>
                )
              })}
            </div>
          ))}
        </nav>
        <main className="flex min-w-0 flex-1 flex-col">
          {/* 画面のタイトル行：画面 ID・業務の場所 */}
          <div className="flex items-center gap-3 border-b border-slate-300 bg-white px-4 py-1.5">
            <span className="rounded bg-slate-200 px-1.5 font-mono text-[11px] text-slate-600">{item.code}</span>
            <h2 className="text-base font-black text-[#1f3a5f]">{item.label}</h2>
            <span className="text-[11px] text-slate-400">
              {group?.name} ＞ {item.label}
            </span>
            <span className="ml-auto text-[11px] text-slate-500">{item.desc}</span>
          </div>
          <div className="min-h-0 flex-1 overflow-auto p-3">
            {!allowed ? (
              <NoAccess roleName={role.name} label={item.label} />
            ) : (
              <>
                {item.id === 'home' && <Home g={g} />}
                {item.id === 'tasks' && <OfficeTasks g={g} />}
                {item.id === 'inbound' && <Inbound g={g} sel={screen.ref} client={client} />}
                {item.id === 'stock' && <Stock g={g} sel={screen.ref} xray={xray} client={client} />}
                {item.id === 'locs' && <Locations g={g} xray={xray} client={client} />}
                {item.id === 'outbound' && <Outbound g={g} client={client} />}
                {item.id === 'picklist' && <PickList g={g} sel={screen.ref} />}
                {item.id === 'shipping' && <Shipping g={g} sel={screen.ref} client={client} />}
                {item.id === 'work' && <Work g={g} sel={screen.ref} />}
                {item.id === 'log' && <Log g={g} xray={xray} sel={screen.ref} />}
                {item.id === 'links' && <Links g={g} sel={screen.ref} />}
                {item.id === 'trace' && <Trace g={g} sel={screen.ref} xray={xray} client={client} />}
                {item.id === 'time' && <TimeView g={g} />}
                {item.id === 'items' && <Items g={g} client={client} />}
                {item.id === 'clients' && <Clients g={g} />}
                {item.id === 'users' && <Users g={g} />}
              </>
            )}
          </div>
          {/* ファンクションキー（業務システムによくある下の帯） */}
          <div className="flex gap-1 border-t border-slate-300 bg-[#dde3ea] px-2 py-1">
            {fkeys.map((f) => (
              <button key={f.k} onClick={f.run} className="flex min-w-[88px] items-center gap-1 rounded border border-slate-400 bg-gradient-to-b from-white to-slate-200 px-2 py-0.5 text-[11px] hover:from-sky-50">
                <b className="text-[#1f3a5f]">{f.k}</b> {f.label}
              </button>
            ))}
          </div>
        </main>
      </div>
      {/* 状態バー */}
      <footer className="flex gap-4 bg-[#1f3a5f] px-3 py-0.5 text-[10px] text-sky-100">
        <span>● サーバー接続：正常</span>
        <span>ハンディ接続 {handies} 台</span>
        <span>最終データ受信 {fmtTime(g.txlog?.[g.txlog.length - 1]?.t ?? g.time)}</span>
        <span className="ml-auto">{role.user}@WH01</span>
      </footer>
    </div>
  )
}

function NoAccess({ roleName, label }: { roleName: string; label: string }) {
  return (
    <div className="mx-auto mt-16 max-w-md rounded-lg border border-rose-300 bg-white p-6 text-center">
      <div className="text-3xl">🔒</div>
      <b className="mt-2 block text-rose-700">権限エラー（E-403）</b>
      <p className="mt-2 text-sm text-slate-600">
        「{label}」は、{roleName}のアカウントには許可されていません。
      </p>
      <p className="mt-2 text-xs text-slate-500">本物の WMS でも、ユーザーごとに開ける画面を決めます（荷主の単価やお金を、全員に見せないため）。右上の「見ている人」を変えると、見える画面が変わります。</p>
    </div>
  )
}

// ───────────── 部品 ─────────────

export function Table({ head, rows, onRow, active }: { head: string[]; rows: React.ReactNode[][]; onRow?: (i: number) => void; active?: number }) {
  return (
    <div className="overflow-auto rounded-lg bg-white ring-1 ring-slate-300">
      <table className="w-full text-xs">
        <thead className="sticky top-0 bg-slate-200 text-left text-slate-600">
          <tr>
            {head.map((h) => (
              <th key={h} className="whitespace-nowrap px-2 py-1.5 font-bold">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && (
            <tr>
              <td colSpan={head.length} className="px-2 py-6 text-center text-slate-400">
                データがありません
              </td>
            </tr>
          )}
          {rows.map((r, i) => (
            <tr key={i} onClick={onRow ? () => onRow(i) : undefined} className={`border-t border-slate-100 ${onRow ? 'cursor-pointer hover:bg-sky-50' : ''} ${active === i ? 'bg-sky-100' : ''}`}>
              {r.map((c, j) => (
                <td key={j} className="whitespace-nowrap px-2 py-1">
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function Card({ title, value, sub, tone, onClick }: { title: string; value: React.ReactNode; sub?: React.ReactNode; tone?: 'bad' | 'warn' | 'good'; onClick?: () => void }) {
  const c = tone === 'bad' ? 'text-rose-600' : tone === 'warn' ? 'text-amber-600' : tone === 'good' ? 'text-emerald-700' : 'text-slate-800'
  return (
    <button onClick={onClick} className="rounded-lg bg-white p-3 text-left ring-1 ring-slate-300 hover:ring-sky-400">
      <div className="text-[11px] font-bold text-slate-500">{title}</div>
      <div className={`num text-2xl font-black ${c}`}>{value}</div>
      {sub && <div className="text-[11px] text-slate-500">{sub}</div>}
    </button>
  )
}

export function Badge({ kind }: { kind: TxKind }) {
  return <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${KIND[kind].color}`}>{KIND[kind].label}</span>
}

const custName = (g: GameState, id: string) => g.customers.find((c) => c.id === id)?.name ?? id

const STATUS: Record<Order['status'], { label: string; color: string }> = {
  waiting: { label: '受注（未引当）', color: 'bg-slate-100 text-slate-700' },
  picking: { label: 'ピッキング中', color: 'bg-cyan-100 text-cyan-800' },
  packed: { label: '梱包済・集荷待ち', color: 'bg-emerald-100 text-emerald-800' },
  shipped: { label: '出荷済', color: 'bg-green-100 text-green-800' },
  backorder: { label: '欠品（入荷待ち）', color: 'bg-rose-100 text-rose-800' },
}

// ───────────── ホーム ─────────────

function Home({ g }: { g: GameState }) {
  const open = useGame((s) => s.openScreen)
  const today = Math.floor(g.time / 86400)
  const ibToday = g.inbounds.filter((i) => Math.floor(i.arriveT / 86400) === today)
  const st = (k: Order['status']) => g.orders.filter((o) => o.status === k).length
  const shippedToday = (g.shipped ?? []).filter((x) => Math.floor(x.shippedT / 86400) === today).length
  const diffs = g.inbounds.flatMap((i) => i.lines.filter((l) => l.inspected !== undefined && i.status === 'done' && l.inspected !== l.declared)).length
  const lastErr = [...(g.txlog ?? [])].reverse().filter((t) => t.ok === false).slice(0, 5)
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-4 gap-3">
        <Card title="今日の入荷予定" value={ibToday.length} sub={`検品待ち ${g.staging.filter((l) => l.state === 'unchecked').length}山`} onClick={() => open('inbound')} />
        <Card title="出荷待ち（未引当）" value={st('waiting')} sub={`ピッキング中 ${st('picking')}`} onClick={() => open('outbound')} />
        <Card title="梱包済・集荷待ち" value={st('packed')} sub={`今日の出荷 ${shippedToday}件`} tone="good" onClick={() => open('outbound')} />
        <Card title="欠品" value={st('backorder')} tone={st('backorder') ? 'bad' : undefined} sub="在庫が足りず止まっている注文" onClick={() => open('outbound')} />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-lg bg-white p-3 ring-1 ring-slate-300">
          <b className="text-sm">作業員</b>
          <div className="mt-2 space-y-1 text-xs">
            {g.staff
              .filter((w) => w.firedT === null)
              .map((w) => (
                <button key={w.id} onClick={() => open('work', w.id)} className="flex w-full justify-between rounded px-1 hover:bg-sky-50">
                  <span>
                    {w.scanner ? '📟' : '📄'} {w.name}
                  </span>
                  <span className="truncate pl-3 text-slate-500">{w.doing}</span>
                </button>
              ))}
          </div>
        </div>
        <div className="rounded-lg bg-white p-3 ring-1 ring-slate-300">
          <b className="text-sm">アラート</b>
          <div className="mt-2 space-y-1 text-xs">
            {openItems(g).length > 0 && (
              <button onClick={() => open('tasks')} className="block font-bold text-rose-700 underline">
                🗂️ 要対応 {openItems(g).length} 件（取込エラー・取消依頼・承認など）
              </button>
            )}
            {diffs > 0 && <div className="text-amber-700">⚠ 入荷予定と検品数が違う品目：{diffs}</div>}
            {lastErr.map((t) => (
              <div key={t.id} className="text-rose-700">
                ✖ {fmtTime(t.t)} {t.text}
              </div>
            ))}
            {diffs === 0 && lastErr.length === 0 && <div className="text-slate-400">ありません</div>}
          </div>
        </div>
      </div>
      <p className="text-xs text-slate-500">ヒント：「🔬 裏側を見る」をオンにすると、WMS が知らない本当のこと（数え間違い・取り間違い・書き忘れ）が赤で出ます。WMS がない時ほど、帳簿と本当がずれていきます。</p>
    </div>
  )
}

// ───────────── 入荷 ─────────────

function Inbound({ g, sel, client }: { g: GameState; sel?: string; client: string | null }) {
  const open = useGame((s) => s.openScreen)
  const list = [...g.inbounds].filter((i) => !client || i.customerId === client).reverse().slice(0, 60)
  const ib = g.inbounds.find((x) => x.id === sel) ?? list[0]
  const ST = { scheduled: '予定', arrived: '到着・荷下ろし中', unloaded: '検品・棚入れ中', done: '完了' }
  return (
    <div className="grid grid-cols-[1fr_1.2fr] gap-4">
      <Table
        head={['入荷予定番号', '荷主', '到着', '状態', '品目']}
        rows={list.map((i) => [<b className="font-mono">{asnNo(i.id)}</b>, custName(g, i.customerId), `${fmtDate(i.arriveT)} ${fmtTime(i.arriveT)}`, ST[i.status], i.lines.length])}
        onRow={(i) => open('inbound', list[i].id)}
        active={list.indexOf(ib!)}
      />
      {ib && (
        <div className="space-y-3">
          <div className="rounded-lg bg-white p-3 ring-1 ring-slate-300">
            <div className="flex items-center justify-between">
              <b className="font-mono text-base">{asnNo(ib.id)}</b>
              <span className="text-xs text-slate-500">{custName(g, ib.customerId)}</span>
            </div>
            <Barcode kind="code128" value={asnNo(ib.id)} height={28} module={1.2} />
            <p className="mt-1 text-[11px] text-slate-500">荷主の基幹システムから届いた「入荷予定データ（ASN）」。検品で読んだ数と予定の数を照らし合わせます。</p>
          </div>
          <Table
            head={['商品', 'JAN', 'ケース', '予定', '検品数', '差異', 'ロット', '期限']}
            rows={ib.lines.map((l) => {
              const sku = g.skus[l.skuId]
              const insp = l.inspected
              const diff = insp === undefined ? '' : insp - l.declared
              return [
                sku?.name ?? l.skuId,
                <span className="font-mono">{janOf(l.skuId)}</span>,
                l.cases,
                l.declared,
                insp ?? '−',
                diff === '' ? '' : <span className={diff === 0 ? 'text-emerald-700' : 'font-bold text-rose-600'}>{diff === 0 ? '一致' : diff > 0 ? `+${diff}` : diff}</span>,
                <span className="font-mono">{lotNo(ib.id)}</span>,
                l.exp ? fmtDate(l.exp * 86400) : '−',
              ]
            })}
          />
          {ib.lines[0] && (
            <div className="flex flex-wrap gap-3 rounded-lg bg-white p-3 ring-1 ring-slate-300">
              <div>
                <div className="text-[11px] text-slate-500">ケースのバーコード（ITF-14）</div>
                <Barcode kind="itf14" value={itfOf(ib.lines[0].skuId)} height={36} module={1.1} />
              </div>
              <div>
                <div className="text-[11px] text-slate-500">ロット・期限（GS1-128）</div>
                <Barcode kind="gs1128" value={gs1Text(ib.lines[0].skuId, ib.lines[0].exp, lotNo(ib.id))} height={36} module={1} />
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

// ───────────── 在庫照会 ─────────────

function Stock({ g, sel, xray, client }: { g: GameState; sel?: string; xray: boolean; client: string | null }) {
  const open = useGame((s) => s.openScreen)
  const [q, setQ] = useState('')
  const rows = useMemo(() => {
    const list = slotList(g).filter((x) => x.book > 0 || x.bookSkuId || (xray && x.actual > 0))
    const k = q.trim().toLowerCase()
    return list.filter((x) => {
      if (!k) return true
      const id = x.bookSkuId ?? x.skuId
      const sku = id ? g.skus[id] : null
      if (client && sku?.customerId !== client) return false
      return locCode(g, x).toLowerCase().includes(k) || (sku && (sku.name.toLowerCase().includes(k) || janOf(sku.id).includes(k)))
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [g, g.time, q, xray, client])
  const cur: Slot | undefined = (sel && g.slots[sel]) || rows[0]
  return (
    <div className="grid grid-cols-[1.4fr_1fr] gap-4">
      <div className="space-y-2">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="棚番（例 A-01）・商品名・JAN で探す" className="w-full rounded border border-slate-300 px-3 py-1.5 text-sm" />
        <Table
          head={['棚番', '荷主', '商品', 'JAN', '期限', '帳簿数', '引当中', '入庫予定', ...(xray ? ['実物（裏側）'] : [])]}
          rows={rows.slice(0, 300).map((x) => {
            const id = x.bookSkuId ?? x.skuId
            const sku = id ? g.skus[id] : null
            const diff = x.book !== x.actual || (x.actual > 0 && x.bookSkuId !== x.skuId)
            return [
              <b className="font-mono" title={x.hold ? '在庫差異の承認待ち：引当・棚入れを止めています' : undefined}>
                {x.hold ? '🔒 ' : ''}
                {locCode(g, x)}
              </b>,
              sku ? custName(g, sku.customerId) : '',
              sku?.name ?? '',
              sku ? <span className="font-mono">{janOf(sku.id)}</span> : '',
              x.exp ? fmtDate(x.exp * 86400) : '−',
              x.book,
              x.outgoing || '',
              x.incoming || '',
              ...(xray ? [<span className={diff ? 'font-bold text-rose-600' : 'text-slate-400'}>{x.actual}{x.skuId && x.bookSkuId && x.skuId !== x.bookSkuId ? `（別の商品：${g.skus[x.skuId]?.name}）` : ''}</span>] : []),
            ]
          })}
          onRow={(i) => open('stock', rows[i].id)}
          active={cur ? rows.indexOf(cur) : undefined}
        />
        <p className="text-[11px] text-slate-500">{rows.length}区画。WMS の「帳簿数」は、スキャンと入力の積み重ね。実物と合っているかは、棚卸をするまで分かりません。</p>
      </div>
      {cur && <SlotCard g={g} sl={cur} xray={xray} />}
    </div>
  )
}

export function SlotCard({ g, sl, xray }: { g: GameState; sl: Slot; xray: boolean }) {
  const id = sl.bookSkuId ?? sl.skuId
  const sku = id ? g.skus[id] : null
  const loc = locCode(g, sl)
  const recent = (g.txlog ?? []).filter((t) => t.ref === sl.id || t.table?.includes(loc)).slice(-6).reverse()
  const command = useGame((s) => s.command)
  const say = useGame((s) => s.say)
  const viewer = useGame((s) => s.viewer)
  const open = useGame((s) => s.openScreen)
  const counting = g.tasks.some((t) => t.type === 'cycle' && t.rackId === sl.rackId)
  return (
    <div className="space-y-3">
      {g.company.wms === 'active' && viewer.kind !== 'client' && (
        <div className="flex items-center gap-2 rounded-lg bg-white p-2 text-xs ring-1 ring-slate-300">
          {sl.hold ? (
            <button onClick={() => open('tasks')} className="text-rose-700 underline">
              🔒 在庫差異の承認待ち（引当・棚入れを止めています）→ 要対応へ
            </button>
          ) : counting ? (
            <span className="text-slate-500">⏳ このラックは数える予定に入っています</span>
          ) : (
            <>
              <button
                onClick={() => {
                  const r = command({ type: 'countSlot', slotId: sl.id })
                  say(r.ok ? `${loc} のラックを数える指示を出しました（手の空いた人のハンディへ）` : (r.msg ?? 'できませんでした'))
                }}
                className="rounded bg-[#1f3a5f] px-2 py-1 font-bold text-white hover:bg-[#2a4a75]"
              >
                このラックを数える（棚卸指示）
              </button>
              <span className="text-slate-500">帳簿と違えば、在庫調整の承認が「要対応」に来ます</span>
            </>
          )}
        </div>
      )}
      <div className="rounded-lg bg-white p-3 ring-1 ring-slate-300">
        <div className="text-[11px] text-slate-500">棚番ラベル（Code128）：列 {loc.split('-')[0]}・連 {loc.split('-')[1]}・段 {loc.split('-')[2]}</div>
        <Barcode kind="code128" value={loc} height={40} module={1.6} />
      </div>
      {sku ? (
        <div className="rounded-lg bg-white p-3 ring-1 ring-slate-300">
          <b>{sku.name}</b>
          <span className="ml-2 text-xs text-slate-500">{custName(g, sku.customerId)}・入数 {sku.unitsPerCase}</span>
          <div className="mt-1 flex flex-wrap gap-3">
            <div>
              <div className="text-[11px] text-slate-500">商品（JAN・EAN-13）</div>
              <Barcode kind="ean13" value={janOf(sku.id)} height={40} module={1.5} />
            </div>
            {sl.exp != null && (
              <div className="max-w-full overflow-x-auto">
                <div className="text-[11px] text-slate-500">期限（GS1-128）</div>
                <Barcode kind="gs1128" value={gs1Text(sku.id, sl.exp)} height={40} module={1} />
              </div>
            )}
          </div>
          <div className="mt-2 grid grid-cols-3 gap-2 text-center text-xs">
            <div className="rounded bg-slate-50 p-1">
              帳簿<div className="num text-lg font-black">{sl.book}</div>
            </div>
            <div className="rounded bg-slate-50 p-1">
              引当中<div className="num text-lg font-black">{sl.outgoing}</div>
            </div>
            <div className={`rounded p-1 ${xray ? (sl.actual !== sl.book ? 'bg-rose-50 text-rose-700' : 'bg-emerald-50') : 'bg-slate-50'}`}>
              実物{xray ? '' : '（？）'}
              <div className="num text-lg font-black">{xray ? sl.actual : '?'}</div>
            </div>
          </div>
        </div>
      ) : (
        <div className="rounded-lg bg-white p-3 text-sm text-slate-400 ring-1 ring-slate-300">空きロケーション</div>
      )}
      <div className="rounded-lg bg-white p-3 ring-1 ring-slate-300">
        <b className="text-xs">この棚の最近の記録</b>
        <div className="mt-1 space-y-1 text-[11px]">
          {recent.length === 0 && <div className="text-slate-400">まだありません</div>}
          {recent.map((t) => (
            <div key={t.id}>
              <span className="num text-slate-400">{fmtTime(t.t)}</span> <Badge kind={t.kind} /> {t.who}：{t.before}→{t.after}
              {xray && t.truth && <div className="text-rose-600">🔬 {t.truth}</div>}
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

// ───────────── 出荷 ─────────────

function Outbound({ g, client }: { g: GameState; client: string | null }) {
  const open = useGame((s) => s.openScreen)
  const command = useGame((s) => s.command)
  const say = useGame((s) => s.say)
  const viewer = useGame((s) => s.viewer)
  // 取消・分納は事務所の仕事（現場リーダーはしない）。WMS が動いている時だけ
  const canEdit = g.company.wms === 'active' && (viewer.kind === 'owner' || viewer.kind === 'office')
  const run = (cmd: Parameters<typeof command>[0], done: string) => {
    const r = command(cmd)
    say(r.ok ? done : (r.msg ?? 'できませんでした'))
  }
  const [f, setF] = useState<Order['status'] | 'all'>('all')
  const live = g.orders.filter((o) => o.status !== 'shipped' && (!client || o.customerId === client))
  const list = (f === 'all' ? live : live.filter((o) => o.status === f)).slice(0, 300)
  const flow: Order['status'][] = ['waiting', 'picking', 'packed', 'backorder']
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2 text-xs">
        <button onClick={() => setF('all')} className={`rounded px-2 py-1 ${f === 'all' ? 'bg-[#1f3a5f] text-white' : 'bg-white ring-1 ring-slate-300'}`}>
          すべて {live.length}
        </button>
        {flow.map((k, i) => (
          <span key={k} className="flex items-center gap-2">
            {i > 0 && i < 3 && <span className="text-slate-400">→</span>}
            <button onClick={() => setF(k)} className={`rounded px-2 py-1 ${f === k ? 'bg-[#1f3a5f] text-white' : `${STATUS[k].color}`}`}>
              {STATUS[k].label} {live.filter((o) => o.status === k).length}
            </button>
          </span>
        ))}
        <span className="text-slate-400">→</span>
        <button onClick={() => open('trace')} className="rounded bg-green-100 px-2 py-1 text-green-800">
          出荷済 {(g.shipped ?? []).length}（追跡へ）
        </button>
      </div>
      <Table
        head={['注文番号', '荷主', '受注', '締め', '行', '個数', '状態', '運送会社', '追跡番号', ...(canEdit ? ['操作'] : [])]}
        rows={list.map((o) => [
          <b className="font-mono">{orderNo(o.id)}</b>,
          custName(g, o.customerId),
          `${fmtDate(o.receivedT)} ${fmtTime(o.receivedT)}`,
          fmtDate(o.dueDay * 86400),
          o.lines.length,
          o.lines.reduce((a, l) => a + l.qty, 0),
          <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${o.stop ? 'bg-slate-300 text-slate-700' : o.hold ? 'bg-rose-100 text-rose-700' : STATUS[o.status].color}`}>
            {o.stop ? '取消（作業中止）' : o.hold ? '送り状エラー' : STATUS[o.status].label}
          </span>,
          carrierOf(o).short,
          o.tracking ? <span className="font-mono">{fmtTracking(o.tracking)}</span> : '−',
          ...(canEdit
            ? [
                <span className="flex gap-1" onClick={(e) => e.stopPropagation()}>
                  {!o.stop && (
                    <button className="rounded bg-white px-1.5 text-[10px] ring-1 ring-slate-400 hover:bg-rose-50" title="出荷を取り消す（状態によって、取り消すだけ／梱包台で止める／箱を開けて棚に戻す）" onClick={() => run({ type: 'cancelOrder', orderId: o.id }, `${orderNo(o.id)} の取消を指示しました`)}>
                      取消
                    </button>
                  )}
                  {o.status === 'backorder' && o.lines.length > 1 && (
                    <button className="rounded bg-white px-1.5 text-[10px] ring-1 ring-slate-400 hover:bg-sky-50" title="ある商品だけ先に出す（出荷が 2 回になる）" onClick={() => run({ type: 'splitOrder', orderId: o.id }, `${orderNo(o.id)} を分納にしました`)}>
                      分納
                    </button>
                  )}
                </span>,
              ]
            : []),
        ])}
        onRow={(i) => open('trace', list[i].id)}
      />
    </div>
  )
}

// ───────────── 作業進捗 ─────────────

function Work({ g, sel }: { g: GameState; sel?: string }) {
  const open = useGame((s) => s.openScreen)
  const staff = g.staff.filter((w) => w.firedT === null)
  const w = staff.find((x) => x.id === sel) ?? staff[0]
  const last = w ? [...(g.txlog ?? [])].reverse().find((t) => t.who === w.name) : undefined
  const mine = w ? (g.txlog ?? []).filter((t) => t.who === w.name).slice(-12).reverse() : []
  return (
    <div className="grid grid-cols-[1.3fr_1fr] gap-4">
      <Table
        head={['作業員', '端末', '状態', '今していること']}
        rows={staff.map((x) => [x.name, x.scanner ? '📟 ハンディ' : '📄 紙', { off: '退勤', idle: '待機', busy: '作業中', lunch: '休憩', sales: '外出', away: '移動' }[x.state], <span className="text-slate-600">{x.doing}</span>])}
        onRow={(i) => open('work', staff[i].id)}
        active={w ? staff.indexOf(w) : undefined}
      />
      {w && (
        <div className="space-y-3">
          <Handy s={g} w={w} last={last} />
          <div className="rounded-lg bg-white p-3 ring-1 ring-slate-300">
            <b className="text-xs">{w.name} さんの記録</b>
            <div className="mt-1 space-y-1 text-[11px]">
              {mine.length === 0 && <div className="text-slate-400">まだありません</div>}
              {mine.map((t) => (
                <div key={t.id}>
                  <span className="num text-slate-400">{fmtTime(t.t)}</span> <Badge kind={t.kind} /> {t.text}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

// ───────────── 履歴 ─────────────

function Log({ g, xray, sel }: { g: GameState; xray: boolean; sel?: string }) {
  const open = useGame((s) => s.openScreen)
  const [k, setK] = useState<TxKind | 'all'>('all')
  const list = [...(g.txlog ?? [])].reverse().filter((t) => k === 'all' || t.kind === k).slice(0, 300)
  const cur = list.find((t) => String(t.id) === sel) ?? list[0]
  const kinds = Object.keys(KIND) as TxKind[]
  return (
    <div className="grid grid-cols-[1.5fr_1fr] gap-4">
      <div className="space-y-2">
        <div className="flex flex-wrap gap-1 text-[11px]">
          <button onClick={() => setK('all')} className={`rounded px-2 py-0.5 ${k === 'all' ? 'bg-[#1f3a5f] text-white' : 'bg-white ring-1 ring-slate-300'}`}>
            すべて
          </button>
          {kinds.map((x) => (
            <button key={x} onClick={() => setK(x)} className={`rounded px-2 py-0.5 ${k === x ? 'bg-[#1f3a5f] text-white' : KIND[x].color}`}>
              {KIND[x].label}
            </button>
          ))}
        </div>
        <Table
          head={['時刻', '種類', '誰', '経路', '内容', '結果']}
          rows={list.map((t) => [
            <span className="num">{fmtTime(t.t)}</span>,
            <Badge kind={t.kind} />,
            t.who,
            <span className="text-[10px] text-slate-500">
              {SYS[t.from].icon}→{SYS[t.to].icon}
            </span>,
            <span className="inline-block max-w-[420px] truncate align-bottom">
              {t.text}
              {xray && t.truth && <span className="ml-1 font-bold text-rose-600">🔬{t.truth}</span>}
            </span>,
            t.ok === false ? <b className="text-rose-600">NG</b> : t.ok ? <span className="text-emerald-700">OK</span> : '',
          ])}
          onRow={(i) => open('log', String(list[i].id))}
          active={cur ? list.indexOf(cur) : undefined}
        />
      </div>
      {cur && <BehindTheScenes t={cur} xray={xray} />}
    </div>
  )
}

/** バーコード 1 回・データ 1 通の裏側（docs/08 §7.3 の 5 段） */
export function BehindTheScenes({ t, xray }: { t: Tx; xray: boolean }) {
  const paper = t.from === 'paper' || t.to === 'paper'
  const steps: { n: string; title: string; body: React.ReactNode }[] = [
    {
      n: '①',
      title: t.code ? `${SYS[t.from].name}で読む` : `${SYS[t.from].name}で発生`,
      body: t.code ? <Barcode kind={t.codeKind ?? 'code128'} value={t.code} height={34} module={t.codeKind === 'gs1128' ? 0.9 : 1.2} /> : <span>{t.who} が {paper ? '紙に書く・紙を見る' : 'データを作る'}</span>,
    },
    {
      n: '②',
      title: `${SYS[t.from].name} → ${SYS[t.to].name}`,
      body: paper ? (
        <span>紙で渡す（WMS には入らない。書き写すまで、誰も知らない）</span>
      ) : (
        <pre className="overflow-auto rounded bg-slate-900 p-2 text-[10px] leading-snug text-emerald-300">
          {JSON.stringify({ type: KIND[t.kind].label, by: t.who, ref: t.ref, code: t.code, at: fmtTime(t.t) }, null, 1)}
        </pre>
      ),
    },
    { n: '③', title: paper ? '照合（人の目）' : 'WMS が照合', body: <span>{t.ok === false ? '✖ 合わない → エラー' : paper ? '人が「たぶん合っている」と判断' : '✓ マスタ・予定・指示と一致'}</span> },
    {
      n: '④',
      title: t.table ? `表を書き換え：${t.table}` : '表の書き換えなし',
      body: t.table ? (
        <span className="font-mono">
          {t.before ?? '（なし）'} → <b>{t.after}</b>
        </span>
      ) : (
        <span className="text-slate-400">−</span>
      ),
    },
    { n: '⑤', title: '結果を返す', body: <span className={t.ok === false ? 'font-bold text-rose-600' : 'text-emerald-700'}>{t.ok === false ? '「ブブー」赤い画面' : paper ? '（返事はない）' : '「ピッ」緑の画面'}</span> },
  ]
  return (
    <div className="space-y-2">
      <div className="rounded-lg bg-white p-3 ring-1 ring-slate-300">
        <div className="text-xs text-slate-500">
          {fmtTime(t.t)}・<Badge kind={t.kind} /> {t.who}
        </div>
        <div className="mt-1 text-sm font-bold">{t.text}</div>
        {xray && t.truth && <div className="mt-1 rounded bg-rose-50 p-2 text-xs font-bold text-rose-700">🔬 裏側：{t.truth}（WMS はこのことを知りません）</div>}
      </div>
      {steps.map((s) => (
        <div key={s.n} className="rounded-lg bg-white p-2 ring-1 ring-slate-200">
          <div className="text-xs font-bold text-[#1f3a5f]">
            {s.n} {s.title}
          </div>
          <div className="mt-1 text-xs">{s.body}</div>
        </div>
      ))}
    </div>
  )
}

// ───────────── つながり ─────────────

const NODES: Record<SysId, { x: number; y: number }> = {
  ec: { x: 90, y: 60 },
  client: { x: 90, y: 200 },
  billing: { x: 90, y: 340 },
  wms: { x: 380, y: 200 },
  handy: { x: 380, y: 360 },
  pc: { x: 380, y: 50 },
  printer: { x: 650, y: 330 },
  carrier: { x: 650, y: 120 },
  paper: { x: 650, y: 230 },
}

function Links({ g, sel }: { g: GameState; sel?: string }) {
  const open = useGame((s) => s.openScreen)
  const flows = g.flows ?? {}
  const recent = new Set((g.txlog ?? []).filter((t) => g.time - t.t < 1800).map((t) => `${t.from}>${t.to}`))
  const keys = Object.keys(flows)
  const cur = sel ?? keys.sort((a, b) => flows[b] - flows[a])[0]
  const curTx = cur ? (g.txlog ?? []).filter((t) => `${t.from}>${t.to}` === cur).slice(-20).reverse() : []
  return (
    <div className="space-y-3">
      {g.company.wms === 'active' && <OrderFeeds g={g} />}
    <div className="grid grid-cols-[760px_1fr] gap-4">
      <div className="rounded-lg bg-white p-2 ring-1 ring-slate-300">
        <svg viewBox="0 0 760 420" className="w-full">
          <defs>
            <marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M0,0 L10,5 L0,10 z" fill="#64748b" />
            </marker>
          </defs>
          {keys.map((k) => {
            const [a, b] = k.split('>') as [SysId, SysId]
            if (a === b) return null
            const A = NODES[a]
            const B = NODES[b]
            const hot = recent.has(k)
            const mx = (A.x + B.x) / 2
            const my = (A.y + B.y) / 2 - 12
            return (
              <g key={k} className="cursor-pointer" onClick={() => open('links', k)}>
                <line x1={A.x} y1={A.y} x2={B.x} y2={B.y} stroke={k === cur ? '#0284c7' : hot ? '#38bdf8' : '#cbd5e1'} strokeWidth={k === cur ? 4 : hot ? 3 : 2} markerEnd="url(#arr)" className={hot ? 'flowline' : ''} />
                <rect x={mx - 18} y={my - 10} width={36} height={18} rx={9} fill={k === cur ? '#0284c7' : '#f1f5f9'} />
                <text x={mx} y={my + 3} textAnchor="middle" fontSize={11} fontWeight={700} fill={k === cur ? '#fff' : '#334155'}>
                  {flows[k]}
                </text>
              </g>
            )
          })}
          {(Object.keys(NODES) as SysId[]).map((id) => (
            <g key={id}>
              <rect x={NODES[id].x - 70} y={NODES[id].y - 24} width={140} height={48} rx={10} fill={id === 'wms' ? '#1f3a5f' : id === 'paper' ? '#fef3c7' : '#fff'} stroke="#94a3b8" />
              <text x={NODES[id].x} y={NODES[id].y + 5} textAnchor="middle" fontSize={13} fontWeight={700} fill={id === 'wms' ? '#fff' : '#1e293b'}>
                {SYS[id].icon} {SYS[id].name}
              </text>
            </g>
          ))}
        </svg>
        <p className="px-2 text-[11px] text-slate-500">線の数字は今日送ったデータの数。光っている線は 30 分以内に流れたもの。クリックで中身。{g.company.wms !== 'active' && 'WMS がない今は、ほとんどが「紙」を通っています。'}</p>
      </div>
      <div>
        <b className="text-sm">{cur ? `${SYS[cur.split('>')[0] as SysId].name} → ${SYS[cur.split('>')[1] as SysId].name}` : ''}</b>
        <div className="mt-2 space-y-1 text-[11px]">
          {curTx.map((t) => (
            <button key={t.id} onClick={() => open('log', String(t.id))} className="block w-full rounded bg-white px-2 py-1 text-left ring-1 ring-slate-200 hover:ring-sky-400">
              <span className="num text-slate-400">{fmtTime(t.t)}</span> <Badge kind={t.kind} /> {t.text}
            </button>
          ))}
        </div>
      </div>
    </div>
    </div>
  )
}

// ───────────── 追跡 ─────────────

function Trace({ g, sel, xray, client }: { g: GameState; sel?: string; xray: boolean; client: string | null }) {
  const open = useGame((s) => s.openScreen)
  const [q, setQ] = useState('')
  const shipped = [...(g.shipped ?? [])].filter((r) => !client || r.customerId === client).reverse()
  const live = g.orders.filter((o) => o.status !== 'shipped' && (!client || o.customerId === client))
  type Item = { id: string; rec?: ShippedRecord; o?: Order }
  const all: Item[] = [...live.map((o) => ({ id: o.id, o })), ...shipped.map((r) => ({ id: r.id, rec: r }))]
  const k = q.replace(/[-\s]/g, '').toUpperCase()
  const list = all.filter((x) => !k || orderNo(x.id).replace('-', '').includes(k) || (x.rec?.tracking ?? x.o?.tracking ?? '').includes(k)).slice(0, 200)
  const cur = all.find((x) => x.id === sel) ?? list.find((x) => (x.rec?.trail ?? x.o?.trail ?? []).length > 1) ?? list[0]
  const trail = cur?.rec?.trail ?? cur?.o?.trail ?? []
  const lines = cur?.rec?.lines ?? cur?.o?.lines ?? []
  const tracking = cur?.rec?.tracking ?? cur?.o?.tracking
  return (
    <div className="grid grid-cols-[1fr_1.3fr] gap-4">
      <div className="space-y-2">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="注文番号 か 追跡番号で探す" className="w-full rounded border border-slate-300 px-3 py-1.5 text-sm" />
        <Table
          head={['注文番号', '荷主', '状態', '追跡番号']}
          rows={list.map((x) => [
            <b className="font-mono">{orderNo(x.id)}</b>,
            custName(g, (x.rec ?? x.o)!.customerId),
            x.rec ? (x.rec.wrong && xray ? <span className="font-bold text-rose-600">出荷済（実は誤出荷）</span> : '出荷済') : STATUS[x.o!.status].label,
            x.rec ? <span className="font-mono">{fmtTracking(x.rec.tracking)}</span> : x.o?.tracking ? <span className="font-mono">{fmtTracking(x.o.tracking)}</span> : '−',
          ])}
          onRow={(i) => open('trace', list[i].id)}
          active={cur ? list.indexOf(cur) : undefined}
        />
      </div>
      {cur && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-start gap-4 rounded-lg bg-white p-3 ring-1 ring-slate-300">
            <div>
              <div className="font-mono text-lg font-black">{orderNo(cur.id)}</div>
              <div className="text-xs text-slate-500">
                {custName(g, (cur.rec ?? cur.o)!.customerId)}・{carrierOf({ id: cur.id, b2b: (cur.rec ?? cur.o)!.b2b }).name}
              </div>
              <div className="mt-1 text-xs">
                {lines.map((l) => (
                  <div key={l.skuId}>
                    {g.skus[l.skuId]?.name ?? l.skuId} ×{l.qty} <span className="font-mono text-slate-400">{janOf(l.skuId)}</span>
                  </div>
                ))}
              </div>
            </div>
            <div className="ml-auto">
              <div className="text-[11px] text-slate-500">送り状の追跡番号</div>
              <Barcode kind="code128" value={tracking ?? trackingNo({ id: cur.id, b2b: (cur.rec ?? cur.o)!.b2b })} height={34} module={1.2} />
            </div>
          </div>
          <div className="rounded-lg bg-white p-3 ring-1 ring-slate-300">
            <b className="text-sm">道のり</b>
            <ol className="relative mt-2 border-l-2 border-sky-200 pl-4">
              {trail.map((st, i) => {
                const prev = trail[i - 1]
                const gap = prev ? st.t - prev.t : 0
                return (
                  <li key={i} className="mb-3">
                    <span className="absolute -left-[7px] mt-1 h-3 w-3 rounded-full bg-sky-500" />
                    <div className="text-[11px] text-slate-500">
                      {fmtDate(st.t)} {fmtTime(st.t)}
                      {prev && <span className={`ml-2 ${gap > 4 * 3600 ? 'font-bold text-amber-600' : ''}`}>（前から {fmtGap(gap)}）</span>}
                    </div>
                    <div className="text-sm">
                      <Badge kind={st.kind} /> {st.text}
                      {st.loc && <span className="ml-1 font-mono text-xs text-slate-500">@{st.loc}</span>}
                    </div>
                    <div className="text-[11px] text-slate-400">{st.who}</div>
                  </li>
                )
              })}
              {trail.length === 0 && <li className="text-xs text-slate-400">記録がありません（この機能を入れる前の注文）</li>}
            </ol>
            <p className="text-[11px] text-slate-500">「前から」が長いところが、荷物が待たされていたところです（注文が来てから引当まで・梱包してから集荷まで…）。</p>
          </div>
        </div>
      )}
    </div>
  )
}

export function fmtGap(sec: number): string {
  if (sec < 60) return `${sec}秒`
  if (sec < 3600) return `${Math.round(sec / 60)}分`
  if (sec < 86400) return `${(sec / 3600).toFixed(1)}時間`
  return `${(sec / 86400).toFixed(1)}日`
}

/** 受注連携の監視：荷主ごとの最後の受信。止まるとエラーにならず「来ない」だけなので、件数と時刻で気づく */
function OrderFeeds({ g }: { g: GameState }) {
  const command = useGame((s) => s.command)
  const say = useGame((s) => s.say)
  const open = useGame((s) => s.openScreen)
  const today = Math.floor(g.time / 86400)
  const down = g.office?.down ?? {}
  const rows = g.customers
    .filter((c) => c.status === 'active')
    .map((c) => {
      const mine = g.orders.filter((o) => o.customerId === c.id && !o.reship)
      const last = mine.reduce((a, o) => Math.max(a, o.receivedT), 0)
      const n = mine.filter((o) => Math.floor(o.receivedT / 86400) === today).length + (g.shipped ?? []).filter((x) => x.customerId === c.id && Math.floor((x.trail[0]?.t ?? 0) / 86400) === today).length
      const it = down[c.id] ? g.office!.items.find((x) => x.id === down[c.id]) : undefined
      return { c, last, n, it }
    })
  return (
    <div className="rounded-lg bg-white p-3 ring-1 ring-slate-300">
      <b className="text-sm">受注連携の状態（通販サイト → WMS）</b>
      <span className="ml-2 text-[11px] text-slate-500">連携が止まると、エラーは出ずに「注文が来ない」だけ。最後の受信時刻が古い荷主に注意</span>
      <table className="mt-2 w-full text-xs [&_td]:px-2 [&_td]:py-0.5 [&_th]:px-2">
        <thead className="text-left text-slate-500">
          <tr>
            <th>荷主</th>
            <th>方式</th>
            <th>最後の受信</th>
            <th className="text-right">今日の件数</th>
            <th>状態</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ c, last, n, it }) => {
            const seen = it && it.visibleT <= g.time
            const stale = last > 0 && g.time - last > 2 * 3600 && (g.time % 86400) / 3600 > 10
            return (
              <tr key={c.id} className="border-t border-slate-100">
                <td>{c.name}</td>
                <td className="text-slate-500">{c.b2b ? 'EDI（前日まとめ）' : 'API（随時）'}</td>
                <td className={`num ${stale && !c.b2b ? 'font-bold text-amber-700' : ''}`}>{last ? `${fmtDate(last)} ${fmtTime(last)}` : '−'}</td>
                <td className="num text-right">{n}</td>
                <td>
                  {it && seen ? (
                    it.status === 'open' ? (
                      <span className="flex items-center gap-2">
                        <b className="text-rose-600">● 停止を検知</b>
                        <button
                          className="rounded bg-[#1f3a5f] px-2 py-0.5 text-white"
                          onClick={() => {
                            const r = command({ type: 'manualImport', customerId: c.id })
                            say(r.ok ? 'CSV を受け取って手で取り込みます（30 分）。システム会社にも再接続を頼みました' : (r.msg ?? 'できませんでした'))
                          }}
                        >
                          CSV 手取込＋再接続依頼
                        </button>
                        <button className="text-sky-700 underline" onClick={() => open('tasks')}>
                          要対応へ
                        </button>
                      </span>
                    ) : (
                      <span className="text-amber-700">◐ 復旧作業中</span>
                    )
                  ) : (
                    <span className="text-emerald-700">● 正常</span>
                  )}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
