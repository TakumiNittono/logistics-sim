/** 下のメニューから開くパネル：営業・建設設備・人材・システム（財務は Finance.tsx） */
import { MAX_WIDTH, coldSpotsFor, hasCold, rowsOf } from '../sim/warehouse'
import { useRef, useState, type ReactNode } from 'react'
import { maxExpansions, maxStaff } from '../sim/career'
import { CARDS } from '../content/cards'
import { config, HOUR } from '../sim/config'
import { fmtDate, secOfDay } from '../sim/calendar'
import { capacityHours, committedHours, mondayLoad, quote, USABLE } from '../sim/customers'
import { cash } from '../sim/ledger'
import { kpiView, wmsCompare } from '../sim/reports'
import { deserialize } from '../sim/save'
import type { BoolSetting, Customer, GameState } from '../sim/types'
import { searchSeconds } from '../sim/work'
import { skuCountInWarehouse, totalSlots, usedSlots } from '../sim/warehouse'
import { Voices } from './Voices'
import { SLOTS, downloadSave, loadFrom, prefix, saveAsking, slotInfo, useGame, loginOfGame } from '../game/store'
import { Btn, Section, Stat, Term, pct, yen } from './common'
import { CompareTable } from './Hud'
import { FinancePanel } from './Finance'
import { WmsPanel } from './WmsPanel'
import { TechPanel } from './TechPanel'

export function Drawer() {
  const panel = useGame((s) => s.panel)
  const setPanel = useGame((s) => s.setPanel)
  useGame((s) => s.slow) // パネルは 1 秒に 1 回の更新で十分（最大限軽く）
  if (!panel) return null
  const title = { sales: '営業', build: '建設・設備', staff: '人材', finance: '財務', system: 'システム', wms: 'WMS・業務（物の流れと記録）', tech: '技術・時代（25 年の地図）' }[panel]
  return (
    <div className="glass pointer-events-auto absolute bottom-[92px] left-1/2 z-20 flex max-h-[58vh] w-[min(1100px,94vw)] -translate-x-1/2 flex-col rounded-2xl shadow-2xl ring-1 ring-slate-200">
      <div className="flex items-center justify-between border-b border-slate-200 px-5 py-2.5">
        <h2 className="text-base font-black">{title}</h2>
        <button className="rounded-lg px-2 text-slate-400 hover:bg-slate-100" onClick={() => setPanel(null)}>
          ✕
        </button>
      </div>
      <div className="overflow-auto px-5 py-4">
        {panel === 'sales' && <SalesPanel />}
        {panel === 'build' && <BuildPanel />}
        {panel === 'staff' && <StaffPanel />}
        {panel === 'finance' && <FinancePanel />}
        {panel === 'system' && <SystemPanel />}
        {panel === 'wms' && <WmsPanel />}
        {panel === 'tech' && <TechPanel />}
      </div>
    </div>
  )
}

// ───────────── 営業 ─────────────

