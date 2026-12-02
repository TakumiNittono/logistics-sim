/**
 * WMS・業務（docs/06）：業務の流れと記録・在庫照会・機能（契約）・効果レポート。
 * このゲームの目的「業務を一通り回して WMS を理解する」の中心の画面。
 * 集計はこの画面を開いている時だけ行う（最大限軽く）。
 */
import { useState, type ReactNode } from 'react'
import { config, HOUR } from '../sim/config'
import { dayIndex } from '../sim/calendar'
import type { GameState, PickMethod, WmsModuleId } from '../sim/types'
import { pickMethod } from '../sim/work'
import { effectYen, has, masterSeconds, MOD, MODULE_IDS, monthlyFee, subscribed, unlocked, W } from '../sim/wms'
import { aiSummary } from '../sim/ai'
import { fmtDate } from '../sim/calendar'
import { slotList } from '../sim/warehouse'
import { useGame } from '../game/store'
import { Btn, Section, Stat, Term, yen } from './common'

type Tab = 'flow' | 'stock' | 'modules' | 'report'

export function WmsPanel() {
  const g = useGame((s) => s.game)!
  const [tab, setTab] = useState<Tab>(g.company.wms === 'none' ? 'flow' : 'modules')
  const tabs: [Tab, string][] = [
    ['flow', '業務の流れと記録'],
    ['stock', '在庫照会'],
    ['modules', 'WMS の機能（契約）'],
    ['report', '効果レポート'],
  ]
  return (
    <div>
      <div className="mb-4 flex items-center gap-1">
        {tabs.map(([id, label]) => (
          <button key={id} onClick={() => setTab(id)} className={`rounded-lg px-3 py-1.5 text-sm font-bold ${tab === id ? 'bg-slate-800 text-white' : 'text-slate-600 hover:bg-slate-100'}`}>
            {label}
          </button>
        ))}
        <span className="ml-auto text-xs text-slate-500">
          <Term k="WMS" />＝物の流れを、漏らさず記録して、つなげる仕組み
        </span>
      </div>
      {tab === 'flow' && <Flow g={g} />}
      {tab === 'stock' && <Stock g={g} />}
      {tab === 'modules' && <Modules g={g} />}
      {tab === 'report' && <Report g={g} />}
    </div>
  )
}

// ───────────── 業務の流れと記録 ─────────────

