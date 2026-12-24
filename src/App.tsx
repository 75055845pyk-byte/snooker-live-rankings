import { useCallback, useEffect, useMemo, useState } from 'react'
import { AlertTriangle, Loader2, RefreshCw } from 'lucide-react'
import type { AppData, FilterKey, RankMode, ViewKey } from './types'
import { loadData } from './lib/data'
import { fmtBeijing } from './lib/format'
import { matchesQuery } from './lib/search'
import { useStoredState, useTheme } from './lib/storage'
import type { Assumption } from './lib/simulate'
import { Toaster, showToast } from './lib/toast'
import { BottomTabBar, TopBar } from './components/Header'
import { BrandMark } from './components/Brand'
import { RankingsView } from './components/RankingsView'
import { MatrixView } from './components/MatrixView'
import { InvitationalsView } from './components/InvitationalsView'
import { ScheduleView } from './components/ScheduleView'
import { PlayerDrawer } from './components/PlayerDrawer'
import { WhatIfDrawer } from './components/WhatIfView'
import { DataStatusModal } from './components/DataStatusModal'
import { SourceCredit } from './components/ui'

const RANK_MODE_KEY = 'snooker-tracker:rank-mode'
type RankingsSub = 'world' | 'oneyear'

function readModePref(): RankMode | null {
  try {
    const v = window.localStorage.getItem(RANK_MODE_KEY)
    return v === 'official' || v === 'temporary' ? v : null
  } catch {
    return null
  }
}

