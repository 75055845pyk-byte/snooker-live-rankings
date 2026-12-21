import { useEffect, useRef } from 'react'
import { CalendarDays, FlaskConical, Grid3X3, ListOrdered, Moon, Search, Sun, Trophy, X } from 'lucide-react'
import type { ViewKey } from '../types'
import { BrandMark } from './Brand'

export const NAV_VIEWS: { key: ViewKey; code: string; label: string; icon: typeof ListOrdered }[] = [
  { key: 'schedule', code: '01', label: '赛程', icon: CalendarDays },
  { key: 'rankings', code: '02', label: '榜单', icon: ListOrdered },
  { key: 'matrix', code: '03', label: '待扣', icon: Grid3X3 },
  { key: 'majors', code: '04', label: '三大赛', icon: Trophy },
]

export function TopBar({
  view,
  onView,
  theme,
  onToggleTheme,
  searchOpen,
  onToggleSearch,
  query,
  onQuery,
  whatIfCount,
  onOpenWhatIf,
  statusOk,
  onOpenStatus,
}: {
  view: ViewKey
  onView: (v: ViewKey) => void
  theme: 'dark' | 'light'
  onToggleTheme: () => void
  searchOpen: boolean
  onToggleSearch: () => void
  query: string
  onQuery: (q: string) => void
  whatIfCount: number
  onOpenWhatIf: () => void
  statusOk: boolean | null
  onOpenStatus: () => void
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (searchOpen) {
      const timer = window.setTimeout(() => inputRef.current?.focus(), 80)
      return () => window.clearTimeout(timer)
    }
  }, [searchOpen])

  return (
    <header className="topbar">
      <div className="safe-top" aria-hidden="true" />
      {/* 极克制报头眉标（仅桌面显示，?embed=1 自动隐藏） */}
      <div className="masthead-strip hidden md:block">
        <div className="mx-auto flex max-w-[1320px] items-center justify-between px-5 py-1.5 font-display text-[10.5px] font-bold uppercase tracking-[0.2em] text-ink2">
          <span>CRUCIBLE PROGRAMME · 2026/27 · BEIJING TIME</span>
          <span>DATA SOURCE: SNOOKER.ORG · {statusOk === false ? 'RECONCILIATION WARN' : '£0 RECONCILED'}</span>
        </div>
      </div>

      <div className="mx-auto flex h-[54px] max-w-[1320px] items-stretch gap-2 px-3 sm:px-5">
        <button
          type="button"
          onClick={() => onView('schedule')}
          className="flex min-w-0 shrink-0 items-center gap-2.5 pr-3 text-left md:border-r md:border-line md:pr-5"
          aria-label="回到首页"
        >
          <BrandMark className="h-7 w-7 sm:h-8 sm:w-8" />
          <span className="hidden min-w-0 sm:block">
            <span className="block truncate text-[16px] font-extrabold leading-none tracking-[0.03em] text-ink">
              斯诺克秩序册
            </span>
            <span className="mt-1 block truncate font-display text-[9.5px] font-bold uppercase leading-none tracking-[0.2em] text-muted">
              Rankings · To Defend
            </span>
          </span>
          <span className="truncate text-[15px] font-extrabold tracking-[0.02em] text-ink sm:hidden">斯诺克</span>
        </button>

        <nav className="ml-1 hidden items-stretch gap-0.5 md:flex" aria-label="视图切换">
          {NAV_VIEWS.map((v) => (
            <button
              key={v.key}
              type="button"
              className="nav-tab"
              data-active={view === v.key}
              data-testid={`nav-${v.key}`}
              onClick={() => onView(v.key)}
            >
              <span className="font-display text-[11px] font-bold tracking-[0.12em] opacity-60">{v.code}</span>
              <span>{v.label}</span>
            </button>
          ))}
        </nav>

        <div className="ml-auto flex shrink-0 items-center gap-1 sm:gap-1.5 md:border-l md:border-line md:pl-4">
          <button
            type="button"
            className="status-pill hit-expand"
            data-testid="status-pill"
            data-state={statusOk === false ? 'warn' : 'ok'}
            onClick={onOpenStatus}
            title="数据状态与口径说明"
            aria-label="数据状态"
          >
            <span className="dot" aria-hidden="true" />
            {statusOk === false ? '待核' : '已校'}
          </button>
          <button
            type="button"
            className="tool-btn tool-btn--icon"
            data-open={searchOpen}
            data-testid="search-toggle"
            onClick={onToggleSearch}
            aria-label="搜索球员"
            title="搜索球员（中文 / 英文 / 拼音 / 首字母）"
            aria-expanded={searchOpen}
          >
            <Search className="h-4 w-4" />
          </button>
          <button
            type="button"
            className="tool-btn tool-btn--solid"
            data-testid="open-whatif"
            onClick={onOpenWhatIf}
            aria-label="推演"
            title="情景推演：任意球员 × 任意站 × 预计成绩"
          >
            <FlaskConical className="h-3.5 w-3.5" />
            <span>推演</span>
            {whatIfCount > 0 && (
              <span
                className="num inline-flex h-[16px] min-w-[16px] items-center justify-center bg-[var(--c-brass)] px-1 text-[10px] font-extrabold text-[#0B1F16]"
                data-testid="whatif-count"
              >
                {whatIfCount}
              </span>
            )}
          </button>
          <button
            type="button"
            className="tool-btn tool-btn--icon"
            onClick={onToggleTheme}
            aria-label="切换深浅色主题"
            title={theme === 'dark' ? '切换到浅色秩序册主题' : '切换到深色演播室主题'}
          >
            {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
        </div>
      </div>

      {/* 搜索：顶栏只保留放大镜，点击后平滑展开 */}
      <div className="search-expand" data-open={searchOpen} data-testid="search-panel" aria-hidden={!searchOpen}>
        <div>
          <div className="mx-auto max-w-[1320px] px-3 pb-3 sm:px-5">
            <div className="search-field">
              <Search className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
              <input
                ref={inputRef}
                id="player-search"
                value={query}
                onChange={(e) => onQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    onQuery('')
                    if (searchOpen) onToggleSearch()
                  }
                }}
                type="search"
                inputMode="search"
                placeholder="搜索球员：中文 / 英文 / 拼音 / 首字母"
                aria-label="搜索球员"
                tabIndex={searchOpen ? 0 : -1}
                autoComplete="off"
                spellCheck={false}
                className="[&::-webkit-search-cancel-button]:hidden"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => onQuery('')}
                  className="inline-flex h-7 w-7 shrink-0 items-center justify-center text-muted transition hover:bg-panel2 hover:text-ink"
                  aria-label="清空搜索"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={onToggleSearch}
                className="shrink-0 px-1.5 py-0.5 text-[11px] font-semibold text-muted transition hover:text-ink"
                aria-label="收起搜索"
              >
                收起
              </button>
            </div>
          </div>
        </div>
      </div>
    </header>
  )
}

/** 手机端固定底部导航：与桌面顶栏完全一致的 4 个一级入口。 */
export function BottomTabBar({ view, onView }: { view: ViewKey; onView: (v: ViewKey) => void }) {
  return (
    <nav
      className="bottom-tabs md:hidden"
      aria-label="底部视图切换"
      style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
    >
      {NAV_VIEWS.map((v) => {
        const Icon = v.icon
        const active = view === v.key
        return (
          <button
            key={v.key}
            type="button"
            aria-label={v.label}
            aria-current={active ? 'page' : undefined}
            data-active={active}
            data-testid={`bottom-tab-${v.key}`}
            onClick={() => onView(v.key)}
            className="bottom-tab"
          >
            <Icon className="h-[19px] w-[19px]" />
            <span>{v.label}</span>
          </button>
        )
      })}
    </nav>
  )
}
