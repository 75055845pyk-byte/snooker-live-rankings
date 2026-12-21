export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ')
}

export function fmtMoney(n: number | null | undefined): string {
  if (n == null || Number.isNaN(n)) return '—'
  const sign = n < 0 ? '-' : ''
  return `${sign}£${Math.abs(Math.round(n)).toLocaleString('en-US')}`
}

export function fmtSignedMoney(n: number): string {
  if (!n) return '£0'
  return `${n > 0 ? '+' : '-'}£${Math.abs(Math.round(n)).toLocaleString('en-US')}`
}

export function fmtSignedPlain(n: number): string {
  if (!n) return '0'
  return n > 0 ? `+${n}` : `${n}`
}

/** compact money for tight matrix cells: 500k, 13.2k, 5.4k, 850 */
export function fmtCompact(n: number): string {
  if (!n) return '0'
  const abs = Math.abs(n)
  const sign = n < 0 ? '-' : ''
  if (abs >= 1_000_000) return `${sign}${(abs / 1_000_000).toFixed(2).replace(/\.?0+$/, '')}M`
  if (abs >= 100_000) return `${sign}${Math.round(abs / 1000)}k`
  if (abs >= 10_000) return `${sign}${(abs / 1000).toFixed(1).replace(/\.0$/, '')}k`
  if (abs >= 1000) return `${sign}${(abs / 1000).toFixed(1).replace(/\.0$/, '')}k`
  return `${sign}${abs}`
}

/** heat level 0..6 for a deduction amount */
export function heatLevel(points: number): 0 | 1 | 2 | 3 | 4 | 5 | 6 {
  if (points <= 0) return 0
  if (points >= 500_000) return 6
  if (points >= 100_000) return 5
  if (points >= 35_000) return 4
  if (points >= 13_200) return 3
  if (points >= 5_400) return 2
  return 1
}

export function playerName(p: { nameZh: string | null; nameEn: string }): string {
  return p.nameZh || p.nameEn
}

/** "2026-12-20T09:18:00Z" -> "2026-12-20 09:18 UTC" */
export function fmtUtc(iso: string | null | undefined): string {
  if (!iso) return '—'
  const d = iso.replace('T', ' ').replace(/:00Z$/, 'Z').replace(/Z$/, '')
  return `${d} UTC`
}

/** "2026-12-20T17:18:00+08:00" or "2026-12-20 21:00" -> "2026-12-20 17:18" */
export function fmtBeijing(iso: string | null | undefined): string {
  if (!iso) return '—'
  return iso.replace('T', ' ').replace(/:\d{2}\+08:00$/, '').replace(/\+08:00$/, '')
}

/** "2026-12-20T17:18:00+08:00" or "2026-12-20 21:00" -> "12月20日 17:18" */
export function fmtBeijingShort(iso: string | null | undefined): string {
  if (!iso) return '—'
  const m = iso.match(/^\d{4}-(\d{2})-(\d{2})[T ](\d{2}:\d{2})/)
  if (!m) return iso
  return `${Number(m[1])}月${Number(m[2])}日 ${m[3]}`
}

/** "2026-12-14" -> "12.14" */
export function fmtMonthDay(iso: string | null | undefined): string {
  if (!iso) return ''
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (!m) return iso
  return `${Number(m[2])}.${Number(m[3])}`
}

export function fmtMonthDayZh(iso: string | null | undefined): string {
  if (!iso) return ''
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (!m) return iso
  return `${Number(m[2])}月${Number(m[3])}日`
}

/** rank delta as movement indicator (positive = moved up) */
export function rankDeltaMeta(d: number): { text: string; cls: string; dir: 'up' | 'down' | 'flat' } {
  if (d > 0) return { text: `▲${d}`, cls: 'text-accent', dir: 'up' }
  if (d < 0) return { text: `▼${-d}`, cls: 'text-danger', dir: 'down' }
  return { text: '–', cls: 'text-muted', dir: 'flat' }
}

export function ordinalSuffix(n: number): string {
  return `${n}`
}
