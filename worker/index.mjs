// Cloudflare Worker serving dynamically updated 3D isometric voxel terrain SVGs.
// Updated every 3 hours via Cron Trigger into KV, served through 2-layer cache
// (Edge Cache API + KV) with 3h Cache-Control and ETag / 304 support.

import { renderVoxelTerrains } from '../scripts/voxel-core.mjs'
import { fetchContributionStats } from './github-contributions.mjs'

export const KV_KEY_SVG_LIGHT = 'svg:light'
export const KV_KEY_SVG_DARK = 'svg:dark'
export const KV_KEY_META = 'meta:latest'

export const CACHE_CONTROL_SVG = 'public, max-age=10800, s-maxage=10800, stale-while-revalidate=86400'
export const CACHE_CONTROL_NO_STORE = 'no-store'
export const DEFAULT_USERNAME = 'mc-nekoneko'
export const DEFAULT_ORIGIN = 'https://github.nekoneko.dev'

const SVG_ROUTES = {
  '/voxel-terrain-light.svg': { theme: 'light', kvKey: KV_KEY_SVG_LIGHT },
  '/voxel-terrain-dark.svg': { theme: 'dark', kvKey: KV_KEY_SVG_DARK },
}

export async function computeEtag(content) {
  const bytes = new TextEncoder().encode(content)
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  const hex = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('')
  return `"${hex.slice(0, 24)}"`
}