function SalesPanel() {
  const g = useGame((s) => s.game)!
  const command = useGame((s) => s.command)
  const say = useGame((s) => s.say)
  const founder = g.staff.find((w) => w.kind === 'founder')!
  const prospects = g.customers.filter((c) => c.status === 'prospect')
  const active = g.customers.filter((c) => c.status === 'active')
  const cap = capacityHours(g)
  const used = committedHours(g)
  const mon = mondayLoad(g)
  const inHours = founder.state !== 'off' && secOfDay(g.time) < 17 * HOUR
  return (
    <div className="grid grid-cols-[1fr_340px] gap-6">
      <div>
        <Section title={`見込み客（${prospects.length}社）`}>
          {prospects.length === 0 && <p className="text-sm text-slate-500">まだ見込み客はいません。営業に出ると見つかることがあります。</p>}
          <div className="flex flex-col gap-3">
            {prospects.map((c) => (
              <QuoteCard key={c.id} c={c} onAccept={() => command({ type: 'acceptCustomer', customerId: c.id }).ok && say(`${c.name} と契約しました`)} onDecline={() => command({ type: 'declineCustomer', customerId: c.id })} />
            ))}
          </div>
        </Section>
        <Section title={`契約中のお客さん（${active.length}社）`}>
          {active.length === 0 ? (
            <p className="text-sm text-slate-500">まだいません。</p>
          ) : (
            <table className="num w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-slate-500">
                  <th>お客さん</th>
                  <th>満足度</th>
                  <th className="text-right">出荷</th>
                  <th className="text-right">遅れ</th>
                  <th className="text-right">誤出荷</th>
                  <th className="text-right">これまでの売上</th>
                  <th className="text-right">未入金</th>
                </tr>
              </thead>
              <tbody>
                {active.map((c) => {
                  const unpaid = g.invoices.filter((i) => i.customerId === c.id && i.paidT === null).reduce((a, i) => a + i.amount, 0)
                  return (
                    <tr key={c.id} className="border-t border-slate-100">
                      <td className="py-1.5">
                        <span className="mr-1.5 inline-block h-2.5 w-2.5 rounded-sm" style={{ background: c.color }} />
                        {c.name}
                      </td>
                      <td>
                        <Satisfaction v={c.satisfaction} />
                      </td>
                      <td className="text-right">{c.stats.shipped.toLocaleString()}</td>
                      <td className="text-right">{c.stats.late}</td>
                      <td className="text-right">{c.stats.misShip}</td>
                      <td className="text-right">{yen(c.stats.revenue)}</td>
                      <td className="text-right">{yen(unpaid)}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )}
        </Section>
      </div>
      <div>
        <div className="mb-4 rounded-2xl bg-sky-50 p-4 ring-1 ring-sky-200">
          <div className="mb-1 font-bold">営業に出る</div>
          <p className="mb-3 text-xs leading-relaxed text-slate-600">
            社長が {config.sales.durationHours} 時間、倉庫を離れます。その間、社長は倉庫の仕事ができません。お客さんの満足度（評判）が高いほど、見込み客が見つかりやすくなります。
          </p>
          <Btn
            disabled={founder.state === 'sales' || founder.pendingSales || !inHours}
            onClick={() => command({ type: 'goSales' }).ok && say('営業に出かけます')}
          >
            {founder.state === 'sales' ? '営業中…' : founder.pendingSales ? '作業が終わったら出ます' : '営業に出る'}
          </Btn>
          {!inHours && founder.state !== 'sales' && <p className="mt-2 text-xs text-slate-500">平日 9〜17 時に出られます</p>}
        </div>
        <Stat
          label="処理能力（月・残業なし）"
          value={`${used} / ${cap} 時間`}
          sub="契約中の仕事に必要な時間 / 今の人数で作業に使える時間"
          tone={used > cap ? 'bad' : used > cap * 0.85 ? 'warn' : 'good'}
        />
        <Stat
          label="月曜（集荷まで）"
          value={`${mon.need} / ${mon.have} 時間`}
          sub="土日の注文がまとめて来る、いちばん忙しい日。月の合計が足りていても、ここが足りないと遅れる"
          tone={mon.need > mon.have ? 'bad' : mon.need > mon.have * 0.85 ? 'warn' : 'good'}
        />
      </div>
    </div>
  )
}

function Satisfaction({ v }: { v: number }) {
  const c = v >= 70 ? 'bg-emerald-500' : v >= 40 ? 'bg-amber-500' : 'bg-rose-500'
  return (
    <div className="flex items-center gap-1.5">
      <div className="h-2 w-16 overflow-hidden rounded bg-slate-200">
        <div className={`h-full ${c}`} style={{ width: `${v}%` }} />
      </div>
      <span className="text-xs">{Math.round(v)}</span>
    </div>
  )
}

function QuoteCard({ c, onAccept, onDecline }: { c: Customer; onAccept: () => void; onDecline: () => void }) {
  const g = useGame((s) => s.game)!
  const q = quote(g, c)
  const afterHours = q.usedHours + q.hours
  const hoursTone = afterHours > q.capacityHours ? 'text-rose-600' : afterHours > q.capacityHours * 0.85 || q.monday.need > q.monday.have ? 'text-amber-600' : 'text-emerald-700'
  const slotTone = q.slots > q.freeSlots ? 'text-rose-600' : 'text-emerald-700'
  return (
    <div className="rounded-2xl bg-white p-4 ring-1 ring-slate-200">
      <div className="flex items-start justify-between">
        <div>
          <div className="text-lg font-black">{c.name}</div>
          <div className="text-xs text-slate-500">
            {c.industry}・<Term k="SKU">商品</Term> {c.skuIds.length}種類・月 {c.monthlyOrders.toLocaleString()}件の出荷・{c.payTerms.label}
          </div>
        </div>
        <div className="text-right">
          <div className="text-[11px] text-slate-500">見込みの月売上</div>
          <div className="num text-xl font-black text-sky-700">{yen(q.revenue)}</div>
        </div>
      </div>
      <p className="mt-2 text-sm text-slate-600">{c.description}</p>
      <div className="mt-3 grid grid-cols-2 gap-4 text-sm">
        <table className="num w-full">
          <tbody>
            {q.breakdown.map((b) => (
              <tr key={b.label}>
                <td className="text-slate-500">{b.label}</td>
                <td className="text-right">{yen(b.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="space-y-1">
          <div>
            必要な作業：<b className={hoursTone}>月 約{q.hours}時間</b>
            <div className="text-xs text-slate-500">
              契約すると {afterHours} / {q.capacityHours} 時間（今の人数で作業に使える時間）
            </div>
            <div className="text-[11px] text-slate-400">
              {q.basis === 'actual' ? `先月の実際の作業時間で補正（標準の ×${q.factor}）` : '標準の時間で計算（出荷が月 100 件を超えると、実際の作業時間で補正します）'}。作業に使える時間＝勤務時間 × {Math.round(USABLE * 100)}%（移動・準備・待ちを除く）
            </div>
            <div className={`text-[11px] ${q.monday.need > q.monday.have ? 'font-bold text-rose-600' : 'text-slate-500'}`}>
              月曜（土日の注文がまとめて来る日）：集荷までに {q.monday.need} 時間 / 使える {q.monday.have} 時間
              {q.monday.need > q.monday.have && `→ 月曜は約 ${Math.ceil((q.monday.need - q.monday.have) / (5 * USABLE))} 人分足りません（パート・派遣・AI 予測で月曜を厚く）`}
            </div>
            {q.peak && <div className="text-[11px] font-bold text-amber-700">近いうちに「{q.peak.name}」：注文が約 {q.peak.mult} 倍。その月は {Math.round(afterHours * q.peak.mult)} 時間ほど要ります</div>}
          </div>
          <div>
            必要な区画：<b className={slotTone}>約{q.slots}区画</b>
            <div className="text-xs text-slate-500">{c.cold ? '冷凍冷蔵庫の' : ''}空いている区画 {q.freeSlots}（ラック1台＝16区画）</div>
            {c.cold && (
              <div className="mt-1 rounded bg-sky-50 px-2 py-1 text-[11px] text-sky-900 ring-1 ring-sky-200">
                🧊 冷凍・冷蔵：{[...new Set(c.skuIds.map((id) => g.skus[id].temp).filter(Boolean))].map((z) => (z === 'frozen' ? `冷凍（${config.temp.frozen.label}）` : `冷蔵（${config.temp.chilled.label}）`)).join('・')}。
                荷下ろしから {config.temp.frozen.outMin}分（冷蔵 {config.temp.chilled.outMin}分）以内に庫内へ。{hasCold(g) ? '' : <b className="text-rose-600">冷凍冷蔵庫を建てないと契約できません</b>}
              </div>
            )}
          </div>
          <div className="text-xs text-slate-500">見積の期限：{fmtDate(c.expiresT)}</div>
        </div>
      </div>
      <div className="mt-3 flex justify-end gap-2">
        <Btn kind="ghost" small onClick={onDecline}>
          断る
        </Btn>
        <Btn kind="good" small onClick={onAccept}>
          契約する
        </Btn>
      </div>
    </div>
  )
}

// ───────────── 建設・設備 ─────────────

/** 冷凍冷蔵庫の今の空き */
function coldNow(g: GameState): string {
  if (!hasCold(g)) return ''
  const z = (zone: 'chilled' | 'frozen') => {
    const all = Object.values(g.slots).filter((x) => x.zone === zone)
    return `${zone === 'chilled' ? '冷蔵' : '冷凍'} ${all.filter((x) => x.actual > 0).length}/${all.length}区画`
  }
  return `今：${z('chilled')}・${z('frozen')}使用中。`
}

function BuildPanel() {
  const g = useGame((s) => s.game)!
  const command = useGame((s) => s.command)
  const setPlacing = useGame((s) => s.setPlacing)
  const say = useGame((s) => s.say)
  const E = config.equipment
  const c = cash(g)
  const freeRack = g.layout.rackSpots.filter((x) => !x.used).length
  const freeTable = g.layout.tableSpots.filter((x) => !x.used).length
  const search = searchSeconds(g, g.company.wms === 'active' ? 'wms' : g.company.labelsDone ? 'labels' : 'analog')
  const firstSetup = g.racks.length === 0
  return (
    <div>
      {firstSetup && (
        <div className="mb-4 flex items-center justify-between rounded-2xl bg-emerald-50 p-4 ring-1 ring-emerald-200">
          <div className="text-sm">
            <b>最初の設備をまとめてそろえる</b>：ラック2台・梱包台1台・台車セット・事務所・梱包資材100箱（合計 {yen(2 * E.rack.price + E.table.price + E.cart.price + E.office.price + E.boxes.price)}）
          </div>
          <Btn kind="good" onClick={() => command({ type: 'placeRecommended' }).ok && say('最初の設備をそろえました')}>
            おすすめどおり置く
          </Btn>
        </div>
      )}
      <div className="mb-4 grid grid-cols-4 gap-3">
        <Stat label="保管区画" value={`${usedSlots(g)} / ${totalSlots(g)}`} sub={`ラック ${g.racks.length}台（あと${freeRack}台置ける）`} tone={totalSlots(g) - usedSlots(g) < 10 ? 'warn' : undefined} />
        <Stat label="梱包台" value={`${g.tables.length}台`} sub={`あと${freeTable}台置ける`} />
        <Stat label="倉庫の商品の種類" value={`${skuCountInWarehouse(g)} SKU`} sub={`1回探すのに 約${search}秒`} tone={search > 60 ? 'bad' : search > 30 ? 'warn' : undefined} />
        <Stat label="現金" value={yen(c)} />
      </div>
      <div className="grid grid-cols-3 gap-3">
        <Item title={E.rack.name} price={E.rack.price} desc="16区画（4段×4列）。1区画に1商品。置く場所をクリックして配置。" note={<><Term k="固定資産" />：15年で<Term k="減価償却" /></>}>
          <Btn small disabled={freeRack === 0} onClick={() => setPlacing('rack')}>
            置く場所を選ぶ
          </Btn>
        </Item>
        <Item title={E.table.name} price={E.table.price} desc="1台に1人が梱包できる。人が増えたら台も増やす。" note="5年で減価償却">
          <Btn small disabled={freeTable === 0} onClick={() => setPlacing('table')}>
            置く場所を選ぶ
          </Btn>
        </Item>
        <Item title={E.cart.name} price={E.cart.price} desc={`台車 ${E.cart.carts}台。棚入れで一度に運べる箱が 2 → 6 箱に。今 ${g.company.carts}台。`} note="5年で減価償却">
          <Btn small onClick={() => command({ type: 'buyCart' }).ok && say('台車を買いました')}>
            買う
          </Btn>
        </Item>
        {!g.company.office && (
          <Item title={E.office.name} price={E.office.price} desc="事務の机とPC。請求書を出したり、人を雇ったりするのに必要。" note="4年で減価償却">
            <Btn small onClick={() => command({ type: 'buyOffice' }).ok && say('事務所を整えました')}>
              買う
            </Btn>
          </Item>
        )}
        <Item title={E.boxes.name} price={E.boxes.price} desc={`発送1件で1箱。今 ${g.company.boxes}箱。`} note={<>消耗品なので買った時に費用</>}>
          <div className="flex items-center gap-2">
            <Btn small onClick={() => command({ type: 'buyBoxes', packs: 1 }).ok && say('梱包資材を買いました')}>
              100箱
            </Btn>
            <Btn small kind="ghost" onClick={() => command({ type: 'buyBoxes', packs: 5 }).ok && say('梱包資材を買いました')}>
              500箱
            </Btn>
            <label className="flex items-center gap-1 text-xs">
              <input type="checkbox" checked={g.settings.autoReorderBoxes} onChange={(e) => command({ type: 'setting', key: 'autoReorderBoxes', value: e.target.checked })} />
              切れたら自動で買う
            </label>
          </div>
        </Item>
        <Item
          title="隣の区画を借り増し"
          price={config.expansion.deposit}
          desc={`ラック 8台分・梱包台 2台分の場所が増える（横幅は ${MAX_WIDTH}m まで）。家賃が月 +${yen(config.expansion.rent)}。借り増しは奥と合わせて、あと ${Math.max(0, maxExpansions(g) - g.company.expansions)} 回。`}
          note={<>お金は<Term k="敷金" />（資産）</>}
        >
          <Btn small disabled={g.company.expansions >= maxExpansions(g) || g.layout.width + config.expansion.width > MAX_WIDTH} onClick={() => command({ type: 'expand' }).ok && say('隣の区画を借りました')}>
            借りる
          </Btn>
        </Item>
        <Item
          title={`奥に増築（ラックの ${rowsOf(g.layout) + 1} 列目）`}
          price={config.expansion.deposit}
          desc={`横ではなく奥に広げる。ラックをもう 1 列（${Math.floor((g.layout.width - 8) / 2)}台分）と梱包台 2台分。列の間に横の通路ができる。奥は出荷場から遠いので、歩く時間が増える。家賃が月 +${yen(config.expansion.rent)}（借り増し 1 回分）。今は ${rowsOf(g.layout)} 列。`}
          note={<>よく出る物は手前・あまり出ない物は奥（<Term k="ロケーション" />の考え方）</>}
        >
          <Btn small disabled={g.company.expansions >= maxExpansions(g)} onClick={() => command({ type: 'expandBack' }).ok && say('奥に増築しました。ラックで奥の場所に置けます')}>
            増築する
          </Btn>
        </Item>
        <Item
          title={E.cold.name}
          price={E.cold.price}
          desc={`空いているラック置き場 ${E.cold.spots} か所（横に並んだ所）に、断熱パネルの部屋を建てる。冷蔵（${config.temp.chilled.label}）${E.cold.chilled}台・冷凍（${config.temp.frozen.label}）${E.cold.spots - E.cold.chilled}台、中のラックこみ。冷凍・冷蔵の荷主（冷凍食品・乳製品・洋菓子）が来るようになる。電気代・保守で月 ${yen(E.cold.monthly)}。${coldNow(g)}`}
          note={<><Term k="コールドチェーン" />・<Term k="品温" />・<Term k="FEFO" /></>}
          highlight={g.career.part2 && !hasCold(g)}
        >
          <Btn small disabled={!g.career.part2 || !coldSpotsFor(g, E.cold.spots)} onClick={() => setPlacing('cold')}>
            {!g.career.part2 ? '第2部から' : coldSpotsFor(g, E.cold.spots) ? '置く場所を選ぶ' : `空き ${E.cold.spots} か所が並んでいない`}
          </Btn>
        </Item>
        <Item title={E.labels.name} price={E.labels.price} desc="全部の棚に「A-3-2」のような番号を貼る。どこに何があるか記録でき、探す時間が大きく減る。貼る作業に時間がかかる。" note={<><Term k="ロケーション" />管理</>}>
          {g.company.labelsDone ? (
            <span className="text-sm font-bold text-emerald-700">導入済み</span>
          ) : g.company.labels ? (
            <span className="text-sm text-slate-500">貼っている途中…</span>
          ) : (
            <Btn small onClick={() => command({ type: 'buyLabels' }).ok && say('棚番号ラベルを買いました')}>
              導入する
            </Btn>
          )}
        </Item>
        <Item title="棚卸をする" price={0} desc="全部の棚の数を数えて、帳簿と比べる。手が空いた人が順番に数える（1区画40秒）。足りない分は弁償。" note={<><Term k="棚卸" /></>}>
          <Btn small kind="ghost" disabled={!!g.stocktake?.active || g.company.wms === 'installing' || g.company.wms === 'stocktake'} onClick={() => command({ type: 'stocktake' }).ok && say('棚卸を始めます')}>
            {g.stocktake?.active ? '棚卸中…' : '始める'}
          </Btn>
        </Item>
        <Item title="WMS（倉庫管理システム）" price={0} desc="機能ごとに月額で契約します。下のメニュー「WMS・業務」で、業務の流れと記録・機能・効果を見られます。" note={<><Term k="WMS" />・<Term k="バーコード" /></>} highlight={g.progress.stage >= 4 && g.company.wms === 'none'}>
          <Btn small onClick={() => useGame.getState().setPanel('wms')}>
            WMS・業務を開く
          </Btn>
        </Item>
      </div>
      <p className="mt-3 text-xs text-slate-500">配置の時：Shift を押しながらクリックすると続けて置けます。Esc で終わり。</p>
    </div>
  )
}

function Item({ title, price, desc, note, children, highlight }: { title: string; price: number; desc: string; note?: ReactNode; children: ReactNode; highlight?: boolean }) {
  return (
    <div className={`flex flex-col rounded-2xl bg-white p-3.5 ring-1 ${highlight ? 'ring-2 ring-amber-400' : 'ring-slate-200'}`}>
      <div className="flex items-baseline justify-between">
        <b>{title}</b>
        {price > 0 && <span className="num text-sm font-bold text-slate-700">{yen(price)}</span>}
      </div>
      <p className="mt-1 flex-1 text-xs leading-relaxed text-slate-600">{desc}</p>
      {note && <div className="mt-1 text-[11px] text-slate-500">{note}</div>}
      <div className="mt-2">{children}</div>
    </div>
  )
}

// ───────────── 人材 ─────────────

const STATE: Record<string, string> = { off: 'お休み', idle: '待機中', busy: '作業中', lunch: '昼休み', sales: '営業中', away: '移動中' }

function StaffPanel() {
  const g = useGame((s) => s.game)!
  const command = useGame((s) => s.command)
  const say = useGame((s) => s.say)
  const S = config.staff
  const staff = g.staff.filter((w) => w.firedT === null)
  return (
    <>
    <Voices />
    <div className="grid grid-cols-[1fr_320px] gap-6">
      <Section title={`働いている人（${staff.length}人）`}>
        <table className="num w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-slate-500">
              <th>名前</th>
              <th>種類</th>
              <th>今</th>
              <th>能力</th>
              <th className="text-right">今月の勤務</th>
              <th className="text-right">残業</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {staff.map((w) => (
              <tr key={w.id} className="border-t border-slate-100">
                <td className="py-1.5">
                  <span className="mr-1.5 inline-block h-2.5 w-2.5 rounded-full" style={{ background: w.color }} />
                  {w.name}
                </td>
                <td>{w.tempUntilT !== undefined ? `派遣（${fmtDate(w.tempUntilT)}まで）` : { founder: '社長', fulltime: '正社員', parttime: 'パート' }[w.kind]}</td>
                <td className="max-w-[280px] truncate text-xs text-slate-600" title={w.doing}>
                  {g.time < w.activeFromT ? `${fmtDate(w.activeFromT)}から` : w.state === 'busy' ? w.doing : STATE[w.state]}
                </td>
                <td>{(w.skill * 100).toFixed(0)}%</td>
                <td className="text-right">{w.hoursThisMonth.toFixed(0)}時間</td>
                <td className="text-right">{w.overtimeThisMonth.toFixed(1)}時間</td>
                <td className="text-right">
                  {w.kind !== 'founder' && (
                    <Btn small kind="ghost" onClick={() => command({ type: 'fire', workerId: w.id })}>
                      退職
                    </Btn>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <label className="mt-3 flex items-center gap-2 text-sm">
          <input type="checkbox" checked={g.settings.overtime} onChange={(e) => command({ type: 'setting', key: 'overtime', value: e.target.checked })} />
          仕事が残っていたら残業する（20時まで。正社員は1.25倍の残業代）
        </label>
      </Section>
      <div className="flex flex-col gap-3">
        <div className="rounded-2xl bg-white p-4 ring-1 ring-slate-200">
          <div className="flex justify-between">
            <b>正社員を雇う</b>
            <span className="num text-sm">採用費 {yen(S.fulltime.hireCost)}</span>
          </div>
          <p className="my-2 text-xs leading-relaxed text-slate-600">
            9〜18時。月 {yen(S.fulltime.salary)}＋会社負担の社会保険 {yen(S.fulltime.socialInsurance)}。仕事がなくても毎月かかる<Term k="固定費" />。
          </p>
          <Btn small onClick={() => command({ type: 'hire', kind: 'fulltime' }).ok && say('正社員を採用しました')}>
            採用する
          </Btn>
        </div>
        <div className="rounded-2xl bg-white p-4 ring-1 ring-slate-200">
          <div className="flex justify-between">
            <b>パートを雇う</b>
            <span className="num text-sm">採用費 {yen(S.parttime.hireCost)}</span>
          </div>
          <p className="my-2 text-xs leading-relaxed text-slate-600">
            10〜15時。時給 {yen(S.parttime.hourly)}（＋会社負担 {S.parttime.burden * 100}%）。働いた時間だけかかる<Term k="変動費" />。昼の出荷の山に強い。
          </p>
          <Btn small onClick={() => command({ type: 'hire', kind: 'parttime' }).ok && say('パートを採用しました')}>
            採用する
          </Btn>
        </div>
        {g.career.part2 && (
          <div className="rounded-2xl bg-white p-4 ring-1 ring-amber-200">
            <div className="flex justify-between">
              <b>派遣を頼む（繁忙期の助っ人）</b>
              <span className="num text-sm">手数料 {yen(config.part2.temp.fee)}</span>
            </div>
            <p className="my-2 text-xs leading-relaxed text-slate-600">
              明日から、決めた日数だけ来ます（パートと同じ 10〜15 時）。時給 {yen(config.part2.temp.hourly)} と高いが、期間が終われば自動で来なくなる。年末商戦など、山の時だけ人を増やしたい時に。
            </p>
            <div className="flex gap-2">
              {[10, 20, 30].map((d) => (
                <Btn key={d} small kind="ghost" onClick={() => command({ type: 'hireTemp', days: d }).ok && say(`派遣を ${d}日間 頼みました`)}>
                  {d}日
                </Btn>
              ))}
            </div>
          </div>
        )}
        <p className="text-xs text-slate-500">雇ってから {S.hireLeadDays} 営業日後に来ます。最初は慣れていないので作業が少し遅く、経験で速くなります。会社のランクが上がると、雇える人数が増えます（今 {maxStaff(g)}人まで）。</p>
      </div>
    </div>
    </>
  )
}

// ───────────── システム ─────────────

function SystemPanel() {
  const g = useGame((s) => s.game)!
  const command = useGame((s) => s.command)
  const say = useGame((s) => s.say)
  const quit = useGame((s) => s.quit)
  const loadGame = useGame((s) => s.loadGame)
  const [tab, setTab] = useState<'kpi' | 'save' | 'notes' | 'settings'>('kpi')
  const file = useRef<HTMLInputElement>(null)
  const months = g.months.slice(-6)
  const cmp = wmsCompare(g)
  const setting = (key: BoolSetting, label: string) => (
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" checked={key === 'pauseOnOffice' ? g.settings[key] !== false : !!g.settings[key]} onChange={(e) => command({ type: 'setting', key, value: e.target.checked })} />
      {label}
    </label>
  )
  return (
    <div>
      <div className="mb-4 flex gap-1">
        {(
          [
            ['kpi', '数字（KPI）・WMS 前後'],
            ['notes', '学びノート'],
            ['save', '保存・読み込み'],
            ['settings', '設定'],
          ] as const
        ).map(([id, label]) => (
          <button key={id} onClick={() => setTab(id)} className={`rounded-lg px-3 py-1.5 text-sm font-bold ${tab === id ? 'bg-slate-800 text-white' : 'text-slate-600 hover:bg-slate-100'}`}>
            {label}
          </button>
        ))}
      </div>
      {tab === 'kpi' && (
        <div className="grid grid-cols-2 gap-6">
          <Section title="月ごとの倉庫の数字">
            {months.length === 0 ? (
              <p className="text-sm text-slate-500">月末を迎えると表示されます。</p>
            ) : (
              <table className="num w-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-slate-500">
                    <th>月</th>
                    <th className="text-right">出荷</th>
                    <th className="text-right">1件の作業</th>
                    <th className="text-right">探す割合</th>
                    <th className="text-right">誤出荷</th>
                    <th className="text-right">締めどおり</th>
                    <th className="text-right">残業</th>
                  </tr>
                </thead>
                <tbody>
                  {months.map((m) => {
                    const k = kpiView(m.kpi)
                    return (
                      <tr key={m.month} className="border-t border-slate-100">
                        <td className="py-1">
                          {m.month}
                          {m.wms ? ' 🟢WMS' : m.labels ? ' 🏷️' : ''}
                        </td>
                        <td className="text-right">{k.ordersShipped}</td>
                        <td className="text-right">{k.perOrderMin.toFixed(1)}分</td>
                        <td className="text-right">{pct(k.searchShare)}</td>
                        <td className="text-right">{m.kpi.misShip}件</td>
                        <td className="text-right">{pct(k.onTimeRate)}</td>
                        <td className="text-right">{k.overtimeHours.toFixed(0)}h</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            )}
          </Section>
          <Section title="WMS 導入の前と後">
            <CompareTable cmp={cmp} />
          </Section>
        </div>
      )}
      {tab === 'notes' && (
        <div className="grid grid-cols-2 gap-3">
          {g.progress.cardsSeen.length === 0 && <p className="text-sm text-slate-500">まだありません。</p>}
          {g.progress.cardsSeen.map((id) => (
            <div key={id} className="rounded-xl bg-white p-3 ring-1 ring-slate-200">
              <b className="text-sm">{CARDS[id]?.title ?? id}</b>
              <p className="mt-1 text-xs leading-relaxed text-slate-600">{CARDS[id]?.body}</p>
            </div>
          ))}
        </div>
      )}
      {tab === 'save' && (
        <div className="flex flex-col gap-2">
          <p className="text-xs text-slate-500">{loginOfGame() ? `ID ${loginOfGame()!.id}：クラウドに保存します。どのパソコンからでも、ID と パスワードで続きができます（自動保存は 2 分に 1 回クラウドへ。このパソコンにも予備を残します）` : 'ログインしていません：このパソコンだけに保存します（タイトル画面でログインできます）'}</p>
          {[...SLOTS.filter((x) => x.key.startsWith('slot')), ...SLOTS.filter((x) => !x.key.startsWith('slot'))].map((x) => slotInfo(x.key, x.label, prefix(loginOfGame()))).map((sl) => (
            <div key={sl.key} className="flex items-center justify-between rounded-xl bg-white px-4 py-2 ring-1 ring-slate-200">
              <div>
                <b className="text-sm">{sl.label}</b>
                <span className="ml-3 text-xs text-slate-500">{sl.savedAt ? `${sl.summary}・${sl.savedAt}` : '空き'}</span>
              </div>
              <div className="flex gap-2">
                {sl.key === 'auto' && loginOfGame() && (
                  <Btn
                    small
                    kind="ghost"
                    onClick={async () => {
                      try {
                        if (await saveAsking('auto', 'クラウドの自動保存', g)) say('この会社を、クラウドに自動保存します')
                      } catch (e) {
                        say((e as Error).message, false)
                      }
                      useGame.getState().bump()
                    }}
                  >
                    この会社を自動保存にする
                  </Btn>
                )}
                {!sl.key.startsWith('auto') && (
                  <Btn
                    small
                    onClick={async () => {
                      try {
                        if (await saveAsking(sl.key, sl.label, g)) say(`${sl.label}に保存しました`)
                      } catch (e) {
                        say((e as Error).message, false)
                      }
                      useGame.getState().bump()
                    }}
                  >
                    ここに保存
                  </Btn>
                )}
                <Btn
                  small
                  kind="ghost"
                  disabled={!sl.savedAt}
                  onClick={async () => {
                    try {
                      const x = await loadFrom(sl.key, { login: loginOfGame() })
                      if (x) {
                        loadGame(x)
                        say(`${sl.label}を読み込みました（一時停止中）`)
                      }
                    } catch (e) {
                      say((e as Error).message, false)
                    }
                  }}
                >
                  読み込む
                </Btn>
              </div>
            </div>
          ))}
          <div className="mt-2 flex gap-2">
            <Btn kind="ghost" onClick={() => downloadSave(g)}>
              ファイルに書き出す
            </Btn>
            <Btn kind="ghost" onClick={() => file.current?.click()}>
              ファイルから読み込む
            </Btn>
            <input
              ref={file}
              type="file"
              accept="application/json"
              className="hidden"
              onChange={async (e) => {
                const f = e.target.files?.[0]
                if (!f) return
                try {
                  loadGame(deserialize(await f.text()))
                  say('読み込みました（一時停止中）')
                } catch (err) {
                  say((err as Error).message, false)
                }
              }}
            />
            <div className="ml-auto">
              <Btn kind="danger" onClick={quit}>
                タイトルへ戻る
              </Btn>
            </div>
          </div>
        </div>
      )}
      {tab === 'settings' && (
        <div className="flex flex-col gap-2">
          {setting('autoSkip', '作業がない時間（夜・休日・手待ち）は自動で早送りする')}
          {setting('pauseOnCard', '学習カードが出たら時間を止める')}
          {setting('pauseOnOffice', '事務所の仕事（WMS の要対応）が来たら時間を止める')}
          {setting('officeAuto', '事務所の仕事を事務員に任せる（自分では選ばない）')}
          {setting('overtime', '仕事が残っていたら残業する')}
          {setting('autoReorderBoxes', '梱包資材が切れたら自動で買う')}
          <p className="mt-2 text-xs text-slate-500">キーボード：スペースで一時停止／再開、1〜4で速度。マウス：ドラッグで移動、右ドラッグで回転、ホイールで拡大縮小。</p>
        </div>
      )}
    </div>
  )
}
