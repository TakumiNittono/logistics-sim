// 画面を撮って確かめる（開発用）。node tools/look.mjs <出力フォルダ>
import { chromium } from '@playwright/test'
const out = process.argv[2]
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const errors = []
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
page.on('pageerror', (e) => errors.push(String(e)))
await page.goto('http://127.0.0.1:5174/')
await page.waitForTimeout(800)
await page.screenshot({ path: `${out}/01_title.png` })
await page.getByRole('button', { name: '新しく会社をつくる' }).click()
await page.waitForTimeout(300)
await page.screenshot({ path: `${out}/02_setup.png` })
await page.getByRole('button', { name: 'この内容で設立する' }).click()
await page.waitForTimeout(2500)
await page.screenshot({ path: `${out}/03_start.png` })
// カードを閉じる
for (let i = 0; i < 5; i++) { const b = page.getByRole('button', { name: 'なるほど', exact: true }); if (await b.count()) await b.click(); await page.waitForTimeout(150) }
await page.getByRole('button', { name: /建設・設備/ }).click()
await page.waitForTimeout(300)
await page.screenshot({ path: `${out}/04_build.png` })
await page.getByRole('button', { name: 'おすすめどおり置く' }).click()
await page.waitForTimeout(300)
for (let i = 0; i < 5; i++) { const b = page.getByRole('button', { name: 'なるほど', exact: true }); if (await b.count()) await b.click(); await page.waitForTimeout(150) }
await page.keyboard.press('Escape')
await page.waitForTimeout(1500)
await page.screenshot({ path: `${out}/05_equipped.png` })
console.log('errors:', errors.slice(0, 10).join('\n'))
await browser.close()
