// Run with node scripts/generate-voxel.mjs to regenerate the static fallback SVGs
// from data/contrib-stats.json using the shared voxel-core renderer.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { renderVoxelTerrains } from './voxel-core.mjs'

const root = new URL('../', import.meta.url)
const stats = JSON.parse(readFileSync(new URL('data/contrib-stats.json', root), 'utf8'))
const { light, dark } = renderVoxelTerrains(stats)

mkdirSync(new URL('assets/', root), { recursive: true })
writeFileSync(new URL('assets/voxel-terrain-light.svg', root), light)
writeFileSync(new URL('assets/voxel-terrain-dark.svg', root), dark)
