/** 上のバー・目標・通知・学習カード・資金ショート・倒産・学習完了・下のメニュー */
import { useEffect, useState } from 'react'
import { rankName, rankRevenue } from '../sim/career'
import { CARDS } from '../content/cards'
import { config } from '../sim/config'
import { fmtDate, fmtTime, monthKey } from '../sim/calendar'
import { fundOptions } from '../sim/funding'
import { advise } from '../sim/advice'
import { FundingView } from './Funding'
import { cash, plForMonth } from '../sim/ledger'
import { STAGE_NAMES } from '../sim/progress'
import { ERAS, eraOf, yearsPlayed } from '../sim/tech'
import { kpiView, wmsCompare } from '../sim/reports'
import { quickSave, useGame, type Panel } from '../game/store'
import { frame } from '../game/clock'
import { Btn, Term, pct, yen } from './common'
import { ViewerSwitch } from './Roles'
import { title, unseenItems } from '../sim/office'

export function TopBar() {
  const g = useGame((s) => s.game)!
  useGame((s) => s.version)
  const speed = useGame((s) => s.speed)
  const setSpeed = useGame((s) => s.setSpeed)
  const month = monthKey(g.time)
  const pl = plForMonth(g, month)
  const c = cash(g)
  const staff = g.staff.filter((w) => w.firedT === null).length
  const speeds = config.time.speeds
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault() // ブラウザの「ページを保存」ではなく、ゲームを保存
        void quickSave()
        return
      }
      if ((e.target as HTMLElement).tagName === 'INPUT') return
      if (e.code === 'Space') {
        e.preventDefault()
        const s = useGame.getState()
        s.setSpeed(s.speed === 0 ? 1 : 0)
      }
      if (e.key.toLowerCase() === 'w' && !e.metaKey && !e.ctrlKey) {
        const s = useGame.getState()
        if (s.screen) s.closeScreen()
        else s.openScreen('home')
        return
      }
      const n = Number(e.key)
      if (n >= 1 && n < speeds.length) setSpeed(speeds[n])
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [setSpeed, speeds])
  return (
    <div className="glass pointer-events-auto absolute left-3 right-3 top-3 z-20 flex items-center gap-3 rounded-2xl px-4 py-2 shadow-lg ring-1 ring-slate-200">
      <div className="min-w-[150px] max-w-[330px] shrink">
        <div className="truncate text-[11px] text-slate-500">
          {g.company.name}・{yearsPlayed(g) + 1}年目・時代「{ERAS[eraOf(g) - 1].name}」・Stage {g.progress.stage} {STAGE_NAMES[g.progress.stage]}
        </div>
        <div className="num text-lg font-black">
          {fmtDate(g.time)} <span className="text-sky-700">{fmtTime(g.time)}</span>
          {frame.skipping && speed > 0 && <span className="ml-2 rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-bold text-slate-600">早送り中</span>}
        </div>
      </div>
      <Metric label="現金" value={yen(c)} tone={c < 300_000 ? 'bad' : undefined} />
      <Metric label="今月の売上" value={yen(pl.totalRevenue)} />
      <Metric label="今月の利益" value={yen(pl.profit)} tone={pl.profit < 0 ? 'bad' : 'good'} />
      <Metric label="人数" value={`${staff}人`} />
      <Metric label="梱包資材" value={`${g.company.boxes}箱`} tone={g.company.boxes < 20 ? 'warn' : undefined} />
      <div className="ml-auto flex items-center gap-1">
        <ViewerSwitch />
        <button
          onClick={() => void quickSave()}
          className="mr-2 h-9 whitespace-nowrap rounded-lg bg-emerald-600 px-3 text-sm font-bold text-white shadow transition hover:bg-emerald-700"
          title="今の状態を保存（⌘S / Ctrl+S）。タイトルの「続きから」で再開できます"
        >
          💾 保存
        </button>
        {speeds.map((sp) => (
          <button
            key={sp}
            onClick={() => setSpeed(sp)}
            className={`h-9 min-w-9 rounded-lg px-2 text-sm font-bold transition ${speed === sp ? 'bg-sky-600 text-white shadow' : 'bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50'}`}
            title={sp === 0 ? '一時停止（スペース）' : `${sp}倍速`}
          >
            {sp === 0 ? '❚❚' : sp === 1 ? '▶' : `×${sp}`}
          </button>
        ))}
      </div>
    </div>
  )
}

