// Pure ES module for rendering the 3D isometric voxel contribution terrain SVG.
// Shared by the local CLI (scripts/generate-voxel.mjs) and the Cloudflare Worker.

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']

function assertCondition(condition, message) {
  if (!condition) throw new Error(message)
}

const validCount = n => Number.isSafeInteger(n) && n >= 0
const fmt = n => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
const month = date => MONTHS[Number(date.slice(5, 7)) - 1]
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

export function prepareVoxelModel(stats) {
  assertCondition(stats && typeof stats === 'object', 'Missing contribution stats object')
  const { days, years = {} } = stats
  assertCondition(Array.isArray(days) && days.length > 0, 'Missing contribution calendar')
  assertCondition(years && typeof years === 'object' && !Array.isArray(years), 'Invalid calendar-year totals')

  // Sunday starts a column. Empty cells in the first and last weeks stay empty.
  const firstDate = days[0]?.date
  assertCondition(typeof firstDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(firstDate), 'Invalid start date')
  const start = new Date(firstDate)
  assertCondition(!Number.isNaN(start.getTime()), 'Invalid start date')
  const offset = start.getUTCDay()
  const width = Math.ceil((offset + days.length) / 7)
  assertCondition(width <= 54, 'Expected at most one year of calendar weeks')

  const weeks = Array.from({ length: width }, () => ({ rows: [], count: 0 }))
  // Weeks run down-right and weekdays down-left. Equal-depth diamonds
  // only touch at a vertex, so increasing week + row is a painter's order.
  const origin = width === 54 ? 105.75 : 112.5
  const x = (week, row) => origin + 13.5 * (week - row)
  const y = (week, row) => 72 + 4.2 * (week + row)

  const cells = days.map(({ date, count, level }, index) => {
    const expected = new Date(start.getTime() + index * 86400000).toISOString().slice(0, 10)
    assertCondition(date === expected, 'Expected consecutive ISO dates')
    assertCondition(validCount(count) && Number.isInteger(level) && level >= 0 && level <= 4, `Invalid day ${date}`)
    const column = Math.floor((offset + index) / 7)
    const row = (offset + index) % 7
    const cell = { date, count, level, x: x(column, row), base: y(column, row), depth: column + row }
    const week = weeks[column]
    week.date ??= date
    week.count += count
    week.rows[row] = cell
    return cell
  })

  const total = weeks.reduce((sum, w) => sum + w.count, 0)
  assertCondition(validCount(total), 'Total exceeds the safe integer range')
  const peak = weeks.reduce((a, b) => a.count >= b.count ? a : b)
  const ranked = [...cells].sort((a, b) => b.count - a.count)
  const summit = ranked[0] // Stable sort picks the earliest day in a tie.
  const description = `${fmt(total)} contributions, ${days[0].date} to ${days.at(-1).date}. Weekly peak ${peak.count} starting ${peak.date}. Highest day ${summit.count}.`

  const lastYear = Number(days.at(-1).date.slice(0, 4))
  const yearsShown = [lastYear - 2, lastYear - 1, lastYear].filter(year => years[year] != null)
  const totals = yearsShown.map(year => years[year])
  assertCondition(totals.every(validCount), 'Invalid calendar-year totals')
  const growth = totals.length > 1 && totals[0] ? `  ·  ×${(totals.at(-1) / totals[0]).toFixed(1)}` : ''
  const history = totals.map(fmt).join(' → ') + growth

  // Reserve the upper right for the count, including the entire 6px lift
  // and the pennant. Apply one scale to the whole landscape.
  let scale = 0.64
  for (const cell of cells) {
    if (!cell.count) continue
    const clearance = (cell === summit ? 48 : 22) + (cell.x >= 563 ? 76 : 0)
    scale = Math.min(scale, Math.min(140, cell.base - clearance - 9) / cell.count)
  }
  const height = cell => 9 + Math.round(cell.count * scale)
  const delay = depth => 0.1 * depth - 3.45

  // Limit animated towers and their particles even on very busy calendars.
  const towers = new Set(ranked.slice(0, 32).filter(cell => cell.count >= 75))
  if (summit.count) towers.add(summit)

  // Locate each new month within its week, even when January starts
  // mid-column. Keep the two ends and year transitions first when crowded.
  const labels = []
  for (const [index, day] of days.entries()) {
    const year = day.date.slice(0, 4)
    const previous = days[index - 1]?.date
    if (previous?.slice(0, 7) === day.date.slice(0, 7)) continue
    const week = index === 0 ? 0 : Math.min(width - 1, (offset + index) / 7)
    labels.push({ week, year, month: month(day.date), showYear: previous?.slice(0, 4) !== year })
  }
  labels.at(-1).showYear = true

  const normalizedYears = Object.fromEntries(yearsShown.map(year => [String(year), years[year]]))

  return {
    days,
    width,
    weeks,
    x,
    y,
    cells,
    total,
    peak,
    summit,
    description,
    yearsShown,
    totals,
    history,
    height,
    delay,
    towers,
    labels,
    meta: {
      total,
      dayCount: days.length,
      startDate: days[0].date,
      endDate: days.at(-1).date,
      weeks: width,
      peakDate: summit.date,
      peakCount: summit.count,
      weeklyPeakDate: peak.date,
      weeklyPeakCount: peak.count,
      years: normalizedYears,
    },
  }
}

