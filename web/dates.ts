// Photos gives us calendar dates and local capture times. Preserve the recorded
// day even when a project is viewed in a different time zone.
export function displayDate(iso: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso)
  return match ? match[3] + '.' + match[2] + '.' + match[1] : ''
}

export function parseDate(value: string) {
  const text = value.trim()
  if (!text) return ''
  const match = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/.exec(text)
  if (!match) return null
  const iso = match[3] + '-' + match[2].padStart(2, '0') + '-' + match[1].padStart(2, '0')
  const date = new Date(iso + 'T00:00:00Z')
  return Number.isFinite(date.getTime()) && date.toISOString().startsWith(iso) ? iso : null
}

// Project modification times are absolute instants, displayed in local time.
export function modifiedAt(instant: string) {
  const date = new Date(instant)
  const pad = (n: number) => String(n).padStart(2, '0')
  return pad(date.getDate()) + '.' + pad(date.getMonth() + 1) + '.' + date.getFullYear() +
    ' ' + pad(date.getHours()) + ':' + pad(date.getMinutes())
}
