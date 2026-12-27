// Render public/og.png (and the apple touch icon) from the app's own tokens,
// fonts and tile face, so the social card is the real thing rather than a
// mock-up. Run: pnpm --filter client og
import { chromium } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const pub = join(here, '..', 'public')
// inlined: the page is set with setContent, which has no origin to resolve a file path against
const font = (file) => `url(data:font/woff2;base64,${readFileSync(join(pub, 'fonts', file)).toString('base64')}) format('woff2')`

const page = (body, css) => `<!doctype html><meta charset="utf-8"><style>
@font-face { font-family: 'Bowlby One'; font-weight: 400; src: ${font('BowlbyOne-400.woff2')}; }
@font-face { font-family: 'Rubik'; font-weight: 400; src: ${font('Rubik.woff2')}; }
* { box-sizing: border-box; margin: 0; }
body { background: conic-gradient(from 180deg at 50% 118%, #17407A 148deg, #1F5296 148deg 158deg, #17407A 158deg 170deg, #1F5296 170deg 190deg, #17407A 190deg 202deg, #1F5296 202deg 212deg, #17407A 212deg); color: #FFF6E0; font-family: 'Rubik', sans-serif; display: grid; place-items: center; }
${css}
</style>${body}`

const CARD = `
.card { width: 1200px; height: 630px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 32px; }
.wordmark { font-family: 'Bowlby One', sans-serif; font-size: 104px; line-height: 0.98; letter-spacing: -0.01em; text-align: center; text-transform: uppercase; }
.wordmark em { font-style: normal; font-size: 1.24em; color: #FFC33A; }
.row { display: flex; gap: 10px; padding: 16px; border-radius: 22px; background: #C93224; }
.tile { position: relative; width: 104px; height: 104px; display: grid; place-items: center; border-radius: 12px; background: #1FA971; color: #041B10; font-family: 'Bowlby One', sans-serif; font-size: 58px; text-transform: uppercase; }
.tile::after { content: ''; position: absolute; top: 12px; left: 12px; width: 13px; height: 13px; border-radius: 50%; background: currentColor; }
.tag { font-size: 28px; }
`

const ICON = `
.icon { width: 180px; height: 180px; display: grid; place-items: center; background: #C93224; color: #FFC33A; font-family: 'Bowlby One', sans-serif; font-size: 108px; line-height: 1; }
`

const browser = await chromium.launch()
const ctx = await browser.newContext({ deviceScaleFactor: 1 })

const card = await ctx.newPage()
await card.setViewportSize({ width: 1200, height: 630 })
await card.setContent(
  page(
    `<div class="card">
       <div class="wordmark"><em>Wordy</em><br>Champions</div>
       <div class="row">${[...'wordy'].map((c) => `<div class="tile">${c}</div>`).join('')}</div>
       <p class="tag">Same five-letter word for everyone. Fewest guesses wins.</p>
     </div>`,
    CARD,
  ),
)
await card.evaluate(() => document.fonts.ready)
await card.screenshot({ path: join(pub, 'og.png') })

const icon = await ctx.newPage()
await icon.setViewportSize({ width: 180, height: 180 })
await icon.setContent(page('<div class="icon">W</div>', ICON))
await icon.evaluate(() => document.fonts.ready)
await icon.screenshot({ path: join(pub, 'apple-touch-icon.png'), omitBackground: false })

await browser.close()
console.log('wrote public/og.png (1200x630) and public/apple-touch-icon.png (180x180)')
