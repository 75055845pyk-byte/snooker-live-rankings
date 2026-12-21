import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react'
import { ChevronDown, FlaskConical, ListOrdered } from 'lucide-react'
import type { MatchEntry, MatchEventInfo, MatchesDoc, OddsDoc, OddsMatchRef, ScheduleDoc, ScheduleItem } from '../types'
import { cx } from '../lib/format'
import { Flag } from './ui'

type Phase = 'in_progress' | 'today_start' | 'upcoming' | 'completed'
type PhaseOrFinished = Phase | 'finished'
type MatchFilter = 'all' | 'today' | 'masters' | 'german'

const RECENT_MATCH_LIMIT = 8
const CL_SERIES_KEY = 'championship-league'

function itemPhase(item: ScheduleItem, me: MatchEventInfo | undefined, today: string): PhaseOrFinished {
  if (item.status === 'finished') return 'finished'
  if (me?.status) return me.status
  if (item.status === 'in_progress') return 'in_progress'
  if (item.start <= today && today <= item.end) return 'in_progress'
  if (item.start > today) return 'upcoming'
  return 'completed'
}

function PhasePill({ phase }: { phase: PhaseOrFinished }) {
  if (phase === 'in_progress') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-danger/30 bg-danger/10 px-1.5 py-px text-[9.5px] font-bold leading-[1.5] text-danger">
        <i className="live-dot is-live !h-1.5 !w-1.5" aria-hidden="true" />
        进行中
      </span>
    )
  }
  if (phase === 'today_start') {
    return (
      <span className="rounded-full border border-gold/45 bg-gold/10 px-1.5 py-px text-[9.5px] font-bold leading-[1.5] text-gold">
        今日开赛
      </span>
    )
  }
  if (phase === 'upcoming') {
    return <span className="text-[9.5px] font-medium text-muted">未开赛</span>
  }
  return <span className="text-[9.5px] font-medium text-muted">已完赛</span>
}

function microBadge(item: { slug?: string | null; type: string }): { text: '排名' | '邀请' | '三大赛'; cls: string } {
  if (item.slug === 'masters') return { text: '三大赛', cls: 'border-gold/40 bg-gold/10 text-gold' }
  if (item.type === 'ranking') return { text: '排名', cls: 'border-accent/35 bg-accent/10 text-accent' }
  return { text: '邀请', cls: 'border-violet/35 bg-violet/10 text-violet' }
}

function splitDate(iso: string): { y: number; m: number; d: number } {
  const [y, m, d] = (iso || '2026-01-01').split('-')
  return { y: Number(y), m: Number(m), d: Number(d) }
}

function dateRangeCompact(start: string, end: string): { top: string; bottom: string } {
  const s = splitDate(start)
  const e = splitDate(end || start)
  const top = `${s.m}/${s.d}`
  if (start === end || !end) return { top, bottom: '' }
  const bottom = s.y === e.y && s.m === e.m ? `–${e.d}` : `–${e.m}/${e.d}`
  return { top, bottom }
}

function DateCol({ start, end }: { start: string; end: string }) {
  const r = dateRangeCompact(start, end)
  return (
    <div className="w-[38px] shrink-0 text-center sm:w-[42px]">
      <div className="num font-display text-[14px] font-extrabold leading-none text-ink">{r.top}</div>
      {r.bottom ? <div className="num mt-1 text-[9.5px] leading-none text-muted">{r.bottom}</div> : null}
    </div>
  )
}

