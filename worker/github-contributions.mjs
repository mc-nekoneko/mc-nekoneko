// Tokenless GitHub contribution calendar fetcher and strict HTML parser.
// Fetches https://github.com/users/<username>/contributions (includes private
// contributions when enabled on the user's GitHub profile).

const GITHUB_BASE_URL = 'https://github.com'
const MIN_CALENDAR_DAYS = 350
const MAX_CALENDAR_DAYS = 378
const FETCH_TIMEOUT_MS = 15000
const USERNAME_PATTERN = /^[a-z\d](?:[a-z\d]|-(?=[a-z\d])){0,38}$/i

const REQUEST_HEADERS = {
  Accept: 'text/html,application/xhtml+xml',
  'Accept-Language': 'en-US,en;q=0.9',
  'User-Agent': 'Mozilla/5.0 (compatible; VoxelTerrainWorker/1.0)',
}

function stripTags(html) {
  return html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
}

function parseFormattedInt(raw) {
  if (typeof raw !== 'string' || !/^\d{1,3}(?:,\d{3})*$|^\d+$/.test(raw.trim())) {
    return null
  }
  const value = Number(raw.replace(/,/g, ''))
  return Number.isSafeInteger(value) && value >= 0 ? value : null
}

function parseTooltipCount(text) {
  const normalized = stripTags(text)
  if (/^No contributions\b/i.test(normalized)) return 0
  const match = normalized.match(/^([\d,]+)\s+contributions?\b/i)
  if (!match) return null
  return parseFormattedInt(match[1])
}

function getAttr(attrString, name) {
  const pattern = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i')
  const match = attrString.match(pattern)
  return match ? (match[1] ?? match[2]) : null
}

function parseTooltips(html) {
  const tooltips = new Map()
  const regex = /<tool-tip\b([^>]*)>([\s\S]*?)<\/tool-tip>/gi
  for (const match of html.matchAll(regex)) {
    const targetId = getAttr(match[1], 'for')
    if (!targetId) continue
    const count = parseTooltipCount(match[2])
    if (count === null) {
      throw new Error(`Unable to parse contribution tooltip for ${targetId}`)
    }
    tooltips.set(targetId, count)
  }
  return tooltips
}

function parseDailyCells(html, tooltips) {
  const seenDates = new Set()
  const days = []
  const tdRegex = /<td\b([^>]*)>/gi

  for (const match of html.matchAll(tdRegex)) {
    const attrs = match[1]
    const date = getAttr(attrs, 'data-date')
    if (!date) continue
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      throw new Error(`Invalid data-date attribute: ${date}`)
    }
    if (seenDates.has(date)) {
      throw new Error(`Duplicate contribution date: ${date}`)
    }
    seenDates.add(date)

    const levelRaw = getAttr(attrs, 'data-level')
    const level = levelRaw != null && /^[0-4]$/.test(levelRaw) ? Number(levelRaw) : null
    if (level === null) {
      throw new Error(`Invalid data-level for ${date}`)
    }

    const cellId = getAttr(attrs, 'id')
    if (!cellId || !tooltips.has(cellId)) {
      throw new Error(`Missing tooltip for contribution cell ${date}`)
    }
    const count = tooltips.get(cellId)
    days.push({ date, count, level })
  }

  days.sort((a, b) => a.date.localeCompare(b.date))
  return days
}

function validateConsecutiveDates(days) {
  const start = new Date(days[0].date)
  if (Number.isNaN(start.getTime())) {
    throw new Error(`Invalid start date: ${days[0].date}`)
  }
  for (let i = 0; i < days.length; i++) {
    const expected = new Date(start.getTime() + i * 86400000).toISOString().slice(0, 10)
    if (days[i].date !== expected) {
      throw new Error(`Non-consecutive contribution date: expected ${expected}, got ${days[i].date}`)
    }
  }
}

function extractHeadingTotal(html, suffixPattern) {
  const h2Regex = /<h2\b[^>]*>([\s\S]*?)<\/h2>/gi
  const pattern = new RegExp(`([\\d,]+)\\s+contributions?\\s+${suffixPattern}`, 'i')
  for (const match of html.matchAll(h2Regex)) {
    const text = stripTags(match[1])
    const found = text.match(pattern)
    if (found) {
      const value = parseFormattedInt(found[1])
      if (value !== null) return value
    }
  }
  return null
}

function verifyTotalConsistency(dailySum, headingTotal, label) {
  if (headingTotal === null) {
    throw new Error(`Missing contribution total heading for ${label}`)
  }
  if (headingTotal > 0 && dailySum === 0) {
    throw new Error(`Parsed daily sum is 0 while heading reports ${headingTotal} for ${label}`)
  }
  const tolerance = Math.min(50, Math.ceil(headingTotal * 0.02))
  if (Math.abs(dailySum - headingTotal) > tolerance) {
    throw new Error(`Daily sum (${dailySum}) diverges from heading total (${headingTotal}) for ${label}`)
  }
}

