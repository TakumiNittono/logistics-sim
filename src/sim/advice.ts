/**
 * 右上の「次のアドバイス」。今の状態を見て、やると良いことを理由つきで出す。
 * 学習の目的（業務を回して WMS を理解する）に沿って、困りごと → 解く手段 の順に並べる。
 * 画面が 1 秒に何度も呼ぶので、仕訳を全部なめるような重い計算はしない（月の記録と KPI だけ）。
 */
import { config, HOUR } from './config'
import { secOfDay, isBusinessDay, dayIndex, toDate } from './calendar'
import { accuracy } from './ai'
import { rankName, rankRevenue } from './career'
import { capacityHours, committedHours, mondayLoad, quote, shiftHours, USABLE } from './customers'
import { coldMonthly } from './finance'
import { grade } from './funding'
import type { GameState, WmsModuleId } from './types'
import { totalSlots, usedSlots } from './warehouse'
import { effectYen, has, MOD, MODULE_IDS, subscribed, unlocked, W } from './wms'

export type Advice = {
  id: string
  /** 'bad' はすぐ、'warn' は近いうちに、'tip' は余裕があれば */
  tone: 'bad' | 'warn' | 'tip' | 'good'
  title: string
  body: string
  /** 押すと開くパネル */
  panel?: 'sales' | 'build' | 'staff' | 'finance' | 'system' | 'wms'
}

const yen = (n: number) => `${Math.round(n).toLocaleString('ja-JP')}円`

/** 1 か月に出ていくお金の見込み（固定費＋人件費＋WMS＋返済） */
export function monthlyOutflow(s: GameState): number {
  const c = config
  const wh = c.warehouses.find((w) => w.id === s.company.warehouseId)
  const rent = (wh?.rent ?? 0) + s.company.expansions * c.expansion.rent
  const m = c.monthlyCosts
  let staff = c.staff.founder.pay + c.staff.founder.socialInsurance
  for (const w of s.staff) {
    if (w.firedT !== null || w.kind === 'founder') continue
    staff += w.kind === 'fulltime' ? c.staff.fulltime.salary + c.staff.fulltime.socialInsurance : 5 * 21 * c.staff.parttime.hourly * (1 + c.staff.parttime.burden)
  }
  const wms = MODULE_IDS.reduce((a, id) => a + (subscribed(s, id) ? MOD[id].monthly : 0), 0)
  const loans = s.loans.reduce((a, l) => a + (l.balance > 0 ? Math.min(l.balance, l.monthlyPrincipal) + (l.balance * l.annualRate) / 12 : 0), 0)
  return rent + m.utilities + coldMonthly(s) + m.system + m.insurance + staff + wms + loans
}