export function etagMatches(ifNoneMatch, etag) {
  if (!ifNoneMatch || !etag) return false
  const target = etag.replace(/^W\//, '').trim()
  return ifNoneMatch.split(',').some(part => {
    const token = part.trim()
    if (token === '*') return true
    return token.replace(/^W\//, '').trim() === target
  })
}

function assertSafeSvg(svg, label) {
  if (typeof svg !== 'string' || !svg.startsWith('<svg ') || !svg.endsWith('</svg>\n')) {
    throw new Error(`Rendered ${label} SVG failed structural check`)
  }
  if (/<script\b/i.test(svg)) {
    throw new Error(`Rendered ${label} SVG contains disallowed script tag`)
  }
}

function buildSvgHeaders(etag) {
  return new Headers({
    'Content-Type': 'image/svg+xml; charset=utf-8',
    'Cache-Control': CACHE_CONTROL_SVG,
    ETag: etag,
    'X-Content-Type-Options': 'nosniff',
  })
}

function buildSvgResponse(svg, etag, { method = 'GET', ifNoneMatch = null } = {}) {
  const headers = buildSvgHeaders(etag)
  if (etagMatches(ifNoneMatch, etag)) {
    return new Response(null, { status: 304, headers })
  }
  return new Response(method === 'HEAD' ? null : svg, { status: 200, headers })
}

function jsonResponse(payload, { status = 200, cacheControl = CACHE_CONTROL_NO_STORE, method = 'GET', extraHeaders = {} } = {}) {
  const headers = new Headers({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': cacheControl,
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders,
  })
  const body = method === 'HEAD' ? null : `${JSON.stringify(payload, null, 2)}\n`
  return new Response(body, { status, headers })
}

function canonicalCacheKey(origin, pathname) {
  return new Request(new URL(pathname, origin).toString(), { method: 'GET' })
}

function resolveCache(overrideCache) {
  if (overrideCache !== undefined) return overrideCache
  return typeof caches !== 'undefined' && caches?.default ? caches.default : null
}

async function putSvgInEdgeCache(cache, origin, pathname, svg, etag) {
  if (!cache) return
  const key = canonicalCacheKey(origin, pathname)
  const response = buildSvgResponse(svg, etag, { method: 'GET' })
  await cache.put(key, response)
}

export async function refreshVoxelTerrain(env, {
  source = 'cron',
  origin = env?.PUBLIC_ORIGIN || DEFAULT_ORIGIN,
  cache = resolveCache(),
  fetchImpl = fetch,
  now = new Date(),
} = {}) {
  const kv = env?.VOXEL_KV
  if (!kv) {
    throw new Error('Missing VOXEL_KV binding')
  }
  const username = env?.GITHUB_USERNAME || DEFAULT_USERNAME

  // Fetch, strictly validate, and render BEFORE mutating KV so errors never corrupt stored SVGs.
  const stats = await fetchContributionStats({ username, kv, fetchImpl, now })
  const { light, dark, meta: renderedMeta } = renderVoxelTerrains(stats)
  assertSafeSvg(light, 'light')
  assertSafeSvg(dark, 'dark')

  const [lightEtag, darkEtag] = await Promise.all([
    computeEtag(light),
    computeEtag(dark),
  ])

  const meta = {
    updatedAt: stats.fetchedAt,
    total: renderedMeta.total,
    years: renderedMeta.years,
    dayCount: renderedMeta.dayCount,
    startDate: renderedMeta.startDate,
    endDate: renderedMeta.endDate,
    peakDate: renderedMeta.peakDate,
    peakCount: renderedMeta.peakCount,
    source,
    etags: {
      light: lightEtag,
      dark: darkEtag,
    },
  }

  await Promise.all([
    kv.put(KV_KEY_SVG_LIGHT, light),
    kv.put(KV_KEY_SVG_DARK, dark),
    kv.put(KV_KEY_META, JSON.stringify(meta)),
  ])

  await Promise.all([
    putSvgInEdgeCache(cache, origin, '/voxel-terrain-light.svg', light, lightEtag),
    putSvgInEdgeCache(cache, origin, '/voxel-terrain-dark.svg', dark, darkEtag),
  ])

  return { light, dark, meta }
}

function scheduleWork(ctx, promise) {
  if (ctx && typeof ctx.waitUntil === 'function') {
    ctx.waitUntil(promise)
  } else {
    void promise
  }
}

export function createWorker({ fetchImpl = fetch, cache: cacheOverride, now = () => new Date() } = {}) {
  return {
    async fetch(request, env, ctx) {
      const method = request.method.toUpperCase()
      if (method !== 'GET' && method !== 'HEAD') {
        return jsonResponse(
          { error: 'Method not allowed' },
          { status: 405, extraHeaders: { Allow: 'GET, HEAD' } },
        )
      }

      const url = new URL(request.url)
      const pathname = url.pathname

      if (pathname === '/') {
        return jsonResponse(
          {
            service: 'voxel-terrain',
            endpoints: [
              '/voxel-terrain-light.svg',
              '/voxel-terrain-dark.svg',
              '/health',
            ],
          },
          { status: 200, cacheControl: 'public, max-age=3600', method },
        )
      }

      if (pathname === '/health') {
        const kv = env?.VOXEL_KV
        const meta = kv ? await kv.get(KV_KEY_META, 'json') : null
        if (!meta) {
          return jsonResponse(
            { status: 'uninitialized', error: 'No cached terrain available yet' },
            { status: 503, cacheControl: CACHE_CONTROL_NO_STORE, method },
          )
        }
        return jsonResponse(
          {
            status: 'ok',
            updatedAt: meta.updatedAt,
            total: meta.total,
            years: meta.years,
            dayCount: meta.dayCount,
            startDate: meta.startDate,
            endDate: meta.endDate,
            peakDate: meta.peakDate,
            peakCount: meta.peakCount,
            source: meta.source,
          },
          { status: 200, cacheControl: CACHE_CONTROL_NO_STORE, method },
        )
      }

      const route = SVG_ROUTES[pathname]
      if (!route) {
        return jsonResponse(
          { error: 'Not found' },
          { status: 404, cacheControl: CACHE_CONTROL_NO_STORE, method },
        )
      }

      const edgeCache = resolveCache(cacheOverride)
      const cacheKey = canonicalCacheKey(url.origin, pathname)
      const ifNoneMatch = request.headers.get('If-None-Match')

      // Layer 1: Edge Cache API
      if (edgeCache) {
        const cached = await edgeCache.match(cacheKey)
        if (cached) {
          const cachedEtag = cached.headers.get('ETag')
          if (etagMatches(ifNoneMatch, cachedEtag)) {
            return new Response(null, { status: 304, headers: buildSvgHeaders(cachedEtag) })
          }
          if (method === 'HEAD') {
            return new Response(null, { status: 200, headers: buildSvgHeaders(cachedEtag) })
          }
          return new Response(cached.body, { status: 200, headers: buildSvgHeaders(cachedEtag) })
        }
      }

      // Layer 2: Pre-rendered SVG in KV
      const kv = env?.VOXEL_KV
      if (kv) {
        const [svg, meta] = await Promise.all([
          kv.get(route.kvKey),
          kv.get(KV_KEY_META, 'json'),
        ])
        if (svg) {
          const etag = meta?.etags?.[route.theme] || await computeEtag(svg)
          const response = buildSvgResponse(svg, etag, { method, ifNoneMatch })
          if (edgeCache) {
            scheduleWork(ctx, putSvgInEdgeCache(edgeCache, url.origin, pathname, svg, etag))
          }
          return response
        }
      }

      // Layer 3: Cold start fallback (only when KV is empty)
      try {
        const refreshed = await refreshVoxelTerrain(env, {
          source: 'on-demand',
          origin: url.origin,
          cache: edgeCache,
          fetchImpl,
          now: now(),
        })
        const svg = refreshed[route.theme]
        const etag = refreshed.meta.etags[route.theme]
        return buildSvgResponse(svg, etag, { method, ifNoneMatch })
      } catch (err) {
        console.error('[voxel-worker] on-demand refresh failed:', err instanceof Error ? err.message : String(err))
        return jsonResponse(
          { error: 'Service temporarily unavailable' },
          { status: 503, cacheControl: CACHE_CONTROL_NO_STORE, method },
        )
      }
    },

    async scheduled(_event, env, ctx) {
      const edgeCache = resolveCache(cacheOverride)
      const origin = env?.PUBLIC_ORIGIN || DEFAULT_ORIGIN
      const task = refreshVoxelTerrain(env, {
        source: 'cron',
        origin,
        cache: edgeCache,
        fetchImpl,
        now: now(),
      }).catch(err => {
        console.error(
          '[voxel-worker] scheduled refresh failed; existing KV data preserved:',
          err instanceof Error ? err.message : String(err),
        )
      })
      if (ctx && typeof ctx.waitUntil === 'function') {
        ctx.waitUntil(task)
      }
      await task
    },
  }
}

export default createWorker()