function Rec({ wms, label }: { wms: boolean; label: string }) {
  return <span className={`rounded px-1.5 py-0.5 text-[10.5px] font-bold ${wms ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>{wms ? '💻 ' : '📄 '}{label}</span>
}

function Flow({ g }: { g: GameState }) {
  const k = g.kpi
  const core = g.company.wms === 'active'
  const on = (id: WmsModuleId) => has(g, id)
  const slots = slotList(g)
  const units = slots.reduce((a, x) => a + x.actual, 0)
  const off = slots.filter((x) => x.book !== x.actual || (x.actual > 0 && x.bookSkuId !== x.skuId)).length
  const today = dayIndex(g.time)
  const steps: { name: string; now: ReactNode; rec: ReactNode; risk: string; month: string }[] = [
    {
      name: '① 入荷予定', now: `${g.inbounds.filter((i) => i.status === 'scheduled').length}便 予定`,
      rec: core ? <Rec wms label="入荷予定データ（在庫管理）" /> : <Rec wms={false} label="荷主からのメール・FAX" />,
      risk: '何が何個来るか分からないと、検品で「足りない」に気づけない', month: '',
    },
    {
      name: '② 入荷検品', now: `検品待ち ${g.staging.filter((l) => l.state === 'unchecked').reduce((a, l) => a + l.actual, 0)}個`,
      rec: on('inboundScan') ? <Rec wms label="バーコードで数える（入荷検品）" /> : <Rec wms={false} label="目で数えて紙に書く" />,
      risk: `数え間違い（1箱 ${on('inboundScan') ? '0.05' : '1.5'}%）→ 帳簿と実物がずれる`, month: `今月 ${k.unitsInspected.toLocaleString()}個`,
    },
    {
      name: '③ 棚入れ', now: `棚入れ待ち ${g.staging.filter((l) => l.state === 'checked').length}山`,
      rec: core ? <Rec wms label={g.company.handhelds > 0 ? '棚番号を読んで登録' : 'PC に入力'} /> : <Rec wms={false} label="紙の在庫表に書く" />,
      risk: `在庫表の書き忘れ（${core ? (g.company.handhelds > 0 ? '端末 0%・PC 0.1' : '0.1') : g.company.labelsDone ? '0.3' : '0.5'}%）→「帳簿にあるのに棚にない」`, month: '',
    },
    {
      name: '④ 在庫', now: `${units.toLocaleString()}個（区画 ${slots.filter((x) => x.actual > 0).length}）`,
      rec: core ? <Rec wms label="WMS の帳簿（場所と数）" /> : <Rec wms={false} label={g.company.labelsDone ? '紙の在庫表＋棚番号' : '紙の在庫表（場所は人の記憶）'} />,
      risk: `今、帳簿と実物がずれている区画：${off}（ゲームだけの特別表示）`, month: `棚卸の差 今月 ${k.stocktakeDiff}`,
    },
    {
      name: '⑤ 注文（出荷指示）', now: `待ち ${g.orders.filter((o) => o.status === 'waiting').length}件・欠品 ${g.orders.filter((o) => o.status === 'backorder').length}件`,
      rec: core ? <Rec wms label="出荷指示データ" /> : <Rec wms={false} label="荷主の注文一覧を印刷" />,
      risk: `今日の締め（14時）までの注文は、17時の集荷に乗せる。今日が締めの注文 ${g.orders.filter((o) => o.status === 'waiting' && o.dueDay <= today).length}件`, month: `今月 欠品 ${k.backorders}件`,
    },
    {
      name: '⑥ 引当', now: `作業中 ${g.orders.filter((o) => o.status === 'picking').length}件`,
      rec: core ? <Rec wms label="帳簿から自動で棚を決める" /> : <Rec wms={false} label="人が覚えている・探して見つかった物" />,
      risk: core ? '帳簿が正しい前提。ずれていると棚に行っても無い' : `探す時間 1回 約${g.company.labelsDone ? 12 : 15 + Math.min(120, Math.round(Object.keys(g.skus).length * 0.6))}秒`, month: `帳簿にあるのに棚にない 今月 ${k.shortageFound}回`,
    },
    {
      name: '⑦ ピッキング', now: `${g.tasks.filter((t) => t.type === 'pickpack' && t.status === 'active').length}人が作業中`,
      rec: on('pickScan') ? <Rec wms label="棚と商品を読んで照合" /> : <Rec wms={false} label="紙のリストに ✓" />,
      risk: `取り間違い（1行 ${on('pickScan') ? '0.02' : core || g.company.labelsDone ? '0.5' : '0.8〜'}%）。${on('pickRoute') ? '順路どおり・まとめ取り' : '1件ずつ往復'}`, month: '',
    },
    {
      name: '⑧ 出荷検品・梱包', now: `出荷場に ${g.parcels.length}個`,
      rec: <span className="flex flex-wrap gap-1">{on('shipScan') ? <Rec wms label="バーコード照合" /> : <Rec wms={false} label="目で確認" />}{on('shipLabel') ? <Rec wms label="送り状 自動印刷" /> : <Rec wms={false} label="送り状 手書き" />}</span>,
      risk: `取り間違いに気づく確率 ${on('shipScan') ? 98 : 50}%。見逃すと誤出荷`, month: `今月 検品で気づいた ${k.caughtAtCheck}件`,
    },
    {
      name: '⑨ 出荷', now: `今月 ${k.ordersShipped.toLocaleString()}件`,
      rec: core ? <Rec wms label="出荷実績データ" /> : <Rec wms={false} label="紙の控え" />,
      risk: '誤出荷はお客さんに届いてからクレームで分かる（2日後）', month: `今月 誤出荷 ${k.misShip}件・遅れ ${k.late}件`,
    },
    {
      name: '⑩ 請求', now: `未請求 ${yen(g.workRecords.filter((r) => r.invoiceId === null).reduce((a, r) => a + r.amount, 0))}`,
      rec: on('billing') ? <Rec wms label="作業実績から自動で明細" /> : <Rec wms={false} label="紙の控えを集計" />,
      risk: `付け漏れ（約${on('billing') ? 0 : config.wms.billingLeakRate * 100}%）＝ 働いたのにお金をもらえない`, month: `今月の請求漏れ ${yen(g.wms.billingLeak)}（あとで分かった分）`,
    },
  ]
  if (g.career.part2) {
    const P = config.part2
    const retWait = g.staging.filter((l) => l.ret && l.state === 'unchecked')
    const expSoon = slots.filter((x) => x.exp != null && x.actual > 0 && x.exp - today < P.expiry.b2cMinDays).length
    steps.push(
      {
        name: '⑪ 返品', now: `未処理 ${retWait.reduce((a, l) => a + l.actual, 0)}個`,
        rec: on('returns') ? <Rec wms label="端末で元の注文を照会・自動で報告" /> : <Rec wms={false} label="紙の控えから元の注文を探す" />,
        risk: `検品 1個 ${on('returns') ? P.returns.inspectSecScan : P.returns.inspectSec}秒。紙だと在庫に戻したのを書き忘れる（${on('returns') ? 0 : P.returns.lostRate * 100}%）→ 棚にあるのに帳簿にない`,
        month: `今月 返品 ${k.returns ?? 0}個・書き忘れ ${k.returnsLost ?? 0}回`,
      },
      {
        name: '⑫ 賞味期限', now: `期限が近い区画 ${expSoon}`,
        rec: on('lot') ? <Rec wms label="期限ごとに置き分け・古い物から出す" /> : <Rec wms={false} label="同じ棚に混ぜる・手前から取る" />,
        risk: `一般向けは残り ${P.expiry.b2cMinDays}日以上、店舗向けは賞味期間の 2/3 以上残っていないと出せない（1/3 ルール）`,
        month: `今月 廃棄・返却 ${k.expired ?? 0}個・苦情 ${k.expiryComplaints ?? 0}・受け取り拒否 ${k.b2bRejected ?? 0}`,
      },
      {
        name: '⑬ 法人出荷', now: `今月 ${k.b2bOrders ?? 0}件`,
        rec: on('b2b') ? <Rec wms label="納品書・出荷データ（ASN）自動" /> : <Rec wms={false} label="納品書を手で作る（1件10分）" />,
        risk: '店舗や卸へケースで納品。納品書がないと受け取ってもらえない。期限が足りないと全部戻ってくる',
        month: '',
      },
    )
  }
  return (
    <div>
      <p className="mb-3 text-xs leading-relaxed text-slate-600">
        物流の仕事は、<b>物の流れ</b>と<b>記録の流れ</b>が一緒に進みます。記録が紙（📄）の所では、書き忘れ・書き間違いが次の工程に伝わってミスになります。
        WMS（💻）にすると、記録がデータでつながり、照合でミスを止められます。どこを WMS にするかは「WMS の機能」で選べます。
      </p>
      <div className="grid grid-cols-5 gap-2">
        {steps.map((st) => (
          <div key={st.name} className="flex flex-col rounded-xl bg-white p-2.5 ring-1 ring-slate-200">
            <b className="text-[13px]">{st.name}</b>
            <div className="num mt-0.5 text-sm font-bold text-slate-800">{st.now}</div>
            <div className="mt-1">{st.rec}</div>
            <div className="mt-1 flex-1 text-[11px] leading-snug text-slate-500">{st.risk}</div>
            {st.month && <div className="mt-1 border-t border-slate-100 pt-1 text-[11px] text-slate-600">{st.month}</div>}
          </div>
        ))}
      </div>
    </div>
  )
}

// ───────────── 在庫照会 ─────────────

function Stock({ g }: { g: GameState }) {
  const [god, setGod] = useState(false)
  const [cust, setCust] = useState<string>('all')
  const [rowsShown, setRowsShown] = useState(40)
  const core = g.company.wms === 'active'
  const known = core || g.company.labelsDone
  type Row = { id: string; name: string; customer: string; book: number; actual: number; locs: string[]; exp: number | null }
  const lotOn = has(g, 'lot')
  const today = dayIndex(g.time)
  const rows = new Map<string, Row>()
  const row = (skuId: string) => {
    let r = rows.get(skuId)
    if (!r) {
      const sku = g.skus[skuId]
      r = { id: skuId, name: sku.name, customer: g.customers.find((c) => c.id === sku.customerId)?.name ?? '', book: 0, actual: 0, locs: [], exp: null }
      rows.set(skuId, r)
    }
    return r
  }
  for (const sl of slotList(g)) {
    if (sl.bookSkuId) {
      const r = row(sl.bookSkuId)
      r.book += sl.book
      if (sl.book > 0) r.locs.push(sl.id)
    }
    if (sl.skuId) {
      const r = row(sl.skuId)
      r.actual += sl.actual
      if (sl.exp != null && sl.actual > 0 && (lotOn || god)) r.exp = r.exp === null ? sl.exp : Math.min(r.exp, sl.exp)
    }
  }
  const list = [...rows.values()].filter((r) => cust === 'all' || g.skus[r.id].customerId === cust).sort((a, b) => Math.abs(b.book - b.actual) - Math.abs(a.book - a.actual) || b.book - a.book)
  const offCount = list.filter((r) => r.book !== r.actual).length
  return (
    <div>
      <div className="mb-3 flex items-center gap-3">
        <Stat label="商品の種類" value={`${list.length} SKU`} />
        <Stat label="帳簿の在庫" value={`${list.reduce((a, r) => a + r.book, 0).toLocaleString()}個`} sub={core ? 'WMS の帳簿' : '紙の在庫表'} />
        <div className="flex flex-col gap-1 text-xs">
          <select value={cust} onChange={(e) => setCust(e.target.value)} className="rounded border border-slate-300 px-1 py-0.5">
            <option value="all">すべての荷主</option>
            {g.customers.filter((c) => c.status === 'active').map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
          <label className="flex items-center gap-1">
            <input type="checkbox" checked={god} onChange={(e) => setGod(e.target.checked)} />
            実際の数も見る（ゲームだけの特別表示）
          </label>
        </div>
        <p className="flex-1 text-[11px] leading-relaxed text-slate-500">
          現実の倉庫で分かるのは<b>帳簿の数</b>だけ。実際の数は数えないと分かりません（だから<Term k="棚卸" />をする）。
          {known ? '場所は棚番号で記録されています。' : '棚番号がないので、帳簿に場所の記録がありません（人の記憶だけ）。'}
          {god && offCount > 0 && <b className="text-rose-600"> 帳簿と実物がずれている商品：{offCount}</b>}
        </p>
      </div>
      <div className="max-h-[34vh] overflow-auto">
        <table className="num w-full text-sm">
          <thead className="sticky top-0 bg-white">
            <tr className="text-left text-xs text-slate-500">
              <th>商品</th>
              <th>荷主</th>
              <th className="text-right">帳簿</th>
              {god && <th className="text-right">実際</th>}
              {god && <th className="text-right">差</th>}
              {g.career.part2 && <th className="text-right">いちばん近い期限</th>}
              <th className="pl-4">場所（ロケーション）</th>
            </tr>
          </thead>
          <tbody>
            {list.slice(0, rowsShown).map((r) => (
              <tr key={r.id} className="border-t border-slate-100">
                <td className="py-1">{r.name}</td>
                <td className="text-xs text-slate-500">{r.customer}</td>
                <td className="text-right">{r.book}</td>
                {god && <td className="text-right">{r.actual}</td>}
                {god && <td className={`text-right font-bold ${r.book !== r.actual ? 'text-rose-600' : 'text-slate-300'}`}>{r.actual - r.book > 0 ? '+' : ''}{r.actual - r.book}</td>}
                {g.career.part2 && (
                  <td className={`text-right text-xs ${r.exp !== null && r.exp - today < config.part2.expiry.b2cMinDays ? 'font-bold text-rose-600' : 'text-slate-500'}`}>
                    {r.exp !== null ? `${fmtDate(r.exp * 86400)}（あと${r.exp - today}日）` : g.skus[r.id].shelfDays ? (lotOn ? '-' : '記録なし') : ''}
                  </td>
                )}
                <td className="pl-4 text-xs text-slate-600">{known ? r.locs.slice(0, 4).join('・') + (r.locs.length > 4 ? ` ほか${r.locs.length - 4}` : '') : '（記録なし）'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {list.length > rowsShown && (
          <button className="mt-1 text-xs text-sky-700 hover:underline" onClick={() => setRowsShown(rowsShown + 80)}>
            ほか {list.length - rowsShown} 件を表示
          </button>
        )}
      </div>
    </div>
  )
}

// ───────────── 機能（契約） ─────────────

function Modules({ g }: { g: GameState }) {
  const command = useGame((s) => s.command)
  const say = useGame((s) => s.say)
  const [hh, setHh] = useState(Math.max(1, Math.min(4, g.staff.filter((w) => w.firedT === null).length)))
  const E = config.equipment
  const status = g.company.wms
  const last = g.months[g.months.length - 1]
  const core = subscribed(g, 'core')
  const stepsDone = [core, g.wms.masterDone, g.wms.setupDone, status === 'active']
  const stepNames = ['契約（初期費用）', `マスタ登録（約${Math.round(masterSeconds(g) / 60)}分）`, `ベンダー設定（${W.setupDays}営業日）`, '導入の棚卸 → 稼働']
  const locked = g.progress.stage < 3
  return (
    <div>
      <div className="mb-3 grid grid-cols-4 gap-3">
        <Stat label="WMS の状態" value={{ none: '未導入', installing: '導入の準備中', stocktake: '導入の棚卸中', active: '稼働中' }[status]} tone={status === 'active' ? 'good' : undefined} />
        <Stat label="月額の合計" value={yen(monthlyFee(g))} sub={`初期費用 ${yen(W.initialFee)}（5年で償却）`} />
        <Stat label="ハンディ端末" value={`${g.company.handhelds}台`} sub="バーコードの機能は端末を持つ人だけ" />
        <div className="flex flex-col justify-center gap-1 rounded-xl bg-white p-2.5 ring-1 ring-slate-200">
          <div className="flex items-center gap-1 whitespace-nowrap text-xs">
            端末
            <input type="number" min={1} max={12} value={hh} onChange={(e) => setHh(Math.max(1, Number(e.target.value)))} className="w-12 rounded border border-slate-300 px-1" />台
            <Btn small kind="ghost" onClick={() => command({ type: 'buyHandhelds', n: hh }).ok && say(`ハンディ端末を ${hh}台 買いました`)}>
              買う（{yen(E.handheld.price * hh)}）
            </Btn>
          </div>
          {!core && (
            <Btn small disabled={locked} onClick={() => command({ type: 'buyWms', handhelds: hh }).ok && say('WMS（おすすめセット）を契約しました')}>
              おすすめセットで契約
            </Btn>
          )}
        </div>
      </div>
      {core && status !== 'active' && (
        <div className="mb-3 flex items-center gap-2 rounded-xl bg-sky-50 p-2.5 text-xs ring-1 ring-sky-200">
          <b>導入の流れ：</b>
          {stepNames.map((n, i) => (
            <span key={n} className={stepsDone[i] ? 'font-bold text-emerald-700' : 'text-slate-500'}>
              {stepsDone[i] ? '✓' : '○'} {n}
              {i < stepNames.length - 1 && <span className="mx-1 text-slate-300">→</span>}
            </span>
          ))}
          <span className="ml-auto text-slate-500">
            <Term k="マスタ" />がないと WMS は何もできない
          </span>
        </div>
      )}
      <PickMethodBox g={g} />
      {locked && !core && <p className="mb-2 text-xs text-amber-700">WMS は、倉庫が複雑になってから（Stage 3〜）契約できます。それまでは「業務の流れと記録」で、紙の記録のどこでミスが生まれるかを見ておきましょう。</p>}
      {GROUPS.map((grp) => {
        const ids = MODULE_IDS.filter((id) => (MOD[id].part ?? 1) === grp.part)
        const open = ids.some((id) => unlocked(g, id))
        return (
          <div key={grp.part} className="mb-3">
            <div className="mb-1.5 flex items-baseline gap-2">
              <b className="text-sm">{grp.title}</b>
              <span className="text-[11px] text-slate-500">{open ? grp.note : grp.lock}</span>
            </div>
            {grp.part === 3 && open && <AiData g={g} />}
            {open ? (
              <div className="grid grid-cols-3 gap-2">
                {ids.map((id) => (
                  <ModCard key={id} g={g} id={id} core={core} locked={locked} last={last} />
                ))}
              </div>
            ) : (
              <div className="rounded-xl bg-slate-50 p-3 text-xs text-slate-500 ring-1 ring-slate-100">
                🔒 {ids.map((id) => MOD[id].short).join('・')}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}

const METHODS: { id: PickMethod; name: string; how: string; good: string; bad: string }[] = [
  { id: 'single', name: '1 件ずつ（シングル）', how: '注文 1 件ごとに棚を回って、梱包台へ戻る', good: '仕分けがいらない・間違えにくい・急ぎの 1 件にすぐ対応', bad: '注文が多いと、同じ通路を何度も歩く' },
  { id: 'batch', name: 'まとめ取り（バッチ）', how: '何件かの注文を、仕切りのあるカートで一度に回る。取る時に注文ごとの仕切りに入れる', good: '歩く距離が大きく減る', bad: '1 個ごとに「どの仕切りか」を確かめる手間（＋3 秒）' },
  { id: 'total', name: 'トータルピッキング（種まき）', how: '何件ぶんの同じ商品を合計数で一度に取り、梱包台で注文ごとに分ける（種まき）', good: '同じ商品が多い注文（セール・定番品）だと、歩く・探すが一番少ない', bad: '梱包台での仕分けに 1 個 4 秒。商品がバラバラだと仕分けが増えるだけ' },
]

/** ピッキングの方式：選ぶ・比べる（docs/08 §6） */
function PickMethodBox({ g }: { g: GameState }) {
  const command = useGame((s) => s.command)
  const say = useGame((s) => s.say)
  const now = pickMethod(g)
  const route = has(g, 'pickRoute')
  const [size, setSize] = useState(g.settings.batchSize ?? config.operations.batchPickWms)
  const st = g.pickStats ?? {}
  const per = (m: PickMethod, k: 'walk' | 'search' | 'pick' | 'sort' | 'pack') => {
    const x = st[m]
    return x && x.orders > 0 ? Math.round(x[k] / x.orders) : null
  }
  const total = (m: PickMethod) => {
    const x = st[m]
    return x && x.orders > 0 ? Math.round((x.walk + x.search + x.pick + x.sort + x.pack) / x.orders) : null
  }
  return (
    <div className="mb-3 rounded-xl bg-white p-3 ring-1 ring-slate-200">
      <div className="mb-1 flex items-baseline gap-2">
        <b className="text-sm">🛒 ピッキングの方式</b>
        <span className="text-[11px] text-slate-500">WMS が「どの注文を、どの順で、何件まとめて取るか」を決める。方式を変えて、1 件あたりの時間を比べてみよう</span>
      </div>
      <div className="grid grid-cols-3 gap-2">
        {METHODS.map((m) => {
          const on = now === m.id
          const can = m.id === 'single' || route
          return (
            <div key={m.id} className={`rounded-lg p-2 text-[11.5px] ring-1 ${on ? 'bg-emerald-50 ring-emerald-300' : 'bg-slate-50 ring-slate-200'}`}>
              <div className="flex items-baseline justify-between">
                <b className="text-[12.5px]">{m.name}</b>
                {on ? <span className="text-[11px] font-bold text-emerald-700">使用中</span> : (
                  <Btn small kind="ghost" disabled={!can} onClick={() => command({ type: 'pickMethod', method: m.id, size }).ok && say(`ピッキングを「${m.name}」にしました`)}>
                    {can ? 'これにする' : '要：順路・まとめ取り'}
                  </Btn>
                )}
              </div>
              <div className="mt-0.5 text-slate-600">{m.how}</div>
              <div className="mt-0.5 text-emerald-700">○ {m.good}</div>
              <div className="text-rose-700">△ {m.bad}</div>
            </div>
          )
        })}
      </div>
      <div className="mt-2 flex items-center gap-2 text-[11.5px]">
        一度に取る注文
        <input type="number" min={2} max={20} value={size} onChange={(e) => setSize(Math.max(2, Math.min(20, Number(e.target.value))))} className="w-12 rounded border border-slate-300 px-1" />件
        <Btn small kind="ghost" disabled={now === 'single'} onClick={() => command({ type: 'pickMethod', method: now, size }).ok && say(`一度に ${size} 件にしました`)}>
          変える
        </Btn>
        <span className="text-slate-500">多いほど歩きは減るが、1 回の作業が長くなり、締めの直前に来た注文が乗りにくい</span>
      </div>
      <table className="num mt-2 w-full text-[11.5px]">
        <thead>
          <tr className="text-left text-slate-500">
            <th>1 件あたり（秒・WMS 稼働後の実績）</th><th className="text-right">歩く</th><th className="text-right">探す</th><th className="text-right">取る</th><th className="text-right">仕分け</th><th className="text-right">梱包</th><th className="text-right">合計</th><th className="text-right">件数</th>
          </tr>
        </thead>
        <tbody>
          {METHODS.map((m) => (
            <tr key={m.id} className={now === m.id ? 'font-bold' : ''}>
              <td>{m.name}</td>
              {(['walk', 'search', 'pick', 'sort', 'pack'] as const).map((k) => (
                <td key={k} className="text-right">{per(m.id, k) ?? '—'}</td>
              ))}
              <td className="text-right">{total(m.id) ?? '—'}</td>
              <td className="text-right">{st[m.id]?.orders ?? 0}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

const GROUPS = [
  { part: 1, title: '基本の機能', note: '倉庫の 1 日の流れ（入荷 → 保管 → 出荷 → 請求）を支える機能', lock: '' },
  { part: 2, title: '第2部の機能（返品・期限・法人）', note: '量と種類が増えると出てくる困りごとに', lock: '第1部（WMS で 1 か月運用）を終えると解放されます' },
  { part: 3, title: 'AI・自動化', note: 'AI は WMS のデータの上で動く。データが不正確だと効かない・逆効果', lock: '会社のランク 3（地域の 3PL）になると AI 時代が来ます' },
]

/** AI の材料：データの質を見せる（AI の効き目はここで決まる） */
function AiData({ g }: { g: GameState }) {
  const a = aiSummary(g)
  const p = (x: number) => `${(x * 100).toFixed(1)}%`
  const tone = a.factor >= 0.9 ? 'good' : a.factor >= 0.4 ? 'warn' : 'bad'
  return (
    <div className="mb-2 grid grid-cols-4 gap-2">
      <Stat label={<><Term k="在庫精度" />（帳簿＝棚）</>} value={p(a.accuracy)} sub={`${p(config.ai.accuracyZero)} で効き目 0、${p(config.ai.accuracyFull)} で 100%`} tone={tone} />
      <Stat label="マスタの登録" value={p(a.master)} sub="新しい荷主の商品は登録まで AI が知らない" tone={a.master < 1 ? 'warn' : undefined} />
      <Stat label="WMS の記録（月）" value={`${a.history}か月`} sub={`予測には ${config.ai.historyMonths}か月 以上`} tone={a.history < config.ai.historyMonths ? 'warn' : undefined} />
      <Stat label="AI の効き目" value={p(a.factor)} sub={a.factor < 0.4 ? '先に循環棚卸・端末で精度を上げる' : a.factor < 0.9 ? 'もう少し精度を上げると全部効く' : 'データが正確なので、AI が効く'} tone={tone} />
    </div>
  )
}

function ModCard({ g, id, core, locked, last }: { g: GameState; id: WmsModuleId; core: boolean; locked: boolean; last: GameState['months'][number] | undefined }) {
  const command = useGame((s) => s.command)
  const say = useGame((s) => s.say)
  const m = MOD[id]
  const sub = subscribed(g, id)
  const thisMonth = effectYen(g.wms.effect[id], id)
  const lastMonth = last?.wmsEffect ? effectYen(last.wmsEffect[id], id) : null
  const needCore = id !== 'core' && !core
  return (
    <div className={`flex flex-col rounded-xl p-3 ring-1 ${sub ? 'bg-emerald-50/60 ring-emerald-300' : 'bg-white ring-slate-200'}`}>
      <div className="flex items-baseline justify-between gap-2">
        <b className="text-sm">{m.name}</b>
        <span className="num whitespace-nowrap text-xs font-bold text-slate-700">月 {yen(m.monthly)}</span>
      </div>
      <div className="mt-0.5 flex flex-wrap gap-1 text-[10.5px]">
        <span className="rounded bg-rose-50 px-1.5 text-rose-700">困りごと：{m.pain}</span>
        {m.scan && <span className="rounded bg-slate-100 px-1.5 text-slate-600">端末が必要</span>}
        {id === 'core' && <span className="rounded bg-slate-800 px-1.5 text-white">土台</span>}
        {m.ai && id !== 'autoPack' && <span className="rounded bg-violet-100 px-1.5 text-violet-700">データの正確さ次第</span>}
        {id === 'autoPack' && <span className="rounded bg-violet-100 px-1.5 text-violet-700">商品マスタが前提</span>}
      </div>
      <p className="mt-1 flex-1 text-[11.5px] leading-relaxed text-slate-600">{m.desc}</p>
      {sub && (
        <div className="mt-1 rounded-lg bg-white px-2 py-1 text-[11px] ring-1 ring-emerald-200">
          効果 今月 <b className="num">{yen(thisMonth)}</b>
          {lastMonth !== null && (
            <>
              ・先月 <b className={`num ${lastMonth >= m.monthly ? 'text-emerald-700' : 'text-amber-700'}`}>{yen(lastMonth)}</b> {lastMonth >= m.monthly ? '✓ 元が取れている' : '△ 月額より小さい'}
            </>
          )}
        </div>
      )}
      <div className="mt-2">
        {sub ? (
          <Btn small kind="ghost" onClick={() => command({ type: 'wmsUnsubscribe', module: id }).ok && say(`「${m.short}」を外しました`)}>
            {id === 'core' ? 'WMS を解約する' : '外す'}
          </Btn>
        ) : (
          <Btn small disabled={needCore || (id === 'core' && locked)} onClick={() => command({ type: 'wmsSubscribe', module: id }).ok && say(`「${m.short}」を契約しました`)}>
            {id === 'core' ? `契約する（初期 ${yen(W.initialFee)}）` : needCore ? '先に土台を契約' : '追加する'}
          </Btn>
        )}
      </div>
    </div>
  )
}

// ───────────── 効果レポート ─────────────

function Report({ g }: { g: GameState }) {
  const months = g.months.filter((m) => m.wmsEffect && Object.keys(m.wmsEffect).length > 0).slice(-6)
  const cols = [...months.map((m) => ({ key: m.month, eff: m.wmsEffect!, leak: m.billingLeak ?? 0, fee: m.wmsFee ?? 0 })), { key: '今月（途中）', eff: g.wms.effect, leak: g.wms.billingLeak, fee: monthlyFee(g) }]
  const used = MODULE_IDS.filter((id) => cols.some((c) => c.eff[id]) || subscribed(g, id))
  const hours = (sec: number) => `${(sec / HOUR).toFixed(1)}時間`
  return (
    <div>
      <p className="mb-3 text-xs leading-relaxed text-slate-600">
        機能ごとに、<b>減らした作業時間</b>（× 人件費 {yen(W.laborYenPerHour)}/時）と<b>防いだミスの見込み</b>（× 1件 {yen(W.yenPerError)}）を円に直して、月額と比べます。
        「見込み」は、その機能がなかったら起きていた確率との差の合計です。元が取れていない機能は外すのも判断です（実際の WMS 選びと同じ）。
      </p>
      {used.length === 0 ? (
        <p className="text-sm text-slate-500">WMS を使い始めると、ここに毎月の効果が出ます。</p>
      ) : (
        <div className="max-h-[36vh] overflow-auto">
          <table className="num w-full text-sm">
            <thead className="sticky top-0 bg-white">
              <tr className="text-left text-xs text-slate-500">
                <th>機能（月額）</th>
                {cols.map((c) => (
                  <th key={c.key} className="text-right">{c.key}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {used.map((id) => (
                <tr key={id} className="border-t border-slate-100">
                  <td className="py-1.5">
                    {MOD[id].short} <span className="text-xs text-slate-400">{yen(MOD[id].monthly)}</span>
                  </td>
                  {cols.map((c) => {
                    const e = c.eff[id]
                    const y = effectYen(e, id)
                    return (
                      <td key={c.key} className={`text-right ${!e ? 'text-slate-300' : y >= MOD[id].monthly ? 'text-emerald-700' : 'text-amber-700'}`}>
                        {e ? (
                          <>
                            <div className="font-bold">{yen(y)}</div>
                            <div className="text-[10.5px] text-slate-500">
                              {e.sec > 0 && hours(e.sec)}
                              {id !== 'billing' && e.errors >= 0.05 && ` ミス${e.errors.toFixed(1)}件`}
                            </div>
                          </>
                        ) : (
                          '―'
                        )}
                      </td>
                    )
                  })}
                </tr>
              ))}
              <tr className="border-t-2 border-slate-300 font-bold">
                <td className="py-1.5">効果の合計 ／ 月額の合計</td>
                {cols.map((c) => {
                  const total = MODULE_IDS.reduce((a, id) => a + effectYen(c.eff[id], id), 0)
                  return (
                    <td key={c.key} className="text-right">
                      <span className={total >= c.fee ? 'text-emerald-700' : 'text-amber-700'}>{yen(total)}</span>
                      <div className="text-[10.5px] font-normal text-slate-500">月額 {yen(c.fee)}</div>
                    </td>
                  )
                })}
              </tr>
              <tr className="border-t border-slate-100 text-xs text-slate-500">
                <td className="py-1">請求漏れ（請求連携なし）</td>
                {cols.map((c) => (
                  <td key={c.key} className="text-right">{c.leak > 0 ? yen(c.leak) : '―'}</td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
      )}
      <Section title="読み方">
        <ul className="list-disc pl-5 text-xs leading-relaxed text-slate-600">
          <li>在庫管理（土台）：探す時間の差（端末あり）と、在庫表の書き忘れを防いだ見込み。</li>
          <li>バーコード系：端末を持っていない人の作業には効かないので、端末が少ないと効果も小さくなる。</li>
          <li>ピッキング最適化：注文ごとに往復した場合と比べて、まとめ取り＋順路で減った歩く時間。</li>
          <li>ABC配置：商品のある棚の平均より梱包台に近い棚から取れた分の往復（見込み）。</li>
          <li>循環棚卸：見つけて直したズレの数（あとで「棚にない！」と探し回るはずだった分）。</li>
        </ul>
      </Section>
    </div>
  )
}
