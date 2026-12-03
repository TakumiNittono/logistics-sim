/**
 * 事務所の PC の WMS 画面（docs/08 §7.1）。業務用の画面に寄せる（表が多い・番号で探す・状態の色）。
 * WMS を入れていない時は、同じ形で「紙の帳簿」を見せる（ズレていても気づけない、を見せる）。
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { fmtDate, fmtTime } from '../../sim/calendar'
import { asnNo, carrierOf, fmtTracking, gs1Text, itfOf, janOf, locCode, lotNo, orderNo, trackingNo } from '../../sim/codes'
import { DEVICE, SYS, deviceOf } from '../../sim/trace'
import type { GameState, Order, ShippedRecord, Slot, SysId, TaskType, Tx, TxKind, Worker } from '../../sim/types'
import { JOB_RULES } from '../../sim/work'
import { doingNow } from '../../sim/orderflow'
import { useGame } from '../../game/store'
import { slotList } from '../../sim/warehouse'
import { Barcode } from '../Barcode'
import { Handy } from './Handy'
import { PrintPreview, Table, downloadCsv } from './Grid'
import { Cond } from './Screens2'
import { TimeView } from './TimeView'
import { ALL_ITEMS, MENU, ROLE, canOpen } from './roles'
import { Clients, Items, Locations, PickList, Shipping, Users } from './Screens2'
import { OfficeTasks } from './Office'
import { Profit } from './Profit'
import { PutPlan, ZoneBadge } from './PutPlan'
import { openItems } from '../../sim/office'
import { FLOW, PHASE, STUCK, jobsByOrder, phaseOf, type Phase } from '../../sim/orderflow'
import { OrderFlow } from '../OrderFlow'
import { InboundFlow } from '../InboundFlow'
import { lineChecked, type Unit } from '../../sim/inboundflow'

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
  const [printing, setPrinting] = useState(false)
  const [tabs, setTabs] = useState<string[]>([])
  const [msg, setMsg] = useState('')
  const keys = useRef<Record<string, () => void>>({})
  const tab = screen?.tab
  useEffect(() => {
    if (!tab) return setTabs([])
    setPrinting(false)
    setMsg('')
    setTabs((x) => (x.includes(tab) ? x : [...x, tab].slice(-8)))
  }, [tab])
  // ファンクションキーは本物のキーでも動く
  useEffect(() => {
    if (!tab) return
    const on = (e: KeyboardEvent) => {
      const f = keys.current[e.key]
      if (!f || e.metaKey || e.ctrlKey || e.altKey) return
      e.preventDefault()
      f()
    }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [tab])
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
    { k: 'F1', label: 'ヘルプ', run: () => setMsg(`I-0010 ${item.code} ${item.label}：${item.desc}`) },
    { k: 'F5', label: '再表示', run: () => { useGame.getState().bump(); setMsg(`I-0011 最新の状態を表示しました（${fmtTime(g.time)}）`) } },
    { k: 'F8', label: 'CSV出力', run: () => {
      const n = allowed ? downloadCsv(`${item.code}_${item.label}`) : null
      setMsg(n === null ? 'W-0020 出力する一覧がありません' : `I-0020 ${n.toLocaleString()} 件を CSV に出力しました（ダウンロードフォルダ）`)
    } },
    { k: 'F9', label: '印刷イメージ', run: () => allowed && setPrinting(true) },
    { k: 'F12', label: '閉じる', run: close },
  ]
  keys.current = Object.fromEntries(fkeys.map((f) => [f.k, f.run]))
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
          {/* 開いている画面のタブ */}
          <div className="flex gap-0.5 border-b border-[#1f3a5f] bg-[#cdd6e1] px-1 pt-1 text-[11px]">
            {tabs.map((id) => {
              const x = ALL_ITEMS.find((i) => i.id === id)
              return x ? (
                <span key={id} className={`flex items-center gap-1 rounded-t border border-b-0 px-2 py-0.5 ${id === item.id ? 'border-[#1f3a5f] bg-white font-bold text-[#1f3a5f]' : 'border-slate-400 bg-[#e3e8ef] text-slate-600'}`}>
                  <button onClick={() => open(x.id)}>{x.label}</button>
                  {id !== item.id && <button title="タブを閉じる" onClick={() => setTabs(tabs.filter((y) => y !== id))}>×</button>}
                </span>
              ) : null
            })}
          </div>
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
                {item.id === 'putplan' && <PutPlan g={g} sel={screen.ref} />}
                {item.id === 'profit' && <Profit g={g} />}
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
          {/* メッセージ欄 */}
          <div className={`border-t border-slate-300 bg-white px-3 py-0.5 font-mono text-[11px] ${msg.startsWith('W') ? 'text-amber-700' : 'text-sky-800'}`}>{msg || 'I-0000 準備完了'}</div>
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
      {printing && <PrintPreview title={item.label} code={item.code} company={g.company.name} when={`${fmtDate(g.time)} ${fmtTime(g.time)}`} user={role.user} onClose={() => setPrinting(false)} />}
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
  const shippedToday = g.orders.filter((o) => o.status === 'shipped' && Math.floor(o.shippedT! / 86400) === today).length
  const diffs = g.inbounds.flatMap((i) => i.lines.filter((l) => l.inspected !== undefined && i.status === 'done' && l.inspected !== l.declared)).length
  const lastErr = [...(g.txlog ?? [])].reverse().filter((t) => t.ok === false).slice(0, 5)
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-4 gap-3">
        <Card title="今日の入荷予定" value={ibToday.length} sub={`検品待ち ${g.staging.filter((l) => l.state === 'unchecked').length}山`} onClick={() => open('inbound')} />
        <Card title="出荷待ち（未引当）" value={g.orders.filter((o) => o.status === 'waiting' && !o.rel).length} sub={`ピッキング中 ${st('picking')}`} onClick={() => open('outbound')} />
        <Card title="梱包済・集荷待ち" value={st('packed')} sub={`今日の出荷 ${shippedToday}件`} tone="good" onClick={() => open('outbound')} />
        <Card title="欠品" value={st('backorder')} tone={st('backorder') ? 'bad' : undefined} sub="在庫が足りず止まっている注文" onClick={() => open('outbound')} />
      </div>
      {g.company.wms === 'active' && <MyOps g={g} />}
      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-lg bg-white p-3 ring-1 ring-slate-300">
          <b className="text-sm">作業員</b>
          <div className="mt-2 space-y-1 text-xs">
            {g.staff
              .filter((w) => w.firedT === null)
              .map((w) => (
                <button key={w.id} onClick={() => open('work', w.id)} className="flex w-full justify-between rounded px-1 hover:bg-sky-50">
                  <span>
                    {DEVICE[deviceOf(g, w)].icon} {w.name}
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

/** あなたが WMS で押せる操作（どの画面の、どのボタンか） */
function MyOps({ g }: { g: GameState }) {
  const open = useGame((s) => s.openScreen)
  const viewer = useGame((s) => s.viewer)
  if (viewer.kind !== 'owner' && viewer.kind !== 'office') return null
  const notRel = g.orders.filter((o) => o.status === 'waiting' && !o.rel).length
  const putWait = g.staging.filter((l) => l.state === 'checked' && !l.ret).length
  const ops: { tab: Parameters<typeof open>[0]; code: string; what: string; now: string; hot?: boolean }[] = [
    { tab: 'outbound', code: 'SYK010', what: '引当（在庫を押さえて、ピッキングの指示を出す）', now: g.settings.allocPlan === 'office' ? `事務所が押す設定・引当待ち ${notRel} 件` : 'WMS が自動（「事務所が引当ボタンを押す」にすると自分で押せる）', hot: g.settings.allocPlan === 'office' && notRel > 0 },
    { tab: 'putplan', code: 'NYK020', what: '入庫指示（届いた商品をどの棚に入れるか）', now: g.settings.putawayPlan === 'office' ? `事務所が指示する設定・入荷場に ${putWait} 山` : 'WMS が自動（「事務所が指示する」にすると自分で決められる）', hot: g.settings.putawayPlan === 'office' && putWait > 0 },
    { tab: 'tasks', code: 'TOP010', what: '要対応（取込エラー・取消依頼・在庫差異・日付逆転・回収）', now: `${openItems(g).length} 件`, hot: openItems(g).length > 0 },
    { tab: 'outbound', code: 'SYK010', what: '取消・分納（受注一覧の「操作」の列）', now: '注文ごと' },
    { tab: 'stock', code: 'ZIK010', what: '棚卸指示（在庫照会で棚を選んで「このラックを数える」）', now: '棚ごと' },
    { tab: 'clients', code: 'MST020', what: '引当ルール（荷主ごとに 先入れ先出し／期限の近い順）', now: '荷主ごと' },
  ]
  return (
    <div className="rounded-lg bg-white p-3 ring-1 ring-slate-300">
      <b className="text-sm">あなたが WMS で押せる操作</b>
      <span className="ml-2 text-[11px] text-slate-500">押すと、その画面が開きます</span>
      <div className="mt-2 grid grid-cols-2 gap-1 text-xs">
        {ops.map((x) => (
          <button key={x.code + x.what} onClick={() => open(x.tab)} className={`flex items-start gap-2 rounded border px-2 py-1 text-left hover:bg-sky-50 ${x.hot ? 'border-amber-400 bg-amber-50' : 'border-slate-200'}`}>
            <span className="font-mono text-[10px] text-slate-400">{x.code}</span>
            <span>
              <b>{x.what}</b>
              <span className="block text-[11px] text-slate-500">{x.now}</span>
            </span>
          </button>
        ))}
      </div>
    </div>
  )
}

// ───────────── 入荷 ─────────────

function Inbound({ g, sel, client }: { g: GameState; sel?: string; client: string | null }) {
  const open = useGame((s) => s.openScreen)
  const [st, setSt] = useState('')
  const [no, setNo] = useState('')
  const [labels, setLabels] = useState(false)
  const [unit, setUnit] = useState<Unit | null>(null)
  const list = [...g.inbounds].filter((i) => (!client || i.customerId === client) && (!st || i.status === st) && (!no || asnNo(i.id).toUpperCase().includes(no.trim().toUpperCase()))).reverse()
  const ib = g.inbounds.find((x) => x.id === sel) ?? list[0]
  const ST = { scheduled: '予定', arrived: '到着・荷下ろし中', unloaded: '検品・棚入れ中', done: '完了' }
  return (
    <div>
    <Cond count={`${list.length} 件`}>
      <label>入荷予定番号 <input value={no} onChange={(e) => setNo(e.target.value)} className="w-36 border border-slate-400 bg-[#fffde9] px-1 font-mono" /></label>
      <label>状態 <select value={st} onChange={(e) => setSt(e.target.value)} className="border border-slate-400"><option value="">すべて</option>{Object.entries(ST).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
      <button onClick={() => { setNo(''); setSt('') }} className="border border-slate-400 bg-slate-100 px-2">条件クリア</button>
    </Cond>
    <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)] gap-4 [&>*]:min-w-0">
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
            <p className="mt-1 text-[11px] text-slate-500">
              荷主から先に届いた「入荷予定データ（ASN）」。番号と予定数は、荷物が届く前から分かっています。荷物が届いて、ハンディで読んで数えると「実績」が埋まります。
            </p>
            <div className="mt-1 flex items-center gap-3 text-xs">
              <span>
                検品済み <b className="num">{ib.lines.filter((l) => lineChecked(g, ib, l) === 'done').length}</b> / {ib.lines.length} 品目
              </span>
              <button onClick={() => setLabels(!labels)} className="border border-slate-400 bg-slate-100 px-2 hover:bg-sky-50">
                🖨 {labels ? '印刷用バーコードを閉じる' : '印刷用バーコード'}
              </button>
            </div>
          </div>
          {labels && (
            <div className="flex flex-wrap gap-3 border border-slate-400 bg-white p-3">
              <p className="w-full text-[11px] text-slate-500">紙やラベルに印刷するための絵です。ここに出ていても、まだ読んだことにはなりません（下の 2 つは、一番上の商品の例）。</p>
              <div>
                <div className="text-[11px] text-slate-500">入荷予定リスト用（ASN の番号）</div>
                <Barcode kind="code128" value={asnNo(ib.id)} height={36} module={1.2} />
              </div>
              {ib.lines[0] && (
                <>
                  <div>
                    <div className="text-[11px] text-slate-500">ケースのバーコード（ITF-14）</div>
                    <Barcode kind="itf14" value={itfOf(ib.lines[0].skuId)} height={36} module={1.1} />
                  </div>
                  <div className="max-w-full overflow-x-auto">
                    <div className="text-[11px] text-slate-500">{ib.lines[0].exp ? 'ロット・期限（GS1-128）' : '商品（GS1-128・期限なし）'}</div>
                    <Barcode kind="gs1128" value={gs1Text(ib.lines[0].skuId, ib.lines[0].exp, ib.lines[0].exp ? lotNo(ib.id, ib.lines[0].skuId) : undefined)} height={36} module={1} />
                  </div>
                </>
              )}
            </div>
          )}
          {unit?.ib === ib.id ? (
            <div className="border border-slate-400 bg-[#f7f9fc] p-2">
              <div className="mb-2 flex items-center text-xs">
                <b className="text-sm">{g.skus[unit.sku]?.name}</b>
                <button onClick={() => setUnit(null)} className="ml-auto border border-slate-400 bg-white px-2 hover:bg-sky-50">閉じる</button>
              </div>
              <InboundFlow g={g} unit={unit} setUnit={setUnit} office />
            </div>
          ) : (
            <p className="text-[11px] text-slate-600">商品の行を押すと、今どこか・誰がやるか・どこに置くか・誰が OK を出すかが出ます。</p>
          )}
          <div className="flex gap-3 text-[11px]">
            <span><b className="bg-sky-100 px-1 text-sky-800">予</b> 荷主から先に届いた予定</span>
            <span><b className="bg-emerald-100 px-1 text-emerald-800">実</b> 現場で読んで数えた実績</span>
            <span className="text-slate-500">印なし：商品マスタ（契約の時に登録）</span>
          </div>
          <Table
            head={['商品', '温度帯', 'JAN', '予 ケース', '予 数量', '実 検品数', '実 破損', '実 差異', 'ロット', '期限']}
            rows={ib.lines.map((l) => {
              const insp = l.inspected
              const state = lineChecked(g, ib, l) // 検品は 4 箱ずつの山で進む。全部の山が済むまで差異は出さない
              const done = state === 'done'
              const diff = done ? insp! + (l.damaged ?? 0) - l.declared : 0
              const plan = (v: string) => (done ? <span className="text-emerald-800">{v}</span> : <span className="text-sky-700"><b className="mr-1 bg-sky-100 text-[10px]">予</b>{v}</span>)
              return [
                g.skus[l.skuId]?.name ?? l.skuId,
                <ZoneBadge z={g.skus[l.skuId]?.temp} />,
                <span className="font-mono">{janOf(l.skuId)}</span>,
                <span className="num text-sky-800">{l.cases}</span>,
                <span className="num text-sky-800">{l.declared}</span>,
                done ? <b className="num text-emerald-800">{insp}</b> : state === 'part' ? <span className="num text-amber-700">{insp}（途中）</span> : <span className="text-slate-400">未検品</span>,
                l.damaged ? <b className="num text-rose-600">{l.damaged}（分けた）</b> : '',
                !done ? '' : <span className={diff === 0 ? 'text-emerald-700' : 'font-bold text-rose-600'}>{diff === 0 ? '一致' : diff > 0 ? `+${diff}` : diff}</span>,
                l.exp ? plan(lotNo(ib.id, l.skuId)) : <span className="text-slate-400">管理なし</span>,
                l.exp ? plan(`${fmtDate(l.exp * 86400)}${l.exp2 !== undefined ? ` ／ ${fmtDate(l.exp2 * 86400)}` : ''}`) : <span className="text-slate-400">−</span>,
              ]
            })}
            onRow={(i) => setUnit({ ib: ib.id, sku: ib.lines[i].skuId })}
            active={unit?.ib === ib.id ? ib.lines.findIndex((l) => l.skuId === unit.sku) : undefined}
          />
        </div>
      )}
    </div>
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
      const id = x.bookSkuId ?? x.skuId
      const sku = id ? g.skus[id] : null
      if (client && sku?.customerId !== client) return false
      if (!k) return true
      return locCode(g, x).toLowerCase().includes(k) || (sku && (sku.name.toLowerCase().includes(k) || janOf(sku.id).includes(k)))
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [g, g.time, q, xray, client])
  const cur: Slot | undefined = (sel && g.slots[sel]) || rows[0]
  const [by, setBy] = useState<'loc' | 'sku'>('loc')
  // 商品別：良品在庫（帳簿）− 引当済 − 保留（差異の承認待ち）＝ 有効在庫（あと何個売ってよいか）
  const sums = useMemo(() => {
    const m = new Map<string, { locs: number; book: number; out: number; hold: number; inc: number; exp: number | null }>()
    if (by === 'sku')
      for (const x of rows) {
        const id = x.bookSkuId ?? x.skuId
        if (!id) continue
        const a = m.get(id) ?? m.set(id, { locs: 0, book: 0, out: 0, hold: 0, inc: 0, exp: null }).get(id)!
        a.locs++
        a.book += x.book
        a.out += x.hold ? 0 : x.outgoing
        a.hold += x.hold ? x.book : 0
        a.inc += x.incoming
        if (x.exp != null && (a.exp === null || x.exp < a.exp)) a.exp = x.exp
      }
    return [...m]
  }, [rows, by])
  return (
    <div className="grid grid-cols-[minmax(0,1.8fr)_minmax(0,1fr)] gap-4 [&>*]:min-w-0">
      <div className="space-y-2">
        <Cond count={by === 'loc' ? `${rows.length} ロケ` : `${sums.length} 商品`}>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="棚番（例 A-01）・商品名・JAN" className="w-60 border border-slate-400 bg-[#fffde9] px-1" />
          {(['loc', 'sku'] as const).map((x) => (
            <label key={x} className="flex items-center gap-1"><input type="radio" checked={by === x} onChange={() => setBy(x)} />{x === 'loc' ? 'ロケーション別' : '商品別（有効在庫）'}</label>
          ))}
          <button onClick={() => setQ('')} className="border border-slate-400 bg-slate-100 px-2">条件クリア</button>
        </Cond>
        {by === 'sku' ? (
          <Table
            head={['商品コード', '商品', '荷主', 'ロケ数', '良品在庫', '引当済', '保留', '有効在庫', '入庫予定', '一番近い期限']}
            rows={sums.map(([id, a]) => [<b className="font-mono">{id.toUpperCase()}</b>, g.skus[id]?.name ?? '', custName(g, g.skus[id]?.customerId ?? ''), a.locs, a.book, a.out, a.hold, <b className={a.book - a.out - a.hold <= 0 ? 'text-rose-600' : ''}>{a.book - a.out - a.hold}</b>, a.inc, a.exp ? fmtDate(a.exp * 86400) : '−'])}
            onRow={(i) => { setQ(janOf(sums[i][0])); setBy('loc') }}
          />
        ) : (
        <Table
          head={['棚番', '荷主', '商品', 'JAN', '期限', '帳簿数', '引当中', '入庫予定', ...(xray ? ['実物（裏側）'] : [])]}
          rows={rows.map((x) => {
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
        )}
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
  const [f, setF] = useState<Phase | 'all'>('all')
  const [no, setNo] = useState('')
  const [car, setCar] = useState('')
  const [due, setDue] = useState('')
  const [sel, setSel] = useState<string | null>(null)
  const today = Math.floor(g.time / 86400)
  const jobs = jobsByOrder(g)
  const all = g.orders
    .filter((o) => (!client || o.customerId === client) && (o.status !== 'shipped' || Math.floor(o.shippedT! / 86400) === today))
    .map((o) => ({ o, p: phaseOf(o, jobs.get(o.id), true) }))
  const count = (k: Phase) => all.reduce((n, x) => n + (x.p === k ? 1 : 0), 0)
  // 「すべて」では、出荷が終わった物は後ろに回す
  const hit = all
    .filter(({ o, p }) => (f === 'all' || p === f) && (!no || orderNo(o.id).toUpperCase().includes(no.trim().toUpperCase())) && (!car || carrierOf(o).id === car) && (!due || (due === 'late' ? o.dueDay < today && p !== 'shipped' : o.dueDay === today)))
    .sort((x, y) => Number(x.p === 'shipped') - Number(y.p === 'shipped'))
  const rows = hit.slice(0, 1000)
  const list = rows.map((x) => x.o)
  const cur = sel ? g.orders.find((o) => o.id === sel) : undefined
  const off = g.staff.every((w) => w.firedT !== null || w.state === 'off')
  const byOffice = g.settings.allocPlan === 'office' && g.company.wms === 'active'
  const notRel = byOffice ? g.orders.filter((o) => o.status === 'waiting' && !o.rel && (!client || o.customerId === client)) : []
  const notRelToday = notRel.filter((o) => o.dueDay <= today)
  const alloc = (ids: string[]) => {
    const r = command({ type: 'allocate', orderIds: ids })
    say(r.msg ?? (r.ok ? '引当しました' : 'できませんでした'))
  }
  const chip = (k: Phase) => (
    <button key={k} onClick={() => setF(f === k ? 'all' : k)} title={PHASE[k].hint} className={`min-w-[74px] border px-1.5 py-1 text-center ${f === k ? 'border-[#1f3a5f] bg-[#1f3a5f] text-white' : `border-slate-300 ${count(k) ? PHASE[k].color : 'bg-white text-slate-400'}`}`}>
      <div className="num text-base font-black leading-none">{count(k).toLocaleString()}</div>
      <div className="mt-0.5 text-[10px]">
        {PHASE[k].icon} {PHASE[k].short}
      </div>
    </button>
  )
  return (
    <div className="space-y-2">
      <Cond count={hit.length > 1000 ? `該当 ${hit.length.toLocaleString()} 件（先頭の 1,000 件を表示。条件で絞ってください）` : `該当 ${hit.length} 件`}>
        <label>注文番号 <input value={no} onChange={(e) => setNo(e.target.value)} className="w-32 border border-slate-400 bg-[#fffde9] px-1 font-mono" /></label>
        <label>締め <select value={due} onChange={(e) => setDue(e.target.value)} className="border border-slate-400"><option value="">すべて</option><option value="today">今日</option><option value="late">過ぎている</option></select></label>
        <label>運送会社 <select value={car} onChange={(e) => setCar(e.target.value)} className="border border-slate-400"><option value="">すべて</option><option value="koguma">こぐま便</option><option value="hayate">ハヤテ運輸</option></select></label>
        <button onClick={() => { setNo(''); setDue(''); setCar(''); setF('all') }} className="border border-slate-400 bg-slate-100 px-2">条件クリア</button>
      </Cond>
      {canEdit && (
        <div className="flex flex-wrap items-center gap-2 border border-slate-400 bg-[#eef3fa] px-2 py-1.5 text-xs">
          <b>引当の出し方</b>
          {(['wms', 'office'] as const).map((m) => (
            <label key={m} className="flex items-center gap-1">
              <input type="radio" checked={(byOffice ? 'office' : 'wms') === m} onChange={() => run({ type: 'allocMode', mode: m }, m === 'office' ? '引当を事務所が押す設定にしました。引当するまで、誰も取りに行きません' : 'WMS が自動で引当する設定に戻しました')} />
              {m === 'wms' ? 'WMS が自動で引当' : '事務所が引当ボタンを押す'}
            </label>
          ))}
          {byOffice ? (
            <>
              <span className="mx-1 h-4 border-l border-slate-400" />
              <button disabled={notRelToday.length === 0} onClick={() => alloc(notRelToday.map((o) => o.id))} className="border border-[#1f3a5f] bg-[#1f3a5f] px-2 py-0.5 font-bold text-white hover:bg-[#2a4a75] disabled:opacity-40">
                締め今日まで {notRelToday.length} 件を引当
              </button>
              <button disabled={notRel.length === 0} onClick={() => alloc(notRel.map((o) => o.id))} className="border border-slate-500 bg-white px-2 py-0.5 hover:bg-sky-50 disabled:opacity-40">
                引当待ち 全部 {notRel.length} 件を引当
              </button>
              <span className="text-slate-600">引当するまで誰も取りに行きません。集荷の 2 時間前になると、残りは事務員が代わりに引当します。</span>
            </>
          ) : (
            <span className="text-slate-600">注文が来たら、手の空いた人に渡す時に WMS が自動で引当しています。「事務所が引当ボタンを押す」にすると、自分で引当できます。</span>
          )}
        </div>
      )}
      <div className="flex flex-wrap items-stretch gap-1 text-xs">
        {FLOW.map((k, i) => (
          <span key={k} className="flex items-center gap-1">
            {i > 0 && <span className="text-slate-400">›</span>}
            {chip(k)}
          </span>
        ))}
        <span className="mx-1 border-l border-slate-400" />
        {STUCK.map(chip)}
      </div>
      <p className="text-[11px] text-slate-600">
        {f === 'all' ? '左から右へ流れます。線の右は、流れから外れて止まっている注文です。押すと絞り込めます。行を押すと、今どこ・なぜ・次は何かが出ます。' : `${PHASE[f].label}：${PHASE[f].hint}`}
        {off && <b className="ml-1 text-amber-700">今は誰も出勤していないので、「引当済〜出荷場へ」はふつう 0 件です。平日の昼に見ると動いています。</b>}
        {g.company.wms !== 'active' && <b className="ml-1 text-amber-700">WMS がないので、引当した後の細かい工程は事務所から見えません（現場に聞くしかない）。</b>}
      </p>
      <div className={cur ? 'grid grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] gap-3' : ''}>
      <Table
        head={['注文番号', '荷主', '受注', '締め', '行', '個数', '状態', '運送会社', '追跡番号', ...(canEdit ? ['操作'] : [])]}
        rows={rows.map(({ o, p }) => [
          <b className="font-mono">{orderNo(o.id)}</b>,
          custName(g, o.customerId),
          `${fmtDate(o.receivedT)} ${fmtTime(o.receivedT)}`,
          fmtDate(o.dueDay * 86400),
          o.lines.length,
          o.lines.reduce((a, l) => a + l.qty, 0),
          <span className={`whitespace-nowrap rounded px-1.5 py-0.5 text-[10px] font-bold ${PHASE[p].color}`}>
            {PHASE[p].label}
          </span>,
          carrierOf(o).short,
          o.tracking ? <span className="font-mono">{fmtTracking(o.tracking)}</span> : '−',
          ...(canEdit
            ? [
                <span className="flex gap-1" onClick={(e) => e.stopPropagation()}>
                  {byOffice && o.status === 'waiting' && !o.rel && (
                    <button className="rounded bg-[#1f3a5f] px-1.5 text-[10px] font-bold text-white hover:bg-[#2a4a75]" title="在庫を押さえ、ピッキングの指示を出す" onClick={() => alloc([o.id])}>
                      引当
                    </button>
                  )}
                  {!o.stop && o.status !== 'shipped' && (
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
        onRow={(i) => setSel(list[i].id)}
        active={cur ? list.indexOf(cur) : undefined}
      />
      {cur && (
        <div className="min-w-0 border border-slate-400 bg-[#f7f9fc] p-2">
          <div className="mb-2 flex items-center gap-2 text-xs">
            <b className="font-mono text-sm">{orderNo(cur.id)}</b>
            <span className="truncate text-slate-500">{custName(g, cur.customerId)}</span>
            <button onClick={() => open('trace', cur.id)} className="ml-auto shrink-0 border border-slate-400 bg-white px-2 hover:bg-sky-50">これまでの道のり</button>
            <button onClick={() => setSel(null)} className="shrink-0 border border-slate-400 bg-white px-2 hover:bg-sky-50">閉じる</button>
          </div>
          <OrderFlow g={g} o={cur} office />
        </div>
      )}
      </div>
    </div>
  )
}

// ───────────── 作業進捗 ─────────────

const TASK_NAME: Record<TaskType, string> = { inspect: '入荷検品', putaway: '棚入れ', pickpack: 'ピッキング→梱包', stocktake: '棚卸', labels: 'ラベル貼り', master: 'マスタ登録', cycle: '循環棚卸', relocate: '配置替え' }

function Work({ g, sel }: { g: GameState; sel?: string }) {
  const open = useGame((s) => s.openScreen)
  const staff = g.staff.filter((w) => w.firedT === null)
  const w = staff.find((x) => x.id === sel) ?? staff[0]
  const last = w ? [...(g.txlog ?? [])].reverse().find((t) => t.who === w.name) : undefined
  const mine = w ? (g.txlog ?? []).filter((t) => t.who === w.name).slice(-12).reverse() : []
  const taskOf = (x: Worker) => (x.taskId ? g.tasks.find((t) => t.id === x.taskId) : undefined)
  const onRule = (i: number) => staff.filter((x) => taskOf(x)?.rule === i).length
  const idle = staff.filter((x) => x.state === 'idle').length
  return (
    <div className="grid grid-cols-[1.3fr_1fr] gap-4">
      <div className="space-y-2">
        <div className="rounded border border-slate-300 bg-white p-2 text-[11px]">
          <b>WMS の仕事の渡し方</b>
          <span className="ml-2 text-slate-500">手が空いた人に、上から順に探して最初に見つかった仕事をハンディに送る</span>
          <ol className="mt-1 grid grid-cols-2 gap-x-4 gap-y-0.5">
            {JOB_RULES.map((r, i) => (
              <li key={r.name} title={r.why}>
                <span className="font-mono text-slate-400">{'①②③④⑤⑥⑦'[i]}</span> {r.name}
                <span className={`ml-1 ${onRule(i) ? 'font-bold text-sky-700' : 'text-slate-300'}`}>{onRule(i)} 人</span>
              </li>
            ))}
            <li>
              <span className="text-slate-400">－</span> 仕事なし（手待ち）<span className={`ml-1 ${idle ? 'font-bold text-amber-700' : 'text-slate-300'}`}>{idle} 人</span>
            </li>
          </ol>
        </div>
        <Table
          head={['作業員', '端末', '仕事', 'WMS が渡した理由', '今していること']}
          rows={staff.map((x) => {
            const tk = taskOf(x)
            const r = tk?.rule !== undefined ? JOB_RULES[tk.rule] : undefined
            return [
              x.name,
              `${DEVICE[deviceOf(g, x)].icon} ${DEVICE[deviceOf(g, x)].label}`,
              tk ? TASK_NAME[tk.type] : { off: '退勤', idle: '手待ち', busy: '—', lunch: '休憩', sales: '外出', away: '移動' }[x.state],
              r ? <span title={r.why}>{'①②③④⑤⑥⑦'[tk!.rule!]} {r.name}</span> : '',
              <span className="text-slate-600">{doingNow(g, x)}</span>,
            ]
          })}
          onRow={(i) => open('work', staff[i].id)}
          active={w ? staff.indexOf(w) : undefined}
        />
      </div>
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
          {cur.o && (
            <div className="rounded-lg bg-white p-3 ring-1 ring-slate-300">
              <OrderFlow g={g} o={cur.o} office />
            </div>
          )}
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
