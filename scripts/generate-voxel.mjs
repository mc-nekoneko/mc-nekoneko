// Run with node scripts/generate-voxel.mjs. Keep the dated text in README.md
// in sync with data/contrib-stats.json when refreshing the profile.
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'

const root = new URL('../', import.meta.url)
const { days, years } = JSON.parse(readFileSync(new URL('data/contrib-stats.json', root), 'utf8'))
const validCount = n => Number.isSafeInteger(n) && n >= 0
const fmt = n => n.toLocaleString('en-US')
const month = date => 'JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC'.split(' ')[Number(date.slice(5, 7)) - 1]

// Sunday starts a column. Empty cells in the first and last weeks stay empty.
assert(Array.isArray(days) && days.length, 'Missing contribution calendar')
const start = new Date(days[0].date)
const offset = start.getUTCDay()
const width = Math.ceil((offset + days.length) / 7)
assert.equal(width, 53, 'Expected 53 calendar weeks')
const weeks = Array.from({ length: width }, () => ({ rows: [], count: 0 }))
const x = (week, row) => 31.5 + 13.5 * (week + row)
const y = (week, row) => 310 + 4.2 * (row - week)
const cells = days.map(({ date, count, level }, index) => {
  const expected = new Date(start.getTime() + index * 86400000).toISOString().slice(0, 10)
  assert.equal(date, expected, 'Expected consecutive ISO dates')
  assert(validCount(count) && Number.isInteger(level) && level >= 0 && level <= 4, `Invalid day ${date}`)
  const column = Math.floor((offset + index) / 7)
  const row = (offset + index) % 7
  const cell = { count, level, x: x(column, row), base: y(column, row), depth: row - column }
  const week = weeks[column]
  week.date ??= date
  week.count += count
  week.rows[row] = cell
  return cell
})
const total = weeks.reduce((sum, w) => sum + w.count, 0)
assert(validCount(total), 'Total exceeds the safe integer range')
const peak = weeks.reduce((a, b) => a.count >= b.count ? a : b)
const ranked = [...cells].sort((a, b) => b.count - a.count)
const summit = ranked[0] // Stable sort picks the earliest day in a tie.
const description = `${fmt(total)} contributions, ${days[0].date} to ${days.at(-1).date}. Weekly peak ${peak.count} starting ${peak.date}. Highest day ${summit.count}.`

const lastYear = Number(days.at(-1).date.slice(0, 4))
const totals = [lastYear - 2, lastYear - 1, lastYear].map(year => years[year])
assert(totals.every(validCount), 'Expected three calendar-year totals ending in the final year')
const growth = totals[0] ? `  ·  ×${(totals[2] / totals[0]).toFixed(1)}` : ''
const history = totals.map(fmt).join(' → ') + growth

// Keep a single vertical scale for all columns. Late peaks need extra room
// for the 30px flag, the 6px lift and the top edge of the artboard.
let scale = 0.64
for (const cell of cells) {
  if (!cell.count) continue
  const clearance = cell === summit ? 48 : 22
  scale = Math.min(scale, Math.min(140, cell.base - clearance - 9) / cell.count)
}
const height = cell => 9 + Math.round(cell.count * scale)
const delay = depth => 0.1 * (depth + width - 1) - 3.45
// Limit animated towers and their particles even on very busy calendars.
const towers = new Set(ranked.slice(0, 32).filter(cell => cell.count >= 75))
if (summit.count) towers.add(summit)

const round = n => +n.toFixed(2)
const fill = color => `fill="${color}"`
const phase = (name, seconds) => `class="${name}" style="animation-delay:${round(seconds)}s"`
const path = (d, attrs) => `<path d="${d}" ${attrs}/>`
const line = (d, color, weight = 1, attrs = '') =>
  path(d, `fill="none" stroke="${color}" stroke-width="${weight}" ${attrs}`)
