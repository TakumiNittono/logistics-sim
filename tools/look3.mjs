// セーブを読み込んで後半の画面を撮る（開発用）。fps も測る
import { chromium } from '@playwright/test'
import { readFileSync } from 'node:fs'
const [save, out, name] = process.argv.slice(2)
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
await page.goto('http://127.0.0.1:5174/')
const text = readFileSync(save, 'utf8')
await page.evaluate((t) => { localStorage.setItem('logistics-sim:slot1', t); localStorage.setItem('logistics-sim:slot1:meta', JSON.stringify({ savedAt: 'test', summary: 'test' })) }, text)
await page.reload()
await page.getByRole('button', { name: /続きから：保存1/ }).click()
await page.waitForTimeout(500)
const cont = page.getByRole('button', { name: '続けて遊ぶ' })
if (await cont.count()) { await page.screenshot({ path: `${out}/${name}_clear.png` }); await cont.click() }
await page.getByRole('button', { name: '▶' }).click()
await page.waitForTimeout(2500)
const fps = await page.evaluate(() => new Promise((res) => { let n = 0; const t0 = performance.now(); const f = () => { n++; if (performance.now() - t0 < 2000) requestAnimationFrame(f); else res(n / 2) }; requestAnimationFrame(f) }))
console.log('fps (software GL)', fps)
await page.screenshot({ path: `${out}/${name}.png` })
// ZOOM：梱包台のあたりを拡大
await page.mouse.move(760, 520)
for (let i = 0; i < 6; i++) { await page.mouse.wheel(0, -300); await page.waitForTimeout(80) }
await page.waitForTimeout(1200)
await page.screenshot({ path: `${out}/${name}_zoom.png` })
// 人をクリックした詳細（ラック A を選ぶ）
console.log('errors:', errors.slice(0, 5).join('\n'))
await browser.close()
