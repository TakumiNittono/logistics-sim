/** 右側の詳細パネル（クリックした物の中身） */
import { config } from '../sim/config'
import { fmtTime } from '../sim/calendar'
import { useGame } from '../game/store'
import { Term, yen } from './common'

export function Detail() {
  const sel = useGame((s) => s.selection)
  const g = useGame((s) => s.game)!
  useGame((s) => s.version)
  const select = useGame((s) => s.select)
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
                <div key={sl.id} className={`rounded-md p-1 text-[10px] leading-tight ring-1 ${sku ? 'bg-white ring-slate-200' : 'bg-slate-50 ring-slate-100'}`} title={sl.id}>
                  <div className="font-bold text-slate-400">{sl.id}</div>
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
                </div>
              )
            }),
          )}
        </div>
        <p className="mt-2 text-[11px] leading-relaxed text-slate-500">
          上が上の段。{known ? '棚番号があるので、どこに何があるか記録されています。' : '棚番号がないので、作業する人は「たしかこの辺」と探しています。'}
          赤い字は <Term k="帳簿在庫">帳簿</Term>と実際がずれている区画（プレイヤーだけに見えています）。
        </p>
      </>
    )
  } else if (sel.kind === 'worker') {
    const w = g.staff.find((x) => x.id === sel.id)
    if (!w) return null
    const task = g.tasks.find((t) => t.id === w.taskId)
    title = w.name
    body = (
      <div className="space-y-1.5 text-sm">
        <Row k="種類" v={{ founder: '社長', fulltime: '正社員', parttime: 'パート' }[w.kind]} />
        <Row k="今していること" v={w.doing} />
        <Row k="作業の進み" v={task ? `${w.stepIndex + 1} / ${w.steps.length} 手順（${fmtTime(w.stepEndT)} まで）` : '−'} />
        <Row k="能力" v={`${(w.skill * 100).toFixed(0)}%（経験で上がる）`} />
        <Row k="ハンディ端末" v={w.scanner ? '持っている' : 'なし'} />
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
      title = '配送会社の集荷'
      body = <div className="text-sm">毎日 17 時に、出荷場の荷物（今 {g.parcels.length} 個）を集めに来ます。配送は外の配送会社に頼んでいます。</div>
    } else {
      const ib = g.inbounds.find((x) => x.id === t.inboundId)
      const c = g.customers.find((x) => x.id === ib?.customerId)
      title = '入荷トラック'
      body = (
        <div className="text-sm">
          {c?.name} の商品 {ib?.lines.reduce((a, l) => a + l.cases, 0)} 箱（{ib?.lines.length} 種類）。{ib?.initial ? '最初の入荷です。' : '補充の入荷です。'}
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
