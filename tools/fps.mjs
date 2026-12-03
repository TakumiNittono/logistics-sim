// 重さを測る：node tools/fps.mjs <セーブ.json> [画像.png]（クラウドは偽物。先に npx vite --port 5174 --host 127.0.0.1）
import { chromium } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
const [save, out] = process.argv.slice(2)
const packed = gzipSync(readFileSync(save)).toString('base64')
const browser = await chromium.launch({ channel: 'chromium', args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 })
page.setDefaultTimeout(8000)
page.on('pageerror', (e) => console.log('ERR', String(e)))
await page.route('**/*.supabase.co/**', (r) => {
  const fn = r.request().url().split('/rpc/')[1]
  r.fulfill({ contentType: 'application/json', body: JSON.stringify(fn === 'lsim_list' ? [{ slot: 'slot1', summary: 'テスト・1日目', saved_at: new Date().toISOString(), size: 1 }] : fn === 'lsim_load' ? packed : true) })
})
await page.addInitScript(() => {
  window.__draw = 0
  for (const C of [WebGL2RenderingContext]) for (const f of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced']) { const o = C.prototype[f]; C.prototype[f] = function (...a) { window.__draw++; return o.apply(this, a) } }
})
await page.goto('http://127.0.0.1:5174/')
await page.getByRole('button', { name: 'ID 3' }).click()
await page.locator('input[type=password]').fill('123')
await page.getByRole('button', { name: 'ログイン' }).click()
await page.getByRole('button', { name: /続きから：保存1/ }).click()
await page.waitForTimeout(4000)
console.log('GPU:', await page.evaluate(() => { const g = document.createElement('canvas').getContext('webgl2'); const e = g.getExtension('WEBGL_debug_renderer_info'); return g.getParameter(e.UNMASKED_RENDERER_WEBGL) }))
await page.evaluate(() => { const g = window.__game(); g.settings.officeAuto = true; g.settings.pauseOnCard = false; g.settings.pauseOnOffice = false; g.progress.cardQueue = [] })
await page.waitForTimeout(1000)
for (let i = 0; i < 6; i++) { const b = page.locator('.modal-back button').last(); if (!(await b.count())) break; console.log('閉じる:', await b.innerText()); await b.click(); await page.waitForTimeout(400) }
if (out) await page.screenshot({ path: out.replace('.png', '_0.png') })
const cdp = await page.context().newCDPSession(page)
await cdp.send('Profiler.enable'); await cdp.send('Performance.enable')
for (const sp of ['×5', '×100']) {
  await page.getByRole('button', { name: sp, exact: true }).click()
  await page.waitForTimeout(1000)
  await cdp.send('Profiler.start')
  const m0 = Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((x) => [x.name, x.value]))
  const r = await page.evaluate(() => new Promise((res) => {
    const t0 = performance.now(), d0 = window.__draw, g0 = window.__game().time, dt = []; let last = t0
    const f = (n) => { dt.push(n - last); last = n; if (n - t0 < 10000) requestAnimationFrame(f); else { dt.sort((a, b) => a - b); res({ fps: Math.round((dt.length * 1000) / (n - t0)), p95: Math.round(dt[Math.floor(dt.length * 0.95)]), max: Math.round(dt.at(-1)), over50: dt.filter((x) => x > 50).length, drawsPerSec: Math.round((window.__draw - d0) / 10), simHours: Math.round((window.__game().time - g0) / 3600) }) } }
    requestAnimationFrame(f)
  }))
  const m1 = Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((x) => [x.name, x.value]))
  const { profile } = await cdp.send('Profiler.stop')
  console.log(sp, JSON.stringify(r), 'script%', Math.round((m1.ScriptDuration - m0.ScriptDuration) * 10), 'layout+style%', Math.round((m1.LayoutDuration + m1.RecalcStyleDuration - m0.LayoutDuration - m0.RecalcStyleDuration) * 10))
  const nodes = new Map(profile.nodes.map((n) => [n.id, n])), par = new Map(); for (const n of profile.nodes) for (const c of n.children ?? []) par.set(c, n.id)
  const inc = {}; let tot = 0
  profile.samples.forEach((id, i) => { const v = profile.timeDeltas[i]; tot += v; const seen = new Set(); for (let j = id; j; j = par.get(j)) { const f = nodes.get(j).callFrame; const k = `${f.functionName}@${f.url.split('/').pop().split('?')[0]}`; if (!seen.has(k)) { seen.add(k); inc[k] = (inc[k] ?? 0) + v } } })
  console.log(Object.entries(inc).filter(([k]) => /\.(tsx?|js)$/.test(k) && !/^@/.test(k)).sort((a, b) => b[1] - a[1]).slice(0, 34).map(([k, v]) => `${((v / tot) * 100).toFixed(1)}% ${k}`).join(' | '))
}
if (out) { await page.getByRole('button', { name: '❚❚' }).click(); await page.waitForTimeout(800); await page.screenshot({ path: out }) }
await browser.close()
