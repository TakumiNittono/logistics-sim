/** 右側の詳細パネル（クリックした物の中身） */
import { DEVICE, deviceOf } from '../sim/trace'
import { orderById } from '../sim/warehouse'
import { useState } from 'react'
import { config } from '../sim/config'
import { fmtTime } from '../sim/calendar'
import { CARRIERS, asnNo, carrierOf, fmtTracking, locCode, orderNo, trackingNo } from '../sim/codes'
import { pickupSec } from '../sim/flow'
import { useGame } from '../game/store'
import { Term, yen } from './common'
import { Handy } from './wms/Handy'
import { SlotCard } from './wms/WmsScreen'

export function Detail() {
  const sel = useGame((s) => s.selection)
  const g = useGame((s) => s.game)!
  useGame((s) => s.version)
  const select = useGame((s) => s.select)
  const xray = useGame((s) => s.xray)
  const openScreen = useGame((s) => s.openScreen)
  const [slotId, setSlotId] = useState<string | null>(null)
  if (!sel) return null
  let title = ''
  let body: React.ReactNode = null
  if (sel.kind === 'rack') {
    const r = g.racks.find((x) => x.id === sel.id)
    if (!r) return null
    const slots = r.slotIds.map((id) => g.slots[id])
    const used = slots.filter((s) => s.actual > 0).length
    const known = g.company.labelsDone || g.company.wms === 'active'
    title = `ラック ${r.code}`
    body = (
      <>
        <div className="mb-2 text-sm text-slate-600">
          {config.equipment.rack.slots}区画中 <b>{used}</b> 区画に商品
        </div>
        <div className="grid grid-cols-4 gap-1">
          {[3, 2, 1, 0].flatMap((level) =>
            [0, 1, 2, 3].map((bay) => {
              const sl = slots.find((s) => s.level === level && s.bay === bay)!
              const sku = sl.skuId ? g.skus[sl.skuId] : null
              const diff = sl.book !== sl.actual || (sl.actual > 0 && sl.bookSkuId !== sl.skuId)
              return (
                <button key={sl.id} onClick={() => setSlotId(sl.id === slotId ? null : sl.id)} className={`rounded-md p-1 text-left text-[10px] leading-tight ring-1 ${sl.id === slotId ? 'ring-2 ring-sky-500' : ''} ${sku ? 'bg-white ring-slate-200' : 'bg-slate-50 ring-slate-100'}`} title={locCode(g, sl)}>
                  <div className="font-mono font-bold text-slate-400">{locCode(g, sl)}</div>
                  {sku ? (
                    <>
                      <div className="truncate font-bold" style={{ color: sku.color }}>
                        {sku.name}
                      </div>
                      <div className="num">
                        実際 {sl.actual}
                        {diff && <span className="text-rose-600">／帳簿 {sl.book}</span>}
                      </div>
                    </>
                  ) : sl.book > 0 ? (
                    <div className="text-rose-600">空なのに帳簿 {sl.book}</div>
                  ) : (
                    <div className="text-slate-300">空き</div>
                  )}
                </button>
              )
            }),
          )}
        </div>
        <p className="mt-2 text-[11px] leading-relaxed text-slate-500">
          上が上の段。{known ? '棚番号があるので、どこに何があるか記録されています。' : '棚番号がないので、作業する人は「たしかこの辺」と探しています。'}
          赤い字は <Term k="帳簿在庫">帳簿</Term>と実際がずれている区画（プレイヤーだけに見えています）。区画をクリックすると、棚番と商品のバーコードが見られます。
        </p>
        {slotId && r.slotIds.includes(slotId) && (
          <div className="mt-3">
            <SlotCard g={g} sl={g.slots[slotId]} xray={xray} />
            <button className="mt-2 w-full rounded-lg bg-[#1f3a5f] py-1.5 text-xs font-bold text-white" onClick={() => openScreen('stock', slotId)}>
              🖥️ WMS の在庫照会で開く
            </button>
          </div>
        )}
      </>
    )
  } else if (sel.kind === 'worker') {
    const w = g.staff.find((x) => x.id === sel.id)
    if (!w) return null
    const task = g.tasks.find((t) => t.id === w.taskId)
    title = w.name
    const last = [...(g.txlog ?? [])].reverse().find((t) => t.who === w.name)
    body = (
      <div className="space-y-1.5 text-sm">
        <Handy s={g} w={w} last={last} />
        <button className="w-full rounded-lg bg-[#1f3a5f] py-1.5 text-xs font-bold text-white" onClick={() => openScreen('work', w.id)}>
          🖥️ WMS の作業進捗で開く
        </button>
        <Row k="種類" v={{ founder: '社長', fulltime: '正社員', parttime: 'パート' }[w.kind]} />
        <Row k="今していること" v={w.doing} />
        <Row k="作業の進み" v={task ? `${w.stepIndex + 1} / ${w.steps.length} 手順（${fmtTime(w.stepEndT)} まで）` : '−'} />
        <Row k="能力" v={`${(w.skill * 100).toFixed(0)}%（経験で上がる）`} />
        <Row k="ハンディ端末" v={DEVICE[deviceOf(g, w)].label} />
        <Row k="今月の勤務" v={`${w.hoursThisMonth.toFixed(1)}時間（残業 ${w.overtimeThisMonth.toFixed(1)}）`} />
        <Row k="1か月の人件費" v={w.kind === 'founder' ? `${yen(config.staff.founder.pay + config.staff.founder.socialInsurance)}（役員報酬＋社保）` : w.kind === 'fulltime' ? yen(config.staff.fulltime.salary + config.staff.fulltime.socialInsurance) : '時給×働いた時間'} />
      </div>
    )
  } else if (sel.kind === 'table') {
    const t = g.tables.find((x) => x.id === sel.id)
    if (!t) return null
    const w = g.staff.find((x) => x.id === t.busyBy)
    title = '梱包台'
    body = <div className="text-sm">{w ? `${w.name} が使っています（${w.doing}）` : '空いています'}</div>
  } else if (sel.kind === 'truck') {
    const t = g.trucks.find((x) => x.id === sel.id)
    if (!t) return null
    if (t.kind === 'carrier') {
      const cr = CARRIERS.find((c) => c.id === t.carrier) ?? CARRIERS[1]
      const mine = g.parcels.map((p) => orderById(g, p.orderId)).filter((o): o is NonNullable<typeof o> => !!o && carrierOf(o).id === cr.id)
      title = `${cr.name} の集荷（${t.size ?? '2t'}）`
      body = (
        <div className="space-y-1.5 text-sm">
          <p>
            毎日 {fmtTime(Math.floor(g.time / 86400) * 86400 + pickupSec(g, Math.floor(g.time / 86400)))} に集荷。運送会社ごとに車が来て、自分の会社の送り状が貼られた荷物だけを積みます。
            {cr.id === 'hayate' ? '法人（店舗・卸）向けの重い出荷はハヤテ運輸。' : '個人向けの小さい荷物はこぐま便とハヤテで分けています。'}
          </p>
          <Row k="この車が積む荷物" v={`${mine.length} 個`} />
          <Row k="車の大きさ" v={`${t.size}（荷物の量で決まる。多い日は大きい車）`} />
          {mine.slice(0, 5).map((o) => (
            <div key={o.id} className="font-mono text-xs text-slate-600">
              {orderNo(o.id)} → 追跡 {fmtTracking(trackingNo(o))}
            </div>
          ))}
          <p className="text-xs text-slate-500">集荷の時刻を過ぎて梱包が終わった荷物は、翌日の便になります（当日出荷率が下がる）。</p>
        </div>
      )
    } else {
      const ib = g.inbounds.find((x) => x.id === t.inboundId)
      const c = g.customers.find((x) => x.id === ib?.customerId)
      title = '入荷トラック'
      body = (
        <div className="text-sm">
          {t.size} トラック。{c?.name} の商品 {ib?.lines.reduce((a, l) => a + l.cases, 0)} 箱（{ib?.lines.length} 種類）。{ib?.initial ? '最初の入荷です。' : '補充の入荷です。'}
          {ib && <div className="mt-1 font-mono text-xs text-slate-500">入荷予定（ASN）：{asnNo(ib.id)}・荷下ろしは 1 箱 約 8 秒</div>}
        </div>
      )
    }
  } else if (sel.kind === 'office') {
    const unchecked = g.staging.filter((l) => l.state === 'unchecked').length
    const waiting = g.orders.filter((o) => o.status === 'waiting').length
    const back = g.orders.filter((o) => o.status === 'backorder').length
    title = '事務所'
    body = (
      <div className="space-y-1.5 text-sm">
        <Row k="検品待ちの箱の山" v={`${unchecked}`} />
        <Row k="出荷待ちの注文" v={`${waiting}件`} />
        <Row k="欠品で止まっている注文" v={`${back}件`} />
        <Row k="出荷場の荷物" v={`${g.parcels.length}個`} />
        <Row k="棚番号" v={g.company.labelsDone ? 'あり' : g.company.labels ? '貼っている途中' : 'なし'} />
        <Row k="WMS" v={{ none: 'なし', installing: '設定中', stocktake: '導入の棚卸中', active: '稼働中' }[g.company.wms]} />
        {g.company.wms === 'active' && (
          <>
            <Row k="棚の決め方" v={g.settings.putawayPlan === 'office' ? '事務所が指示する' : 'WMS が自動で決める'} />
            <p className="pt-1 text-xs leading-relaxed text-slate-600">
              事務員は、荷主から届いた入荷予定（ASN）を見て、どの棚に入れるかを決め（入庫指示）、作業員のハンディに送ります。冷凍・冷蔵の商品は、冷凍冷蔵庫の棚だけ。
            </p>
            <button className="mt-1 w-full rounded-lg bg-[#1f3a5f] py-1.5 text-sm font-bold text-white" onClick={() => useGame.getState().openScreen('putplan')}>
              🧭 入庫指示の画面を開く（事務員の PC）
            </button>
          </>
        )}
      </div>
    )
  }
  return (
    <div className="glass pointer-events-auto absolute right-3 top-[84px] z-10 max-h-[calc(100vh-200px)] w-80 overflow-auto rounded-2xl p-4 shadow-lg ring-1 ring-slate-200">
      <div className="mb-2 flex items-center justify-between">
        <b className="text-base">{title}</b>
        <button className="rounded px-1.5 text-slate-400 hover:bg-slate-100" onClick={() => select(null)}>
          ✕
        </button>
      </div>
      {body}
    </div>
  )
}

function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-3">
      <span className="shrink-0 text-slate-500">{k}</span>
      <span className="text-right">{v}</span>
    </div>
  )
}
