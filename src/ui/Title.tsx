/** タイトルと会社設立（資金を決める → 倉庫を選ぶ） */
import { useEffect, useRef, useState } from "react";
import { config } from "../sim/config";
import { deserialize } from "../sim/save";
import {
  companySaves,
  loadCompany,
  loadFrom,
  savedSlots,
  syncCloudList,
  useGame,
  type SlotInfo,
} from "../game/store";
import { currentLogin, login, logout } from "../game/cloud";
import { Btn, Term, man, yen } from "./common";

export function Title() {
  const newGame = useGame((s) => s.newGame);
  const loadGame = useGame((s) => s.loadGame);
  const say = useGame((s) => s.say);
  useGame((s) => s.version);
  const file = useRef<HTMLInputElement>(null);
  const me = currentLogin();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!me) return;
    syncCloudList().catch((e: Error) =>
      say(`クラウドの保存一覧が読めません：${e.message}`, false),
    );
  }, [me?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const slots = savedSlots(); // 新しい順。いちばん上が最後に保存したもの
  const older = me ? savedSlots({ local: true }) : []; // ログイン前にこの端末だけに保存した分（引っ越し用）
  const mine = me ? companySaves(me) : [];
  const open = async (sl: SlotInfo, local = false) => {
    setBusy(true);
    try {
      const g = await loadFrom(sl.key, { local });
      if (g) {
        loadGame(g);
        if (local && me)
          say(
            `読み込みました。「保存」を押すと ID ${me.id} のクラウドに入ります`,
          );
      } else say("保存が見つかりませんでした", false);
    } catch (e) {
      say((e as Error).message, false);
    }
    setBusy(false);
  };
  return (
    <div className="flex h-full items-center justify-center overflow-auto bg-gradient-to-b from-sky-100 via-emerald-50 to-amber-50 p-6">
      <div className="rise w-[560px] rounded-3xl bg-white/90 p-10 shadow-2xl ring-1 ring-slate-200">
        <div className="mb-1 text-sm font-bold tracking-widest text-sky-700">
          LOGISTICS COMPANY SIMULATOR
        </div>
        <h1 className="mb-3 text-4xl font-black text-slate-800">
          物流会社をつくろう
        </h1>
        <p className="mb-6 leading-relaxed text-slate-600">
          小さな倉庫ひとつから、物流会社を立ち上げます。お客さんの商品を預かって、入荷・保管・出荷をこなし、請求して入金を受ける。
          会社が大きくなると、なぜ人や仕組み（
          <Term k="WMS" />
          ）が必要になるのかが見えてきます。
        </p>
        <LoginBox />
        {me && (
          <div className="flex flex-col gap-3">
            <Btn onClick={newGame}>新しく会社をつくる</Btn>
            {slots.map((sl) => (
              <Btn
                key={sl.key}
                kind="ghost"
                disabled={busy}
                onClick={() => void open(sl)}
              >
                続きから：{sl.label}（{sl.summary}・{sl.savedAt}）
              </Btn>
            ))}
            {mine.length > 0 && (
              <details className="rounded-xl bg-slate-50 px-3 py-2 text-sm ring-1 ring-slate-200">
                <summary className="cursor-pointer text-slate-600">
                  このパソコンの控え（会社ごとに別々・{mine.length}件）
                </summary>
                <div className="mt-2 flex flex-col gap-2">
                  {mine.map((x) => (
                    <Btn
                      key={x.own + x.key}
                      small
                      kind="ghost"
                      disabled={busy}
                      onClick={async () => {
                        try {
                          const g = await loadCompany(x);
                          if (g) loadGame(g);
                          else say("保存が見つかりませんでした", false);
                        } catch (e) {
                          say((e as Error).message, false);
                        }
                      }}
                    >
                      {x.summary}・{x.label}（{x.savedAt}）
                    </Btn>
                  ))}
                </div>
              </details>
            )}
            {older.length > 0 && (
              <details className="rounded-xl bg-slate-50 px-3 py-2 text-sm ring-1 ring-slate-200">
                <summary className="cursor-pointer text-slate-600">
                  ログイン前にこのパソコンだけに保存したもの（{older.length}件）
                </summary>
                <div className="mt-2 flex flex-col gap-2">
                  {older.map((sl) => (
                    <Btn
                      key={sl.key}
                      small
                      kind="ghost"
                      disabled={busy}
                      onClick={() => void open(sl, true)}
                    >
                      {sl.label}（{sl.summary}・{sl.savedAt}）
                    </Btn>
                  ))}
                </div>
              </details>
            )}
            <Btn kind="ghost" onClick={() => file.current?.click()}>
              ファイルから読み込む
            </Btn>
            <input
              ref={file}
              type="file"
              accept="application/json"
              className="hidden"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                try {
                  loadGame(deserialize(await f.text()));
                } catch (err) {
                  say((err as Error).message, false);
                }
              }}
            />
          </div>
        )}
        <p className="mt-8 text-xs text-slate-400">
          学習用のシミュレーションです。金額や時間は仮の設定で、実際の相場を表すものではありません。会社名・お客さんはすべて架空です。
        </p>
      </div>
    </div>
  );
}

