import assert from 'node:assert/strict'
import test from 'node:test'
import {
  CACHE_CONTROL_NO_STORE,
  CACHE_CONTROL_SVG,
  createWorker,
  KV_KEY_META,
  KV_KEY_SVG_DARK,
  KV_KEY_SVG_LIGHT,
} from '../worker/index.mjs'
import { buildGitHubCalendarHtml, formatInt } from './helpers.mjs'

function makeDays(startDate, count, peakCount = 120) {
  const start = new Date(startDate)
  return Array.from({ length: count }, (_, i) => {
    const date = new Date(start.getTime() + i * 86400000).toISOString().slice(0, 10)
    const c = i === 100 ? peakCount : i % 3 === 0 ? 10 : 0
    const level = c === 0 ? 0 : c < 15 ? 1 : c < 40 ? 2 : c < 80 ? 3 : 4
    return { date, count: c, level }
  })
}

function createMockKv() {
  const store = new Map()
  let reads = 0
  let writes = 0
  return {
    store,
    get reads() { return reads },
    get writes() { return writes },
    async get(key, type) {
      reads++
      if (!store.has(key)) return null
      const val = store.get(key)
      return type === 'json' ? JSON.parse(val) : val
    },
    async put(key, value) {
      writes++
      store.set(key, String(value))
    },
  }
}

function createMockCache() {
  const entries = new Map()
  return {
    entries,
    async match(req) {
      const key = typeof req === 'string' ? req : req.url
      const stored = entries.get(key)
      return stored ? stored.clone() : undefined
    },
    async put(req, res) {
      const key = typeof req === 'string' ? req : req.url
      entries.set(key, res.clone())
    },
  }
}

function createMockCtx() {
  const pending = []
  return {
    waitUntil(p) {
      pending.push(Promise.resolve(p))
    },
    async flush() {
      await Promise.all(pending)
    },
  }
}

function createMockGitHubFetch({ lastYearPeak = 120, y2024 = 2421, y2025 = 4497, y2026 = 9505, failWith = null } = {}) {
  let calls = 0
  const lastYearDays = makeDays('2025-12-14', 366, lastYearPeak)
  const lastYearTotal = lastYearDays.reduce((s, d) => s + d.count, 0)
  const yearTotals = { 2024: y2024, 2025: y2025, 2026: y2026 }

  const fetchImpl = async url => {
    calls++
    if (failWith) return failWith(url)
    const parsed = new URL(url)
    const from = parsed.searchParams.get('from')
    if (!from) {
      return new Response(
        buildGitHubCalendarHtml(lastYearDays, `${formatInt(lastYearTotal)} contributions in the last year`),
        { status: 200 },
      )
    }
    const year = Number(from.slice(0, 4))
    const count = year === 2024 ? 366 : 365
    const days = makeDays(`${year}-01-01`, count, 0).map((d, idx) => ({
      ...d,
      count: idx === 0 ? yearTotals[year] : 0,
      level: idx === 0 ? 4 : 0,
    }))
    return new Response(
      buildGitHubCalendarHtml(days, `${formatInt(yearTotals[year])} contributions in ${year}`),
      { status: 200 },
    )
  }

  return {
    fetchImpl,
    get calls() { return calls },
    lastYearTotal,
  }
}

