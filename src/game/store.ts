/** 画面とシミュレーションの橋渡し。状態そのものは game に入れ、画面には版番号で変化だけ知らせる */
import { create } from 'zustand'
import { dispatch as simDispatch, createGame, type Result } from '../sim/engine'
import type { Command, GameState } from '../sim/types'
import { deserialize, serialize } from '../sim/save'
import { cloudList, cloudLoad, cloudSave, currentLogin } from './cloud'

export type Panel = 'sales' | 'build' | 'staff' | 'finance' | 'system' | 'wms' | 'tech' | null
export type Selection = { kind: 'rack' | 'worker' | 'truck' | 'table' | 'office' | 'dock' | 'outbound' | 'customer'; id: string } | null
export type Placing = 'rack' | 'table' | null

/** WMS の画面（docs/08 §7）。tab と、開いている物の id */
export type ScreenTab = 'home' | 'inbound' | 'stock' | 'outbound' | 'work' | 'log' | 'links' | 'trace' | 'time' | 'locs' | 'picklist' | 'shipping' | 'items' | 'clients' | 'users' | 'tasks'
export type Screen = { tab: ScreenTab; ref?: string } | null

/**
 * いま画面を見ている人（右上のログイン切り替え）。セーブには入れない（見る人を変えても、倉庫は同じ）。
 * owner＝社長（全部見える）・office＝事務所の出荷担当・leader＝現場リーダー・worker＝作業員（ハンディだけ）
 * client＝荷主（自分の会社の分だけ）・carrier＝運送会社（集荷と出荷データだけ）
 */
export type Viewer =
  | { kind: 'owner' }
  | { kind: 'office' }
  | { kind: 'leader' }
  | { kind: 'worker'; id: string }
  | { kind: 'client'; id: string }
  | { kind: 'carrier' }

type Store = {
  screen: Screen
  viewer: Viewer
  setViewer: (v: Viewer) => void
  /** WMS 画面の「荷主」切り替え（null＝全荷主） */
  wmsClient: string | null
  setWmsClient: (id: string | null) => void
  /** 止めて見ている時に、光らせる記録（コマ送りで出た記録） */
  focusTx: number | null
  setFocusTx: (id: number | null) => void
  /** 裏側を見る（WMS が知らない本当のこと・書き換わった表を見せる） */
  xray: boolean
  openScreen: (tab: ScreenTab, ref?: string) => void
  closeScreen: () => void
  setXray: (v: boolean) => void
  game: GameState | null
  version: number
  /** 開いているパネル用のゆっくりした版番号（1 秒に 1 回＋操作のたび）。表や一覧の作り直しを減らす */
  slow: number
  speed: number
  panel: Panel
  selection: Selection
  placing: Placing
  toast: { text: string; ok: boolean; id: number } | null
  newGame: () => void
  loadGame: (s: GameState) => void
  quit: () => void
  command: (cmd: Command) => Result
  setSpeed: (n: number) => void
  setPanel: (p: Panel) => void
  select: (s: Selection) => void
  setPlacing: (p: Placing) => void
  bump: () => void
  say: (text: string, ok?: boolean) => void
}

export const useGame = create<Store>((set, get) => ({
  screen: null,
  viewer: { kind: 'owner' },
  setViewer: (v) =>
    set({
      viewer: v,
      wmsClient: v.kind === 'client' ? v.id : null,
      screen: v.kind === 'office' || v.kind === 'leader' ? { tab: 'home' } : null,
      panel: null,
      selection: null,
    }),
  wmsClient: null,
  setWmsClient: (id) => set({ wmsClient: id }),
  focusTx: null,
  setFocusTx: (id) => set({ focusTx: id }),
  xray: false,
  openScreen: (tab, ref) => set({ screen: { tab, ref } }),
  closeScreen: () => set({ screen: null }),
  setXray: (v) => set({ xray: v }),
  game: null,
  version: 0,
  slow: 0,
  speed: 1,
  panel: null,
  selection: null,
  placing: null,
  toast: null,
  newGame: () => set({ game: createGame((Date.now() % 2_147_483_647) | 0), viewer: { kind: 'owner' }, focusTx: null, speed: 1, panel: null, selection: null, placing: null }),
  loadGame: (s) => set({ game: s, screen: null, viewer: { kind: 'owner' }, focusTx: null, speed: 0, panel: null, selection: null, placing: null, version: get().version + 1 }),
  quit: () => set({ game: null, viewer: { kind: 'owner' }, screen: null, panel: null, selection: null, placing: null }),
  command: (cmd) => {
    const g = get().game
    if (!g) return { ok: false, msg: 'ゲームが始まっていません' }
    const r = simDispatch(g, cmd)
    if (!r.ok && r.msg) get().say(r.msg, false)
    set({ version: get().version + 1, slow: get().slow + 1 })
    return r
  },
  setSpeed: (n) => set({ speed: n }),
  setPanel: (p) => set({ panel: get().panel === p ? null : p, placing: null }),
  select: (s) => set({ selection: s }),
  setPlacing: (p) => set({ placing: p, panel: p ? null : get().panel }),
  bump: () => {
    const v = get().version + 1
    set(v % 5 === 0 ? { version: v, slow: get().slow + 1 } : { version: v })
  },
  say: (text, ok = true) => set({ toast: { text, ok, id: Date.now() } }),
}))