const group = (body, attrs) => `<g ${attrs}>${body}</g>`
const at = (x, y, body) => group(body, `transform="translate(${round(x)} ${round(y)})" `)
const text = (x, y, label, color, size, tracking, anchor = 'start', weight = 500) =>
  `<text x="${x}" y="${y}" ${fill(color)} font-size="${size}" letter-spacing="${tracking}" text-anchor="${anchor}" font-weight="${weight}">${label}</text>`

function axis(muted, faint) {
  let ticks = ''
  const labels = weeks.map((week, i) => i === 0 || month(weeks[i - 1].date) !== month(week.date))
  for (let i = 0; i < width; i++) {
    if (i === width - 1 && !labels[i]) break
    const end = i >= width - 2
    const mark = labels[i] ? line('M0 0l9 2.8', muted) : line('M0 0l3 1', faint)
    // Leave space for the last label and for calendars starting at a month boundary.
    const dx = end ? -4 : i === 0 && labels[1] ? -23 : 16
    const label = labels[i] ? text(dx, end ? 16 : 9, month(weeks[i].date), muted, 10, 0.7) : ''
    ticks += at(x(i, 7), y(i, 7) + 4 + (end ? 7 : 0), mark + label)
  }
  const crosses = [[32, 232], [134, 183], [225, 113], [408, 62], [536, 112], [600, 37], [809, 205], [409, 332]]
  return ticks + crosses.map(([u, v]) => at(u, v, line('M-4 0h8M0-4v8', muted, 1, 'opacity="0.5"'))).join('')
}

