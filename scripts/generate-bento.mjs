// Node 22+ and Chrome. From the repo root, run node scripts/generate-bento.mjs.
// Refresh data/contrib-stats.json and the text equivalent in README.md together.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = new URL('../', import.meta.url)
const outDir = fileURLToPath(new URL('assets/', root))
const stats = JSON.parse(await readFile(new URL('data/contrib-stats.json', root), 'utf8'))
const { days, years } = stats
const lastDay = days.at(-1).date
const year = Number(lastDay.slice(0, 4))
assert.deepEqual(Object.keys(years).map(Number), [year - 2, year - 1, year])
assert(Object.values(years).every(n => Number.isSafeInteger(n) && n >= 0))
assert(years[year - 2] > 0)
assert([365, 366, 367].includes(days.length), 'Expected a year of daily counts')
for (const [i, { date, count, level }] of days.entries()) {
  assert.equal(new Date(date).toISOString().slice(0, 10), date)
  if (i) assert.equal(Date.parse(date) - Date.parse(days[i - 1].date), 86400000)
  assert(Number.isSafeInteger(count) && count >= 0)
  assert(Number.isInteger(level) && level >= 0 && level <= 4)
}
const offset = new Date(days[0].date).getUTCDay()
assert.equal(Math.ceil((days.length + offset) / 7), 53)
const sum = rows => rows.reduce((total, day) => total + day.count, 0)
assert.equal(sum(days.filter(d => d.date.startsWith(String(year)))), years[year])

// Use Chrome's local pipe, without opening a debugging port or using a browser package.
async function chromePage(child) {
  let buffer = '', sequence = 0, sessionId
  const pending = new Map()
  const loaded = Promise.withResolvers()
  child.stdio[4].setEncoding('utf8').on('data', chunk => {
    const packets = (buffer + chunk).split('\0')
    buffer = packets.pop()
    for (const packet of packets) {
      const { id, method, result, error } = JSON.parse(packet)
      if (method === 'Page.loadEventFired') loaded.resolve()
      const request = pending.get(id)
      if (!request) continue
      pending.delete(id)
      clearTimeout(request.timer)
      if (error) request.reject(new Error(error.message))
      else request.resolve(result)
    }
  })
  function send(method, params = {}) {
    const id = ++sequence
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(method + ' timed out')), 60000)
      pending.set(id, { resolve, reject, timer })
      child.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + '\0')
    })
  }
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' })
  sessionId = (await send('Target.attachToTarget', { targetId, flatten: true })).sessionId
  await send('Emulation.setDeviceMetricsOverride', {
    width: 896, height: 1800, deviceScaleFactor: 2, mobile: false,
  })
  await send('Page.enable')
  const { errorText } = await send('Page.navigate', { url: new URL('bento.html', import.meta.url).href })
  if (errorText) throw new Error(errorText)
  const timeout = setTimeout(() => loaded.reject(new Error('Template load timed out')), 60000)
  await loaded.promise.finally(() => clearTimeout(timeout))
  async function evaluate(fn, args) {
    const { exceptionDetails, result } = await send('Runtime.evaluate', {
      expression: '(' + fn.toString() + ')(' + JSON.stringify(args) + ')',
      awaitPromise: true, returnByValue: true,
    })
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text)
    return result.value
  }
  return { send, evaluate }
}

async function populate({ days, offset, years, total, lastDay }) {
  for (const icon of document.querySelectorAll('[data-brand]')) {
    icon.src = 'https://cdn.simpleicons.org/' + icon.dataset.brand
  }
  const format = number => number.toLocaleString('en-US')
  document.querySelector('#total').textContent = format(total)
  document.querySelector('time').textContent = lastDay.replaceAll('-', '.')
  const grid = document.querySelector('#calendar')
  for (const day of [...Array(offset), ...days]) {
    const cell = document.createElement('i')
    if (day) cell.dataset.level = day.level
    grid.append(cell)
  }
  const history = document.querySelector('#history')
  for (const [year, count] of Object.entries(years)) {
    if (history.children.length) history.insertAdjacentHTML('beforeend',
      '<svg viewBox="0 0 24 24"><path d="M2 12h19m-6-6 6 6-6 6"/></svg>')
    const group = document.createElement('span')
    group.textContent = year
    const value = document.createElement('strong')
    value.textContent = format(count)
    group.append(value)
    history.append(group)
  }
  const totals = Object.values(years)
  const badge = document.createElement('em')
  badge.textContent = Object.keys(years)[0] + '年比 ' + (totals.at(-1) / totals[0]).toFixed(1) + '倍'
  history.append(badge)
  await Promise.all([...document.images].map(img => img.decode().catch(() => {
    throw new Error('Cannot load ' + img.src)
  })))
  await document.fonts.ready
  if (document.querySelector('.portrait img').naturalWidth !== 512) throw new Error('Unexpected portrait size')
  for (const family of ['Space Grotesk', 'Noto Sans JP', 'JetBrains Mono']) {
    if (![...document.fonts].some(font => font.family.includes(family) && font.status === 'loaded')) {
      throw new Error('Cannot load ' + family)
    }
  }
}

async function layout(theme) {
  document.documentElement.className = theme
  await new Promise(requestAnimationFrame)
  const logos = [...document.querySelectorAll('.stack img')]
  if (logos.length !== 9 || logos.some(img => !img.width || img.offsetTop !== logos[0].offsetTop)) {
    throw new Error('Expected nine Toolbox logos in a single row')
  }
  for (const el of document.querySelectorAll('section, header, footer, h1, h2, .meta, .areas, .handle')) {
    if (el.scrollWidth > el.clientWidth + 1 || (el.matches('section') && el.scrollHeight > el.clientHeight + 1)) {
      throw new Error('Content overflow: ' + el.outerHTML.slice(0, 80))
    }
  }
  for (const el of document.querySelectorAll('h1, h2, .meta, .handle')) {
    if (el.clientHeight > parseFloat(getComputedStyle(el).lineHeight) + 1) {
      throw new Error('Unexpected wrapping: ' + el.textContent)
    }
  }
  const { x, y, width, height } = document.querySelector('main').getBoundingClientRect()
  return { x, y, width, height, scale: 1 }
}

const profile = await mkdtemp(join(tmpdir(), 'nekoneko-'))
const browser = spawn(process.env.CHROME_PATH || '/usr/bin/google-chrome', [
  '--headless', '--no-first-run', '--disable-dev-shm-usage', '--remote-debugging-pipe',
  '--user-data-dir=' + profile, '--force-color-profile=srgb',
], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] })
try {
  await once(browser, 'spawn')
  const page = await chromePage(browser)
  await page.evaluate(populate, { days, years, offset, total: sum(days), lastDay })
  const images = new Map()
  for (const theme of ['light', 'dark']) {
    const clip = await page.evaluate(layout, theme)
    const { data } = await page.send('Page.captureScreenshot', { format: 'png', clip })
    const png = Buffer.from(data, 'base64')
    assert.equal(png.readUInt32BE(16), 1792)
    assert.equal(png.readUInt32BE(20), Math.round(clip.height * 2))
    images.set(`profile-${theme}.png`, png)
  }
  await mkdir(outDir, { recursive: true })
  for (const [name, png] of images) {
    console.log(name, png.readUInt32BE(16), png.readUInt32BE(20))
    await writeFile(join(outDir, name), png)
  }
} finally {
  if (browser.pid && browser.exitCode === null) {
    browser.kill()
    await once(browser, 'exit')
  }
  await rm(profile, { recursive: true, force: true, maxRetries: 3 })
}