/** 見せる用の簡易ログイン。ID 1・2・3 ごとに保存が分かれ、別のパソコンからも続きができる */
function LoginBox() {
  const say = useGame((s) => s.say);
  const bump = useGame((s) => s.bump);
  const me = currentLogin();
  const [id, setId] = useState(1);
  const [pw, setPw] = useState("");
  const [busy, setBusy] = useState(false);
  if (me) {
    return (
      <div className="mb-5 flex items-center justify-between rounded-xl bg-emerald-50 px-4 py-2 text-sm ring-1 ring-emerald-200">
        <span>
          <b>ID {me.id}</b>{" "}
          でログイン中（保存はクラウドに入り、どのパソコンからでも続きができます）
        </span>
        <button
          className="text-xs text-slate-500 underline"
          onClick={() => {
            logout();
            bump();
          }}
        >
          ログアウト
        </button>
      </div>
    );
  }
  const submit = async () => {
    setBusy(true);
    try {
      if (await login(id, pw)) {
        say(`ID ${id} でログインしました`);
        setPw("");
      } else say("ID かパスワードが違います", false);
    } catch (e) {
      say((e as Error).message, false);
    }
    setBusy(false);
    bump();
  };
  return (
    <form
      className="mb-5 rounded-xl bg-sky-50 p-3 ring-1 ring-sky-200"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <div className="mb-2 text-xs font-bold text-slate-500">
        ログインして始めます（保存はクラウドに入り、どのパソコンからでも続きができます）
      </div>
      <div className="flex items-center gap-2">
        {[1, 2, 3].map((n) => (
          <button
            key={n}
            type="button"
            onClick={() => setId(n)}
            className={`h-9 w-12 rounded-lg text-sm font-bold ring-2 ${id === n ? "bg-sky-600 text-white ring-sky-600" : "bg-white text-slate-700 ring-slate-200"}`}
          >
            ID {n}
          </button>
        ))}
        <input
          type="password"
          placeholder="パスワード"
          aria-label="パスワード"
          value={pw}
          onChange={(e) => setPw(e.target.value)}
          className="h-9 w-28 rounded-lg border border-slate-300 px-2 text-sm"
        />
        <Btn small disabled={busy || !pw}>
          ログイン
        </Btn>
      </div>
    </form>
  );
}