export function parseContributionsCalendarHtml(html) {
  if (typeof html !== 'string' || !html.trim()) {
    throw new Error('Empty GitHub contributions HTML response')
  }

  const tooltips = parseTooltips(html)
  const days = parseDailyCells(html, tooltips)

  if (days.length < MIN_CALENDAR_DAYS || days.length > MAX_CALENDAR_DAYS) {
    throw new Error(`Unexpected contribution calendar length: ${days.length} days`)
  }
  validateConsecutiveDates(days)

  const dailySum = days.reduce((sum, day) => sum + day.count, 0)
  const headingTotal = extractHeadingTotal(html, 'in\\s+the\\s+last\\s+year\\b')
  verifyTotalConsistency(dailySum, headingTotal, 'the last year')

  return {
    days,
    total: dailySum,
    headingTotal,
  }
}

export function parseAnnualContributionsHtml(html, year) {
  if (typeof html !== 'string' || !html.trim()) {
    throw new Error(`Empty GitHub contributions HTML response for ${year}`)
  }
  if (!Number.isInteger(year) || year < 2008 || year > 2100) {
    throw new Error(`Invalid contribution year: ${year}`)
  }

  const headingTotal = extractHeadingTotal(html, `in\\s+${year}\\b`)
  if (headingTotal === null) {
    throw new Error(`Missing contribution total heading for ${year}`)
  }

  const tooltips = parseTooltips(html)
  const days = parseDailyCells(html, tooltips)
  const yearDays = days.filter(day => day.date.startsWith(`${year}-`))
  if (yearDays.length < 365 || yearDays.length > 366) {
    throw new Error(`Unexpected annual calendar length for ${year}: ${yearDays.length} days`)
  }
  const dailySum = yearDays.reduce((sum, day) => sum + day.count, 0)
  verifyTotalConsistency(dailySum, headingTotal, String(year))

  return headingTotal
}

async function fetchHtml(url, fetchImpl) {
  const options = { headers: REQUEST_HEADERS }
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    options.signal = AbortSignal.timeout(FETCH_TIMEOUT_MS)
  }
  const response = await fetchImpl(url, options)
  if (!response.ok || response.status !== 200) {
    throw new Error(`GitHub returned HTTP ${response.status} for ${url}`)
  }
  return await response.text()
}

export function yearTotalCacheKey(year) {
  return `year_total:${year}`
}

async function readCachedYearTotal(kv, username, year) {
  if (!kv) return null
  const raw = await kv.get(yearTotalCacheKey(year))
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw)
    if (
      parsed &&
      parsed.username === username &&
      parsed.year === year &&
      Number.isSafeInteger(parsed.total) &&
      parsed.total >= 0
    ) {
      return parsed.total
    }
  } catch {
    return null
  }
  return null
}

async function writeCachedYearTotal(kv, username, year, total, cachedAt) {
  if (!kv) return
  await kv.put(
    yearTotalCacheKey(year),
    JSON.stringify({ username, year, total, cachedAt }),
  )
}

export function isNewYearRolloverWindow(latestDate, now = new Date()) {
  const latestMmDd = typeof latestDate === 'string' ? latestDate.slice(5, 10) : ''
  if (latestMmDd >= '01-01' && latestMmDd <= '01-03') return true
  const utcMonth = now.getUTCMonth() + 1
  const utcDay = now.getUTCDate()
  return utcMonth === 1 && utcDay >= 1 && utcDay <= 3
}

export async function fetchContributionStats({
  username = 'mc-nekoneko',
  kv = null,
  fetchImpl = fetch,
  now = new Date(),
} = {}) {
  if (typeof username !== 'string' || !USERNAME_PATTERN.test(username)) {
    throw new Error(`Invalid GitHub username: ${username}`)
  }

  const encodedUser = encodeURIComponent(username)
  const lastYearUrl = `${GITHUB_BASE_URL}/users/${encodedUser}/contributions`
  const lastYearHtml = await fetchHtml(lastYearUrl, fetchImpl)
  const calendar = parseContributionsCalendarHtml(lastYearHtml)

  const latestDate = calendar.days.at(-1).date
  const currentYear = Number(latestDate.slice(0, 4))
  const targetYears = [currentYear - 2, currentYear - 1, currentYear]
  const rollover = isNewYearRolloverWindow(latestDate, now)
  const fetchedAt = now.toISOString()

  const years = {}
  const fetchedYears = []
  const cachedYears = []

  for (const year of targetYears) {
    const canUseCache = year < currentYear && !(rollover && year === currentYear - 1)
    if (canUseCache) {
      const cached = await readCachedYearTotal(kv, username, year)
      if (cached !== null) {
        years[String(year)] = cached
        cachedYears.push(year)
        continue
      }
    }

    const yearUrl = `${GITHUB_BASE_URL}/users/${encodedUser}/contributions?from=${year}-01-01&to=${year}-12-31`
    const yearHtml = await fetchHtml(yearUrl, fetchImpl)
    const yearTotal = parseAnnualContributionsHtml(yearHtml, year)
    years[String(year)] = yearTotal
    fetchedYears.push(year)

    if (year < currentYear) {
      await writeCachedYearTotal(kv, username, year, yearTotal, fetchedAt)
    }
  }

  return {
    days: calendar.days,
    years,
    total: calendar.total,
    headingTotal: calendar.headingTotal,
    fetchedAt,
    fetchedYears,
    cachedYears,
  }
}