// ───────────── 保存 ─────────────

const KEY = 'logistics-sim:'

/**
 * 保存の置き場所の名前。ログイン中は ID ごとに分ける（1 と 2 の保存が混ざらない）。
 * ログインしていない時は、前と同じ名前（それまでの保存がそのまま読める）。
 */
function prefix(login = currentLogin()): string {
  return login ? `${KEY}u${login.id}:` : KEY
}

export type SlotInfo = { key: string; label: string; savedAt: string | null; summary: string | null; at: number }

/** 保存の枠。quick は上のバーの「保存」ボタンと ⌘S / Ctrl+S で使う */
export const SLOTS: { key: string; label: string }[] = [
  { key: 'quick', label: 'クイック保存' },
  { key: 'slot1', label: '保存1' },
  { key: 'slot2', label: '保存2' },
  { key: 'slot3', label: '保存3' },
  { key: 'auto', label: '自動保存（毎日）' },
  { key: 'auto-prev', label: '自動保存（1日前・予備）' },
]

/*
 * 本体は IndexedDB に置く。localStorage は全部で約 5MB しかなく、
 * 長く遊ぶと 1 つ 1.5MB を超えて 3 つ目で「容量オーバー」になっていた。
 * 一覧に出す小さな情報（日時・何日目か）だけ localStorage に置く。
 * ログイン中は、この端末に書いたあと、クラウド（Supabase）にも書く（ADR-0023）。
 */
let dbp: Promise<IDBDatabase> | null = null
function db(): Promise<IDBDatabase> {
  dbp ??= new Promise((res, rej) => {
    const r = indexedDB.open('logistics-sim', 1)
    r.onupgradeneeded = () => r.result.createObjectStore('saves')
    r.onsuccess = () => res(r.result)
    r.onerror = () => {
      dbp = null
      rej(r.error)
    }
  })
  return dbp
}

async function idb<T>(mode: IDBTransactionMode, f: (st: IDBObjectStore) => IDBRequest): Promise<T> {
  const d = await db()
  return new Promise((res, rej) => {
    const tx = d.transaction('saves', mode)
    const req = f(tx.objectStore('saves'))
    tx.oncomplete = () => res(req.result as T)
    tx.onerror = () => rej(tx.error)
    tx.onabort = () => rej(tx.error ?? new Error('保存が中断されました'))
  })
}

function writeMeta(pre: string, slot: string, at: number, summary: string): void {
  localStorage.setItem(pre + slot + ':meta', JSON.stringify({ savedAt: new Date(at).toLocaleString('ja-JP'), at, summary }))
}

/** 自動保存をクラウドに送るのは 2 分に 1 回まで（時間を飛ばすと 1 日が数秒で過ぎるので、毎日送ると重い） */
const CLOUD_AUTO_MS = 120_000
let lastCloudAuto = 0

/**
 * 保存する。失敗したら分かる言葉のエラーを投げる。
 * force：自動保存でもクラウドに必ず送る（窓から離れた時など）
 */
let persistAsked = false

