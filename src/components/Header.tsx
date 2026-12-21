import { CalendarDays, CheckCircle2, Database, FlaskConical, Grid3X3, ListOrdered, Moon, RefreshCw, Search, ShieldAlert, Sun, Target, Trophy } from 'lucide-react'
import type { MetaDoc, RankingsDoc, ViewKey } from '../types'
import { cx, fmtBeijing, fmtMonthDayZh, fmtUtc } from '../lib/format'
import { BrandMark, TrianglePattern } from './Brand'

const VIEWS: { key: ViewKey; label: string; short: string; icon: typeof ListOrdered }[] = [
  { key: 'rankings', label: '实时排名', short: '排名', icon: ListOrdered },
  { key: 'matrix', label: '待扣矩阵', short: '矩阵', icon: Grid3X3 },
  { key: 'whatif', label: '情景模拟', short: '模拟', icon: FlaskConical },
  { key: 'oneyear', label: '单赛季榜', short: '单赛季', icon: Target },
  { key: 'schedule', label: '赛程', short: '赛程', icon: CalendarDays },
  { key: 'invitational', label: '三大赛 / 邀请赛', short: '邀请赛', icon: Trophy },
]

/** Mobile bottom bar stays at 5 buttons; 邀请赛 is reached via the 赛程 segmented control. */
const BOTTOM_VIEWS = VIEWS.filter((v) => v.key !== 'invitational')

