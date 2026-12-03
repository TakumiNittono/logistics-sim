/**
 * クラウド保存（Supabase・簡易ログイン 1・2・3）。ADR-0023。
 * 見せる用の簡易ログインなので、パスワードは本当の秘密ではない（どれも 123）。
 * テーブルは直接さわれず、lsim_ で始まる関数だけを呼ぶ（supabase/lsim.sql）。
 * 下の鍵は「公開してよい鍵」（publishable）。ブラウザに出る前提のもの。
 */
const URL_ = 'https://bjqilokchrqfxzimfnpm.supabase.co'
const KEY = 'sb_publishable_q6JRDcMOKDp8qPuptCLARg_-HqmJsNH'

export type Login = { id: number; pw: string }
const LOGIN_KEY = 'logistics-sim:login'

export function currentLogin(): Login | null {
  try {
    const v = JSON.parse(localStorage.getItem(LOGIN_KEY) ?? 'null') as Login | null
    return v && [1, 2, 3].includes(v.id) ? v : null
  } catch {
    return null
  }
}

async function rpc<T>(fn: string, body: Record<string, unknown>): Promise<T> {
  let r: Response
  try {
    r = await fetch(`${URL_}/rest/v1/rpc/${fn}`, {
      method: 'POST',
      headers: { apikey: KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
  } catch {
    throw new Error('インターネットにつながりません')
  }
  if (!r.ok) {
    const e = (await r.json().catch(() => null)) as { message?: string } | null
    throw new Error(e?.message ?? `クラウドの返事がおかしいです（${r.status}）`)
  }
  return (await r.json()) as T
}

export async function login(id: number, pw: string): Promise<boolean> {
  const ok = await rpc<boolean>('lsim_login', { p_id: id, p_pw: pw })
  if (ok) localStorage.setItem(LOGIN_KEY, JSON.stringify({ id, pw }))
  return ok
}

export function logout(): void {
  localStorage.removeItem(LOGIN_KEY)
}

function need(): Login {
  const l = currentLogin()
  if (!l) throw new Error('ログインしていません')
  return l
}

// 文字 → gzip → base64（2 年分 5MB が 0.5MB ほどになる。送る量と Lecsy の容量を小さく）
async function pack(text: string): Promise<string> {
  const buf = await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer()
  const b = new Uint8Array(buf)
  let s = ''
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000))
  return btoa(s)
}

async function unpack(b64: string): Promise<string> {
  const bin = atob(b64)
  const b = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i)
  return new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).text()
}

/** l：その会社を開いた時のログイン（別のタブで ID を変えても、保存先は変わらない） */
export async function cloudSave(l: Login, slot: string, text: string, summary: string): Promise<void> {
  const data = await pack(text)
  if (data.length > 2_000_000) throw new Error('セーブが大きすぎてクラウドに入りません（この端末には保存しました）')
  await rpc('lsim_save', { p_id: l.id, p_pw: l.pw, p_slot: slot, p_data: data, p_summary: summary })
}

export async function cloudLoad(slot: string, l: Login = need()): Promise<string | null> {
  const d = await rpc<string | null>('lsim_load', { p_id: l.id, p_pw: l.pw, p_slot: slot })
  return d ? unpack(d) : null
}

export type CloudSlot = { slot: string; summary: string; saved_at: string; size: number }
export async function cloudList(l: Login = need()): Promise<CloudSlot[]> {
  return rpc<CloudSlot[]>('lsim_list', { p_id: l.id, p_pw: l.pw })
}
