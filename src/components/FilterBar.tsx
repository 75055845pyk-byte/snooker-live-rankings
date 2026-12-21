import { useEffect, useRef } from 'react'
import { Search, Star, X } from 'lucide-react'
import type { FilterKey } from '../types'
import { cx } from '../lib/format'

const CHIPS: { key: FilterKey; label: string }[] = [
  { key: 'top20', label: 'Top 20' },
  { key: 'top32', label: 'Top 32' },
  { key: 'top64', label: 'Top 64' },
  { key: 'all', label: '全部' },
  { key: 'china', label: '中国军团' },
]

export function FilterBar({
  filter,
  onFilter,
  query,
  onQuery,
  watchCount,
  chinaCount,
  focusTick = 0,
}: {
  filter: FilterKey
  onFilter: (f: FilterKey) => void
  query: string
  onQuery: (q: string) => void
  watchCount: number
  chinaCount: number
  focusTick?: number
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (focusTick > 0) {
      inputRef.current?.focus()
      inputRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    }
  }, [focusTick])
  return (
    <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
      <div className="scroll-thin -mx-1 flex items-center gap-1.5 overflow-x-auto px-1 py-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" role="tablist" aria-label="快捷筛选">
        {CHIPS.map((c) => (
          <button key={c.key} type="button" className="chip" data-active={filter === c.key} onClick={() => onFilter(c.key)}>
            {c.label}
            {c.key === 'china' && <span className="num text-[10px] opacity-70">{chinaCount}</span>}
          </button>
        ))}
        <button type="button" className="chip" data-active={filter === 'watch'} onClick={() => onFilter('watch')}>
          <Star className={cx('h-3 w-3', filter === 'watch' && 'fill-current')} />
          我的关注
          <span className="num text-[10px] opacity-70">{watchCount}</span>
        </button>
      </div>

      <div className="relative w-full lg:w-80">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
        <input
          ref={inputRef}
          id="player-search"
          value={query}
          onChange={(e) => onQuery(e.target.value)}
          type="search"
          inputMode="search"
          placeholder="搜索球员：中文 / 英文 / 拼音 / 首字母"
          aria-label="搜索球员"
          className="h-10 w-full rounded-xl border border-line bg-panel/80 pl-9 pr-8 text-[16px] text-ink placeholder:text-muted/80 outline-none transition focus:border-brand/70 focus:ring-2 focus:ring-brand/20 md:h-9 md:text-[13px] [&::-webkit-search-cancel-button]:hidden"
        />
        {query && (
          <button
            type="button"
            onClick={() => onQuery('')}
            className="absolute right-2 top-1/2 inline-flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-md text-muted hover:bg-panel2 hover:text-ink"
            aria-label="清空搜索"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
    </div>
  )
}
