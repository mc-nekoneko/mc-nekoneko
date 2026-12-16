export function formatInt(n) {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}

export function makeDays(startDate, count, countFn) {
  const start = new Date(startDate)
  return Array.from({ length: count }, (_, i) => {
    const date = new Date(start.getTime() + i * 86400000).toISOString().slice(0, 10)
    const c = countFn(i, date)
    const level = c === 0 ? 0 : c < 5 ? 1 : c < 20 ? 2 : c < 50 ? 3 : 4
    return { date, count: c, level }
  })
}

export function buildGitHubCalendarHtml(days, headingText) {
  // Interleave rows by weekday (0..6) to mirror GitHub's real HTML table order.
  const rows = Array.from({ length: 7 }, () => [])
  for (const day of days) {
    const dow = new Date(day.date).getUTCDay()
    rows[dow].push(day)
  }

  let cellsHtml = ''
  let tipsHtml = ''
  for (let dow = 0; dow < 7; dow++) {
    cellsHtml += '<tr>'
    rows[dow].forEach((day, weekIdx) => {
      const id = `contribution-day-component-${dow}-${weekIdx}`
      cellsHtml += `<td tabindex="0" data-ix="${weekIdx}" data-date="${day.date}" id="${id}" data-level="${day.level}" class="ContributionCalendar-day"></td>`
      const label = day.count === 0
        ? `No contributions on ${day.date}.`
        : day.count === 1
          ? `1 contribution on ${day.date}.`
          : `${formatInt(day.count)} contributions on ${day.date}.`
      tipsHtml += `<tool-tip popover="manual" for="${id}">${label}</tool-tip>`
    })
    cellsHtml += '</tr>'
  }

  return `
    <div class="js-yearly-contributions">
      <h2 id="js-contribution-activity-description" class="f4 text-normal mb-2">
        ${headingText}
      </h2>
      <table><tbody>${cellsHtml}</tbody></table>
      ${tipsHtml}
    </div>
  `
}