function Metric({ label, value, tone }: { label: React.ReactNode; value: string; tone?: 'good' | 'bad' | 'warn' }) {
  const c = tone === 'good' ? 'text-emerald-700' : tone === 'bad' ? 'text-rose-600' : tone === 'warn' ? 'text-amber-600' : 'text-slate-800'
  return (
    <div className="whitespace-nowrap">
      <div className="text-[11px] text-slate-500">{label}</div>
      <div className={`num text-base font-bold ${c}`}>{value}</div>
    </div>
  )
}

export function Objectives() {
  const g = useGame((s) => s.game)!
  useGame((s) => s.slow)
  const [open, setOpen] = useState(true)
  if (g.career?.part2) return <Career open={open} setOpen={setOpen} />
  const list = g.progress.objectives
  const next = list.find((o) => !o.done)
  return (
    <div className="glass pointer-events-auto absolute left-3 top-[84px] z-10 w-72 rounded-2xl p-3 shadow-lg ring-1 ring-slate-200">
      <button className="flex w-full items-center justify-between text-sm font-bold" onClick={() => setOpen(!open)}>
        <span>目標</span>
        <span className="text-xs text-slate-400">{open ? '▲' : '▼'}</span>
      </button>
      {open && (
        <ul className="mt-2 space-y-1">
          {list.filter((o) => o.done).length > 3 && <li className="text-[12px] text-slate-400">✓ ほか {list.filter((o) => o.done).length - 2} 件 達成</li>}
          {list.filter((o) => !o.done || list.filter((x) => x.done).slice(-2).includes(o)).map((o) => (
            <li key={o.id} className={`flex gap-2 text-[13px] leading-snug ${o.done ? 'text-slate-400 line-through' : o === next ? 'font-bold text-slate-800' : 'text-slate-600'}`}>
              <span>{o.done ? '✓' : o === next ? '▶' : '・'}</span>
              <span>{o.text}</span>
            </li>
          ))}
        </ul>
      )}
      {!open && next && <div className="mt-1 text-[13px] font-bold">▶ {next.text}</div>}
      <Hint />
    </div>
  )
}