export function advise(s: GameState, cashNow: number): Advice[] {
  const out: Advice[] = []
  const add = (a: Advice) => out.push(a)
  const last = s.months[s.months.length - 1]
  const k = s.kpi
  const active = s.customers.filter((c) => c.status === 'active')
  const prospects = s.customers.filter((c) => c.status === 'prospect')
  const founder = s.staff.find((w) => w.kind === 'founder')
  const working = s.staff.filter((w) => w.firedT === null)
  const day = dayIndex(s.time)
  const sec = secOfDay(s.time)
  const core = s.company.wms === 'active'

  // ── お金（いちばん先に）
  if (s.phase === 'shortage') add({ id: 'shortage', tone: 'bad', title: '資金ショート：お金を用意する', body: '使える資金調達の手段を選びましょう。安い順に：社長のお金 → 銀行 → 保証付き融資 → ファクタリング → ビジネスローン。', panel: 'finance' })
  const out1 = monthlyOutflow(s)
  const inflow = s.invoices.filter((i) => i.paidT === null && !i.factored && i.dueT - s.time < 31 * 86400).reduce((a, i) => a + i.amount, 0)
  if (s.phase === 'running' && s.racks.length > 0 && cashNow + inflow < out1)
    add({ id: 'cashSoon', tone: 'bad', title: '1か月以内に現金が足りなくなりそう', body: `毎月出ていくお金は約 ${yen(out1)}、手元の現金と1か月以内の入金を合わせても ${yen(cashNow + inflow)}。ショートする前に、財務 → 資金調達で用意しておくと信用が下がりません。`, panel: 'finance' })

  // ── 創業
  if (s.racks.length === 0) add({ id: 'setup', tone: 'warn', title: '最初の設備をそろえる', body: '建設・設備 →「おすすめどおり置く」で、ラック・梱包台・台車・事務所を一度にそろえられます。', panel: 'build' })
  else if (active.length === 0 && prospects.length === 0)
    add({ id: 'sales0', tone: 'warn', title: '営業に出てお客さんを見つける', body: `平日の 9〜17 時に社長が営業に出られます（半日）。${isBusinessDay(day) && sec >= 9 * HOUR && sec < 13 * HOUR && founder?.state !== 'sales' ? '今なら出られます。' : '次の平日の朝に出ましょう。'}`, panel: 'sales' })

  // ── 見積と処理能力
  for (const c of prospects.slice(0, 1)) {
    const q = quote(s, c)
    const over = q.usedHours + q.hours > q.capacityHours
    const mon = q.monday.need > q.monday.have
    add({
      id: `quote:${c.id}`, tone: over || mon ? 'warn' : 'tip', title: `${c.name} の見積が届いています`,
      body: over
        ? `月の売上 約${yen(q.revenue)}。ただし必要な作業 約${q.hours}時間で、今の人手（${q.capacityHours}時間）を超えます。契約するなら先に人を増やしましょう。`
        : mon
          ? `月の売上 約${yen(q.revenue)}。月の合計では間に合いますが、月曜（土日の注文がまとめて来る日）は集荷までに ${q.monday.need} 時間要るのに ${q.monday.have} 時間しかありません。契約するなら月曜に人を足しましょう。`
          : `月の売上 約${yen(q.revenue)}、作業 約${q.hours}時間・区画 約${q.slots}。月曜の山（${q.monday.need}/${q.monday.have} 時間）も含めて余裕があるので、契約を考えましょう。`,
      panel: 'sales',
    })
  }
  const cap = capacityHours(s)
  const used = committedHours(s)
  const mon = mondayLoad(s)
  if (active.length > 0 && used <= cap * 1.05 && mon.need > mon.have * 1.05)
    add({ id: 'monday', tone: 'warn', title: '月曜に人が足りない', body: `月の合計は足りていますが、月曜は土日の注文がまとめて来るので、集荷（17 時）までに 約${mon.need}時間 要るのに ${mon.have}時間 しかありません。月曜に遅れが出ます。パートを足す・繁忙期は派遣・AI 予測（忙しい日は勤務を延ばす）で月曜を厚くしましょう。`, panel: 'staff' })
  if (active.length > 0 && used > cap * 1.05)
    add({ id: 'capacity', tone: 'warn', title: '人手が足りていない', body: `お客さんの作業は月 約${Math.round(used)}時間（先月の実績で補正）、今の人手で作業に使えるのは ${Math.round(cap)}時間。遅れはお客さんの満足度を下げます。人材 → パートなら 1人 月 約${yen(5 * 21 * config.staff.parttime.hourly * 1.15)}。`, panel: 'staff' })
  // 人が多すぎる：見積の時間ではなく、先月「実際に作業していた時間」と払った勤務時間で比べる（遅れが出ている時は出さない）
  const hiredN = working.filter((w) => w.kind !== 'founder' && !w.robot).length
  if (last && hiredN >= 2 && last.kpi.late / Math.max(1, last.kpi.ordersShipped) < 0.02 && k.late / Math.max(1, k.ordersShipped) < 0.02) {
    const ptH = shiftHours('parttime')
    const paid = working.filter((w) => !w.robot).reduce((a, w) => a + shiftHours(w.kind) * 21, 0)
    const worked = (Object.values(last.kpi.workSec).reduce((a, b) => a + b, 0) + (last.kpi.waitSec ?? 0)) / 3600
    if (paid > 0 && worked < paid * 0.45) {
      const ptMonth = ptH * 21 * config.staff.parttime.hourly * (1 + config.staff.parttime.burden)
      // 月曜の山に要る人は減らせない：月の余りと、月曜の余り（パート 1 人＝集荷まで 5 時間）の少ない方
      const monSpare = Math.floor((mon.have - mon.need) / (ptH * USABLE))
      const extra = Math.min(Math.floor((paid - worked / 0.75) / (ptH * 21)), monSpare)
      if (extra >= 1)
        add({ id: 'overstaff', tone: 'warn', title: '人が多すぎる（もうけを削っている）', body: `先月、払った勤務時間 約${Math.round(paid)}時間のうち、作業していたのは 約${Math.round(worked)}時間（${Math.round((worked / paid) * 100)}%）。いちばん忙しい月曜（集荷までに ${mon.need}/${mon.have} 時間）を見ても、パート換算で約 ${extra} 人分が余っています（1 人 月 約${yen(ptMonth)}）。営業で荷主を増やすか、パートから減らしましょう。`, panel: 'staff' })
    }
  }
  const stale = s.orders.filter((o) => o.status === 'waiting' && s.time - o.receivedT > 3 * 86400).length
  if (stale > 0)
    add({ id: 'staleOrders', tone: 'bad', title: `3 日以上出せていない注文が ${stale} 件`, body: '7 日たつとキャンセルされ、荷主の満足度が下がります。WMS 画面の「受注」で、止まっている理由（欠品・棚入れ待ち・人手）を確かめましょう。', panel: 'staff' })
  if (k.overtimeHours > 20 && used <= cap * 1.05)
    add({ id: 'overtime', tone: 'tip', title: '残業が多い', body: `今月の残業 ${Math.round(k.overtimeHours)}時間。正社員の残業代は 1.25 倍。忙しい時間だけのパートの方が安くつくことがあります。`, panel: 'staff' })
  if (k.late > 0 && k.late / Math.max(1, k.ordersShipped) > 0.05)
    add({ id: 'late', tone: 'warn', title: '出荷が遅れている', body: `今月 ${k.late}件が締めに間に合っていません。人手・梱包台の数・WMS の順路最適化を見直しましょう。`, panel: 'staff' })
  const busyTables = s.tables.length
  const workers = working.filter((w) => w.kind !== 'founder').length + 1
  if (s.tables.length > 0 && workers > busyTables + 1 && s.layout.tableSpots.some((x) => !x.used))
    add({ id: 'tables', tone: 'tip', title: '梱包台が足りないかも', body: `働く人 ${workers}人に対して梱包台 ${busyTables}台。梱包台が空くのを待つ時間はムダになります。`, panel: 'build' })

  // ── 棚と資材
  const tot = totalSlots(s)
  if (tot > 0 && usedSlots(s) / tot > 0.85)
    add({ id: 'slots', tone: 'warn', title: '保管区画がいっぱいに近い', body: `${usedSlots(s)} / ${tot} 区画を使用中。いっぱいになると棚入れできず、入荷が入荷場に溜まります。ラックを足すか、隣の区画を借りましょう。`, panel: 'build' })
  if (s.company.boxes < 30 && !s.settings.autoReorderBoxes && s.racks.length > 0)
    add({ id: 'boxes', tone: 'warn', title: '段ボールが少ない', body: `残り ${s.company.boxes}箱。切れると出荷できません。`, panel: 'build' })

  // ── アナログの限界 → 棚番号 → WMS
  const ws = (last?.kpi ?? k).workSec
  const total = Object.values(ws).reduce((a, b) => a + b, 0)
  const share = (x: number) => (total > 0 ? x / total : 0)
  if (!s.company.labels && share(ws.search) > 0.12)
    add({ id: 'labels', tone: 'tip', title: '「探す」時間が長い → 棚番号', body: `作業時間の ${(share(ws.search) * 100).toFixed(0)}% が商品を探す時間。棚番号ラベル（2万円）で、どこに何があるかを記録できます。`, panel: 'build' })
  if (!subscribed(s, 'core') && s.progress.stage >= 3) {
    const incidents = (last?.kpi.misShip ?? 0) + (last?.kpi.shortageFound ?? 0) + (last?.kpi.stocktakeDiff ?? 0)
    add({ id: 'wmsCore', tone: s.progress.stage >= 4 ? 'warn' : 'tip', title: 'WMS の土台を検討する', body: `先月のミス（誤出荷・帳簿にあるのに棚にない・棚卸の差）は ${incidents}件。紙の在庫表では、記録の漏れは防ぎきれません。まず「在庫・ロケーション管理」（月 ${yen(MOD.core.monthly)}＋初期 ${yen(W.initialFee)}）から。`, panel: 'wms' })
  }
  if (s.company.wms === 'installing' && !s.wms.masterDone)
    add({ id: 'master', tone: 'tip', title: 'WMS のマスタ登録中', body: '事務所で商品マスタと棚マスタを登録しています。終わってベンダーの設定もそろうと、導入の棚卸が始まります。', panel: 'wms' })

  // ── WMS の機能：困りごとから選ぶ
  if (core) {
    const suggest = (id: WmsModuleId, why: string) => {
      if (subscribed(s, id)) return
      add({ id: `mod:${id}`, tone: 'tip', title: `WMS に「${MOD[id].short}」を足す？`, body: `${why}（月 ${yen(MOD[id].monthly)}）`, panel: 'wms' })
    }
    const lk = last?.kpi
    if (lk && lk.misShip > 0) suggest('shipScan', `先月の誤出荷 ${lk.misShip}件。1件ごとに再発送と満足度の低下。出荷検品で最後に止められます`)
    if (lk && lk.caughtAtCheck + lk.misShip > 2) suggest('pickScan', `先月の取り間違い ${lk.caughtAtCheck + lk.misShip}件。取る時に照合すれば、その場で気づけます`)
    if (share(ws.inspect) > 0.15) suggest('inboundScan', `作業時間の ${(share(ws.inspect) * 100).toFixed(0)}% が入荷検品。バーコードなら 1個 30秒 → 6秒`)
    if (share(ws.walk) > 0.3) suggest('pickRoute', `作業時間の ${(share(ws.walk) * 100).toFixed(0)}% が歩く時間。順路とまとめ取りで減らせます`)
    if (share(ws.walk) > 0.3) suggest('slotting', '売れ筋を梱包台の近くに置けば、歩く距離が減ります')
    if (lk && lk.shortageFound + lk.stocktakeDiff > 0) suggest('cycleCount', `先月、帳簿と棚のズレが ${lk.shortageFound + lk.stocktakeDiff}件。毎日少しずつ数えて直せます`)
    if (last?.billingLeak && last.billingLeak > MOD.billing.monthly) suggest('billing', `先月の請求漏れ（あとで分かった分）は ${yen(last.billingLeak)}。月額より大きい`)
    if (lk && lk.ordersShipped > 400) suggest('shipLabel', `先月の出荷 ${lk.ordersShipped}件 × 送り状の手書き 30秒 ＝ 約${Math.round((lk.ordersShipped * 30) / 3600)}時間`)
    const scanMods = MODULE_IDS.filter((id) => subscribed(s, id) && MOD[id].scan)
    if (scanMods.length > 0 && s.company.handhelds < workers)
      add({ id: 'handhelds', tone: 'tip', title: 'ハンディ端末が足りない', body: `バーコードの機能は端末を持つ人にしか効きません。働く人 ${workers}人に対して端末 ${s.company.handhelds}台。全部使用中の時は、あぶれた人が紙のリストで作業します。`, panel: 'wms' })
    // 元が取れていない機能
    if (last?.wmsEffect) {
      for (const id of MODULE_IDS) {
        if (id === 'core' || !has(s, id)) continue
        const since = s.wms.modules[id] ?? 0
        if (s.time - since < 45 * 86400) continue
        const y = effectYen(last.wmsEffect[id], id)
        if (y < MOD[id].monthly * 0.6)
          add({ id: `roi:${id}`, tone: 'tip', title: `「${MOD[id].short}」は元が取れていない？`, body: `先月の効果 約${yen(y)} に対して月額 ${yen(MOD[id].monthly)}。今の倉庫の規模では要らないかもしれません。外すのも判断です。`, panel: 'wms' })
      }
    }
  }

  // ── 第2部：新しい困りごと（docs/07）
  if (s.career?.part2) {
    const P = config.part2
    const lk = last?.kpi
    const offer = (id: WmsModuleId, tone: Advice['tone'], title: string, body: string) => {
      if (subscribed(s, id) || !unlocked(s, id) || !core) return
      add({ id: `p2:${id}`, tone, title, body: `${body}（「${MOD[id].short}」月 ${yen(MOD[id].monthly)}）`, panel: 'wms' })
    }
    const retWait = s.staging.filter((l) => l.ret && l.state === 'unchecked').reduce((a, l) => a + l.actual, 0)
    if (retWait > 30) add({ id: 'retWait', tone: 'warn', title: `返品が ${retWait}個 たまっている`, body: '返品の検品は 1 個 90 秒（紙）。たまると荷主から問い合わせが来て満足度が下がります。人を増やすか、返品管理で速くしましょう。', panel: 'wms' })
    if (lk && ((lk.returns ?? 0) > 30 || (lk.returnsLost ?? 0) > 0)) offer('returns', 'tip', '返品が増えてきた → 返品管理', `先月の返品 ${lk.returns ?? 0}個・在庫に戻したのを書き忘れ ${lk.returnsLost ?? 0}回。書き忘れた物は「棚にあるのに帳簿にない」在庫になります`)
    if (lk && ((lk.expiryComplaints ?? 0) > 0 || (lk.expired ?? 0) > 0 || (lk.b2bRejected ?? 0) > 0))
      offer('lot', 'warn', '賞味期限のトラブル → 期限管理', `先月 期限の苦情 ${lk.expiryComplaints ?? 0}・廃棄 ${lk.expired ?? 0}個・店舗の受け取り拒否 ${lk.b2bRejected ?? 0}。同じ棚に新しい物と古い物を混ぜると、古い物が奥に残ります`)
    if (lk && (lk.b2bOrders ?? 0) > 15) offer('b2b', 'tip', '法人の注文 → 納品書を自動に', `先月 ${lk.b2bOrders}件 × 納品書 10 分 ＝ 約${Math.round(((lk.b2bOrders ?? 0) * P.b2b.paperSec) / 3600)}時間`)
    const g = toDate(s.time)
    const next = P.peaks.find((p) => p.m === (g.m % 12) + 1)
    const now = P.peaks.find((p) => p.m === g.m)
    if (next && g.d >= 10) add({ id: 'peakNext', tone: 'warn', title: `来月は「${next.name}」（注文 約${next.mult}倍）`, body: `今の人手で回る量の目安を超えそうなら、派遣（1日 約${yen(P.temp.hourly * 8)}・人材パネル）やパートを今のうちに。${has(s, 'aiForecast') ? 'AI 予測が荷主へ多めの入荷を提案しています。' : '荷主の補充は少し増えるだけなので、欠品に注意。'}`, panel: 'staff' })
    else if (now && k.late > 5) add({ id: 'peakNow', tone: 'warn', title: `「${now.name}」で遅れが出ている`, body: `今月 ${k.late}件が遅れ。派遣は明日から来られます。`, panel: 'staff' })
    if (s.career.aiEra) {
      const acc = accuracy(s)
      const aiOn = MODULE_IDS.some((id) => MOD[id].ai && subscribed(s, id))
      if (acc < config.ai.accuracyFull && (aiOn || !subscribed(s, 'cycleCount')))
        add({ id: 'aiAcc', tone: aiOn ? 'warn' : 'tip', title: `AI の前に在庫精度を上げる（今 ${(acc * 100).toFixed(1)}%）`, body: `AI は帳簿を見て判断します。${(config.ai.accuracyFull * 100).toFixed(1)}% 未満だと効き目が落ち、90% 以下では逆効果。循環棚卸・端末・返品管理で、帳簿と棚を一致させましょう。`, panel: 'wms' })
      else if (!aiOn) add({ id: 'aiStart', tone: 'tip', title: 'AI 時代：データは十分正確', body: `在庫精度 ${(acc * 100).toFixed(1)}%。出荷の多い倉庫なら AI 予測・AI 配置・ロボットの元が取れるか、効果レポートで確かめながら試せます。`, panel: 'wms' })
    }
    const nextRev = rankRevenue(s.career.rank + 1)
    if (last?.revenue && out.length < 4) add({ id: 'rank', tone: 'good', title: `次のランク「${rankName(s.career.rank + 1)}」まで`, body: `ひと月の売上 ${yen(nextRev)}（先月 ${yen(last.revenue)}）。営業で荷主を増やすか、今の荷主の満足度を 80 以上にして出荷を増やしてもらいましょう。`, panel: 'sales' })
  }

  // ── お客さん・信用
  const unhappy = active.filter((c) => c.satisfaction < 45)
  if (unhappy.length > 0)
    add({ id: 'unhappy', tone: 'warn', title: `${unhappy[0].name} の満足度が低い（${Math.round(unhappy[0].satisfaction)}）`, body: '30 を下回ったまま契約の更新を迎えると解約されます。遅れと誤出荷を減らしましょう。', panel: 'sales' })
  const g = grade(s.funding.credit)
  if (g === 'D' || g === 'E')
    add({ id: 'credit', tone: 'warn', title: `銀行からの信用が ${g}`, body: '黒字の月を重ねると信用は戻ります。今は高い利息の借入に頼らないように、固定費を見直しましょう。', panel: 'finance' })

  // ── 余裕がある時
  if (out.length === 0) {
    if (active.length > 0 && cap > used * 1.3 && prospects.length === 0)
      add({ id: 'growth', tone: 'good', title: '人手に余裕がある → 営業', body: `人手 ${Math.round(cap)}時間に対して仕事は ${Math.round(used)}時間。営業に出てお客さんを増やしましょう。`, panel: 'sales' })
    else add({ id: 'ok', tone: 'good', title: '順調です', body: '速度を ×5 や ×10 にして進めてみましょう。困りごとが出てきたら、ここでお知らせします。' })
  }
  const rank = { bad: 0, warn: 1, tip: 2, good: 3 }
  return out.sort((a, b) => rank[a.tone] - rank[b.tone])
}