function render(dark) {
  const ink = dark ? '#f2f6fa' : '#171c24'
  const muted = dark ? '#a0b1c4' : '#536173'
  const faint = dark ? '#34404f' : '#d5dce4'
  const green = dark
    ? ['#161b22', '#0e4429', '#006d32', '#26a641', '#39d353']
    : ['#ebedf0', '#9be9a8', '#40c463', '#30a14e', '#216e39']
  const mint = dark ? '#75ffb4' : '#007846'
  const gold = dark ? '#ffda71' : '#f19917'
  const left = dark
    ? ['#232f3a', '#0b3829', '#005026', '#13733a', '#1fa445']
    : ['#cdd7dd', '#64be85', '#229858', '#127543', '#104931']
  const right = dark
    ? ['#101720', '#09291d', '#023821', '#095027', '#127431']
    : ['#b3c4ce', '#409b69', '#17734a', '#0c583a', '#0a3928']
  const edge = dark ? '#b0ffcf' : '#eeffef'
  const glow = dark ? 0.38 : 0.07
  const defs = '<radialGradient id="shine" >' +
    [[0, glow], [0.4, glow * 0.4], [1, 0]].map(([offset, alpha]) =>
      `<stop offset="${offset}" stop-color="${mint}" stop-opacity="${alpha}"/>`).join('') +
    '</radialGradient><path id="roof" d="M-13.5 0 0-4.2 13.5 0 0 4.2Z"/>'
  const css = [
    'text{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}',
    `.rim{fill:none;stroke:${edge};stroke-width:.7;opacity:.46}.empty{opacity:.22}`,
    '.day{animation:tide 8s ease-in-out infinite;opacity:0}',
    '@keyframes tide{0%,18%,100%{opacity:0}6%{opacity:.63}}',
    '.rise{animation:rise 8s ease-in-out infinite}',
    '@keyframes rise{0%,19%,100%{transform:none}6%{transform:translateY(-6px)}}',
    '.pixel{animation:lift 5s ease-in-out infinite}',
    '@keyframes lift{0%{opacity:0;transform:translateY(18px)}35%{opacity:1}100%{opacity:0;transform:translateY(-26px)}}',
    '@media (prefers-reduced-motion:reduce){*{animation:none!important}}',
  ].join('')

  // Reset the seed per theme so the same days have identical particle positions.
  let seed = 11
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32
  function sparks(u, v, high) {
    let result = ''
    if (!high && random() >= 0.051) return result
    for (let i = 0; i < (high ? 3 : 1); i++) {
      const px = u - 13 + random() * 26
      const py = v - 10 - random() * 30
      if (py < 31) continue
      const size = random() < 0.42 ? 3 : 2
      const light = high ? '<circle cx="0" cy="0" r="9" fill="url(#shine)" />' : ''
      const pixel = path(`M0 0h${size}v${size}H0Z`, fill(random() < 0.21 ? gold : mint))
      result += at(px, py, group(light + pixel, phase('pixel', -5 * random())))
    }
    return result
  }

  function column(level, h, high, timing) {
    const faces = path(`M-13.5 0 0 4.2v${h}l-13.5-4.2Z`, fill(left[level])) +
      path(`M0 4.2 13.5 0v${h}L0 ${round(h + 4.2)}Z`, fill(right[level])) +
      `<use href="#roof" ${fill(green[level])}/>` +
      path(`M-13.5 0 0 4.2 13.5 0M0 4.2v${h}`, level ? 'class="rim"' : 'class="rim empty"')
    if (!high) return faces
    // Stationary foot hides the gap when a tower lifts.
    const foot = at(0, h - 7, path('M-13.5 0 0 4.2v7l-13.5-4.2Z', fill(left[level])) +
      path('M0 4.2 13.5 0v7L0 11.2Z', fill(right[level])))
    const strata = Array.from({length: Math.floor((h - 7) / 11)}, (_, z) =>
      `M-13.5 ${(z + 1) * 11}l13.5 4.2 13.5-4.2`).join('')
    const detail = line('M-13.5 0 0-4.2 13.5 0', mint, 0.85) +
      (strata ? line(strata, edge, 0.6, 'opacity="0.25"') : '') +
      `<use href="#roof" fill="#dbffbc" ${phase('day', timing)}/>`
    return foot + group(faces + detail, phase('rise', timing))
  }

  // Paint back to front. All roof highlights on one diagonal share a phase.
  let body = axis(muted, faint)
  let particles = ''
  for (let depth = 1 - width; depth <= 6; depth++) {
    const timing = delay(depth)
    let highlights = ''
    for (let row = 0; row < 7; row++) {
      const cell = weeks[row - depth]?.rows[row]
      if (!cell) continue
      const h = height(cell)
      const top = cell.base - h
      const high = towers.has(cell)
      body += at(cell.x, top, column(cell.level, h, high, timing))
      if (!high) highlights += `M${round(cell.x - 13.5)} ${round(top)}l13.5-4.2 13.5 4.2-13.5 4.2Z`
      particles += sparks(cell.x, top, high)
    }
    body += path(highlights, `fill="#d5ffc1" ${phase('day', timing)}`)
  }
  body += particles
  if (summit.count) {
    const flag = line('M0 0v-30', ink, 1.6) + path('M1-30h18v3h-3v4h3v3H1Z', fill(gold))
    body += at(summit.x, summit.base - height(summit), group(flag, phase('rise', delay(summit.depth))))
  }

  const key = path('M-16 0 0-8 16 0 0 8Z', fill(green[2])) +
    path('M-16 2 0 10v17l-16-8Z', fill(left[2])) +
    path('M0 10 16 2v17L0 27Z', fill(right[2]))
  body += at(36, 41, key) +
    text(70, 48, `${fmt(total)} / ${width}W`, ink, 21, 0.2, 'start', 700) +
    text(71, 69, 'CONTRIBUTIONS', muted, 11, 1.85) +
    text(824, 307, `${lastYear - 2}  →  ${lastYear}`, muted, 11, 1.65, 'end') +
    text(824, 333, history, ink, Math.min(15, Math.floor(490 / history.length)), 0.5, 'end', 600)
  return '<svg xmlns="http://www.w3.org/2000/svg" width="846" height="370" viewBox="0 0 846 370" role="img">' +
    `<title>Voxel terrain</title><desc>${description}</desc><defs>${defs}</defs><style>${css}</style>${body}</svg>\n`
}

mkdirSync(new URL('assets/', root), { recursive: true })
for (const theme of ['light', 'dark']) {
  writeFileSync(new URL(`assets/voxel-terrain-${theme}.svg`, root), render(theme === 'dark'))
}