/** 第2部：会社のランクと、今月の挑戦（docs/07 §6） */
function Career({ open, setOpen }: { open: boolean; setOpen: (b: boolean) => void }) {
  const g = useGame((s) => s.game)!
  const c = g.career
  const last = g.months[g.months.length - 1]
  const nextRev = rankRevenue(c.rank + 1)
  const prog = Math.max(0, Math.min(1, (last?.revenue ?? 0) / nextRev))
  const cur = c.challenges.filter((x) => x.state === 'open')
  const past = c.challenges.filter((x) => x.state !== 'open').slice(-3).reverse()
  return (
    <div className="glass pointer-events-auto absolute left-3 top-[84px] z-10 w-72 rounded-2xl p-3 shadow-lg ring-1 ring-slate-200">
      <button className="flex w-full items-center justify-between text-sm font-bold" onClick={() => setOpen(!open)}>
        <span>
          ランク {c.rank}：{rankName(c.rank)}
        </span>
        <span className="text-xs text-slate-400">{open ? '▲' : '▼'}</span>
      </button>
      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-200">
        <div className="h-full rounded-full bg-emerald-500" style={{ width: `${prog * 100}%` }} />
      </div>
      <div className="mt-0.5 text-[11px] text-slate-500">
        次「{rankName(c.rank + 1)}」：月の売上 {Math.round(nextRev / 10000).toLocaleString()}万円（先月 {Math.round((last?.revenue ?? 0) / 10000).toLocaleString()}万円）
        {c.aiEra && <span className="ml-1 rounded bg-violet-100 px-1 text-violet-700">AI 時代</span>}
      </div>
      {open && (
        <>
          <div className="mt-2 text-xs font-bold text-slate-700">今月の挑戦（達成 {c.achieved}）</div>
          <ul className="mt-1 space-y-1">
            {cur.map((x) => (
              <li key={x.id} className="text-[12.5px] leading-snug">
                <div className="font-bold text-slate-800">▶ {x.text}</div>
                <div className="text-[10.5px] text-slate-500">ごほうび：{x.reward}（営業・問い合わせ・融資に効く）</div>
              </li>
            ))}
            {cur.length === 0 && <li className="text-[12px] text-slate-500">月末に新しい挑戦が出ます</li>}
          </ul>
          {past.length > 0 && (
            <ul className="mt-1.5 space-y-0.5 border-t border-slate-200 pt-1">
              {past.map((x) => (
                <li key={x.id} className={`text-[11px] ${x.state === 'done' ? 'text-emerald-700' : 'text-slate-400'}`}>
                  {x.state === 'done' ? '✓' : '✗'} {x.month.slice(5)}月：{x.text}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  )
}

function Hint() {
  const g = useGame((s) => s.game)!
  let hint: string | null = null
  if (g.racks.length === 0) hint = '下の「建設・設備」→「おすすめどおり置く」で、最初の設備を一度にそろえられます。'
  else if (g.company.salesCount === 0) hint = '平日の9〜17時に、下の「営業」から営業に出ましょう。'
  else if (g.customers.some((c) => c.status === 'prospect') && !g.customers.some((c) => c.startT)) hint = '「営業」パネルで見積を確認して、契約しましょう。'
  else if (g.progress.stage === 1 && !g.invoices.length) hint = '速度を ×5 や ×10 にすると早く進みます。作業がない時間は自動で早送りされます。'
  if (!hint) return null
  return <div className="mt-3 rounded-lg bg-amber-50 px-2.5 py-2 text-xs leading-relaxed text-amber-900 ring-1 ring-amber-200">{hint}</div>
}

/** 右上：次のアドバイス（今やると良いこと・理由つき） */
export function Advisor() {
  const g = useGame((s) => s.game)!
  useGame((s) => s.version)
  const setPanel = useGame((s) => s.setPanel)
  const panel = useGame((s) => s.panel)
  const [open, setOpen] = useState(true)
  const [more, setMore] = useState(false)
  if (g.phase === 'setup' || g.phase === 'bankrupt') return null
  const list = advise(g, cash(g))
  const shown = more ? list.slice(0, 6) : list.slice(0, 3)
  const tone = { bad: 'border-rose-500 bg-rose-50', warn: 'border-amber-500 bg-amber-50', tip: 'border-sky-400 bg-white', good: 'border-emerald-500 bg-emerald-50' }
  const icon = { bad: '⚠️', warn: '👀', tip: '💡', good: '👍' }
  return (
    <div className="glass pointer-events-auto absolute right-3 top-[84px] z-10 w-80 rounded-2xl p-3 shadow-lg ring-1 ring-slate-200">
      <button className="flex w-full items-center justify-between text-sm font-bold" onClick={() => setOpen(!open)}>
        <span>次のアドバイス{list.length > 0 && <span className="ml-1 text-xs font-normal text-slate-500">（{list.length}件）</span>}</span>
        <span className="text-xs text-slate-400">{open ? '▲' : '▼'}</span>
      </button>
      {open && (
        <div className="mt-2 flex max-h-[46vh] flex-col gap-1.5 overflow-auto">
          {shown.map((a) => (
            <div
              key={a.id}
              role="note"
              onClick={() => a.panel && panel !== a.panel && setPanel(a.panel)}
              className={`rounded-lg border-l-4 px-2.5 py-1.5 text-left ${tone[a.tone]} ${a.panel ? 'cursor-pointer hover:brightness-95' : ''}`}
            >
              <div className="text-[13px] font-bold leading-snug">
                {icon[a.tone]} {a.title}
              </div>
              <div className="mt-0.5 text-[11.5px] leading-relaxed text-slate-600">{a.body}</div>
            </div>
          ))}
          {list.length > 3 && (
            <button className="text-xs text-slate-500 hover:underline" onClick={() => setMore(!more)}>
              {more ? '少なく表示' : `ほか ${Math.min(6, list.length) - 3} 件を見る`}
            </button>
          )}
        </div>
      )}
      {!open && list[0] && <div className="mt-1 text-[12px] font-bold">{icon[list[0].tone]} {list[0].title}</div>}
    </div>
  )
}

export function Notifications() {
  const g = useGame((s) => s.game)!
  useGame((s) => s.version)
  // 直近 2 日（ゲーム内）の、新しい 4 件だけ
  const recent = g.notifications.filter((n) => g.time - n.t < 2 * 86400).slice(-4).reverse()
  const color = { info: 'border-sky-400', good: 'border-emerald-500', warn: 'border-amber-500', bad: 'border-rose-500' }
  return (
    <div className="pointer-events-none absolute bottom-24 right-3 z-10 flex w-96 flex-col gap-1.5">
      {recent.map((n) => (
        <div key={n.id} className={`glass rise rounded-xl border-l-4 px-3 py-2 text-[13px] shadow ${color[n.level]}`}>
          <span className="num mr-2 text-[11px] text-slate-400">
            {fmtDate(n.t)} {fmtTime(n.t)}
          </span>
          {n.text}
        </div>
      ))}
    </div>
  )
}

export function Toast() {
  const toast = useGame((s) => s.toast)
  if (!toast) return null
  return <ToastItem key={toast.id} text={toast.text} ok={toast.ok} />
}

/** 出てから 2.6 秒で消える（id が変わるたびに作り直される） */
function ToastItem({ text, ok }: { text: string; ok: boolean }) {
  const [show, setShow] = useState(true)
  useEffect(() => {
    const t = setTimeout(() => setShow(false), 2600)
    return () => clearTimeout(t)
  }, [])
  if (!show) return null
  return (
    <div className="pointer-events-none absolute left-1/2 top-24 z-50 -translate-x-1/2">
      <div className={`rise rounded-xl px-4 py-2 text-sm font-bold text-white shadow-lg ${ok ? 'bg-slate-800' : 'bg-rose-600'}`}>{text}</div>
    </div>
  )
}

/** 学習カード：問題が起きた時に短い説明 */
export function CardModal() {
  const g = useGame((s) => s.game)!
  useGame((s) => s.version)
  const command = useGame((s) => s.command)
  const id = g.progress.cardQueue[0]
  if (!id || g.phase !== 'running') return null
  const card = CARDS[id] ?? { title: id, body: '' }
  return (
    <div className="pointer-events-auto absolute bottom-24 left-1/2 z-30 w-[560px] -translate-x-1/2">
      <div className="rise rounded-2xl bg-white p-5 shadow-2xl ring-2 ring-amber-300">
        <div className="mb-1 flex items-center gap-2 text-xs font-bold text-amber-600">
          <span className="rounded bg-amber-100 px-1.5 py-0.5">なるほど</span>
          {g.settings.pauseOnCard && <span className="text-slate-400">（読んでいる間は時間が止まっています）</span>}
        </div>
        <div className="mb-2 text-lg font-black text-slate-800">{card.title}</div>
        <p className="text-[15px] leading-relaxed text-slate-700">{card.body}</p>
        {card.terms && (
          <div className="mt-3 flex flex-wrap gap-2 text-xs">
            {card.terms.map((t) => (
              <span key={t} className="rounded-full bg-slate-100 px-2 py-0.5">
                <Term k={t} />
              </span>
            ))}
          </div>
        )}
        <div className="mt-4 flex items-center justify-between">
          <span className="text-xs text-slate-400">あと {g.progress.cardQueue.length - 1} 枚</span>
          <Btn onClick={() => command({ type: 'ackCard' })}>なるほど</Btn>
        </div>
      </div>
    </div>
  )
}

/** 事務所に仕事が来た（WMS の例外処理）。見るまで時間を止める */
export function OfficeModal() {
  const g = useGame((s) => s.game)!
  useGame((s) => s.version)
  const command = useGame((s) => s.command)
  const open = useGame((s) => s.openScreen)
  const items = unseenItems(g)
  if (items.length === 0 || g.phase !== 'running' || (g.settings.pauseOnCard && g.progress.cardQueue.length > 0)) return null
  return (
    <div className="pointer-events-auto absolute bottom-24 left-1/2 z-30 w-[560px] -translate-x-1/2">
      <div className="rise rounded-2xl bg-white p-5 shadow-2xl ring-2 ring-sky-400">
        <div className="mb-1 flex items-center gap-2 text-xs font-bold text-sky-700">
          <span className="rounded bg-sky-100 px-1.5 py-0.5">🗂️ 事務所に仕事</span>
          <span className="text-slate-400">（見るまで時間が止まっています）</span>
        </div>
        {items.slice(0, 3).map((it) => (
          <div key={it.id} className="text-[15px] font-bold text-slate-800">
            {title(g, it)}
          </div>
        ))}
        {items.length > 3 && <div className="text-xs text-slate-500">ほか {items.length - 3} 件</div>}
        <p className="mt-2 text-sm text-slate-600">WMS の事務所の仕事は、流れが止まった時に来ます。どう対応するかで、遅れ・誤出荷・荷主の満足度が変わります。</p>
        <div className="mt-4 flex items-center justify-end gap-2">
          <Btn kind="ghost" small onClick={() => command({ type: 'setting', key: 'officeAuto', value: true })}>
            事務員に任せる
          </Btn>
          <Btn kind="ghost" small onClick={() => command({ type: 'officeSeen' })}>
            あとで
          </Btn>
          <Btn
            onClick={() => {
              command({ type: 'officeSeen' })
              open('tasks')
            }}
          >
            見る（要対応）
          </Btn>
        </div>
      </div>
    </div>
  )
}

export function ShortageModal() {
  const g = useGame((s) => s.game)!
  useGame((s) => s.version)
  const command = useGame((s) => s.command)
  if (g.phase !== 'shortage') return null
  const c = cash(g)
  const anyOk = fundOptions(g).some((o) => o.ok)
  return (
    <Overlay>
      <div className="max-h-[90vh] w-[820px] overflow-auto rounded-3xl bg-white p-7 shadow-2xl">
        <div className="mb-1 text-sm font-bold text-rose-600">資金ショート</div>
        <h2 className="mb-2 text-2xl font-black">払うお金が足りません（現金 {yen(c)}）</h2>
        <p className="mb-3 text-sm leading-relaxed text-slate-600">
          利益が出ていても、お客さんの入金が後・支払いが先なら現金は足りなくなります（<Term k="運転資金" />）。
          お金を用意する手段を選びましょう。上ほど安く、下ほど高くつきます。現金がプラスに戻れば再開できます。
        </p>
        <FundingView g={g} compact />
        <div className="mt-4 flex items-center justify-between">
          <span className="text-xs text-slate-500">{anyOk ? '倒産は、全部の手段を使っても払えない時の最後の選択です。' : 'もう使える手段がありません。'}</span>
          <Btn kind="danger" onClick={() => command({ type: 'declareBankruptcy' })}>
            倒産を受け入れる
          </Btn>
        </div>
      </div>
    </Overlay>
  )
}

export function Bankrupt() {
  const g = useGame((s) => s.game)!
  const quit = useGame((s) => s.quit)
  if (g.phase !== 'bankrupt') return null
  const months = g.months.slice(-3).map((m) => ({ m, pl: plForMonth(g, m.month) }))
  return (
    <Overlay>
      <div className="w-[620px] rounded-3xl bg-white p-8 shadow-2xl">
        <h2 className="mb-2 text-3xl font-black text-rose-600">倒産しました</h2>
        <p className="mb-4 text-slate-600">最後の数か月の数字です。何が足りなかったのかを見てみましょう。</p>
        <table className="num mb-4 w-full text-sm">
          <thead>
            <tr className="text-left text-slate-500">
              <th>月</th>
              <th className="text-right">売上</th>
              <th className="text-right">費用</th>
              <th className="text-right">利益</th>
              <th className="text-right">出荷</th>
              <th className="text-right">遅れ</th>
            </tr>
          </thead>
          <tbody>
            {months.map(({ m, pl }) => (
              <tr key={m.month} className="border-t border-slate-100">
                <td>{m.month}</td>
                <td className="text-right">{yen(pl.totalRevenue)}</td>
                <td className="text-right">{yen(pl.totalExpense)}</td>
                <td className={`text-right ${pl.profit < 0 ? 'text-rose-600' : ''}`}>{yen(pl.profit)}</td>
                <td className="text-right">{m.kpi.ordersShipped}</td>
                <td className="text-right">{m.kpi.late}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <ul className="mb-6 list-disc pl-5 text-sm leading-relaxed text-slate-600">
          <li>固定費（家賃・正社員）が売上に対して重すぎなかったか</li>
          <li>処理能力を超えて契約し、遅れ・誤出荷でお客さんが離れていかなかったか</li>
          <li>設備や採用にお金を使いすぎて、入金までの現金が足りなくならなかったか</li>
        </ul>
        <Btn onClick={quit}>タイトルへ</Btn>
      </div>
    </Overlay>
  )
}

/** 学習完了：WMS 導入前後の比較 */
export function ClearScreen({ onClose }: { onClose: () => void }) {
  const g = useGame((s) => s.game)!
  const cmp = wmsCompare(g)
  return (
    <Overlay>
      <div className="w-[720px] rounded-3xl bg-white p-8 shadow-2xl">
        <div className="mb-1 text-sm font-bold text-emerald-600">第1部 完了（ここから第2部：返品・期限・繁忙期・法人・AI 時代）</div>
        <h2 className="mb-2 text-3xl font-black">WMS で、倉庫はどう変わったか</h2>
        <p className="mb-5 text-slate-600">紙と人の目だけの頃・棚番号をつけた頃・WMS を入れてからの、それぞれ丸1か月を比べます（緑は一番左より良くなった数字）。</p>
        <CompareTable cmp={cmp} />
        <p className="mt-5 text-sm leading-relaxed text-slate-600">
          WMS は「記録」と「照合」の仕組みです。どこに何があるかを記録し（ロケーション）、取る物をバーコードで照合するので、探す時間と取り間違いが消え、帳簿と実際の在庫が一致し続けます。
          この先も会社を大きくし続けられます。
        </p>
        <div className="mt-6 text-right">
          <Btn kind="good" onClick={onClose}>
            続けて遊ぶ
          </Btn>
        </div>
      </div>
    </Overlay>
  )
}

export function CompareTable({ cmp }: { cmp: ReturnType<typeof wmsCompare> }) {
  const cols = [
    { label: 'アナログ', m: cmp.analog },
    { label: '棚番号あり', m: cmp.labels },
    { label: 'WMS', m: cmp.wms },
  ].filter((c) => c.m)
  if (!cmp.wms || cols.length < 2) return <p className="text-sm text-slate-500">比べられる月がまだそろっていません（WMS の前と後に、それぞれ丸1か月の出荷が必要です）。</p>
  const v = cols.map((c) => kpiView(c.m!.kpi))
  const rows: { k: string; f: (x: ReturnType<typeof kpiView>) => string; n: (x: ReturnType<typeof kpiView>) => number; lowGood: boolean }[] = [
    { k: '出荷件数', f: (x) => `${x.ordersShipped}件`, n: (x) => x.ordersShipped, lowGood: false },
    { k: '1件あたりの作業時間（歩く＋探す＋取る＋梱包）', f: (x) => `${x.perOrderMin.toFixed(1)}分`, n: (x) => x.perOrderMin, lowGood: true },
    { k: '入荷検品（1個あたり）', f: (x) => (x.inspectSecPerUnit ? `${x.inspectSecPerUnit.toFixed(0)}秒` : '−'), n: (x) => x.inspectSecPerUnit, lowGood: true },
    { k: '作業時間のうち「探す」の割合', f: (x) => pct(x.searchShare), n: (x) => x.searchShare, lowGood: true },
    { k: '誤出荷の率', f: (x) => pct(x.misShipRate), n: (x) => x.misShipRate, lowGood: true },
    { k: '出荷前の検品で気づいた取り間違い', f: (x) => `${x.caughtAtCheck}回`, n: (x) => x.caughtAtCheck, lowGood: true },
    { k: '帳簿にあるのに棚にない', f: (x) => `${x.shortageFound}回`, n: (x) => x.shortageFound, lowGood: true },
    { k: '締めどおり出荷できた率', f: (x) => pct(x.onTimeRate), n: (x) => x.onTimeRate, lowGood: false },
    { k: '残業時間', f: (x) => `${x.overtimeHours.toFixed(0)}時間`, n: (x) => x.overtimeHours, lowGood: true },
  ]
  return (
    <table className="num w-full text-sm">
      <thead>
        <tr className="text-left text-slate-500">
          <th className="py-1"></th>
          {cols.map((c) => (
            <th key={c.label} className="py-1 text-right">
              {c.label}
              <div className="text-[10px] font-normal">{c.m!.month}</div>
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => {
          const first = r.n(v[0])
          return (
            <tr key={r.k} className="border-t border-slate-100">
              <td className="py-1.5 text-slate-600">{r.k}</td>
              {v.map((x, i) => {
                const better = i > 0 && (r.lowGood ? r.n(x) < first : r.n(x) > first)
                const worse = i > 0 && (r.lowGood ? r.n(x) > first : r.n(x) < first)
                return (
                  <td key={i} className={`py-1.5 text-right ${i === v.length - 1 ? 'font-bold' : ''} ${better ? 'text-emerald-700' : worse ? 'text-rose-600' : ''}`}>
                    {r.f(x)}
                  </td>
                )
              })}
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

function Overlay({ children }: { children: React.ReactNode }) {
  return <div className="pointer-events-auto absolute inset-0 z-40 flex items-center justify-center bg-slate-900/40 backdrop-blur-sm">{children}</div>
}

const MENU: { id: Exclude<Panel, null>; label: string; icon: string }[] = [
  { id: 'sales', label: '営業', icon: '🤝' },
  { id: 'build', label: '建設・設備', icon: '🏗️' },
  { id: 'staff', label: '人材', icon: '👷' },
  { id: 'wms', label: 'WMS・業務', icon: '📦' },
  { id: 'finance', label: '財務', icon: '💴' },
  { id: 'tech', label: '技術・時代', icon: '🚀' },
  { id: 'system', label: 'システム', icon: '⚙️' },
]

export function BottomMenu() {
  const panel = useGame((s) => s.panel)
  const setPanel = useGame((s) => s.setPanel)
  const g = useGame((s) => s.game)!
  useGame((s) => s.version)
  const prospects = g.customers.filter((c) => c.status === 'prospect').length
  const voices = (g.voices ?? []).filter((v) => v.status === 'open').length
  return (
    <nav data-menu aria-label="メニュー" className="glass pointer-events-auto absolute bottom-3 left-1/2 z-20 flex -translate-x-1/2 gap-1 rounded-2xl p-1.5 shadow-lg ring-1 ring-slate-200">
      {MENU.map((m) => (
        <button
          key={m.id}
          onClick={() => setPanel(m.id)}
          className={`relative flex w-28 flex-col items-center rounded-xl py-1.5 text-sm font-bold transition ${panel === m.id ? 'bg-sky-600 text-white' : 'text-slate-700 hover:bg-white'}`}
        >
          <span className="text-xl leading-none">{m.icon}</span>
          <span className="mt-0.5">{m.label}</span>
          {m.id === 'sales' && prospects > 0 && <span className="absolute right-3 top-1 rounded-full bg-rose-500 px-1.5 text-[10px] text-white">{prospects}</span>}
          {m.id === 'staff' && voices > 0 && <span className="absolute right-3 top-1 rounded-full bg-amber-500 px-1.5 text-[10px] text-white" title="未解決の現場の声">💬{voices}</span>}
        </button>
      ))}
      <button
        onClick={() => useGame.getState().openScreen('home')}
        className="relative flex w-28 flex-col items-center rounded-xl bg-[#1f3a5f] py-1.5 text-sm font-bold text-white transition hover:bg-[#2a4d7a]"
        title="WMS の画面（事務所の PC）。入荷・在庫・出荷・履歴・つながり・追跡（W キー）"
      >
        <span className="text-xl leading-none">🖥️</span>
        <span className="mt-0.5">WMS 画面</span>
      </button>
    </nav>
  )
}
