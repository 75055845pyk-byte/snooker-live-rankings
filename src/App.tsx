import { useCallback, useEffect, useMemo, useState } from 'react'
import { AlertTriangle, Loader2, RefreshCw } from 'lucide-react'
import type { AppData, FilterKey, ViewKey } from './types'
import { loadData } from './lib/data'
import { fmtBeijing } from './lib/format'
import { matchesQuery } from './lib/search'
import { useStoredState, useTheme } from './lib/storage'
import { Toaster, showToast } from './lib/toast'
import { BottomTabBar, StatusStrip, TopBar } from './components/Header'
import { BrandMark, TrianglePattern } from './components/Brand'
import { CurrentEventBanner } from './components/CurrentEventBanner'
import { FilterBar } from './components/FilterBar'
import { RankingsView } from './components/RankingsView'
import { MatrixView } from './components/MatrixView'
import { WhatIfView } from './components/WhatIfView'
import { OneYearView } from './components/OneYearView'
import { ScheduleView } from './components/ScheduleView'
import { PlayerDrawer } from './components/PlayerDrawer'
import { ReconcileModal } from './components/ReconcileModal'

const VIEW_KEYS: ViewKey[] = ['rankings', 'matrix', 'whatif', 'oneyear', 'schedule']

function viewFromHash(): ViewKey {
  const h = window.location.hash.replace(/^#/, '') as ViewKey
  return VIEW_KEYS.includes(h) ? h : 'rankings'
}

function Footer({ data }: { data: AppData | null }) {
  return (
    <footer className="relative mt-10 overflow-hidden border-t border-line bg-panel/40">
      <div className="wst-strip opacity-90" />
      <TrianglePattern className="pointer-events-none absolute -right-10 bottom-0 h-full w-[420px] text-brand opacity-[0.08]" />
      <div className="relative mx-auto max-w-[1440px] space-y-2.5 px-4 py-5 text-[11.5px] leading-relaxed text-muted sm:px-5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <span className="flex items-center gap-2">
            <BrandMark className="h-5 w-5 !drop-shadow-none" />
            <span className="font-display text-[18px] font-extrabold leading-none tracking-[0.03em] text-ink">
              Data source: snooker.org
            </span>
          </span>
          <span className="hidden text-line2 sm:inline">|</span>
          <span>非商业个人项目 · 低频抓取 · 仅作数据整理与展示，排名以 WST 官方公布为准</span>
        </div>
        <div>
          <span className="font-semibold text-ink2">口径说明：</span>
          实时积分取 template=35（临时世界排名，自动跟随其活跃列按“当前站结算”口径：扣除两年前同站积分并计入本站所得/资格赛保底）；
          赛季末底盘取 template=42（扣完后续各站两年前积分 + 后续站已提前锁定的资格赛保底）；
          单赛季榜取 template=43；对账公式：实时 − 后续待扣 + 已锁定保底 = 赛季末底盘（容差 £0，Top 20 / Top 64 / 全部球员逐人校验）。
          <span className="text-warn"> 0*</span> = 种子/高排位选手首轮出局只拿奖金、不计排名积分，因此后续不会扣除；
          邀请赛（冠军联赛邀请赛版、大师赛等）不计/不扣排名积分，仅在「赛程」中作为日历提醒。
          {data?.meta?.dataSource?.buildMode === 'offline-fixtures' ? ' 当前为离线夹具构建快照。' : ''}
        </div>
        <div>
          <span className="font-semibold text-ink2">风格声明：</span>
          视觉语言致敬 World Snooker Tour（wst.tv）的绯红主色、米白底色与球架三角几何，属个人非商业改版，
          <span className="text-ink2">并非 WST 官方网站</span>，与 WST、snooker.org 均无关联或授权关系；图标为原创绘制，未使用任何官方商标文件。
        </div>
      </div>
    </footer>
  )
}

function LoadingState() {
  return (
    <div className="card flex items-center justify-center gap-3 px-6 py-16 text-[14px] text-ink2">
      <Loader2 className="h-5 w-5 animate-spin text-brand" />
      正在加载 snooker.org 数据快照…
    </div>
  )
}

export default function App() {
  const [data, setData] = useState<AppData | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)

  useEffect(() => {
    let alive = true
    setError(null)
    loadData()
      .then((d) => {
        if (alive) setData(d)
      })
      .catch((e: unknown) => {
        if (alive) setError(e instanceof Error ? e.message : String(e))
      })
    return () => {
      alive = false
    }
  }, [reloadKey])

  const [view, setViewState] = useState<ViewKey>(viewFromHash)
  const setView = useCallback((v: ViewKey) => {
    setViewState(v)
    if (window.location.hash.replace(/^#/, '') !== v) {
      window.history.replaceState(null, '', `#${v}`)
    }
  }, [])
  const [searchTick, setSearchTick] = useState(0)
  const focusSearch = useCallback(() => {
    setView('rankings')
    setSearchTick((t) => t + 1)
  }, [setView])
  const [refreshing, setRefreshing] = useState(false)
  const refreshData = useCallback(async () => {
    if (refreshing) return
    setRefreshing(true)
    try {
      const d = await loadData({ fresh: true })
      setData(d)
      setError(null)
      const bj = d.rankings.snapshot.generatedAtBeijing
      const ok = d.meta.reconciliation.ok
      showToast(
        `数据快照已刷新 · 快照时间 ${bj ? fmtBeijing(bj).slice(5, 16) : '未知'}（${ok ? '对账 £0 通过' : '⚠ 对账存在差异'}）`,
        ok ? 'ok' : 'warn',
        4200,
      )
    } catch (e: unknown) {
      showToast(`刷新失败：${e instanceof Error ? e.message : String(e)}（已保留当前数据）`, 'warn', 5000)
    } finally {
      setRefreshing(false)
    }
  }, [refreshing])
  useEffect(() => {
    const onHash = () => setViewState(viewFromHash())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  const [filter, setFilter] = useState<FilterKey>('all')
  const [query, setQuery] = useState('')
  const [watchlist, setWatchlist] = useStoredState<number[]>('snooker-tracker:watchlist', [])
  const [theme, toggleTheme] = useTheme()
  const [drawerId, setDrawerId] = useState<number | null>(null)
  const [reconcileOpen, setReconcileOpen] = useState(false)

  const toggleWatch = useCallback(
    (id: number) => {
      setWatchlist((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
    },
    [setWatchlist],
  )

  const resetFilters = useCallback(() => {
    setFilter('all')
    setQuery('')
  }, [])

  const playersById = useMemo(() => new Map((data?.rankings.players ?? []).map((p) => [p.id, p])), [data])

  const filteredRankings = useMemo(() => {
    if (!data) return []
    let out = data.rankings.players
    switch (filter) {
      case 'top20':
        out = out.filter((p) => p.provisionalRank <= 20)
        break
      case 'top32':
        out = out.filter((p) => p.provisionalRank <= 32)
        break
      case 'top64':
        out = out.filter((p) => p.provisionalRank <= 64)
        break
      case 'china':
        out = out.filter((p) => p.country === 'China')
        break
      case 'watch':
        out = out.filter((p) => watchlist.includes(p.id))
        break
      default:
        break
    }
    if (query.trim()) out = out.filter((p) => matchesQuery(p, query))
    return out
  }, [data, filter, query, watchlist])

  const filteredOneYear = useMemo(() => {
    if (!data) return []
    let out = data.oneYear.players
    switch (filter) {
      case 'top20':
        out = out.filter((p) => p.rank <= 20)
        break
      case 'top32':
        out = out.filter((p) => p.rank <= 32)
        break
      case 'top64':
        out = out.filter((p) => p.rank <= 64)
        break
      case 'china':
        out = out.filter((p) => p.country === 'China')
        break
      case 'watch':
        out = out.filter((p) => watchlist.includes(p.id))
        break
      default:
        break
    }
    if (query.trim()) out = out.filter((p) => matchesQuery(p, query))
    return out
  }, [data, filter, query, watchlist])

  const recBad = data ? !data.meta.reconciliation.ok : false

  return (
    <div className="flex min-h-screen flex-col">
      <TopBar view={view} onView={setView} theme={theme} onToggleTheme={toggleTheme} onSearch={focusSearch} onRefresh={refreshData} refreshing={refreshing} />

      <main className="mx-auto w-full max-w-[1440px] flex-1 space-y-3.5 px-3 pb-[calc(env(safe-area-inset-bottom)+84px)] pt-3 sm:space-y-4 sm:px-5 sm:pt-4 md:pb-6">
        {!data && !error && <LoadingState />}

        {error && (
          <div className="card flex flex-col items-center gap-3 px-6 py-12 text-center">
            <AlertTriangle className="h-8 w-8 text-danger" />
            <div className="text-[15px] font-extrabold text-ink">数据加载失败</div>
            <div className="max-w-lg text-[12.5px] leading-relaxed text-muted">{error}</div>
            <button
              type="button"
              onClick={() => {
                setData(null)
                setReloadKey((k) => k + 1)
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-4 py-2 text-[13px] font-bold text-white transition hover:bg-brandhot"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              重试
            </button>
            <div className="text-[11px] text-muted">若直接双击打开 HTML 文件会出现跨域限制，请通过 Vite dev/preview 或 GitHub Pages 访问。</div>
          </div>
        )}

        {data && (
          <>
            <StatusStrip meta={data.meta} rankings={data.rankings} onOpenReconcile={() => setReconcileOpen(true)} />

            {recBad && (
              <button
                type="button"
                onClick={() => setReconcileOpen(true)}
                className="flex w-full items-center gap-2 rounded-xl border border-danger/60 bg-danger/10 px-3.5 py-2.5 text-left text-[12.5px] font-semibold text-ink transition hover:bg-danger/15"
              >
                <AlertTriangle className="anim-pulse h-4 w-4 shrink-0 text-danger" />
                <span>
                  对账校验存在差异：{data.meta.reconciliation.mismatchCount} 名球员不满足 £0 恒等式（最大偏差 £
                  {data.meta.reconciliation.groups.all.maxAbsDiff.toLocaleString('en-US')}）。
                  <span className="text-danger"> 数据口径可能受 snooker.org 更新影响，点击查看差异选手、站点与精确金额。</span>
                </span>
              </button>
            )}

            <CurrentEventBanner
              currentEvent={data.rankings.currentEvent}
              playersById={playersById}
              onSimulate={() => setView('whatif')}
            />

            {(view === 'rankings' || view === 'matrix' || view === 'oneyear') && (
              <FilterBar
                filter={filter}
                onFilter={setFilter}
                query={query}
                onQuery={setQuery}
                watchCount={watchlist.length}
                chinaCount={data.rankings.summary.chinaCount}
                focusTick={searchTick}
              />
            )}

            {view === 'rankings' && (
              <RankingsView
                rankings={data.rankings}
                players={filteredRankings}
                filter={filter}
                query={query}
                watchlist={watchlist}
                onOpenPlayer={setDrawerId}
                onResetFilters={resetFilters}
              />
            )}
            {view === 'matrix' && (
              <MatrixView
                rankings={data.rankings}
                players={filteredRankings}
                onOpenPlayer={setDrawerId}
                onResetFilters={resetFilters}
              />
            )}
            {view === 'whatif' && <WhatIfView rankings={data.rankings} onOpenPlayer={setDrawerId} />}
            {view === 'oneyear' && (
              <OneYearView
                oneYear={data.oneYear}
                players={filteredOneYear}
                onOpenPlayer={setDrawerId}
                onResetFilters={resetFilters}
              />
            )}
            {view === 'schedule' && <ScheduleView schedule={data.schedule} onGoMatrix={() => setView('matrix')} />}
          </>
        )}
      </main>

      <Footer data={data} />

      <BottomTabBar view={view} onView={setView} />

      {data && drawerId != null && (
        <PlayerDrawer
          playerId={drawerId}
          rankings={data.rankings}
          oneYear={data.oneYear}
          meta={data.meta}
          history={data.history}
          watchlist={watchlist}
          onToggleWatch={toggleWatch}
          onClose={() => setDrawerId(null)}
        />
      )}
      {data && reconcileOpen && <ReconcileModal meta={data.meta} rankings={data.rankings} onClose={() => setReconcileOpen(false)} />}
      <Toaster />
    </div>
  )
}
