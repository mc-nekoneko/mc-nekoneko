// Run with node scripts/generate-stack.mjs. All 24×24 paths are vendored from
// https://cdn.simpleicons.org/<slug> except the retired Java icon, taken from
// https://raw.githubusercontent.com/simple-icons/simple-icons/5.24.0/icons/java.svg
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'

const root = new URL('../', import.meta.url)
const icons = JSON.parse(readFileSync(new URL('data/tech-stack.json', root), 'utf8'))
const interests = ['AI Agents', 'MCP', 'Minecraft', 'Homelab']
const services = 'Workers / Durable Objects / R2 / D1'
const paths = icons.map(item => `<path id="${item.slug}" d="${item.path}"/>`).join('')

function render(theme) {
  const dark = theme === 'dark'
  const ink = dark ? '#d8e3ed' : '#253243'
  const muted = dark ? '#a0b1c4' : '#536173'
  const accent = dark ? '#75ffb4' : '#007846'
  const height = 140
  const text = (x, y, label, color, size, weight = 500, spacing = 0) =>
    `<text x="${x}" y="${y}" fill="${color}" font-size="${size}" font-weight="${weight}" letter-spacing="${spacing}">${label}</text>`
  const icon = (item, x, y, size) =>
    `<use href="#${item.slug}" transform="translate(${x} ${y}) scale(${size / 24})" fill="${item[theme]}"/>`

  function layout(compact) {
    const heading = (y, label) => compact
      ? text(4, y, label, accent, 9, 700, 0.7)
      : text(22, y, label, accent, 11.5, 700, 1.1)
    const row = (y, start, positions) => positions.map((x, i) => {
      const item = icons[start + i]
      return icon(item, x, y - (compact ? 9 : 12), compact ? 11 : 15) +
        text(x + (compact ? 14 : 21), y, item.name, ink, compact ? 10 : 13)
    }).join('')
    if (compact) {
      return heading(12, 'LANGUAGES') + row(26, 0, [2, 80, 110, 164, 207, 261]) +
        heading(44, 'WEB &amp; EDGE') + text(91, 44, services, muted, 9.5) +
        row(58, 6, [4, 95, 170, 247]) +
        heading(76, 'INFRA &amp; HOMELAB') + row(90, 10, [4, 71, 151, 247]) +
        row(104, 14, [4, 95]) + heading(122, 'INTERESTS') +
        text(4, 136, interests.join('  ·  '), ink, 10.5)
    }
    return heading(23, 'LANGUAGES') + row(23, 0, [174, 302, 396, 517, 624, 755]) +
      heading(56, 'WEB &amp; EDGE') + row(56, 6, [174, 561, 650, 748]) +
      text(284, 56, services, muted, 12) +
      heading(89, 'INFRA &amp; HOMELAB') + row(89, 10, [174, 260, 365, 491, 583, 694]) +
      heading(122, 'INTERESTS') + text(174, 122, interests.join('   ·   '), ink, 13)
  }

  // Fixed outer height lets the SVG respond to the actual README column.
  // A fixed outer viewBox would shrink the 846px layout to 4px text on phones.
  const names = icons.map(item => item.name).join(', ')
  const description = names + '. Cloudflare: ' + services + '. Interests: ' + interests.join(', ')
  const style = 'text{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;white-space:pre;}' +
    '.compact{display:none}@media(max-width:575px){.wide{display:none}.compact{display:block}}'
  return `<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="${height}" role="img">` +
    `<title>Tech stack</title><desc>${description}</desc><defs>${paths}</defs><style>${style}</style>` +
    `<svg class="wide" viewBox="0 0 846 ${height}">${layout(false)}</svg>` +
    `<svg class="compact" viewBox="0 0 308 ${height}">${layout(true)}</svg></svg>\n`
}

mkdirSync(new URL('assets/', root), { recursive: true })
for (const theme of ['light', 'dark']) {
  writeFileSync(new URL(`assets/tech-stack-${theme}.svg`, root), render(theme))
}