export async function saveTo(slot: string, s: GameState, opts: { force?: boolean } = {}): Promise<void> {
  const text = serialize(s) // この瞬間の状態を文字にしてから書く（書いている間に進んでも混ざらない）
  const login = currentLogin()
  const pre = prefix(login)
  const summary = `${s.company.name}・${Math.floor(s.time / 86400) + 1}日目`
  if (!persistAsked) {
    // ブラウザに「容量が足りなくなっても、この保存は勝手に消さないで」と頼む（データを消さない。docs/06 §5）
    persistAsked = true
    void navigator.storage?.persist?.().catch(() => undefined)
  }
  try {
    if (slot === 'auto') {
      // 自動保存は 2 世代：上書きする前に、1 つ前を予備に残す（壊れても 1 日前に戻れる）
      const prev = await idb<string | undefined>('readonly', (st) => st.get(pre + 'auto'))
      if (prev) {
        await idb('readwrite', (st) => st.put(prev, pre + 'auto-prev'))
        const meta = localStorage.getItem(pre + 'auto:meta')
        if (meta) localStorage.setItem(pre + 'auto-prev:meta', meta)
      }
    }
    await idb('readwrite', (st) => st.put(text, pre + slot))
  } catch (e) {
    throw new Error(`保存できませんでした（${(e as Error)?.name ?? '不明'}）。「ファイルに書き出す」なら保存できます`)
  }
  if (!login) localStorage.removeItem(KEY + slot) // 古い形の保存（localStorage の本体）は消して場所を空ける
  writeMeta(pre, slot, Date.now(), summary)
  if (!login) return
  // 窓から離れた時（force）も、20 秒以内に送ったばかりなら送らない（何度も切り替えた時に送りすぎない）
  if (slot === 'auto' && Date.now() - lastCloudAuto < (opts.force ? 20_000 : CLOUD_AUTO_MS)) return
  if (slot === 'auto') lastCloudAuto = Date.now()
  try {
    await cloudSave(slot, text, summary)
  } catch (e) {
    throw new Error(`クラウドに保存できませんでした：${(e as Error).message}（この端末には保存しました）`)
  }
}

async function loadLocal(pre: string, slot: string): Promise<string | undefined> {
  let t: string | undefined
  try {
    t = await idb<string | undefined>('readonly', (st) => st.get(pre + slot))
  } catch {
    /* IndexedDB が使えない時は古い形を探す */
  }
  if (pre === KEY) t ??= localStorage.getItem(KEY + slot) ?? undefined
  return t
}

/** 読み込む。ログイン中はクラウドから。つながらない時は、この端末に残っている分を読む */
export async function loadFrom(slot: string, opts: { local?: boolean } = {}): Promise<GameState | null> {
  const login = opts.local ? null : currentLogin()
  if (login) {
    try {
      const t = await cloudLoad(slot)
      if (t) return deserialize(t)
    } catch (e) {
      const t = await loadLocal(prefix(login), slot)
      if (!t) throw e
      useGame.getState().say(`クラウドから読めなかったので、この端末の保存を読みました（${(e as Error).message}）`, false)
      return deserialize(t)
    }
  }
  const t = await loadLocal(prefix(login), slot)
  return t ? deserialize(t) : null
}

export function slotInfo(slot: string, label: string, pre = prefix()): SlotInfo {
  const m = localStorage.getItem(pre + slot + ':meta')
  const meta = m ? (JSON.parse(m) as { savedAt: string; summary: string; at?: number }) : null
  return { key: slot, label, savedAt: meta?.savedAt ?? null, summary: meta?.summary ?? null, at: meta?.at ?? 0 }
}

/** 保存のある枠を、新しい順に。local：ログイン前にこの端末だけに保存したもの */
export function savedSlots(opts: { local?: boolean } = {}): SlotInfo[] {
  const pre = opts.local ? KEY : prefix()
  return SLOTS.map((x) => slotInfo(x.key, x.label, pre))
    .filter((x) => x.savedAt)
    .sort((a, b) => b.at - a.at)
}

/** クラウドの保存の一覧を取ってきて、一覧表示用の小さな情報に入れる（別のパソコンで保存した分も出る） */
export async function syncCloudList(): Promise<void> {
  const login = currentLogin()
  if (!login) return
  const list = await cloudList()
  const pre = prefix(login)
  for (const c of list) writeMeta(pre, c.slot, new Date(c.saved_at).getTime(), c.summary)
  useGame.getState().bump()
}

/** ボタン 1 つで保存（上のバー・⌘S）。結果は画面下に出す */
export async function quickSave(): Promise<void> {
  const st = useGame.getState()
  const g = st.game
  if (!g || g.phase === 'setup') return
  try {
    await saveTo('quick', g)
    st.say(`保存しました（${Math.floor(g.time / 86400) + 1}日目）`)
  } catch (e) {
    st.say((e as Error).message, false)
  }
  useGame.getState().bump()
}

export function downloadSave(s: GameState): void {
  const blob = new Blob([serialize(s)], { type: 'application/json' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = `logistics-sim-${s.company.name}-${Math.floor(s.time / 86400) + 1}日目.json`
  a.click()
  URL.revokeObjectURL(a.href)
}