test('cold start on empty KV generates SVGs on-demand, populates KV + edge cache, and serves ETag/304 & HEAD', async () => {
  const kv = createMockKv()
  const cache = createMockCache()
  const github = createMockGitHubFetch()
  const worker = createWorker({
    fetchImpl: github.fetchImpl,
    cache,
    now: () => new Date('2026-12-16T03:00:00Z'),
  })
  const env = { VOXEL_KV: kv, GITHUB_USERNAME: 'mc-nekoneko', PUBLIC_ORIGIN: 'https://github.nekoneko.dev' }

  // 1. Cold start request triggers on-demand generation
  const ctx1 = createMockCtx()
  const res1 = await worker.fetch(new Request('https://github.nekoneko.dev/voxel-terrain-light.svg'), env, ctx1)
  await ctx1.flush()

  assert.equal(res1.status, 200)
  assert.equal(res1.headers.get('Content-Type'), 'image/svg+xml; charset=utf-8')
  assert.equal(res1.headers.get('Cache-Control'), CACHE_CONTROL_SVG)
  assert.equal(res1.headers.get('X-Content-Type-Options'), 'nosniff')
  const etag = res1.headers.get('ETag')
  assert.match(etag, /^"[0-9a-f]{24}"$/)

  const svg = await res1.text()
  assert.ok(svg.startsWith('<svg '))
  assert.ok(svg.endsWith('</svg>\n'))
  assert.doesNotMatch(svg, /<script\b/i)
  assert.doesNotMatch(svg, /https?:\/\/(?!www\.w3\.org\/2000\/svg)/i)
  assert.doesNotMatch(svg, /[\w.+-]+@[\w.-]+\.[a-z]{2,}/i)
  assert.ok(kv.store.has(KV_KEY_SVG_LIGHT))
  assert.ok(kv.store.has(KV_KEY_SVG_DARK))
  assert.ok(kv.store.has(KV_KEY_META))

  // 2. Second request hits edge cache without calling KV or GitHub
  const kvReadsBefore = kv.reads
  const ghCallsBefore = github.calls
  const res2 = await worker.fetch(new Request('https://github.nekoneko.dev/voxel-terrain-light.svg'), env, createMockCtx())
  assert.equal(res2.status, 200)
  assert.equal(res2.headers.get('ETag'), etag)
  assert.equal(kv.reads, kvReadsBefore)
  assert.equal(github.calls, ghCallsBefore)

  // 3. If-None-Match returns 304 Not Modified (strong and weak ETag)
  const res304 = await worker.fetch(
    new Request('https://github.nekoneko.dev/voxel-terrain-light.svg', { headers: { 'If-None-Match': etag } }),
    env,
    createMockCtx(),
  )
  assert.equal(res304.status, 304)
  assert.equal(res304.headers.get('ETag'), etag)
  assert.equal(res304.headers.get('Cache-Control'), CACHE_CONTROL_SVG)
  assert.equal(await res304.text(), '')

  const res304Weak = await worker.fetch(
    new Request('https://github.nekoneko.dev/voxel-terrain-light.svg', { headers: { 'If-None-Match': `W/${etag}` } }),
    env,
    createMockCtx(),
  )
  assert.equal(res304Weak.status, 304)

  // 4. HEAD returns 200 with SVG headers and empty body
  const resHead = await worker.fetch(
    new Request('https://github.nekoneko.dev/voxel-terrain-dark.svg', { method: 'HEAD' }),
    env,
    createMockCtx(),
  )
  assert.equal(resHead.status, 200)
  assert.equal(resHead.headers.get('Content-Type'), 'image/svg+xml; charset=utf-8')
  assert.equal(resHead.headers.get('Cache-Control'), CACHE_CONTROL_SVG)
  assert.match(resHead.headers.get('ETag'), /^"[0-9a-f]{24}"$/)
  assert.equal(await resHead.text(), '')
})

test('KV hit populates edge cache and returns 304 on If-None-Match', async () => {
  const kv = createMockKv()
  const cache = createMockCache()
  const github = createMockGitHubFetch()
  const worker = createWorker({ fetchImpl: github.fetchImpl, cache })
  const env = { VOXEL_KV: kv, GITHUB_USERNAME: 'mc-nekoneko' }

  // Populate KV via Cron first, then clear edge cache to test KV-hit path
  await worker.scheduled({}, env, createMockCtx())
  cache.entries.clear()
  const ghCallsBefore = github.calls

  const ctx = createMockCtx()
  const res = await worker.fetch(new Request('https://github.nekoneko.dev/voxel-terrain-dark.svg'), env, ctx)
  await ctx.flush()

  assert.equal(res.status, 200)
  assert.equal(github.calls, ghCallsBefore)
  assert.ok(cache.entries.has('https://github.nekoneko.dev/voxel-terrain-dark.svg'))

  const etag = res.headers.get('ETag')
  cache.entries.clear()
  const res304 = await worker.fetch(
    new Request('https://github.nekoneko.dev/voxel-terrain-dark.svg', { headers: { 'If-None-Match': etag } }),
    env,
    createMockCtx(),
  )
  assert.equal(res304.status, 304)
})