function renderAxis(model, muted, faint, accent, compact) {
  const { labels, width, x, y } = model
  let ticks = ''
  const visible = labels.filter(label => label.showYear || (
    (!compact || ['MAR', 'JUN', 'SEP', 'DEC'].includes(label.month)) &&
    labels.every(other => !other.showYear || Math.abs(other.week - label.week) >= 2.6)
  ))
  // Leave room for the final year below the front edge, even if the
  // calendar ends on January 1. Move adjacent labels together as needed.
  const spacing = compact ? 68 : 53
  const firstX = compact ? 33 : 27
  const lastX = compact ? 682 : 723
  let previousX = firstX - spacing
  for (const [i, label] of visible.entries()) {
    const u = x(label.week, 6)
    const limit = lastX - spacing * (visible.length - 1 - i)
    const cx = Math.min(limit, Math.max(i ? u : firstX, previousX + spacing))
    previousX = cx
    const color = label.showYear ? accent : muted
    const v = y(label.week, 6) + (compact ? 13 : 10)
    ticks += at(u, v, line(`M0 0l${round(cx - u)} ${round((compact ? 4 : 7) + (cx - u) * 4.2 / 13.5)}`, color, label.showYear ? 1.7 : 1))
    const baseline = v + 21 + (cx - u) * 4.2 / 13.5
    ticks += at(cx, baseline, text(0, 0, label.month, color, compact ? 17 : 11, 0.7, 'middle', 600) +
      (label.showYear ? text(0, compact ? 26 : 18, label.year, accent, compact ? 23 : 16, 0.3, 'middle', 700) : ''))
  }
  if (compact) return ticks
  for (let i = 0; i < width; i++) {
    if (visible.every(label => Math.abs(label.week - i) > 0.55)) {
      ticks += at(x(i, 6), y(i, 6) + 9, line('M0 0v3', faint))
    }
  }
  return ticks
}