function nextIsoDate(iso: string): string {
  const [y, m, d] = (iso || '2026-01-01').split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + 1))
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`
}

function isLateNightNextDay(m: MatchEntry, today: string, tomorrow: string): boolean {
  if (m.dateBeijing !== tomorrow) return false
  const hour = Number((m.timeBeijing || '').split(':')[0])
  return Number.isFinite(hour) && hour >= 0 && hour < 5 && m.dateBeijing > today
}

function isTodayFixture(m: MatchEntry, today: string, tomorrow: string): boolean {
  return m.dateBeijing === today || isLateNightNextDay(m, today, tomorrow)
}

function baseShortPlayer(p: { nameEn: string; nameZh?: string | null }): string {
  if (p.nameZh) {
    if (p.nameZh.includes('·')) return p.nameZh.split('·').pop() || p.nameZh
    return p.nameZh
  }
  const parts = (p.nameEn || '').trim().split(/\s+/)
  return parts[parts.length - 1] || p.nameEn || ''
}

function shortMatchPlayer(p: { id: number; nameEn: string; nameZh?: string | null }, duplicateSurnames: Set<string>): string {
  const base = baseShortPlayer(p)
  if (!duplicateSurnames.has(base)) return base
  if (p.nameZh && p.nameZh.includes('·')) {
    const given = p.nameZh.split('·')[0] || ''
    if (given) return `${given.slice(0, 1)}·${base}`
  }
  const parts = (p.nameEn || '').trim().split(/\s+/)
  if (parts.length > 1) return `${parts[0].slice(0, 1)}. ${base}`
  return base
}

function beijingHmFromUtc(iso: string | null | undefined): string {
  if (!iso) return '--:--'
  const t = new Date(iso)
  if (Number.isNaN(t.getTime())) return '--:--'
  const bj = new Date(t.getTime() + 8 * 3600 * 1000)
  return `${String(bj.getUTCHours()).padStart(2, '0')}:${String(bj.getUTCMinutes()).padStart(2, '0')}`
}

function MatchRow({
  m,
  today,
  tomorrow,
  odds,
  duplicateSurnames,
  compactMeta,
}: {
  m: MatchEntry
  today: string
  tomorrow: string
  odds?: OddsMatchRef
  duplicateSurnames: Set<string>
  compactMeta?: boolean
}) {
  const isToday = m.dateBeijing === today
  const lateNext = isLateNightNextDay(m, today, tomorrow)
  const d = splitDate(m.dateBeijing)
  const timeText = isToday ? m.timeBeijing : lateNext ? m.timeBeijing : `${d.m}/${d.d} ${m.timeBeijing}`
  const meta = `${[m.eventShortZh, m.stageZh, m.roundZh].filter(Boolean).join(' · ')}${m.bestOf ? ` · BO${m.bestOf}` : ''}`
  const done = m.status === 'completed'
  const live = m.status === 'live'
  const hasScore = (done || live) && m.score1 != null && m.score2 != null
  const p1Win = done && m.winnerId != null && m.winnerId === m.player1.id
  const p2Win = done && m.winnerId != null && m.winnerId === m.player2.id
  const oddsTime = odds ? beijingHmFromUtc(odds.fetchedAtUtc) : null
  return (
    <li
      className="match-row"
      data-testid="match-row"
      data-series={m.seriesKey || ''}
      data-match-id={m.id}
      data-status={m.status}
      data-date={m.dateBeijing}
    >
      <div className="match-row-top">
        <span className="match-time">{timeText}</span>
        {lateNext && (
          <span className="pill shrink-0 border border-line bg-panel2 !px-1.5 !py-0 !text-[9.5px] font-semibold text-ink2">
            次日凌晨
          </span>
        )}
        {!compactMeta && <span className="match-meta" title={m.eventNameZh}>{meta}</span>}
        <span className="ml-auto shrink-0">
          {live ? (
            <span className="inline-flex items-center gap-1 text-[10px] font-bold text-danger">
              <i className="live-dot is-live !h-1.5 !w-1.5" aria-hidden="true" />
              进行中
            </span>
          ) : done ? (
            <span className="text-[10px] font-semibold text-ink2">完赛</span>
          ) : (
            <span className="text-[10px] font-medium text-muted">未开赛</span>
          )}
        </span>
      </div>
      <div className="match-row-bottom">
        <div className="match-players">
          <span className={cx('match-pname left', p1Win && 'is-winner')} title={m.player1.nameZh || m.player1.nameEn}>
            <span className="truncate">{shortMatchPlayer(m.player1, duplicateSurnames)}</span>
            <Flag code={m.player1.flag} size="sm" />
          </span>
          <span className={cx('match-mid', live ? 'text-danger' : done ? 'text-ink' : 'text-muted')}>
            {hasScore ? `${m.score1} - ${m.score2}` : 'vs'}
          </span>
          <span className={cx('match-pname right', p2Win && 'is-winner')} title={m.player2.nameZh || m.player2.nameEn}>
            <Flag code={m.player2.flag} size="sm" />
            <span className="truncate">{shortMatchPlayer(m.player2, duplicateSurnames)}</span>
          </span>
        </div>
        {odds && oddsTime && odds.player1Odds > 1 && odds.player2Odds > 1 && (
          <div className="match-odds" data-testid="match-odds" title={`赛前参考 · 非实时 · ${oddsTime}`}>
            <div className="match-odds-nums">
              <span>{odds.player1Odds.toFixed(2)}</span>
              <span>{odds.player2Odds.toFixed(2)}</span>
            </div>
            <div className="match-odds-note">赛前参考 · {oddsTime}</div>
          </div>
        )}
      </div>
    </li>
  )
}

interface AgendaGroup {
  key: string
  series: boolean
  items: ScheduleItem[]
  start: string
  end: string
  active?: ScheduleItem
}

function SeriesCard({
  group,
  today,
  matchEventsById,
  expanded,
  onToggle,
}: {
  group: AgendaGroup
  today: string
  matchEventsById: Map<number, MatchEventInfo>
  expanded: boolean
  onToggle: () => void
}) {
  const target = group.active || group.items[0]
  const phase = itemPhase(target, matchEventsById.get(Number(target.id)), today)
  const stageMatch = target.nameZh.match(/(第\s*\d+\s*组|冠军组)/)
  const seriesName = target.nameZh.replace(/\s*(第\s*\d+\s*组|冠军组)\s*$/, '').trim() || target.nameZh
  const badge = microBadge(target)
  const venueLine = [target.venue, target.city].filter(Boolean).join(' · ')
  const stages = group.items
  const visibleStages = expanded ? stages : [target]
  const targetIsFirst = stages[0]?.id === target.id
  return (
    <li data-testid={`schedule-series-${group.key}`} data-status={phase}>
      <button type="button" className="series-head" aria-expanded={expanded} onClick={onToggle} data-testid={`series-toggle-${group.key}`}>
        <DateCol start={group.start} end={group.end} />
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="truncate text-[13.5px] font-bold leading-snug text-ink">{seriesName}</span>
            <span className={cx('pill shrink-0 border !px-1.5 !py-0 !text-[9px] font-bold', badge.cls)}>{badge.text}</span>
            <span className="shrink-0"><PhasePill phase={phase} /></span>
            <span className="ml-auto flex shrink-0 items-center gap-0.5 text-[10px] font-medium text-muted">
              <span className="hidden sm:inline">{expanded ? '收起' : `展开全部 ${stages.length} 组`}</span>
              <span className="sm:hidden">{expanded ? '收起' : `${stages.length} 组`}</span>
              <ChevronDown className={cx('h-3 w-3 transition-transform', expanded && 'rotate-180')} />
            </span>
          </span>
          <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[11px] text-muted">
            <span className="num shrink-0">共 {stages.length} 组</span>
            {venueLine && <span className="truncate">· {venueLine}</span>}
            {stageMatch && (
              <span className="ml-auto shrink-0 truncate text-[10.5px] text-ink2">
                {expanded ? '' : `当前/下一组：${stageMatch[1]}`}
              </span>
            )}
          </span>
        </span>
      </button>
      <ul className="series-stages">
        {visibleStages.map((it, idx) => {
          const ph = itemPhase(it, matchEventsById.get(Number(it.id)), today)
          const d = dateRangeCompact(it.start, it.end)
          const stageName = it.nameZh.match(/(第\s*\d+\s*组|冠军组)/)?.[1] || it.nameZh
          const showMonthTag = idx === 0 && !targetIsFirst
          return (
            <li
              key={it.id}
              className="series-stage-row"
              data-testid={`agenda-${it.id}`}
              data-status={ph}
              data-active={it.id === target.id}
            >
              <span className="num w-[62px] shrink-0 text-[10.5px] text-muted">
                {d.top}{d.bottom}
              </span>
              <span className="truncate font-semibold text-ink">{stageName}</span>
              {showMonthTag && (
                <span className="hidden text-[10px] text-muted sm:inline">· {splitDate(it.start).m}月</span>
              )}
              <span className="ml-auto shrink-0"><PhasePill phase={ph} /></span>
            </li>
          )
        })}
      </ul>
    </li>
  )
}

export function ScheduleView({
  schedule,
  matchesDoc,
  oddsDoc,
  whatIfSlug,
  whatIfShortZh,
  onGoRankings,
  onSimulate,
}: {
  schedule: ScheduleDoc
  matchesDoc: MatchesDoc | null
  oddsDoc: OddsDoc | null
  whatIfSlug?: string | null
  whatIfShortZh?: string | null
  onGoRankings: () => void
  onSimulate: () => void
}) {
  const today = matchesDoc?.today || schedule.today
  const tomorrow = useMemo(() => nextIsoDate(today), [today])
  const matchesList = matchesDoc?.matches ?? []
  const duplicateSurnames = useMemo(() => {
    const bySurname = new Map<string, Set<number>>()
    for (const m of matchesList) {
      for (const p of [m.player1, m.player2]) {
        const s = baseShortPlayer(p)
        const ids = bySurname.get(s) ?? new Set<number>()
        ids.add(p.id)
        bySurname.set(s, ids)
      }
    }
    const dups = new Set<string>()
    for (const [s, ids] of bySurname) {
      if (ids.size > 1) dups.add(s)
    }
    return dups
  }, [matchesList])
  const matchEventsById = useMemo(
    () => new Map((matchesDoc?.events ?? []).map((e) => [Number(e.id), e])),
    [matchesDoc],
  )
  const oddsByKey = useMemo(() => {
    const map = new Map<string, OddsMatchRef>()
    for (const o of oddsDoc?.matches ?? []) map.set(o.matchKey, o)
    return map
  }, [oddsDoc])

  // ---- 「近期对阵」筛选与展开 ----
  const [matchFilter, setMatchFilter] = useState<MatchFilter>('all')
  const [showAllMatches, setShowAllMatches] = useState(false)
  useEffect(() => {
    setShowAllMatches(false)
  }, [matchFilter])
  const filterCounts: Record<MatchFilter, number> = useMemo(
    () => ({
      all: matchesList.length,
      today: matchesList.filter((m) => isTodayFixture(m, today, tomorrow)).length,
      masters: matchesList.filter((m) => m.seriesKey === 'masters').length,
      german: matchesList.filter((m) => m.seriesKey === 'german-masters').length,
    }),
    [matchesList, today, tomorrow],
  )
  const filteredMatches = useMemo(() => {
    if (matchFilter === 'today') return matchesList.filter((m) => isTodayFixture(m, today, tomorrow))
    if (matchFilter === 'masters') return matchesList.filter((m) => m.seriesKey === 'masters')
    if (matchFilter === 'german') return matchesList.filter((m) => m.seriesKey === 'german-masters')
    return matchesList
  }, [matchesList, matchFilter, today, tomorrow])
  const visibleMatches = showAllMatches ? filteredMatches : filteredMatches.slice(0, RECENT_MATCH_LIMIT)
  const groupedMatchSections = useMemo(() => {
    const sections: { key: string; dateLabel: string; metaLabel: string; items: MatchEntry[] }[] = []
    for (const m of visibleMatches) {
      const displayDate = isLateNightNextDay(m, today, tomorrow) ? today : m.dateBeijing
      const d = splitDate(displayDate)
      const dateLabel = displayDate === today ? `今日 · ${d.m}/${d.d}` : `${d.m}/${d.d}`
      const metaLabel = `${[m.eventShortZh, m.stageZh, m.roundZh].filter(Boolean).join(' · ')}${m.bestOf ? ` · BO${m.bestOf}` : ''}`
      const key = `${displayDate}|${metaLabel}`
      const prev = sections[sections.length - 1]
      if (prev && prev.key === key) {
        prev.items.push(m)
      } else {
        sections.push({ key, dateLabel, metaLabel, items: [m] })
      }
    }
    return sections
  }, [visibleMatches, today, tomorrow])
  const matchFilterTabs: { key: MatchFilter; label: string }[] = [
    { key: 'all', label: '全部' },
    { key: 'today', label: '今日' },
    { key: 'masters', label: '大师赛' },
    { key: 'german', label: '德国赛' },
  ]

  // ---- 站级赛程：冠军联赛多组折叠为一张父级赛事卡 ----
  const agendaGroups: AgendaGroup[] = useMemo(() => {
    const map = new Map<string, ScheduleItem[]>()
    for (const it of [...schedule.current, ...schedule.remaining]) {
      const key = it.slug === CL_SERIES_KEY ? CL_SERIES_KEY : `event:${it.id}`
      const arr = map.get(key) ?? []
      arr.push(it)
      map.set(key, arr)
    }
    const groups: AgendaGroup[] = []
    for (const [key, items] of map) {
      const sorted = [...items].sort((a, b) => a.start.localeCompare(b.start) || a.id - b.id)
      const start = sorted[0].start
      const end = sorted.reduce((m, it) => (it.end > m ? it.end : m), sorted[0].end)
      const isCl = key === CL_SERIES_KEY
      let active: ScheduleItem | undefined
      if (isCl) {
        const phaseOf = (it: ScheduleItem) => itemPhase(it, matchEventsById.get(Number(it.id)), today)
        active =
          sorted.find((it) => phaseOf(it) === 'in_progress' || phaseOf(it) === 'today_start') ||
          sorted.find((it) => phaseOf(it) === 'upcoming') ||
          sorted[sorted.length - 1]
      }
      groups.push({ key, series: isCl, items: sorted, start, end, active })
    }
    groups.sort((a, b) => a.start.localeCompare(b.start))
    return groups
  }, [schedule.current, schedule.remaining, matchEventsById, today])

  const [expandedSeries, setExpandedSeries] = useState<Record<string, boolean>>({})

  // ---- 焦点条：最近的「进行中 / 今日开赛」优先，其次最近未开赛 ----
  const focus = useMemo(() => {
    if (!agendaGroups.length) return null
    const scored = agendaGroups.map((g) => {
      const target = g.series ? g.active || g.items[0] : g.items[0]
      const phase = itemPhase(target, matchEventsById.get(Number(target.id)), today)
      const score = phase === 'in_progress' ? 0 : phase === 'today_start' ? 1 : phase === 'upcoming' ? 2 : 3
      return { g, target, phase, score }
    })
    scored.sort((a, b) => a.score - b.score || a.g.start.localeCompare(b.g.start))
    const { g, target, phase } = scored[0]
    const stageMatch = target.nameZh.match(/(第\s*\d+\s*组|冠军组)/)
    const seriesName = target.nameZh.replace(/\s*(第\s*\d+\s*组|冠军组)\s*$/, '').trim() || target.nameZh
    const title = g.series && stageMatch ? `${seriesName} · ${stageMatch[1]}` : target.nameZh
    const venueLine = [target.venue, target.city].filter(Boolean).join(' · ')
    return { title, datesLabel: target.datesLabel, venueLine, phase, slug: target.slug ?? null }
  }, [agendaGroups, matchEventsById, today])

  // 推演目标的精确文案：焦点即 What-If 目标站时用「推演本站」，否则用目标站短名（如 推演德国赛）避免与邀请赛混淆
  const simulateIsCurrentTarget = !!focus?.slug && !!whatIfSlug && focus.slug === whatIfSlug
  const simulateLabel = simulateIsCurrentTarget ? '推演本站' : `推演${whatIfShortZh || '下站'}`

  const agendaRow = (item: ScheduleItem, opts?: { finished?: boolean }) => {
    const phase = itemPhase(item, matchEventsById.get(Number(item.id)), today)
    const badge = microBadge(item)
    const venueLine = [item.venue, item.city].filter(Boolean).join(' · ') || item.countryZh
    return (
      <li key={item.id} className="agenda-row compact" data-testid={`agenda-${item.id}`} data-status={phase}>
        <DateCol start={item.start} end={item.end} />
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="truncate text-[13px] font-semibold leading-snug text-ink">{item.nameZh}</span>
            <span className={cx('pill shrink-0 border !px-1.5 !py-0 !text-[9px] font-bold', badge.cls)}>{badge.text}</span>
            <span className="ml-auto shrink-0">
              <PhasePill phase={opts?.finished ? 'finished' : phase} />
            </span>
          </div>
          <div className="mt-0.5 truncate text-[11px] text-muted">{venueLine}</div>
        </div>
      </li>
    )
  }

  const agendaElements: ReactNode[] = []
  let lastMonth = ''
  for (const g of agendaGroups) {
    const ym = g.start.slice(0, 7)
    if (ym !== lastMonth) {
      const [y, m] = ym.split('-')
      agendaElements.push(
        <li key={`month-${ym}`} className="agenda-month-head">
          <span>{y}年{Number(m)}月</span>
          <span className="h-px flex-1 bg-line" aria-hidden="true" />
        </li>,
      )
      lastMonth = ym
    }
    if (g.series) {
      agendaElements.push(
        <SeriesCard
          key={g.key}
          group={g}
          today={today}
          matchEventsById={matchEventsById}
          expanded={!!expandedSeries[g.key]}
          onToggle={() => setExpandedSeries((prev) => ({ ...prev, [g.key]: !prev[g.key] }))}
        />,
      )
    } else {
      agendaElements.push(<Fragment key={g.key}>{agendaRow(g.items[0])}</Fragment>)
    }
  }

  const finished = schedule.finished ?? []
  const nextSeasonEvents = schedule.nextSeason.events

  return (
    <div className="space-y-4" data-testid="schedule-view">
      {/* 紧凑两行焦点条（≤120px），保留 看榜单 / 推演（精确目标站）轻入口 */}
      {focus && (
        <section className="card px-3 py-2.5 sm:px-4" data-testid="schedule-focus" aria-label="近期焦点赛事">
          <div className="flex min-w-0 items-center gap-2">
            <PhasePill phase={focus.phase} />
            <h1 className="truncate text-[14.5px] font-bold leading-tight tracking-[-0.01em] text-ink sm:text-[16px]">
              {focus.title}
            </h1>
          </div>
          <div className="mt-1 flex min-w-0 items-center gap-2">
            <span className="min-w-0 flex-1 truncate text-[11.5px] text-muted">
              {focus.datesLabel}
              {focus.venueLine && <span className="hidden sm:inline"> · {focus.venueLine}</span>}
            </span>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={onGoRankings}
                data-testid="schedule-go-rankings"
                className="hit-expand inline-flex h-7 items-center gap-1 rounded-full border border-line px-2.5 text-[11.5px] font-semibold text-ink2 transition hover:border-line2 hover:text-ink"
              >
                <ListOrdered className="h-3 w-3" />
                看榜单
              </button>
              <button
                type="button"
                onClick={onSimulate}
                data-testid="schedule-simulate"
                title={simulateIsCurrentTarget ? '打开情景推演（本站）' : `打开情景推演（目标：${whatIfShortZh || '下一站'}）`}
                className="hit-expand inline-flex h-7 items-center gap-1 rounded-full border border-brand/35 bg-brand/10 px-2.5 text-[11.5px] font-semibold text-brandtext transition hover:bg-brand/15"
              >
                <FlaskConical className="h-3 w-3" />
                {simulateLabel}
              </button>
            </div>
          </div>
        </section>
      )}

      {/* 近期对阵（具体对阵核心区；matches.json 缺失时整段优雅隐藏） */}
      {matchesList.length > 0 && (
        <section className="space-y-2" data-testid="matches-section">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 px-0.5">
            <h2 className="text-[14px] font-bold text-ink">近期对阵</h2>
            <span className="text-[10.5px] text-muted">北京时间 · 共 {matchesList.length} 场</span>
            <div className="ml-auto flex max-w-full items-center gap-1 overflow-x-auto scroll-thin" role="tablist" aria-label="对阵筛选" data-testid="match-filters">
              {matchFilterTabs.map((f) => (
                <button
                  key={f.key}
                  type="button"
                  role="tab"
                  aria-selected={matchFilter === f.key}
                  data-active={matchFilter === f.key}
                  data-testid={`match-filter-${f.key}`}
                  onClick={() => setMatchFilter(f.key)}
                  className="chip hit-expand shrink-0 !px-2.5 !py-1 text-[11px] font-semibold"
                >
                  {f.label}
                  <span className="num ml-1 text-[9.5px] opacity-65">{filterCounts[f.key]}</span>
                </button>
              ))}
            </div>
          </div>
          {filteredMatches.length === 0 ? (
            <div className="sheet flex flex-col items-center gap-2 px-3 py-5 text-center text-[12px] text-muted">
              <span>{matchFilter === 'today' ? '今日及次日凌晨暂无待赛对阵' : '该筛选下暂无对阵'}</span>
              {matchFilter !== 'all' && matchesList.length > 0 && (
                <button
                  type="button"
                  onClick={() => setMatchFilter('all')}
                  className="hit-expand rounded-full border border-line px-3 py-1 text-[11.5px] font-semibold text-ink2 transition hover:border-line2 hover:text-ink"
                >
                  查看全部对阵（{matchesList.length}）
                </button>
              )}
            </div>
          ) : (
            <div className="sheet" data-testid="matches-list">
              <ul>
                {groupedMatchSections.map((sec) => (
                  <Fragment key={sec.key}>
                    <li className="match-group-head" data-testid="match-group-head">
                      <span className="num shrink-0 font-bold text-ink">{sec.dateLabel}</span>
                      <span className="truncate font-medium text-muted">{sec.metaLabel}</span>
                    </li>
                    {sec.items.map((m) => (
                      <MatchRow
                        key={m.id}
                        m={m}
                        today={today}
                        tomorrow={tomorrow}
                        odds={oddsByKey.get(m.matchKey)}
                        duplicateSurnames={duplicateSurnames}
                        compactMeta
                      />
                    ))}
                  </Fragment>
                ))}
              </ul>
            </div>
          )}
          {filteredMatches.length > RECENT_MATCH_LIMIT && (
            <button
              type="button"
              onClick={() => setShowAllMatches((v) => !v)}
              data-testid="match-expand"
              aria-expanded={showAllMatches}
              className="inline-flex h-8 w-full items-center justify-center gap-1 rounded-full border border-line bg-panel/50 text-[11.5px] font-semibold text-ink2 transition hover:border-line2 hover:text-ink"
            >
              {showAllMatches ? `收起，仅看最近 ${RECENT_MATCH_LIMIT} 场` : `展开全部 ${filteredMatches.length} 场`}
              <ChevronDown className={cx('h-3.5 w-3.5 transition-transform', showAllMatches && 'rotate-180')} />
            </button>
          )}
        </section>
      )}

      {/* 站级赛程：清爽紧凑，冠军联赛多组合并为一张父级赛事卡 */}
      <section className="space-y-2" data-testid="schedule-agenda">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 px-0.5">
          <h2 className="text-[14px] font-bold text-ink">站级赛程</h2>
          <span className="text-[10.5px] text-muted">
            微标：<span className="font-semibold text-accent">排名</span> 计入世界排名 · <span className="font-semibold text-violet">邀请</span> / <span className="font-semibold text-gold">三大赛</span> 不计排名积分
          </span>
        </div>
        <div className="sheet">
          <ul>{agendaElements}</ul>
        </div>
      </section>

      {nextSeasonEvents.length > 0 && (
        <details className="sheet px-3.5 py-2.5" data-testid="schedule-next-season">
          <summary className="flex cursor-pointer list-none items-center gap-2 text-[12.5px] font-semibold text-ink2">
            <span>{schedule.nextSeason.season.label} 赛季初赛程（已公布 {nextSeasonEvents.length} 站）</span>
            <ChevronDown className="ml-auto h-3.5 w-3.5 text-muted" />
          </summary>
          <div className="mt-2 -mx-3.5 border-t border-line">
            <ul>{nextSeasonEvents.map((it) => agendaRow(it))}</ul>
          </div>
        </details>
      )}

      {finished.length > 0 && (
        <details className="sheet px-3.5 py-2.5" data-testid="schedule-finished">
          <summary className="flex cursor-pointer list-none items-center gap-2 text-[12.5px] font-semibold text-ink2">
            <span>已完赛（{finished.length}）</span>
            <span className="ml-auto text-[10.5px] font-normal text-muted">最近结束在前 · 已结算</span>
            <ChevronDown className="h-3.5 w-3.5 text-muted" />
          </summary>
          <div className="mt-2 -mx-3.5 border-t border-line">
            <ul>{finished.map((it) => agendaRow(it, { finished: true }))}</ul>
          </div>
        </details>
      )}

      <p className="px-1 text-[10.5px] text-muted">日期为当地赛期；对阵开球时间均为北京时间。</p>
    </div>
  )
}