export function Setup() {
  const command = useGame((s) => s.command);
  const quit = useGame((s) => s.quit);
  const st = config.start;
  const [name, setName] = useState("ひよこ物流株式会社");
  const [capital, setCapital] = useState<number>(st.capital.default);
  const [loan, setLoan] = useState<number>(st.loan.default);
  const [wh, setWh] = useState("small");
  const W = config.warehouses.find((w) => w.id === wh)!;
  const equip = 650_000;
  const total = capital + loan;
  const left =
    total - W.deposit - st.openingCost - equip - config.equipment.boxes.price;
  const monthlyRepay = Math.ceil(loan / st.loan.months);
  const firstInterest = Math.floor((loan * st.loan.annualRate) / 12);
  return (
    <div className="flex h-full items-center justify-center overflow-auto bg-gradient-to-b from-sky-100 via-emerald-50 to-amber-50 p-6">
      <div className="rise w-[920px] rounded-3xl bg-white/95 p-8 shadow-2xl ring-1 ring-slate-200">
        <h2 className="mb-1 text-2xl font-black text-slate-800">
          会社を設立する
        </h2>
        <p className="mb-6 text-sm text-slate-500">
          お金をどう用意するかと、どの倉庫を借りるかを決めます。あとからは変えられません。
        </p>
        <div className="grid grid-cols-2 gap-8">
          <div>
            <label className="mb-1 block text-xs font-bold text-slate-500">
              会社の名前
            </label>
            <input
              className="mb-5 w-full rounded-lg border border-slate-300 px-3 py-2"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={20}
            />

            <label className="mb-1 flex justify-between text-xs font-bold text-slate-500">
              <span>
                <Term k="資本金" />
                （あなたが出すお金・返さなくていい）
              </span>
              <span className="num text-slate-800">{man(capital)}</span>
            </label>
            <input
              type="range"
              className="mb-5 w-full"
              min={st.capital.min}
              max={st.capital.max}
              step={st.capital.step}
              value={capital}
              onChange={(e) => setCapital(Number(e.target.value))}
            />

            <label className="mb-1 flex justify-between text-xs font-bold text-slate-500">
              <span>
                銀行からの
                <Term k="借入金" />
                （年{st.loan.annualRate * 100}%・{st.loan.months}回で返す）
              </span>
              <span className="num text-slate-800">{man(loan)}</span>
            </label>
            <input
              type="range"
              className="mb-2 w-full"
              min={st.loan.min}
              max={st.loan.max}
              step={st.loan.step}
              value={loan}
              onChange={(e) => setLoan(Number(e.target.value))}
            />
            <p className="mb-5 text-xs text-slate-500">
              毎月の返済：元本 {yen(monthlyRepay)}＋利息 {yen(firstInterest)}
              （最初の月）。元本の返済は費用になりませんが、現金は減ります。
            </p>

            <div className="rounded-xl bg-slate-50 p-4 text-sm ring-1 ring-slate-200">
              <div className="mb-2 font-bold text-slate-700">
                お金の使いみち（見込み）
              </div>
              <Row k="集めたお金" v={yen(total)} />
              <Row
                k={
                  <>
                    倉庫の
                    <Term k="敷金" />
                  </>
                }
                v={`− ${yen(W.deposit)}`}
              />
              <Row k="開業費用" v={`− ${yen(st.openingCost)}`} />
              <Row
                k="最低限の設備（ラック2・梱包台・台車・事務所）"
                v={`− ${yen(equip)}`}
              />
              <Row
                k="梱包資材 100箱"
                v={`− ${yen(config.equipment.boxes.price)}`}
              />
              <div className="mt-2 border-t border-slate-200 pt-2">
                <Row
                  k={<b>営業を始める時の現金</b>}
                  v={
                    <b
                      className={
                        left < 600_000 ? "text-rose-600" : "text-emerald-700"
                      }
                    >
                      {yen(left)}
                    </b>
                  }
                />
              </div>
              <p className="mt-2 text-xs text-slate-500">
                毎月の固定費は約40万円。お客さんからの入金は、作業した月の翌月末です。最初の入金まで2か月近く、手元の現金でしのぐことになります。
              </p>
            </div>
          </div>
          <div>
            <div className="mb-2 text-xs font-bold text-slate-500">
              倉庫を選ぶ
            </div>
            <div className="flex flex-col gap-3">
              {config.warehouses.map((w) => (
                <button
                  key={w.id}
                  onClick={() => setWh(w.id)}
                  className={`rounded-2xl p-4 text-left ring-2 transition ${wh === w.id ? "bg-sky-50 ring-sky-500" : "bg-white ring-slate-200 hover:ring-slate-300"}`}
                >
                  <div className="flex items-baseline justify-between">
                    <span className="text-lg font-bold">{w.name}</span>
                    <span className="text-sm text-slate-500">約{w.area}㎡</span>
                  </div>
                  <div className="num mt-1 text-sm">
                    家賃 <b>{yen(w.rent)}</b>/月 ・ 敷金 {yen(w.deposit)}
                  </div>
                  <div className="mt-1 text-xs text-slate-500">{w.note}</div>
                </button>
              ))}
            </div>
            <p className="mt-4 text-xs leading-relaxed text-slate-500">
              迷ったら「小さな倉庫」がおすすめ。家賃は
              <Term k="固定費" />
              なので、お客さんがいない時も毎月かかります。狭くなったら、隣の区画を借り増しできます。
            </p>
          </div>
        </div>
        <div className="mt-8 flex justify-between">
          <Btn kind="ghost" onClick={quit}>
            戻る
          </Btn>
          <Btn
            kind="good"
            disabled={left < 0}
            onClick={() => {
              const r = command({
                type: "start",
                capital,
                loan,
                warehouseId: wh,
                companyName: name,
              });
              if (r.ok) useGame.getState().setSpeed(1);
            }}
          >
            この内容で設立する
          </Btn>
        </div>
      </div>
    </div>
  );
}

function Row({ k, v }: { k: React.ReactNode; v: React.ReactNode }) {
  return (
    <div className="flex justify-between py-0.5">
      <span className="text-slate-600">{k}</span>
      <span className="num">{v}</span>
    </div>
  );
}
