// Captura una ruta en teléfono, tablet y computadora y mide su composición.
// Uso: node .claude/skills/controlshop-ui/scripts/capturar.mjs acceder <carpeta> [origen]
// La ruta va sin barra inicial: Git Bash en Windows convierte "/acceder" en una ruta de disco.
import { existsSync, mkdirSync } from 'node:fs'
import { chromium } from 'playwright'

const [rawRoute = '', outDir = '.', origin = 'http://127.0.0.1:5174'] = process.argv.slice(2)
if (/^[A-Za-z]:[\\/]/.test(rawRoute)) {
  console.error('La ruta llegó convertida en ruta de disco. Escríbela sin barra inicial, por ejemplo: acceder')
  process.exit(1)
}
const route = '/' + rawRoute.replace(/^\/+/, '')
const sizes = [['telefono-chico', 360, 640], ['telefono', 390, 844], ['tablet', 768, 1024], ['laptop', 1180, 820], ['computadora', 1366, 860]]
const executablePath = [
  process.env.PACA_BROWSER_PATH,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
].find((path) => path && existsSync(path))

mkdirSync(outDir, { recursive: true })
const browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) })
try {
  for (const [name, width, height] of sizes) {
    const page = await browser.newPage({ viewport: { width, height } })
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto(origin + route)
    await page.waitForLoadState('networkidle').catch(() => {})
    await page.waitForTimeout(600)
    const metrics = await page.evaluate(() => {
      // El primer selector que exista: un formulario, luego la sección principal.
      const main = ['form', 'main section', 'main'].map((selector) => document.querySelector(selector)).find(Boolean) ?? document.body
      const box = main.getBoundingClientRect()
      return {
        scrollHorizontal: document.documentElement.scrollWidth > window.innerWidth,
        cabeEnPantalla: document.documentElement.scrollHeight <= window.innerHeight,
        margenIzquierdo: Math.round(box.left),
        margenDerecho: Math.round(window.innerWidth - box.right),
      }
    })
    const file = `${outDir}/${name}.png`
    await page.screenshot({ path: file, fullPage: true })
    console.log(`${name} ${width}x${height}`, JSON.stringify({ ...metrics, errores: errors.length }), file)
    await page.close()
  }
} finally {
  await browser.close()
}
