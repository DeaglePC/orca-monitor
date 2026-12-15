// Optional documentation tooling. Runs the real panel against a synthetic Orca
// bridge, without loading a plugin, reading user files or contacting a host.
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const { mkdir, readFile, readdir } = require('node:fs/promises')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { demoData, snapshot } = require('./demo-data.cjs')
const { name: pluginName, screenshots } = require('../orca-plugin.json')
const listing = new Set(screenshots.map(item => path.basename(item.path)))
const output = path.resolve(__dirname, '../assets/screenshots')
const gallery = path.resolve(__dirname, '../node_modules/.cache/pulse-monitor/gallery')
const screenshotPath = file => path.join(listing.has(file) ? output : gallery, file)
const pinned = 'https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/'
const entry = pathToFileURL(path.resolve(__dirname, '../src/panel.html'))

async function panel(browser, lang, theme, width = 1400, height = 960) {
  const page = await browser.newPage({ viewport: { width, height }, timezoneId: 'Asia/Shanghai', deviceScaleFactor: width > 800 ? 1.25 : 2, colorScheme: theme })
  const errors = []
  page.on('pageerror', err => errors.push(err.message))
  page.setDefaultTimeout(3500)
  await page.clock.install({ time: new Date('2026-12-15T09:32:00Z') })
  await page.addInitScript(demoData)
  await page.addInitScript(snapshot)
  await page.addInitScript((lang) => {
    window.calls = []
    window.listeners = {}
    window.orca = {
      locale: lang,
      files: { saveAs: async () => {} },
      plugin: {
        on: (name, fn) => { window.listeners[name] = fn },
        request: async (name, args) => {
          window.calls.push({ name, args })
          switch (name) {
            case 'monitor.getSnapshot':
              if (window.delay) await new Promise(resolve => setTimeout(resolve, window.delay))
              return window.makeSnapshot(args)
            case 'monitor.getBotAvatars': return { avatars: {} }
            case 'monitor.getPreferences': return {}
            case 'monitor.testMachine': return window.testResult
            case 'monitor.getTick': return window.lastTick
            default: return { ok: true, filename: 'demo.csv', csv: '' }
          }
        }
      }
    }
  }, lang)
  await page.goto(entry.href + '?theme=' + theme + (width > 800 ? '&mode=wide' : ''))
  await page.waitForSelector('.rank-row')
  assert.equal(await page.title(), pluginName)
  assert.equal(await page.locator('.brand-title').textContent(), pluginName)
  async function capture(name, locator, keepPointer = false) {
    if (!keepPointer) await page.mouse.move(0, 0)
    await page.evaluate(() => document.fonts.ready)
    const options = { type: 'jpeg', quality: 92, animations: 'disabled', caret: 'hide',
      path: screenshotPath(`${name}-${theme}-${lang}.jpg`) }
    if (locator) await locator.screenshot(options)
    else await page.screenshot(options)
    assert.deepEqual(errors, [], name)
  }
  return {page, capture, theme, lang, errors}
}

// Build the plugin listing cover from the same two views as the README.
async function cover(browser) {
  const page = await browser.newPage({viewport:{width:1600, height:1000}})
  const embed = async file => {
    const content = await readFile(file === '../icon.png' ? path.join(output, file) : screenshotPath(file), 'base64')
    return 'data:image/' + (file.endsWith('.png') ? 'png' : 'jpeg') + ';base64,' + content
  }
  await page.setContent(`<!doctype html><html lang="en"><style>
    body { margin:0; padding:0 60px; color:#f1f5fa; font:500 26px -apple-system,system-ui,sans-serif;
      height:100vh; background: radial-gradient(ellipse at top left,#173653,transparent 60%),
      radial-gradient(ellipse at bottom right,#124438,transparent 65%),#0e1624 }
    header,main { display:flex; align-items:center; justify-content:space-between }
    header { height:164px; padding:0 4px }
    h1 { display:flex; align-items:center; margin:0; font-size:54px; font-weight:650; letter-spacing:-2px }
    header img { width:72px; margin-right:20px }
    header span { color:#c8d9e8 }
    b { color:#58d6b4; margin:0 11px }
    main img { height:762px; border-radius:16px; box-shadow:0 0 0 1px #ffffff35,0 20px 48px #0005 }
  </style>
  <header><h1><img src="${await embed('../icon.png')}">${pluginName}</h1>
    <span>Token usage <b>·</b> Live speed <b>·</b> Machine health</span></header>
  <main><img src="${await embed('dashboard-dark-en.jpg')}"><img src="${await embed('sidebar-light-en.jpg')}"></main></html>`)
  await page.evaluate(() => Promise.all(Array.from(document.images, img => img.decode())))
  await page.screenshot({type:'jpeg', quality:94, path:path.join(output,'../cover.jpg')})
  await page.close()
}

async function main() {
  const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {})
  try {
    const mode = process.argv[2] || 'all'
    if (mode === 'cover') return await cover(browser)
    if (mode === 'test' || mode === 'all') await require('./panel-check.cjs')(browser, panel)
    if (mode === 'test') return
    await mkdir(output, {recursive:true})
    await mkdir(gallery, {recursive:true})
    for (const lang of ['zh-CN','en']) {
      for (const theme of ['dark','light']) {
        if (mode !== 'machines') {
          const full = await panel(browser,lang,theme)
          await require('./token-gallery.cjs')(full)
          await full.page.close()
          const compact = await panel(browser,lang,theme,380,846)
          await require('./token-gallery.cjs').sidebar(compact)
          await compact.page.close()
        }
        if (mode !== 'tokens') {
          const machines = await panel(browser,lang,theme)
          await require('./machine-gallery.cjs')(machines)
          await machines.page.close()
        }
        console.log(`${mode} · ${lang} · ${theme}`)
      }
    }
    if (mode !== 'machines') await cover(browser)
    if (mode === 'all') await checkLinks()
  } finally { await browser.close() }
}

async function checkLinks() {
  const packaged = (await readdir(output)).filter(file => file.endsWith('.jpg'))
  assert.deepEqual(new Set(packaged), listing, 'Only manifest screenshots belong in the install')
  const images = new Set([...packaged, ...await readdir(gallery)])
  const referenced = new Set()
  for (const file of ['README.md', 'README.zh-CN.md']) {
    const markdown = await readFile(path.resolve(__dirname, '..', file), 'utf8')
    const lang = file === 'README.md' ? 'en' : 'zh-CN'
    const linked = [...markdown.matchAll(/<a href="([^"]+\.jpg)"><img src="([^"]+)"/g)]
      .map(([, href, src]) => {
        const name = path.basename(href)
        assert.equal(href, (listing.has(name) ? './assets/screenshots/' : pinned) + name)
        assert.equal(src, href)
        return name
      })
    assert.ok(linked.length, file)
    for (const src of linked) {
      assert.ok(images.has(src) && src.endsWith('-' + lang + '.jpg'), src)
      assert.ok(!referenced.has(src), src)
      referenced.add(src)
      const paired = src.replace(/-(dark|light)-/, (_, value) => value === 'dark' ? '-light-' : '-dark-')
      assert.ok(paired !== src && linked.includes(paired), paired)
    }
  }
  for (const file of images) if (file.endsWith('.jpg')) assert.ok(referenced.has(file), file)
  console.log('Checked both READMEs · ' + referenced.size + ' linked screenshots')
}

if (require.main === module) main().catch(err => {console.error(err); process.exitCode = 1})
module.exports = {panel}
