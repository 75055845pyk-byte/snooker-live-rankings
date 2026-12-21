export interface SearchablePlayer {
  nameEn: string
  nameZh: string | null
  pinyin?: string
  pinyinFull?: string
  initials?: string
}

function collapse(s: string): string {
  return s.toLowerCase().replace(/[\s'’.\-·]/g, '')
}

/**
 * Player search: 中文 / 英文（含缩写空格）/ 全拼 / 拼音首字母。
 * e.g. "吴宜" "wu yize" "wuyize" "wyz" "trump" "j trump" "judd" all match.
 */
export function matchesQuery(p: SearchablePlayer, raw: string): boolean {
  const q = raw.trim().toLowerCase()
  if (!q) return true
  const qc = collapse(q)
  if (!qc) return true
  if (p.nameZh && p.nameZh.toLowerCase().includes(q)) return true
  const en = p.nameEn.toLowerCase()
  if (en.includes(q) || collapse(en).includes(qc)) return true
  const py = (p.pinyin || '').toLowerCase()
  if (py && (py.startsWith(qc) || py.includes(qc))) return true
  const full = (p.pinyinFull || '').toLowerCase()
  if (full && full.includes(q)) return true
  const ini = (p.initials || '').toLowerCase()
  if (ini && ini.startsWith(qc)) return true
  return false
}