export function TopBar({
  view,
  onView,
  theme,
  onToggleTheme,
  onSearch,
  onRefresh,
  refreshing,
}: {
  view: ViewKey
  onView: (v: ViewKey) => void
  theme: 'dark' | 'light'
  onToggleTheme: () => void
  onSearch?: () => void
  onRefresh?: () => void
  refreshing?: boolean
}) {
  const current = VIEWS.find((v) => v.key === view) ?? VIEWS[0]
  return (
    <header className="sticky top-0 z-40 border-b border-line bg-[var(--c-glass)] backdrop-blur-xl">
      {/* iOS standalone (black-translucent): keep the status-bar strip deep crimson in BOTH
          themes so the white status-bar glyphs stay readable even when the light Cream theme is active */}
      <div className="safe-top" aria-hidden="true" />
      <div className="wst-strip" />
      <div className="relative mx-auto flex max-w-[1440px] items-center gap-2 px-3 py-2 sm:gap-4 sm:px-5">
        <TrianglePattern className="pointer-events-none absolute inset-y-0 right-0 hidden h-full w-[440px] text-brand opacity-[0.11] lg:block" />

        <button
          type="button"
          onClick={() => onView('rankings')}
          className="relative flex min-w-0 shrink-0 items-center gap-2.5 text-left"
          aria-label="回到实时排名"
        >
          <BrandMark />
          <span className="hidden min-w-0 sm:block">
            <span className="block truncate font-display text-[21px] font-extrabold uppercase leading-none tracking-[0.03em] text-ink">
              斯诺克排名 · 待扣追踪
            </span>
            <span className="mt-1 block truncate font-display text-[10.5px] font-semibold uppercase leading-none tracking-[0.2em] text-brandtext">
              Live Rankings · Points to Defend
            </span>
          </span>
        </button>

        {/* mobile: compact current-view title instead of the 5 text tabs */}
        <span
          className="min-w-0 flex-1 truncate font-display text-[18px] font-extrabold uppercase leading-none tracking-wide text-ink md:hidden"
          data-testid="mobile-view-title"
        >
          {current.label}
        </span>

        <nav
          className="scroll-thin relative -mx-1 hidden flex-1 items-center gap-1 overflow-x-auto px-1 py-0.5 [scrollbar-width:none] md:flex [&::-webkit-scrollbar]:hidden"
          aria-label="视图切换"
        >
          {VIEWS.map((v) => {
            const Icon = v.icon
            return (
              <button key={v.key} type="button" className="tab-btn" data-active={view === v.key} onClick={() => onView(v.key)}>
                <Icon className="h-3.5 w-3.5" />
                {v.label}
              </button>
            )
          })}
        </nav>

        <div className="relative ml-auto flex shrink-0 items-center gap-1.5 md:ml-0">
          {onSearch && (
            <button
              type="button"
              onClick={onSearch}
              className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-line bg-panel/80 text-ink2 transition hover:border-brand/60 hover:text-ink md:hidden"
              title="搜索球员"
              aria-label="搜索球员"
            >
              <Search className="h-4 w-4" />
            </button>
          )}
          {onRefresh && (
            <button
              type="button"
              onClick={onRefresh}
              disabled={refreshing}
              className="relative inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-line bg-panel/80 text-ink2 transition hover:border-brand/60 hover:text-ink disabled:opacity-60 md:h-9 md:w-9"
              title="刷新数据快照（绕过缓存）"
              aria-label="刷新数据快照"
            >
              <RefreshCw className={cx('h-4 w-4', refreshing && 'animate-spin')} />
            </button>
          )}
          <button
            type="button"
            onClick={onToggleTheme}
            className="relative inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-line bg-panel/80 text-ink2 transition hover:border-brand/60 hover:text-ink md:h-9 md:w-9"
            title={theme === 'dark' ? '切换到浅色模式（WST 米白）' : '切换到深色模式（WST 转播夜场）'}
            aria-label="切换深浅色主题"
          >
            {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
        </div>
      </div>
    </header>
  )
}

/** Fixed bottom tab bar for mobile (< md): 排名 / 矩阵 / 模拟 / 单赛季 / 赛程 (max 5 buttons).
 *  邀请赛 lives under 赛程 (segmented control), so 赛程 stays highlighted while viewing it. */
export function BottomTabBar({ view, onView }: { view: ViewKey; onView: (v: ViewKey) => void }) {
  return (
    <nav
      className="bottom-tabs md:hidden"
      aria-label="底部视图切换"
      style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
    >
      {BOTTOM_VIEWS.map((v) => {
        const Icon = v.icon
        const active = view === v.key || (v.key === 'schedule' && view === 'invitational')
        return (
          <button
            key={v.key}
            type="button"
            aria-label={v.label}
            aria-current={active ? 'page' : undefined}
            data-active={active}
            onClick={() => onView(v.key)}
            className="bottom-tab"
          >
            <Icon className="h-[19px] w-[19px]" />
            <span>{v.short}</span>
          </button>
        )
      })}
    </nav>
  )
}

const LABEL_CLS = 'font-display text-[11px] font-semibold uppercase leading-none tracking-[0.16em] text-muted'

export function StatusStrip({
  meta,
  rankings,
  onOpenReconcile,
}: {
  meta: MetaDoc
  rankings: RankingsDoc
  onOpenReconcile: () => void
}) {
  const rec = meta.reconciliation
  const snap = rankings.snapshot
  const updated = snap.officialListUpdatedAfter
  const bj = snap.generatedAtBeijing
  const totalMismatch = rec.mismatchCount
  const resetCount = rec.pointsResetPlayers?.length ?? 0
  const overrideCount = rec.overridesApplied?.length ?? 0
  const snapShort = bj ? fmtBeijing(bj).slice(5, 16) : fmtUtc(snap.generatedAtUtc)

  const cards = (
    <>
      <div className="card relative overflow-hidden px-3 py-2.5 sm:px-4 sm:py-3">
        <div className="absolute right-0 top-0 h-full w-1 bg-gradient-to-b from-brand to-brandhot" aria-hidden="true" />
        <div className={LABEL_CLS}>当前赛季 · Season</div>
        <div className="mt-1 flex items-baseline gap-2">
          <span className="num font-display text-[24px] font-extrabold leading-none tracking-wide text-ink sm:text-[27px]">{rankings.season.label}</span>
          <span className="hidden text-[11px] text-muted sm:inline">两年滚动排名</span>
        </div>
        <div className="mt-1 truncate text-[11.5px] text-ink2" title={updated ? `官方世界排名：Updated after ${updated.nameEn}` : undefined}>
          {updated ? `官方榜更新：${updated.nameZh || updated.nameEn}后` : '官方榜更新时间未知'}
        </div>
      </div>

      <div className="card px-3 py-2.5 sm:px-4 sm:py-3">
        <div className={LABEL_CLS}>数据快照 · Snapshot</div>
        <div className="num mt-1 truncate font-display text-[16px] font-bold leading-none tracking-wide text-ink sm:text-[18px]" title={fmtUtc(snap.generatedAtUtc)}>
          {fmtUtc(snap.generatedAtUtc)}
        </div>
        <div className="mt-1 truncate text-[11.5px] text-ink2" title={bj ? `北京时间 ${fmtBeijing(bj)}` : undefined}>
          北京时间 {fmtBeijing(bj)}
          {snap.prevSnapshot?.generatedAtUtc ? ` · 上期 ${fmtMonthDayZh(snap.prevSnapshot.generatedAtBeijing || snap.prevSnapshot.generatedAtUtc)}` : ''}
        </div>
      </div>

      <button
        type="button"
        onClick={onOpenReconcile}
        className={cx(
          'card px-3 py-2.5 text-left transition sm:px-4 sm:py-3',
          rec.ok ? 'hover:border-accent/60' : 'border-danger/60 hover:border-danger',
        )}
        title="查看对账校验明细"
        aria-label="自动对账校验明细"
      >
        <div className="flex items-center justify-between gap-2">
          <span className={LABEL_CLS}>自动对账 · £0 容差</span>
          {rec.ok ? <CheckCircle2 className="h-4 w-4 text-accent" /> : <ShieldAlert className="anim-pulse h-4 w-4 text-danger" />}
        </div>
        {rec.ok ? (
          <>
            <div className="mt-1 flex items-baseline gap-1.5">
              <span className="whitespace-nowrap font-display text-[17px] font-extrabold leading-none text-accent sm:text-[19px]">✓ 全部通过</span>
              <span className="num hidden text-[11px] text-muted sm:inline">最大偏差 £0</span>
            </div>
            <div className="mt-1 truncate text-[11.5px] text-ink2">
              Top20 {rec.groups.top20.ok}/{rec.groups.top20.checked} · Top64 {rec.groups.top64.ok}/{rec.groups.top64.checked} · 全部 {rec.groups.all.ok}/{rec.groups.all.checked}
              {resetCount ? ` · 重置${resetCount}` : ''}
              {overrideCount ? ` · 特例${overrideCount}` : ''}
            </div>
          </>
        ) : (
          <>
            <div className="mt-1 flex items-baseline gap-1.5">
              <span className="anim-pulse whitespace-nowrap font-display text-[17px] font-extrabold leading-none text-danger sm:text-[19px]">⚠ 存在差异 {totalMismatch} 人</span>
              <span className="num hidden text-[11px] text-danger sm:inline">最大 £{rec.groups.all.maxAbsDiff.toLocaleString('en-US')}</span>
            </div>
            <div className="mt-1 truncate text-[11.5px] text-ink2">点击查看差异选手、站点与精确金额</div>
          </>
        )}
      </button>

      <div className="card px-3 py-2.5 sm:px-4 sm:py-3">
        <div className="flex items-center justify-between gap-2">
          <span className={LABEL_CLS}>数据源 · Source</span>
          <Database className="h-3.5 w-3.5 text-muted" />
        </div>
        <div className="mt-1 flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
          <span className="font-display text-[19px] font-extrabold leading-none tracking-wide text-ink sm:text-[21px]">snooker.org</span>
          <span className="pill border border-brand/35 bg-brand/10 text-brandtext">
            {meta.dataSource.mode === 'html' ? 'HTML 页面' : '官方 JSON API'}
          </span>
        </div>
        <div className="mt-1 truncate text-[11.5px] text-ink2" title={meta.dataSource.name}>
          {meta.dataSource.buildMode === 'live' ? '实时抓取' : '离线夹具构建'} · 非商业 · 低频 ≥{meta.dataSource.lowFrequency?.minIntervalSeconds ?? 2}s
          {meta.apiAdapter?.configured ? ' · API 已配置' : ' · API 未启用'}
        </div>
      </div>
    </>
  )

  return (
    <>
      {/* mobile: one compact summary line (expand for full cards) to give the first screen to the data */}
      <details className="card px-3 py-2 md:hidden" data-testid="status-compact">
        <summary className="flex cursor-pointer list-none items-center gap-2 text-[12px]">
          <span className="font-display text-[16px] font-extrabold leading-none text-ink">{rankings.season.label}</span>
          <span className="num truncate text-[11.5px] text-ink2">{snapShort}</span>
          {rec.ok ? (
            <span className="num ml-auto shrink-0 text-[11.5px] font-bold text-accent">✓ £0 对账 {rec.groups.all.ok}/{rec.groups.all.checked}</span>
          ) : (
            <span className="anim-pulse num ml-auto shrink-0 text-[11.5px] font-bold text-danger">⚠ 差异 {totalMismatch} 人</span>
          )}
          <span className="shrink-0 text-[11px] text-muted">详情</span>
        </summary>
        <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">{cards}</div>
      </details>
      <section className="hidden gap-2 sm:gap-3 md:grid md:grid-cols-2 lg:grid-cols-4" aria-label="数据状态">
        {cards}
      </section>
    </>
  )
}
