import assert from 'node:assert/strict'
import test from 'node:test'
import {
  fetchContributionStats,
  isNewYearRolloverWindow,
  parseAnnualContributionsHtml,
  parseContributionsCalendarHtml,
  yearTotalCacheKey,
} from '../worker/github-contributions.mjs'
import { buildGitHubCalendarHtml, formatInt, makeDays } from './helpers.mjs'

function createMemoryKv() {
  const store = new Map()
  return {
    store,
    async get(key, type) {
      if (!store.has(key)) return null
      const val = store.get(key)
      return type === 'json' ? JSON.parse(val) : val
    },
    async put(key, value) {
      store.set(key, String(value))
    },
  }
}

test('parseContributionsCalendarHtml parses No / 1 / N / comma-formatted counts and sorts by date', () => {
  const days = makeDays('2025-12-14', 366, i => {
    if (i === 0) return 0
    if (i === 1) return 1
    if (i === 100) return 1234
    if (i === 200) return 8349
    return 0
  })
  const expectedTotal = days.reduce((s, d) => s + d.count, 0) // 9,584
  assert.equal(expectedTotal, 9584)

  const html = buildGitHubCalendarHtml(days, '9,584 contributions in the last year')
  const parsed = parseContributionsCalendarHtml(html)

  assert.equal(parsed.days.length, 366)
  assert.equal(parsed.total, 9584)
  assert.equal(parsed.headingTotal, 9584)
  assert.equal(parsed.days[0].date, '2025-12-14')
  assert.equal(parsed.days[0].count, 0)
  assert.equal(parsed.days[1].count, 1)
  assert.equal(parsed.days[100].count, 1234)
  assert.equal(parsed.days.at(-1).date, '2026-12-14')
})

test('parseContributionsCalendarHtml rejects malformed, short, duplicate, or inconsistent HTML', () => {
  assert.throws(() => parseContributionsCalendarHtml(''), /Empty/)
  assert.throws(() => parseContributionsCalendarHtml('<html><body>Not GitHub</body></html>'), /Unexpected contribution calendar length/)

  const shortDays = makeDays('2026-01-01', 100, () => 1)
  assert.throws(
    () => parseContributionsCalendarHtml(buildGitHubCalendarHtml(shortDays, '100 contributions in the last year')),
    /Unexpected contribution calendar length/,
  )

  const validDays = makeDays('2025-12-14', 365, () => 2)
  const missingHeadingHtml = buildGitHubCalendarHtml(validDays, 'Something else entirely')
  assert.throws(() => parseContributionsCalendarHtml(missingHeadingHtml), /Missing contribution total heading/)

  const mismatchedHeadingHtml = buildGitHubCalendarHtml(validDays, '9,999 contributions in the last year')
  assert.throws(() => parseContributionsCalendarHtml(mismatchedHeadingHtml), /diverges from heading total/)

  const duplicateHtml = buildGitHubCalendarHtml(validDays, '730 contributions in the last year')
    .replace('data-date="2025-12-15"', 'data-date="2025-12-14"')
  assert.throws(() => parseContributionsCalendarHtml(duplicateHtml), /Duplicate contribution date/)

  const missingTipHtml = buildGitHubCalendarHtml(validDays, '730 contributions in the last year')
    .replace(/<tool-tip[^>]*for="contribution-day-component-0-0"[^>]*>.*?<\/tool-tip>/, '')
  assert.throws(() => parseContributionsCalendarHtml(missingTipHtml), /Missing tooltip/)
})

test('parseAnnualContributionsHtml parses calendar-year totals and rejects mismatches', () => {
  const days2025 = makeDays('2025-01-01', 365, i => (i === 10 ? 4497 : 0))
  const html2025 = buildGitHubCalendarHtml(days2025, '4,497 contributions in 2025')
  assert.equal(parseAnnualContributionsHtml(html2025, 2025), 4497)

  const leapDays2024 = makeDays('2024-01-01', 366, i => (i === 5 ? 2421 : 0))
  const html2024 = buildGitHubCalendarHtml(leapDays2024, '2,421 contributions in 2024')
  assert.equal(parseAnnualContributionsHtml(html2024, 2024), 2421)

  assert.throws(
    () => parseAnnualContributionsHtml(html2025, 2024),
    /Missing contribution total heading for 2024/,
  )
})

