// Builds Cloudflare Build Output Specification v1 into .cloudflare/output/v1/
// for zero-dependency deployment via:
//   VOXEL_KV_ID=<kv-namespace-id> node scripts/build-worker.mjs
//   cf deploy --prebuilt --profile nekoneko
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const kvId = process.env.VOXEL_KV_ID?.trim()
if (!kvId) {
  console.error('Missing VOXEL_KV_ID environment variable (Workers KV namespace ID for VOXEL_KV).')
  process.exit(1)
}

const workerName = process.env.WORKER_NAME?.trim() || 'mc-nekoneko-voxel'
const customDomain = process.env.WORKER_DOMAIN?.trim() || 'github.nekoneko.dev'
const githubUsername = process.env.GITHUB_USERNAME?.trim() || 'mc-nekoneko'
const cronSchedule = process.env.WORKER_CRON?.trim() || '0 */3 * * *'
const compatibilityDate = '2026-12-16'

const outputRoot = join(root, '.cloudflare', 'output', 'v1')
const workerDir = join(outputRoot, 'workers', 'default')
const bundleDir = join(workerDir, 'bundle')

rmSync(join(root, '.cloudflare', 'output'), { recursive: true, force: true })
mkdirSync(bundleDir, { recursive: true })

// Flatten the ES modules into bundle/ so the Workers runtime resolves all
// relative imports cleanly without needing an external bundler.
const indexSource = readFileSync(join(root, 'worker', 'index.mjs'), 'utf8')
const rewrittenIndex = indexSource.replaceAll("'../scripts/voxel-core.mjs'", "'./voxel-core.mjs'")
if (rewrittenIndex === indexSource) {
  throw new Error('Expected worker/index.mjs to import ../scripts/voxel-core.mjs')
}
writeFileSync(join(bundleDir, 'index.mjs'), rewrittenIndex)
copyFileSync(join(root, 'worker', 'github-contributions.mjs'), join(bundleDir, 'github-contributions.mjs'))
copyFileSync(join(root, 'scripts', 'voxel-core.mjs'), join(bundleDir, 'voxel-core.mjs'))

const rootConfig = {
  producer: {
    name: 'mc-nekoneko-build-worker',
    version: '1.0.0',
  },
  buildContext: {
    isPreview: false,
  },
}

const workerConfig = {
  name: workerName,
  compatibilityDate,
  workersDev: false,
  domains: [customDomain],
  triggers: [
    {
      type: 'scheduled',
      schedule: cronSchedule,
    },
  ],
  observability: {
    enabled: true,
  },
  env: {
    GITHUB_USERNAME: { type: 'text', value: githubUsername },
    PUBLIC_ORIGIN: { type: 'text', value: `https://${customDomain}` },
    VOXEL_KV: { type: 'kv', id: kvId },
  },
  manifest: {
    type: 'complete',
    mainModule: 'index.mjs',
    modules: {
      'index.mjs': { type: 'esm' },
      'github-contributions.mjs': { type: 'esm' },
      'voxel-core.mjs': { type: 'esm' },
    },
  },
}

writeFileSync(join(outputRoot, 'config.json'), `${JSON.stringify(rootConfig, null, 2)}\n`)
writeFileSync(join(workerDir, 'worker.config.json'), `${JSON.stringify(workerConfig, null, 2)}\n`)

console.log(`Built Cloudflare Worker output in ${outputRoot}`)
console.log(`  worker: ${workerName}`)
console.log(`  domain: ${customDomain}`)
console.log(`  cron:   ${cronSchedule}`)