function viewFromHash(): ViewKey {
  const h = window.location.hash.replace(/^#/, '')
  if (h === 'rankings' || h === 'matrix' || h === 'majors' || h === 'schedule') return h
  if (h === 'invitational') return 'majors'
  if (h === 'oneyear') return 'rankings'
  return 'schedule'
}

function subFromHash(): RankingsSub {
  return window.location.hash.replace(/^#/, '') === 'oneyear' ? 'oneyear' : 'world'
}

function isEmbedMode(): boolean {
  if (typeof window === 'undefined') return false
  try {
    if (new URLSearchParams(window.location.search).get('embed') === '1') return true
    return window.self !== window.top
  } catch {
    return true
  }
}

function Footer({ embed }: { embed: boolean }) {
  if (embed) {
    return (
      <footer className="mt-4 border-t border-line">
        <div className="mx-auto flex max-w-[1320px] items-center justify-between gap-2 px-3 py-2.5 text-[10.5px] text-muted sm:px-5">
          <SourceCredit prefix="· 排名以 WST 官方公布为准 ·" />
          <span className="hidden sm:inline">非商业个人项目</span>
        </div>
      </footer>
    )
  }
  return (
    <footer className="mt-8 border-t border-line">
      <div className="mx-auto flex max-w-[1320px] flex-wrap items-center justify-between gap-x-4 gap-y-1.5 px-4 py-5 text-[11px] leading-relaxed text-muted sm:px-5">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <BrandMark className="h-4 w-4" />
          <SourceCredit className="text-ink2" />
          <span>· 非商业个人项目 · 排名以 WST 官方公布为准</span>
        </span>
        <span>视觉语言为原创致敬，并非 WST 官方网站</span>
      </div>
    </footer>
  )
}

function LoadingState() {
  return (
    <div className="card flex items-center justify-center gap-2.5 px-6 py-16 text-[13px] text-muted">
      <Loader2 className="h-4 w-4 animate-spin text-brand" />
      正在加载数据快照…
    </div>
  )
}

export default function App() {
  const [embed] = useState(isEmbedMode)
  useEffect(() => {
    if (embed) document.documentElement.setAttribute('data-embed', 'true')
    else document.documentElement.removeAttribute('data-embed')
  }, [embed])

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
  const [rankingsSub, setRankingsSub] = useState<RankingsSub>(subFromHash)
  const setView = useCallback((v: ViewKey) => {
    setViewState(v)
    if (window.location.hash.replace(/^#/, '') !== v) {
      window.history.replaceState(null, '', `#${v}`)
    }
  }, [])
  useEffect(() => {
    const onHash = () => {
      setViewState(viewFromHash())
      setRankingsSub(subFromHash())
    }
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  const [searchOpen, setSearchOpen] = useState(false)
  const [query, setQuery] = useState('')
  const toggleSearch = useCallback(() => {
    if (searchOpen) {
      setSearchOpen(false)
      setQuery('')
    } else {
      if (view === 'majors' || view === 'schedule') {
        setView('rankings')
        setRankingsSub('world')
      }
      setSearchOpen(true)
    }
  }, [searchOpen, view, setView])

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
        `数据已刷新 · 快照 ${bj ? fmtBeijing(bj).slice(5, 16) : '未知'}（${ok ? '对账通过' : '⚠ 对账存在差异'}）`,
        ok ? 'ok' : 'warn',
        4200,
      )
    } catch (e: unknown) {
      showToast(`刷新失败：${e instanceof Error ? e.message : String(e)}（已保留当前数据）`, 'warn', 5000)
    } finally {
      setRefreshing(false)
    }
  }, [refreshing])

  const [filter, setFilter] = useState<FilterKey>('top16')
  const [watchlist, setWatchlist] = useStoredState<number[]>('snooker-tracker:watchlist', [])
  const [theme, toggleTheme] = useTheme()
  const [drawerId, setDrawerId] = useState<number | null>(null)
  const [statusOpen, setStatusOpen] = useState(false)
  const [whatIfOpen, setWhatIfOpen] = useState(false)
  const [whatIfSeed, setWhatIfSeed] = useState<number | null>(null)
  const [assumptions, setAssumptions] = useState<Assumption[]>([])

  const [modePref, setModePref] = useState<RankMode | null>(readModePref)
  const selectMode = useCallback((m: RankMode) => {
    setModePref(m)
    try {
      window.localStorage.setItem(RANK_MODE_KEY, m)
    } catch {
      /* in-memory only */
    }
  }, [])
  const followAuto = useCallback(() => {
    setModePref(null)
    try {
      window.localStorage.removeItem(RANK_MODE_KEY)
    } catch {
      /* ignore */
    }
  }, [])
  const autoMode: RankMode = data?.rankings.currentEvent?.inProgress ? 'temporary' : 'official'
  const mode: RankMode = modePref ?? autoMode

  const toggleWatch = useCallback(
    (id: number) => {
      setWatchlist((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
    },
    [setWatchlist],
  )

  const resetFilters = useCallback(() => {
    setFilter('top16')
    setQuery('')
  }, [])
  const clearQuery = useCallback(() => setQuery(''), [])

  const openWhatIf = useCallback((seed?: number | null) => {
    setWhatIfSeed(seed ?? null)
    setWhatIfOpen(true)
  }, [])
  const closeWhatIf = useCallback(() => {
    setWhatIfOpen(false)
    setWhatIfSeed(null)
  }, [])

  const filteredRankings = useMemo(() => {
    if (!data) return []
    const q = query.trim()
    if (q) return data.rankings.players.filter((p) => matchesQuery(p, q))
    let out = data.rankings.players
    switch (filter) {
      case 'top16':
        out = out.filter((p) => (mode === 'official' ? (p.officialRank ?? p.provisionalRank) : p.provisionalRank) <= 16)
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
    return out
  }, [data, filter, query, watchlist, mode])

  const matrixPlayers = useMemo(() => {
    if (!data) return []
    const q = query.trim()
    return q ? data.rankings.players.filter((p) => matchesQuery(p, q)) : data.rankings.players
  }, [data, query])

  const filteredOneYear = useMemo(() => {
    if (!data) return []
    const q = query.trim()
    if (q) return data.oneYear.players.filter((p) => matchesQuery(p, q))
    let out = data.oneYear.players
    switch (filter) {
      case 'top16':
        out = out.filter((p) => p.rank <= 16)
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
    return out
  }, [data, filter, query, watchlist])

  return (
    <div className="flex min-h-screen flex-col">
      <TopBar
        view={view}
        onView={setView}
        theme={theme}
        onToggleTheme={toggleTheme}
        searchOpen={searchOpen}
        onToggleSearch={toggleSearch}
        query={query}
        onQuery={setQuery}
        whatIfCount={assumptions.length}
        onOpenWhatIf={() => openWhatIf(null)}
        statusOk={data ? data.meta.reconciliation.ok : null}
        onOpenStatus={() => setStatusOpen(true)}
      />

      <main className="mx-auto w-full max-w-[1320px] flex-1 px-3 pb-[calc(env(safe-area-inset-bottom)+80px)] pt-3 sm:px-5 sm:pt-4 md:pb-8">
        {!data && !error && <LoadingState />}

        {error && (
          <div className="card flex flex-col items-center gap-3 px-6 py-12 text-center">
            <AlertTriangle className="h-7 w-7 text-warn" />
            <div className="text-[15px] font-bold text-ink">数据加载失败</div>
            <div className="max-w-lg text-[12px] leading-relaxed text-muted">{error}</div>
            <button
              type="button"
              onClick={() => {
                setData(null)
                setReloadKey((k) => k + 1)
              }}
              className="inline-flex items-center gap-1.5 rounded-full bg-brand px-4 py-2 text-[12.5px] font-semibold text-[var(--c-brand-fg)] transition hover:bg-brandhot"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              重试
            </button>
            <div className="text-[10.5px] text-muted">若直接双击打开 HTML 文件会出现跨域限制，请通过 Vite dev/preview 或 GitHub Pages 访问。</div>
          </div>
        )}

        {data && (
          <>
            {view === 'rankings' && (
              <RankingsView
                rankings={data.rankings}
                players={filteredRankings}
                oneYear={data.oneYear}
                oneYearPlayers={filteredOneYear}
                filter={filter}
                onFilter={setFilter}
                query={query}
                onClearQuery={clearQuery}
                watchlist={watchlist}
                mode={mode}
                modePref={modePref}
                onSelectMode={selectMode}
                onFollowAuto={followAuto}
                sub={rankingsSub}
                onSub={(s) => {
                  setRankingsSub(s)
                  if (window.location.hash.replace(/^#/, '') !== 'rankings') {
                    window.history.replaceState(null, '', '#rankings')
                  }
                }}
                onOpenPlayer={setDrawerId}
                onResetFilters={resetFilters}
                onOpenWhatIf={() => openWhatIf(null)}
              />
            )}
            {view === 'matrix' && (
              <MatrixView
                rankings={data.rankings}
                players={matrixPlayers}
                mode={mode}
                modePref={modePref}
                onSelectMode={selectMode}
                onFollowAuto={followAuto}
                onOpenPlayer={setDrawerId}
                onResetFilters={resetFilters}
              />
            )}
            {view === 'majors' && <InvitationalsView data={data.invitationals} onOpenPlayer={setDrawerId} />}
            {view === 'schedule' && (
              <ScheduleView
                schedule={data.schedule}
                matchesDoc={data.matches}
                oddsDoc={data.odds}
                rankings={data.rankings}
                invitationals={data.invitationals}
                whatIfSlug={data.rankings.currentEvent?.slug ?? null}
                whatIfShortZh={data.rankings.currentEvent?.shortZh ?? null}
                onGoRankings={() => setView('rankings')}
                onGoMajors={() => setView('majors')}
                onOpenPlayer={setDrawerId}
                onSimulate={() => openWhatIf(null)}
              />
            )}
          </>
        )}
      </main>

      <Footer embed={embed} />
      <BottomTabBar view={view} onView={setView} />

      {data && drawerId != null && (
        <PlayerDrawer
          playerId={drawerId}
          rankings={data.rankings}
          oneYear={data.oneYear}
          meta={data.meta}
          history={data.history}
          invitationals={data.invitationals}
          watchlist={watchlist}
          mode={mode}
          onToggleWatch={toggleWatch}
          onSimulate={(id) => {
            setDrawerId(null)
            openWhatIf(id)
          }}
          onClose={() => setDrawerId(null)}
        />
      )}
      {data && whatIfOpen && (
        <WhatIfDrawer
          rankings={data.rankings}
          draws={data.draws}
          mode={mode}
          assumptions={assumptions}
          onAssumptionsChange={setAssumptions}
          onOpenPlayer={(id) => {
            setWhatIfOpen(false)
            setWhatIfSeed(null)
            setDrawerId(id)
          }}
          onClose={closeWhatIf}
          seedPlayerId={whatIfSeed}
        />
      )}
      {data && statusOpen && (
        <DataStatusModal
          meta={data.meta}
          rankings={data.rankings}
          onClose={() => setStatusOpen(false)}
          onRefresh={refreshData}
          refreshing={refreshing}
        />
      )}
      <Toaster />
    </div>
  )
}