test('fetchContributionStats caches past years in KV so subsequent Cron runs make only 2 requests', async () => {
  const kv = createMemoryKv()
  const requests = []

  const lastYearDays = makeDays('2025-12-14', 366, i => (i === 50 ? 9500 : 0))
  const yearDays = {
    2024: makeDays('2024-01-01', 366, i => (i === 1 ? 2421 : 0)),
    2025: makeDays('2025-01-01', 365, i => (i === 1 ? 4497 : 0)),
    2026: makeDays('2026-01-01', 365, i => (i === 1 ? 9505 : 0)),
  }

  const fetchImpl = async url => {
    requests.push(url)
    const parsed = new URL(url)
    const from = parsed.searchParams.get('from')
    if (!from) {
      return new Response(buildGitHubCalendarHtml(lastYearDays, '9,500 contributions in the last year'), { status: 200 })
    }
    const year = Number(from.slice(0, 4))
    const total = yearDays[year].reduce((s, d) => s + d.count, 0)
    return new Response(buildGitHubCalendarHtml(yearDays[year], `${formatInt(total)} contributions in ${year}`), { status: 200 })
  }

  // First run: populates past-year KV cache (4 requests: last year + 2024, 2025, 2026).
  const first = await fetchContributionStats({
    username: 'mc-nekoneko',
    kv,
    fetchImpl,
    now: new Date('2026-12-16T03:00:00Z'),
  })
  assert.equal(requests.length, 4)
  assert.deepEqual(first.years, { '2024': 2421, '2025': 4497, '2026': 9505 })
  assert.deepEqual(first.fetchedYears, [2024, 2025, 2026])
  assert.deepEqual(first.cachedYears, [])
  assert.ok(kv.store.has(yearTotalCacheKey(2024)))
  assert.ok(kv.store.has(yearTotalCacheKey(2025)))
  assert.ok(!kv.store.has(yearTotalCacheKey(2026)))

  // Second run: only 2 requests (last year + current year 2026).
  requests.length = 0
  const second = await fetchContributionStats({
    username: 'mc-nekoneko',
    kv,
    fetchImpl,
    now: new Date('2026-12-16T06:00:00Z'),
  })
  assert.equal(requests.length, 2)
  assert.deepEqual(second.years, { '2024': 2421, '2025': 4497, '2026': 9505 })
  assert.deepEqual(second.fetchedYears, [2026])
  assert.deepEqual(second.cachedYears, [2024, 2025])
})

test('fetchContributionStats slides year window and refreshes prior year on Jan 1-3 rollover', async () => {
  assert.equal(isNewYearRolloverWindow('2027-01-02', new Date('2027-01-02T03:00:00Z')), true)
  assert.equal(isNewYearRolloverWindow('2027-01-04', new Date('2027-01-04T03:00:00Z')), false)

  const kv = createMemoryKv()
  await kv.put(yearTotalCacheKey(2025), JSON.stringify({ username: 'mc-nekoneko', year: 2025, total: 4497 }))
  await kv.put(yearTotalCacheKey(2026), JSON.stringify({ username: 'mc-nekoneko', year: 2026, total: 9500 }))

  const requests = []
  const lastYearDays = makeDays('2026-01-03', 365, i => (i === 10 ? 9600 : 0))
  const yearDays = {
    2026: makeDays('2026-01-01', 365, i => (i === 1 ? 9777 : 0)),
    2027: makeDays('2027-01-01', 365, i => (i === 1 ? 42 : 0)),
  }

  const fetchImpl = async url => {
    requests.push(url)
    const parsed = new URL(url)
    const from = parsed.searchParams.get('from')
    if (!from) {
      return new Response(buildGitHubCalendarHtml(lastYearDays, '9,600 contributions in the last year'), { status: 200 })
    }
    const year = Number(from.slice(0, 4))
    const total = yearDays[year].reduce((s, d) => s + d.count, 0)
    return new Response(buildGitHubCalendarHtml(yearDays[year], `${formatInt(total)} contributions in ${year}`), { status: 200 })
  }

  // On Jan 2, 2027: 2025 is read from cache, 2026 is re-fetched and re-cached, 2027 is fetched.
  const result = await fetchContributionStats({
    username: 'mc-nekoneko',
    kv,
    fetchImpl,
    now: new Date('2027-01-02T03:00:00Z'),
  })

  assert.equal(requests.length, 3)
  assert.deepEqual(result.years, { '2025': 4497, '2026': 9777, '2027': 42 })
  assert.deepEqual(result.cachedYears, [2025])
  assert.deepEqual(result.fetchedYears, [2026, 2027])
  assert.equal(JSON.parse(kv.store.get(yearTotalCacheKey(2026))).total, 9777)
})