export function renderVoxelSvg(model, dark = false) {
  const { width, weeks, cells, total, summit, description, yearsShown, totals, history, height, delay, towers } = model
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
    '.compact{display:none}@media(max-width:575px){.wide{display:none}.compact{display:inline}}',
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
  const flagTop = summit.base - height(summit) - 36
  function sparks(u, high) {
    let result = ''
    if (!total) return result
    if (!high && random() >= 0.051) return result
    for (let i = 0; i < (high ? 3 : 1); i++) {
      const px = u - 13 + random() * 26
      // Clear every nearby roof through the entire particle cycle.
      const skyline = Math.min(...cells.filter(cell => Math.abs(cell.x - px) < 23)
        .map(cell => cell.base - height(cell) - (towers.has(cell) ? 6 : 0)))
      const py = skyline - 32 - random() * 15
      // Include the moving glow in the clearance, not just the pixel.
      if (py < 36 || px < 10 || px > 836 || (px > 574 && py < 117)) continue
      if (px > summit.x - 11 && px < summit.x + 29 && py + 27 >= flagTop && py - 35 <= flagTop + 36) continue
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
    const strata = Array.from({ length: Math.floor((h - 7) / 11) }, (_, z) =>
      `M-13.5 ${(z + 1) * 11}l13.5 4.2 13.5-4.2`).join('')
    const detail = line('M-13.5 0 0-4.2 13.5 0', mint, 0.85) +
      (strata ? line(strata, edge, 0.6, 'opacity="0.25"') : '') +
      `<use href="#roof" fill="#dbffbc" ${phase('day', timing)}/>`
    return foot + group(faces + detail, phase('rise', timing))
  }

  // Paint back to front. All roof highlights on one diagonal share a phase.
  const crosses = [[35, 43], [108, 236], [225, 279], [463, 33], [548, 80], [808, 153], [417, 319]]
  let body = group(renderAxis(model, muted, faint, mint, false), 'class="wide"') +
    group(renderAxis(model, muted, faint, mint, true), 'class="compact"')
  body += crosses.map(([u, v]) =>
    at(u, v, line('M-4 0h8M0-4v8', muted, 1, 'opacity="0.5"'))).join('')
  let particles = ''
  for (let depth = 0; depth <= width - 1 + 6; depth++) {
    const timing = delay(depth)
    let highlights = ''
    for (let row = 0; row < 7; row++) {
      const cell = weeks[depth - row]?.rows[row]
      if (!cell) continue
      const h = height(cell)
      const top = cell.base - h
      const high = towers.has(cell)
      body += at(cell.x, top, column(cell.level, h, high, timing))
      if (!high) highlights += `M${round(cell.x - 13.5)} ${round(top)}l13.5-4.2 13.5 4.2-13.5 4.2Z`
      particles += sparks(cell.x, high)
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
  const headline = `${fmt(total)} / ${width}W`
  const span = totals.length === 1 ? yearsShown[0] : `${yearsShown[0]}  →  ${yearsShown.at(-1)}`
  for (const compact of [false, true]) {
    const titleSize = Math.min(compact ? 24 : 21, Math.floor(255 / headline.length))
    const historySize = Math.min(compact ? 19 : 15, Math.floor(490 / (history.length || 1)))
    let stats = at(631, 41, key) +
      text(665, 48, headline, ink, titleSize, 0.2, 'start', 700) +
      text(666, 69, 'CONTRIBUTIONS', muted, compact ? 16 : 11, 1.85)
    if (totals.length) {
      stats += text(22, 307, span, muted, compact ? 17 : 11, 1.65) +
        text(22, 333, history, ink, historySize, 0.5, 'start', 600)
    }
    body += group(stats, compact ? 'class="compact"' : 'class="wide"')
  }
  return '<svg xmlns="http://www.w3.org/2000/svg" width="846" height="370" viewBox="0 0 846 370" role="img">' +
    `<title>Voxel terrain</title><desc>${description}</desc><defs>${defs}</defs><style>${css}</style>${body}</svg>\n`
}

export function renderVoxelTerrain(stats, { dark = false } = {}) {
  return renderVoxelSvg(prepareVoxelModel(stats), dark)
}

export function renderVoxelTerrains(stats) {
  const model = prepareVoxelModel(stats)
  return {
    light: renderVoxelSvg(model, false),
    dark: renderVoxelSvg(model, true),
    meta: model.meta,
  }
}
