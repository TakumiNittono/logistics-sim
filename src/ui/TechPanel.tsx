/** 時代と技術ツリー（docs/08 §3・§9） */
import { ERAS, TECHS, eraOf, hasTech, yearsPlayed } from '../sim/tech'
import { useGame } from '../game/store'
import { Btn, yen } from './common'

export function TechPanel() {
  const g = useGame((s) => s.game)!
  const command = useGame((s) => s.command)
  const say = useGame((s) => s.say)
  const era = eraOf(g)
  return (
    <div className="space-y-4">
      <div className="flex gap-1 overflow-x-auto">
        {ERAS.map((e) => (
          <div key={e.n} className={`min-w-[132px] flex-1 rounded-xl p-2 text-xs ring-1 ${e.n === era ? 'bg-sky-600 text-white ring-sky-600' : e.n < era ? 'bg-sky-50 ring-sky-200' : 'bg-slate-50 text-slate-400 ring-slate-200'}`}>
            <div className="font-black">
              {e.n}. {e.name}
            </div>
            <div>{e.theme}</div>
            {e.n > era && <div className="mt-1 text-[10px]">{e.years > 0 ? `${e.years + 1}年目以降・` : ''}ランク {e.rank} 以上</div>}
          </div>
        ))}
      </div>
      <p className="text-xs text-slate-500">
        今は <b>{yearsPlayed(g) + 1}年目</b>・会社のランク {g.career.rank}。時代は「年数」と「会社の大きさ（ランク）」の両方がそろうと進みます。技術は、入れる条件・置き換える作業・新しく困ることを持っています。
      </p>
      <div className="grid grid-cols-2 gap-3">
        {TECHS.map((t) => {
          const lockedEra = era < t.era
          const owned = hasTech(g, t.id) && !t.oneShot
          const why = lockedEra ? null : t.needs(g)
          return (
            <div key={t.id} className={`rounded-2xl p-4 ring-1 ${owned ? 'bg-emerald-50 ring-emerald-200' : lockedEra ? 'bg-slate-50 opacity-60 ring-slate-200' : 'bg-white ring-slate-200'}`}>
              <div className="flex items-baseline justify-between">
                <b>
                  {t.icon} {t.name}
                </b>
                <span className="text-[11px] text-slate-500">時代 {t.era}「{ERAS[t.era - 1].name}」</span>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-slate-600">{t.desc}</p>
              <div className="mt-2 space-y-0.5 text-xs">
                <div>
                  <b className="text-emerald-700">置き換える：</b>
                  {t.replaces}
                </div>
                <div>
                  <b className="text-rose-600">新しく困る：</b>
                  {t.problem}
                </div>
                <div className="num text-slate-500">
                  {t.price > 0 ? `導入 ${yen(t.price)}` : '導入費なし'}
                  {t.monthly > 0 ? `・月 ${yen(t.monthly)}` : ''}
                </div>
              </div>
              <div className="mt-2 flex items-center gap-2">
                {owned ? (
                  <>
                    <span className="text-xs font-bold text-emerald-700">導入済み</span>
                    {t.id !== 'space' && (
                      <Btn small kind="ghost" onClick={() => command({ type: 'stopTech', id: t.id })}>
                        やめる
                      </Btn>
                    )}
                  </>
                ) : lockedEra ? (
                  <span className="text-xs text-slate-400">まだその時代ではありません</span>
                ) : (
                  <>
                    <Btn small disabled={!!why} onClick={() => command({ type: 'buyTech', id: t.id }).ok && !t.oneShot && say(`${t.name}を導入しました`)}>
                      {t.oneShot ? '作ってみる' : '導入する'}
                    </Btn>
                    {why && <span className="text-xs text-amber-700">{why}</span>}
                  </>
                )}
              </div>
            </div>
          )
        })}
      </div>
      <p className="text-xs text-slate-500">AI の需要予測・AI 配置・協働ロボット（AMR）・自動梱包機は「WMS・業務 → 機能」から契約します（AI 時代から）。</p>
    </div>
  )
}
