/** 画面とシミュレーションの橋渡し。状態そのものは game に入れ、画面には版番号で変化だけ知らせる */
import { create } from 'zustand'
import { dispatch as simDispatch, createGame, type Result } from '../sim/engine'
import type { Command, GameState } from '../sim/types'
import { deserialize, serialize } from '../sim/save'

export type Panel = 'sales' | 'build' | 'staff' | 'finance' | 'system' | 'wms' | null
export type Selection = { kind: 'rack' | 'worker' | 'truck' | 'table' | 'office' | 'dock' | 'outbound' | 'customer'; id: string } | null
export type Placing = 'rack' | 'table' | null

type Store = {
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
  game: null,
  version: 0,
  slow: 0,
  speed: 1,
  panel: null,
  selection: null,
  placing: null,
  toast: null,
  newGame: () => set({ game: createGame((Date.now() % 2_147_483_647) | 0), speed: 1, panel: null, selection: null, placing: null }),
  loadGame: (s) => set({ game: s, speed: 0, panel: null, selection: null, placing: null, version: get().version + 1 }),
  quit: () => set({ game: null, panel: null, selection: null, placing: null }),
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

/** 保存する。失敗したら分かる言葉のエラーを投げる */
let persistAsked = false

export async function saveTo(slot: string, s: GameState): Promise<void> {
  const text = serialize(s) // この瞬間の状態を文字にしてから書く（書いている間に進んでも混ざらない）
  if (!persistAsked) {
    // ブラウザに「容量が足りなくなっても、この保存は勝手に消さないで」と頼む（データを消さない。docs/06 §5）
    persistAsked = true
    void navigator.storage?.persist?.().catch(() => undefined)
  }
  try {
    if (slot === 'auto') {
      // 自動保存は 2 世代：上書きする前に、1 つ前を予備に残す（壊れても 1 日前に戻れる）
      const prev = await idb<string | undefined>('readonly', (st) => st.get(KEY + 'auto'))
      if (prev) {
        await idb('readwrite', (st) => st.put(prev, KEY + 'auto-prev'))
        const meta = localStorage.getItem(KEY + 'auto:meta')
        if (meta) localStorage.setItem(KEY + 'auto-prev:meta', meta)
      }
    }
    await idb('readwrite', (st) => st.put(text, KEY + slot))
  } catch (e) {
    throw new Error(`保存できませんでした（${(e as Error)?.name ?? '不明'}）。「ファイルに書き出す」なら保存できます`)
  }
  localStorage.removeItem(KEY + slot) // 古い形の保存（localStorage の本体）は消して場所を空ける
  const now = new Date()
  localStorage.setItem(KEY + slot + ':meta', JSON.stringify({ savedAt: now.toLocaleString('ja-JP'), at: now.getTime(), summary: `${s.company.name}・${Math.floor(s.time / 86400) + 1}日目` }))
}

export async function loadFrom(slot: string): Promise<GameState | null> {
  let t: string | undefined
  try {
    t = await idb<string | undefined>('readonly', (st) => st.get(KEY + slot))
  } catch {
    /* IndexedDB が使えない時は古い形を探す */
  }
  t ??= localStorage.getItem(KEY + slot) ?? undefined
  return t ? deserialize(t) : null
}

export function slotInfo(slot: string, label: string): SlotInfo {
  const m = localStorage.getItem(KEY + slot + ':meta')
  const meta = m ? (JSON.parse(m) as { savedAt: string; summary: string; at?: number }) : null
  return { key: slot, label, savedAt: meta?.savedAt ?? null, summary: meta?.summary ?? null, at: meta?.at ?? 0 }
}

/** 保存のある枠を、新しい順に */
export function savedSlots(): SlotInfo[] {
  return SLOTS.map((x) => slotInfo(x.key, x.label))
    .filter((x) => x.savedAt)
    .sort((a, b) => b.at - a.at)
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