test('Cron updates KV and edge cache on success, and preserves existing KV data on GitHub failure', async () => {
  const kv = createMockKv()
  const cache = createMockCache()
  const goodGitHub = createMockGitHubFetch({ lastYearPeak: 150 })
  const goodWorker = createWorker({
    fetchImpl: goodGitHub.fetchImpl,
    cache,
    now: () => new Date('2026-12-16T03:00:00Z'),
  })
  const env = { VOXEL_KV: kv, GITHUB_USERNAME: 'mc-nekoneko', PUBLIC_ORIGIN: 'https://github.nekoneko.dev' }

  await goodWorker.scheduled({}, env, createMockCtx())
  const originalLight = kv.store.get(KV_KEY_SVG_LIGHT)
  const originalDark = kv.store.get(KV_KEY_SVG_DARK)
  const originalMeta = kv.store.get(KV_KEY_META)
  assert.ok(originalLight && originalDark && originalMeta)
  assert.equal(JSON.parse(originalMeta).source, 'cron')

  // Simulate GitHub returning 503 during next Cron run
  const failingWorker503 = createWorker({
    fetchImpl: async () => new Response('Service Unavailable', { status: 503 }),
    cache,
    now: () => new Date('2026-12-16T06:00:00Z'),
  })
  await failingWorker503.scheduled({}, env, createMockCtx())

  assert.equal(kv.store.get(KV_KEY_SVG_LIGHT), originalLight)
  assert.equal(kv.store.get(KV_KEY_SVG_DARK), originalDark)
  assert.equal(kv.store.get(KV_KEY_META), originalMeta)

  // Simulate GitHub returning corrupted HTML during next Cron run
  const failingWorkerHtml = createWorker({
    fetchImpl: async () => new Response('<html><body>broken markup</body></html>', { status: 200 }),
    cache,
    now: () => new Date('2026-12-16T09:00:00Z'),
  })
  await failingWorkerHtml.scheduled({}, env, createMockCtx())

  assert.equal(kv.store.get(KV_KEY_SVG_LIGHT), originalLight)
  assert.equal(kv.store.get(KV_KEY_SVG_DARK), originalDark)
  assert.equal(kv.store.get(KV_KEY_META), originalMeta)
})

test('cold start returns 503 with Cache-Control: no-store when KV is empty and GitHub fails', async () => {
  const kv = createMockKv()
  const cache = createMockCache()
  const worker = createWorker({
    fetchImpl: async () => new Response('Bad Gateway', { status: 502 }),
    cache,
  })
  const env = { VOXEL_KV: kv, GITHUB_USERNAME: 'mc-nekoneko' }

  const res = await worker.fetch(new Request('https://github.nekoneko.dev/voxel-terrain-light.svg'), env, createMockCtx())
  assert.equal(res.status, 503)
  assert.equal(res.headers.get('Cache-Control'), CACHE_CONTROL_NO_STORE)
  assert.equal(cache.entries.size, 0)
  assert.equal(kv.store.size, 0)
})

test('/health, /, 404, and 405 endpoints behave cleanly with no private data', async () => {
  const kv = createMockKv()
  const cache = createMockCache()
  const github = createMockGitHubFetch({ lastYearPeak: 208 })
  const worker = createWorker({
    fetchImpl: github.fetchImpl,
    cache,
    now: () => new Date('2026-12-16T03:00:00Z'),
  })
  const env = { VOXEL_KV: kv, GITHUB_USERNAME: 'mc-nekoneko' }

  // Uninitialized health check returns 503 no-store
  const healthBefore = await worker.fetch(new Request('https://github.nekoneko.dev/health'), env, createMockCtx())
  assert.equal(healthBefore.status, 503)
  assert.equal(healthBefore.headers.get('Cache-Control'), CACHE_CONTROL_NO_STORE)

  // Populate via Cron
  await worker.scheduled({}, env, createMockCtx())

  const health = await worker.fetch(new Request('https://github.nekoneko.dev/health'), env, createMockCtx())
  assert.equal(health.status, 200)
  assert.equal(health.headers.get('Cache-Control'), CACHE_CONTROL_NO_STORE)
  const healthBody = await health.json()
  assert.equal(healthBody.status, 'ok')
  assert.equal(healthBody.updatedAt, '2026-12-16T03:00:00.000Z')
  assert.equal(healthBody.total, github.lastYearTotal)
  assert.deepEqual(healthBody.years, { '2024': 2421, '2025': 4497, '2026': 9505 })
  assert.equal(healthBody.dayCount, 366)
  assert.equal(healthBody.peakCount, 208)
  assert.equal(healthBody.source, 'cron')
  assert.equal(healthBody.etags, undefined)

  const healthHead = await worker.fetch(new Request('https://github.nekoneko.dev/health', { method: 'HEAD' }), env, createMockCtx())
  assert.equal(healthHead.status, 200)
  assert.equal(await healthHead.text(), '')

  const rootRes = await worker.fetch(new Request('https://github.nekoneko.dev/'), env, createMockCtx())
  assert.equal(rootRes.status, 200)
  const rootText = await rootRes.text()
  assert.doesNotMatch(rootText, /@/)
  assert.match(rootText, /\/voxel-terrain-light\.svg/)

  const notFound = await worker.fetch(new Request('https://github.nekoneko.dev/unknown'), env, createMockCtx())
  assert.equal(notFound.status, 404)
  assert.equal(notFound.headers.get('Cache-Control'), CACHE_CONTROL_NO_STORE)

  const methodNotAllowed = await worker.fetch(
    new Request('https://github.nekoneko.dev/voxel-terrain-light.svg', { method: 'POST' }),
    env,
    createMockCtx(),
  )
  assert.equal(methodNotAllowed.status, 405)
  assert.equal(methodNotAllowed.headers.get('Allow'), 'GET, HEAD')
})
