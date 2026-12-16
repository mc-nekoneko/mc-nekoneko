import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { prepareVoxelModel, renderVoxelTerrain, renderVoxelTerrains } from '../scripts/voxel-core.mjs'

const root = new URL('../', import.meta.url)
const sha256 = content => createHash('sha256').update(content).digest('hex')

test('voxel-core matches existing static assets SHA-256 bit-for-bit', () => {
  const stats = JSON.parse(readFileSync(new URL('data/contrib-stats.json', root), 'utf8'))
  const existingLight = readFileSync(new URL('assets/voxel-terrain-light.svg', root), 'utf8')
  const existingDark = readFileSync(new URL('assets/voxel-terrain-dark.svg', root), 'utf8')

  const { light, dark, meta } = renderVoxelTerrains(stats)

  assert.equal(sha256(light), sha256(existingLight))
  assert.equal(sha256(dark), sha256(existingDark))
  assert.equal(renderVoxelTerrain(stats, { dark: false }), existingLight)
  assert.equal(renderVoxelTerrain(stats, { dark: true }), existingDark)

  assert.equal(meta.total, 9540)
  assert.equal(meta.dayCount, 366)
  assert.equal(meta.startDate, '2025-12-14')
  assert.equal(meta.endDate, '2026-12-14')
  assert.equal(meta.peakDate, '2026-04-29')
  assert.equal(meta.peakCount, 208)
  assert.deepEqual(meta.years, { '2024': 2421, '2025': 4483, '2026': 9454 })
})

test('rendered SVGs contain no scripts, external URLs, or private strings', () => {
  const stats = JSON.parse(readFileSync(new URL('data/contrib-stats.json', root), 'utf8'))
  const { light, dark } = renderVoxelTerrains(stats)

  for (const svg of [light, dark]) {
    assert.ok(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"'))
    assert.ok(svg.endsWith('</svg>\n'))
    assert.doesNotMatch(svg, /<script\b/i)
    assert.doesNotMatch(svg, /javascript:/i)
    assert.doesNotMatch(svg, /https?:\/\/(?!www\.w3\.org\/2000\/svg)/i)
    assert.doesNotMatch(svg, /[\w.+-]+@[\w.-]+\.[a-z]{2,}/i)
  }
})

test('prepareVoxelModel rejects malformed calendars', () => {
  assert.throws(() => prepareVoxelModel({ days: [] }), /Missing contribution calendar/)
  assert.throws(
    () => prepareVoxelModel({
      days: [
        { date: '2026-01-01', count: 1, level: 1 },
        { date: '2026-01-03', count: 2, level: 1 },
      ],
    }),
    /Expected consecutive ISO dates/,
  )
  assert.throws(
    () => prepareVoxelModel({
      days: [{ date: '2026-01-01', count: -1, level: 0 }],
    }),
    /Invalid day/,
  )
  assert.throws(
    () => prepareVoxelModel({
      days: [{ date: '2026-01-01', count: 1, level: 5 }],
    }),
    /Invalid day/,
  )
})
