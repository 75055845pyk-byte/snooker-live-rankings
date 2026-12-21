import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react'
import { ArrowRight, ChevronDown, FlaskConical, HelpCircle, ListOrdered, Trophy } from 'lucide-react'
import type {
  InvitationalsDoc,
  MatchEntry,
  MatchEventInfo,
  MatchesDoc,
  OddsDoc,
  OddsMatchRef,
  Player,
  RankingsDoc,
  ScheduleDoc,
  ScheduleItem,
} from '../types'
import { cx, fmtCompact, fmtMoney, fmtSignedMoney, playerName } from '../lib/format'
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

function PhasePill({ phase, onDark }: { phase: PhaseOrFinished; onDark?: boolean }) {
  if (phase === 'in_progress') {
    return (
      <span
        className={cx(
          'inline-flex items-center gap-1.5 rounded-full border px-2 py-px text-[10px] font-bold leading-[1.5]',
          onDark
            ? 'border-[#ff8f85]/45 bg-[#c82e24]/28 text-[#ffd9d4]'
            : 'border-danger/30 bg-danger/10 text-danger',
        )}
      >
        <i className="ball-dot is-live !h-1.5 !w-1.5" aria-hidden="true" />
        进行中
      </span>
    )
  }
  if (phase === 'today_start') {
    return (
      <span
        className={cx(
          'inline-flex items-center gap-1.5 rounded-full border px-2 py-px text-[10px] font-bold leading-[1.5]',
          onDark
            ? 'border-[#e6c678]/50 bg-[#e6c678]/16 text-[#f6dc93]'
            : 'border-gold/45 bg-gold/10 text-gold',
        )}
      >
        <i className="ball-dot is-major !h-1.5 !w-1.5" aria-hidden="true" />
        今日开赛
      </span>
    )
  }
  if (phase === 'upcoming') {
    return <span className={cx('text-[10px] font-medium', onDark ? 'text-[#d6dfd9]' : 'text-muted')}>未开赛</span>
  }
  return <span className={cx('text-[10px] font-medium', onDark ? 'text-[#d6dfd9]' : 'text-muted')}>已完赛</span>
}

function ballDotClass(item: { slug?: string | null; type: string }): string {
  if (item.slug === 'masters' || item.slug === 'uk' || item.slug === 'world') return 'is-major'
  if (item.type === 'ranking') return 'is-ranking'
  return 'is-invite'
}

function microBadge(item: { slug?: string | null; type: string }): { text: '排名' | '邀请' | '三大赛'; cls: string; dot: string } {
  if (item.slug === 'masters' || item.slug === 'uk' || item.slug === 'world') {
    return { text: '三大赛', cls: 'border-gold/40 bg-gold/10 text-gold', dot: 'is-major' }
  }
  if (item.type === 'ranking') {
    return { text: '排名', cls: 'border-accent/35 bg-accent/10 text-accent', dot: 'is-ranking' }
  }
  return { text: '邀请', cls: 'border-info/35 bg-info/10 text-info', dot: 'is-invite' }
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
      <div className="num font-display text-[15px] font-extrabold leading-none text-ink">{r.top}</div>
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

function MatchCard({
  m,
  odds,
  duplicateSurnames,
  rankById,
}: {
  m: MatchEntry
  odds?: OddsMatchRef
  duplicateSurnames: Set<string>
  rankById: Map<number, number>
}) {
  const done = m.status === 'completed'
  const live = m.status === 'live'
  const hasScore = (done || live) && m.score1 != null && m.score2 != null
  const p1Win = done && m.winnerId != null && m.winnerId === m.player1.id
  const p2Win = done && m.winnerId != null && m.winnerId === m.player2.id
  const r1 = rankById.get(m.player1.id)
  const r2 = rankById.get(m.player2.id)
  const oddsTime = odds ? beijingHmFromUtc(odds.fetchedAtUtc) : null
  const showOdds = !!(odds && oddsTime && odds.player1Odds > 1 && odds.player2Odds > 1)
  const showStatusLine = live || done || showOdds

  return (
    <li
      className="match-card"
      data-testid="match-row"
      data-series={m.seriesKey || ''}
      data-match-id={m.id}
      data-status={m.status}
      data-date={m.dateBeijing}
    >
      <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2">
        <span
          className={cx('flex min-w-0 items-center justify-end gap-1.5 text-right', p1Win ? 'text-brandtext' : 'text-ink')}
          title={m.player1.nameZh || m.player1.nameEn}
        >
          {r1 != null && <span className="match-rank-tag">#{r1}</span>}
          <span className={cx('truncate text-[13px] leading-tight', p1Win ? 'font-bold' : 'font-semibold')}>
            {shortMatchPlayer(m.player1, duplicateSurnames)}
          </span>
          <Flag code={m.player1.flag} size="sm" />
        </span>

        <span className={cx('match-vs-badge', live && 'is-live', done && 'is-done')}>
          {hasScore ? `${m.score1} - ${m.score2}` : 'VS'}
        </span>

        <span
          className={cx('flex min-w-0 items-center justify-start gap-1.5 text-left', p2Win ? 'text-brandtext' : 'text-ink')}
          title={m.player2.nameZh || m.player2.nameEn}
        >
          <Flag code={m.player2.flag} size="sm" />
          <span className={cx('truncate text-[13px] leading-tight', p2Win ? 'font-bold' : 'font-semibold')}>
            {shortMatchPlayer(m.player2, duplicateSurnames)}
          </span>
          {r2 != null && <span className="match-rank-tag">#{r2}</span>}
        </span>
      </div>

      {showStatusLine && (
        <div className="flex items-center justify-between gap-2 text-[10px] leading-tight">
          <span className="shrink-0">
            {live ? (
              <span className="inline-flex items-center gap-1 font-bold text-danger">
                <i className="ball-dot is-live !h-1.5 !w-1.5" aria-hidden="true" />
                进行中
              </span>
            ) : done ? (
              <span className="font-semibold text-ink2">完赛</span>
            ) : null}
          </span>
          {showOdds && odds && oddsTime && (
            <span
              className="num ml-auto inline-flex items-center gap-2 text-[10.5px] font-semibold text-ink2"
              data-testid="match-odds"
              title={`赛前参考 · 非实时 · ${oddsTime}`}
            >
              <span>{odds.player1Odds.toFixed(2)}</span>
              <span className="text-muted/60">/</span>
              <span>{odds.player2Odds.toFixed(2)}</span>
              <span className="text-[10px] font-normal text-muted">赛前参考 · {oddsTime}</span>
            </span>
          )}
        </div>
      )}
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
  heroShowsTarget,
}: {
  group: AgendaGroup
  today: string
  matchEventsById: Map<number, MatchEventInfo>
  expanded: boolean
  onToggle: () => void
  heroShowsTarget: boolean
}) {
  const target = group.active || group.items[0]
  const phase = itemPhase(target, matchEventsById.get(Number(target.id)), today)
  const stageMatch = target.nameZh.match(/(第\s*\d+\s*组|冠军组)/)
  const seriesName = target.nameZh.replace(/\s*(第\s*\d+\s*组|冠军组)\s*$/, '').trim() || target.nameZh
  const badge = microBadge(target)
  const venueLine = [target.venue, target.city].filter(Boolean).join(' · ')
  const stages = group.items
  const remainingCount = Math.max(0, stages.length - 1)
  const targetIsFirst = stages[0]?.id === target.id
  return (
    <li data-testid={`schedule-series-${group.key}`} data-status={phase}>
      <button
        type="button"
        className="series-head"
        aria-expanded={expanded}
        onClick={onToggle}
        data-testid={`series-toggle-${group.key}`}
      >
        <DateCol start={group.start} end={group.end} />
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 items-center gap-1.5">
            <i className={cx('ball-dot', badge.dot)} aria-hidden="true" />
            <span className="truncate text-[13.5px] font-bold leading-snug text-ink">{seriesName}</span>
            <span className={cx('pill hidden shrink-0 border !px-1.5 !py-0 !text-[9px] font-bold sm:inline-flex', badge.cls)}>
              {badge.text}
            </span>
            <span className="shrink-0">
              <PhasePill phase={phase} />
            </span>
            <span className="ml-auto flex shrink-0 items-center gap-0.5 text-[10.5px] font-medium text-muted">
              <span className="hidden sm:inline">
                {expanded ? '收起' : heroShowsTarget ? `展开全部 ${stages.length} 组` : `展开全部 ${stages.length} 组`}
              </span>
              <span className="sm:hidden">{expanded ? '收起' : `${stages.length} 组`}</span>
              <ChevronDown className={cx('h-3 w-3 transition-transform', expanded && 'rotate-180')} />
            </span>
          </span>
          <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[11px] text-muted">
            <span className="num shrink-0">
              {heroShowsTarget && !expanded ? `冠军联赛系列 · 其余 ${remainingCount} 组` : `共 ${stages.length} 组`}
            </span>
            {venueLine && <span className="truncate">· {venueLine}</span>}
            {!heroShowsTarget && stageMatch && !expanded && (
              <span className="ml-auto shrink-0 truncate text-[10.5px] text-ink2">当前/下一组：{stageMatch[1]}</span>
            )}
          </span>
        </span>
      </button>
      {expanded && (
        <ul className="series-stages">
          {stages.map((it, idx) => {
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
                  {d.top}
                  {d.bottom}
                </span>
                <span className="truncate font-semibold text-ink">{stageName}</span>
                {showMonthTag && (
                  <span className="hidden text-[10px] text-muted sm:inline">· {splitDate(it.start).m}月</span>
                )}
                <span className="ml-auto shrink-0">
                  <PhasePill phase={ph} />
                </span>
              </li>
            )
          })}
        </ul>
      )}
    </li>
  )
}

function EditorialSidebar({
  rankings,
  invitationals,
  whatIfShortZh,
  onOpenPlayer,
  onGoRankings,
  onGoMajors,
  onSimulate,
}: {
  rankings?: RankingsDoc
  invitationals?: InvitationalsDoc
  whatIfShortZh?: string | null
  onOpenPlayer?: (id: number) => void
  onGoRankings: () => void
  onGoMajors?: () => void
  onSimulate: () => void
}) {
  const top5: Player[] = useMemo(() => {
    if (!rankings) return []
    return [...rankings.players]
      .sort((a, b) => (a.officialRank ?? a.provisionalRank) - (b.officialRank ?? b.provisionalRank))
      .slice(0, 5)
  }, [rankings])

  const nextDefendTop3 = useMemo(() => {
    if (!rankings) return []
    const top16 = rankings.players.filter((p) => (p.officialRank ?? p.provisionalRank) <= 16)
    return [...top16]
      .filter((p) => (p.activeDefending ?? 0) > 0)
      .sort((a, b) => (b.activeDefending ?? 0) - (a.activeDefending ?? 0))
      .slice(0, 3)
  }, [rankings])

  const ce = rankings?.currentEvent
  const masters = invitationals?.tripleCrown.events.find((e) => e.key === 'masters')
  const oneAway = invitationals?.tripleCrown.players.filter((p) => p.status === 'one_away') ?? []

  return (
    <aside className="hidden space-y-3.5 lg:block" data-testid="schedule-sidebar" aria-label="赛事导读边栏">
      <div className="space-y-3.5 lg:sticky lg:top-[70px]">
        {/* 1. 世界 Top 5 迷你榜 */}
        {top5.length > 0 && (
          <section className="editorial-card overflow-hidden">
            <div className="flex items-center justify-between border-b border-line px-3.5 py-2.5">
              <div>
                <div className="editorial-kicker">World Top 5</div>
                <h3 className="text-[13.5px] font-bold text-ink">世界排名速览</h3>
              </div>
              <button
                type="button"
                onClick={onGoRankings}
                className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-brandtext transition hover:underline"
              >
                完整榜单
                <ArrowRight className="h-3 w-3" />
              </button>
            </div>
            <div>
              {top5.map((p) => {
                const rank = p.officialRank ?? p.provisionalRank
                const total = p.officialTotal ?? p.liveTotal
                const chg = p.officialChange ?? 0
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => onOpenPlayer?.(p.id)}
                    className="mini-rank-row"
                  >
                    <span className={cx('num font-display text-[17px] font-extrabold leading-none', rank <= 3 ? 'text-brandtext' : 'text-ink')}>
                      {rank}
                    </span>
                    <Flag code={p.flag} size="sm" />
                    <span className="truncate text-[12.5px] font-semibold text-ink">{playerName(p)}</span>
                    <span className="text-right">
                      <span className="num block text-[12px] font-bold leading-tight text-ink">{fmtMoney(total)}</span>
                      <span
                        className={cx(
                          'num block text-[10px] font-semibold leading-tight',
                          chg > 0 ? 'text-accent' : chg < 0 ? 'text-danger' : 'text-muted',
                        )}
                      >
                        {fmtSignedMoney(chg)}
                      </span>
                    </span>
                  </button>
                )
              })}
            </div>
          </section>
        )}

        {/* 2. 下站待扣焦点 */}
        {ce && (
          <section className="editorial-card px-3.5 py-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="editorial-kicker">Next To Defend</div>
                <h3 className="text-[13.5px] font-bold text-ink">{ce.nameZh}</h3>
                <p className="num mt-0.5 text-[11px] text-muted">{ce.datesLabel}</p>
              </div>
              <span className="ball-dot is-ranking mt-1" aria-hidden="true" />
            </div>
            {nextDefendTop3.length > 0 && (
              <ul className="mt-2.5 divide-y divide-line border-t border-line">
                {nextDefendTop3.map((p) => (
                  <li key={p.id}>
                    <button
                      type="button"
                      onClick={() => onOpenPlayer?.(p.id)}
                      className="flex w-full items-center justify-between gap-2 py-1.5 text-left transition hover:text-brandtext"
                    >
                      <span className="flex min-w-0 items-center gap-1.5">
                        <Flag code={p.flag} size="sm" />
                        <span className="truncate text-[12px] font-semibold text-ink">{playerName(p)}</span>
                      </span>
                      <span className="num shrink-0 text-[11.5px] font-bold text-warn">
                        −{fmtCompact(p.activeDefending)}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <button
              type="button"
              onClick={onSimulate}
              className="mt-2.5 inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-full border border-brand/35 bg-brand/10 text-[11.5px] font-semibold text-brandtext transition hover:bg-brand/15"
            >
              <FlaskConical className="h-3.5 w-3.5" />
              推演{whatIfShortZh || '下站'}
            </button>
          </section>
        )}

        {/* 3. 三大赛入口卡 */}
        {masters && (
          <section className="editorial-card px-3.5 py-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="editorial-kicker">Triple Crown</div>
                <h3 className="flex items-center gap-1.5 text-[13.5px] font-bold text-ink">
                  <Trophy className="h-3.5 w-3.5 text-gold" />
                  2027 大师赛
                </h3>
                <p className="num mt-0.5 text-[11px] text-muted">{masters.datesLabel || '2027-01-10 ~ 01-17'}</p>
              </div>
              <span className="ball-dot is-major mt-1" aria-hidden="true" />
            </div>
            <p className="mt-2 text-[11.5px] leading-relaxed text-ink2">
              {oneAway.length > 0
                ? `${oneAway.map((p) => p.nameZh || p.nameEn).slice(0, 3).join('、')} 听牌大满贯，16 强签表已就位。`
                : '伦敦亚历山大宫 16 强签表已就位，不计世界排名积分。'}
            </p>
            {onGoMajors && (
              <button
                type="button"
                onClick={onGoMajors}
                className="mt-2.5 inline-flex items-center gap-1 text-[11.5px] font-semibold text-gold transition hover:underline"
              >
                查看大师赛签表
                <ArrowRight className="h-3 w-3" />
              </button>
            )}
          </section>
        )}
      </div>
    </aside>
  )
}

export function ScheduleView({
  schedule,
  matchesDoc,
  oddsDoc,
  rankings,
  invitationals,
  whatIfSlug,
  whatIfShortZh,
  onGoRankings,
  onGoMajors,
  onOpenPlayer,
  onSimulate,
}: {
  schedule: ScheduleDoc
  matchesDoc: MatchesDoc | null
  oddsDoc: OddsDoc | null
  rankings?: RankingsDoc
  invitationals?: InvitationalsDoc
  whatIfSlug?: string | null
  whatIfShortZh?: string | null
  onGoRankings: () => void
  onGoMajors?: () => void
  onOpenPlayer?: (id: number) => void
  onSimulate: () => void
}) {
  const today = matchesDoc?.today || schedule.today
  const tomorrow = useMemo(() => nextIsoDate(today), [today])
  const matchesList = matchesDoc?.matches ?? []

  const rankById = useMemo(() => {
    const map = new Map<number, number>()
    for (const p of rankings?.players ?? []) {
      map.set(p.id, p.officialRank ?? p.provisionalRank)
    }
    return map
  }, [rankings])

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

  // 先按 日期 + 赛事/组别/BO 分组，再按 开球时间档 合并小标题
  const groupedMatchSections = useMemo(() => {
    const sections: {
      key: string
      dateLabel: string
      metaLabel: string
      timeSlots: { key: string; time: string; lateNext: boolean; items: MatchEntry[] }[]
    }[] = []
    for (const m of visibleMatches) {
      const lateNext = isLateNightNextDay(m, today, tomorrow)
      const displayDate = lateNext ? today : m.dateBeijing
      const d = splitDate(displayDate)
      const dateLabel = displayDate === today ? `今日 · ${d.m}/${d.d}` : `${d.m}/${d.d}`
      const metaLabel = `${[m.eventShortZh, m.stageZh, m.roundZh].filter(Boolean).join(' · ')}${m.bestOf ? ` · BO${m.bestOf}` : ''}`
      const secKey = `${displayDate}|${metaLabel}`
      let sec = sections[sections.length - 1]
      if (!sec || sec.key !== secKey) {
        sec = { key: secKey, dateLabel, metaLabel, timeSlots: [] }
        sections.push(sec)
      }
      const timeKey = `${m.dateBeijing}|${m.timeBeijing}`
      let slot = sec.timeSlots[sec.timeSlots.length - 1]
      if (!slot || slot.key !== timeKey) {
        slot = { key: timeKey, time: m.timeBeijing, lateNext, items: [] }
        sec.timeSlots.push(slot)
      }
      slot.items.push(m)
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

  // ---- 焦点条 ----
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
    return {
      title,
      datesLabel: target.datesLabel,
      venueLine,
      phase,
      slug: target.slug ?? null,
      targetId: target.id,
      isSeries: g.series,
    }
  }, [agendaGroups, matchEventsById, today])

  // Hero 右区时间锚点与焦点对阵
  const heroMatch = useMemo(() => {
    if (!matchesList.length) return null
    return matchesList.find((m) => m.status === 'live') || matchesList.find((m) => m.status !== 'completed') || matchesList[0]
  }, [matchesList])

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
            <i className={cx('ball-dot', ballDotClass(item))} aria-hidden="true" />
            <span className="truncate text-[13px] font-semibold leading-snug text-ink">{item.nameZh}</span>
            <span className={cx('pill hidden shrink-0 border !px-1.5 !py-0 !text-[9px] font-bold sm:inline-flex', badge.cls)}>
              {badge.text}
            </span>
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
          <span>
            {y}年{Number(m)}月
          </span>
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
          heroShowsTarget={!!focus?.isSeries}
        />,
      )
    } else {
      agendaElements.push(<Fragment key={g.key}>{agendaRow(g.items[0])}</Fragment>)
    }
  }

  const finished = schedule.finished ?? []
  const nextSeasonEvents = schedule.nextSeason.events
  const heroHasScore =
    heroMatch && (heroMatch.status === 'live' || heroMatch.status === 'completed') && heroMatch.score1 != null && heroMatch.score2 != null

  return (
    <div className="space-y-4" data-testid="schedule-view">
      {/* A. 台呢墨绿 Hero 压场主卡 */}
      {focus && (
        <section
          className="felt-hero px-3.5 py-2.5 sm:px-6 sm:py-4 lg:py-5"
          data-testid="schedule-focus"
          aria-label="近期焦点赛事"
        >
          <div className="relative flex flex-col gap-2 sm:gap-3 lg:flex-row lg:items-center lg:justify-between lg:gap-6">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="felt-hero-kicker">Fixture In Focus</span>
                <PhasePill phase={focus.phase} onDark />
              </div>
              <h1 className="mt-0.5 truncate text-[18px] font-bold leading-tight tracking-[-0.015em] text-[#f8f5ec] sm:mt-1 sm:text-[23px] lg:text-[26px]">
                {focus.title}
              </h1>
              <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[#cfd9d2] sm:mt-1 sm:text-[11.5px]">
                <span className="num">{focus.datesLabel}</span>
                {focus.venueLine && <span className="hidden sm:inline">· {focus.venueLine}</span>}
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-2 sm:mt-3">
                <button
                  type="button"
                  onClick={onGoRankings}
                  data-testid="schedule-go-rankings"
                  className="felt-hero-btn-ghost !h-7 sm:!h-[30px]"
                >
                  <ListOrdered className="h-3.5 w-3.5" />
                  看榜单
                </button>
                <button
                  type="button"
                  onClick={onSimulate}
                  data-testid="schedule-simulate"
                  title={simulateIsCurrentTarget ? '打开情景推演（本站）' : `打开情景推演（目标：${whatIfShortZh || '下一站'}）`}
                  className="felt-hero-btn-brass !h-7 sm:!h-[30px]"
                >
                  <FlaskConical className="h-3.5 w-3.5" />
                  {simulateLabel}
                </button>
              </div>
            </div>

            {heroMatch && (
              <div className="border-t border-[#e6c678]/20 pt-1.5 lg:min-w-[235px] lg:border-l lg:border-t-0 lg:pl-6 lg:pt-0 lg:text-right">
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 lg:block">
                  <div className="flex items-baseline gap-1.5 lg:justify-end lg:gap-2">
                    <span className="font-display text-[10.5px] font-semibold uppercase tracking-[0.16em] text-[#c7d4cc] sm:text-[11px]">
                      {heroMatch.status === 'live' ? 'LIVE NOW' : 'OPENING · 北京时间'}
                    </span>
                    <span className="num font-display text-[19px] font-extrabold leading-none text-[#f6dc93] sm:text-[22px] lg:text-[40px]">
                      {heroMatch.timeBeijing}
                    </span>
                  </div>
                  <div className="text-[11.5px] font-semibold text-[#f1efe7] lg:mt-1.5 lg:text-[12.5px]">
                    <span>{shortMatchPlayer(heroMatch.player1, duplicateSurnames)}</span>
                    <span className="mx-1.5 font-display text-[11px] text-[#e6c678]">
                      {heroHasScore ? `${heroMatch.score1}-${heroMatch.score2}` : 'VS'}
                    </span>
                    <span>{shortMatchPlayer(heroMatch.player2, duplicateSurnames)}</span>
                  </div>
                </div>
                <div className="mt-0.5 hidden text-[10.5px] text-[#bfd0c6] lg:block">
                  {[heroMatch.stageZh, heroMatch.roundZh, heroMatch.bestOf ? `BO${heroMatch.bestOf}` : null]
                    .filter(Boolean)
                    .join(' · ')}
                </div>
              </div>
            )}
          </div>
        </section>
      )}

      {/* B. 桌面双栏杂志布局（≥1024px 生效，手机单栏直看对阵） */}
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_326px] lg:items-start">
        {/* 左主栏 */}
        <div className="min-w-0 space-y-5">
          {/* 近期对阵（matches.json 缺失时整段优雅隐藏） */}
          {matchesList.length > 0 && (
            <section className="space-y-2" data-testid="matches-section">
              <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 px-0.5">
                <div className="flex items-baseline gap-2">
                  <h2 className="text-[15px] font-bold tracking-[-0.01em] text-ink">近期对阵</h2>
                  <span className="text-[11px] text-muted">北京时间 · 共 {matchesList.length} 场</span>
                </div>
                <div
                  className="match-filter-rail"
                  role="tablist"
                  aria-label="对阵筛选"
                  data-testid="match-filters"
                >
                  {matchFilterTabs.map((f) => (
                    <button
                      key={f.key}
                      type="button"
                      role="tab"
                      aria-selected={matchFilter === f.key}
                      data-active={matchFilter === f.key}
                      data-testid={`match-filter-${f.key}`}
                      onClick={() => setMatchFilter(f.key)}
                      className="filter-pill"
                    >
                      {f.label}
                      <span className="num ml-0.5 text-[10px] opacity-65">{filterCounts[f.key]}</span>
                    </button>
                  ))}
                </div>
              </div>

              {filteredMatches.length === 0 ? (
                <div className="sheet flex flex-col items-center gap-2 px-3 py-6 text-center text-[12px] text-muted">
                  <span>{matchFilter === 'today' ? '今日及次日凌晨暂无待赛对阵' : '该筛选下暂无对阵'}</span>
                  {matchFilter !== 'all' && matchesList.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setMatchFilter('all')}
                      className="rounded-full border border-line px-3.5 py-1.5 text-[11.5px] font-semibold text-ink2 transition hover:border-line2 hover:text-ink"
                    >
                      查看全部对阵（{matchesList.length}）
                    </button>
                  )}
                </div>
              ) : (
                <div className="sheet" data-testid="matches-list">
                  {groupedMatchSections.map((sec) => (
                    <div key={sec.key}>
                      <div className="match-group-head" data-testid="match-group-head">
                        <span className="num shrink-0 font-bold text-ink">{sec.dateLabel}</span>
                        <span className="truncate font-medium text-muted">{sec.metaLabel}</span>
                      </div>
                      {sec.timeSlots.map((slot) => (
                        <div key={slot.key}>
                          <div className="time-slot-head" data-testid="match-time-head">
                            <span className="num font-display text-[14px] font-bold leading-none text-ink">
                              {slot.time}
                            </span>
                            {slot.lateNext && (
                              <span className="pill border border-line bg-panel2 !px-1.5 !py-0 !text-[9.5px] font-semibold text-ink2">
                                次日凌晨
                              </span>
                            )}
                            <span className="h-px flex-1 bg-line" aria-hidden="true" />
                            <span className="num text-[10px] text-muted">{slot.items.length} 场</span>
                          </div>
                          <ul className="match-grid">
                            {slot.items.map((m) => (
                              <MatchCard
                                key={m.id}
                                m={m}
                                odds={oddsByKey.get(m.matchKey)}
                                duplicateSurnames={duplicateSurnames}
                                rankById={rankById}
                              />
                            ))}
                          </ul>
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
              )}

              {filteredMatches.length > RECENT_MATCH_LIMIT && (
                <button
                  type="button"
                  onClick={() => setShowAllMatches((v) => !v)}
                  data-testid="match-expand"
                  aria-expanded={showAllMatches}
                  className="inline-flex h-9 w-full items-center justify-center gap-1 rounded-full border border-line bg-panel/70 text-[11.5px] font-semibold text-ink2 transition hover:border-line2 hover:text-ink"
                >
                  {showAllMatches ? `收起，仅看最近 ${RECENT_MATCH_LIMIT} 场` : `展开全部 ${filteredMatches.length} 场`}
                  <ChevronDown className={cx('h-3.5 w-3.5 transition-transform', showAllMatches && 'rotate-180')} />
                </button>
              )}
            </section>
          )}

          {/* 站级赛程：彩球微点 + 收起图例说明 */}
          <section className="space-y-2" data-testid="schedule-agenda">
            <div className="flex items-center justify-between gap-2 px-0.5">
              <div className="flex items-baseline gap-2">
                <h2 className="text-[15px] font-bold tracking-[-0.01em] text-ink">站级赛程</h2>
                <span className="text-[11px] text-muted">本季剩余站点</span>
              </div>
              <details className="relative text-[10.5px] text-muted">
                <summary
                  className="inline-flex cursor-pointer list-none items-center gap-1 rounded-full border border-line bg-panel/60 px-2 py-0.5 text-[10.5px] font-medium text-muted transition hover:border-line2 hover:text-ink"
                  title="查看类别彩球说明"
                >
                  <HelpCircle className="h-3 w-3" />
                  <span>图例</span>
                </summary>
                <div className="absolute right-0 top-[calc(100%+6px)] z-30 flex w-max flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-line2 bg-panel px-3 py-2 text-[11px] text-ink2 shadow-[var(--shadow-pop)]">
                  <span className="inline-flex items-center gap-1.5">
                    <i className="ball-dot is-ranking" aria-hidden="true" />
                    排名赛（计积分）
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <i className="ball-dot is-major" aria-hidden="true" />
                    三大赛（荣誉）
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <i className="ball-dot is-invite" aria-hidden="true" />
                    邀请赛（不计分）
                  </span>
                </div>
              </details>
            </div>
            <div className="sheet">
              <ul>{agendaElements}</ul>
            </div>
          </section>

          {nextSeasonEvents.length > 0 && (
            <details className="sheet px-3.5 py-2.5" data-testid="schedule-next-season">
              <summary className="flex cursor-pointer list-none items-center gap-2 text-[12.5px] font-semibold text-ink2">
                <span>
                  {schedule.nextSeason.season.label} 赛季初赛程（已公布 {nextSeasonEvents.length} 站）
                </span>
                <ChevronDown className="ml-auto h-3.5 w-3.5 text-muted" />
              </summary>
              <div className="-mx-3.5 mt-2 border-t border-line">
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
              <div className="-mx-3.5 mt-2 border-t border-line">
                <ul>{finished.map((it) => agendaRow(it, { finished: true }))}</ul>
              </div>
            </details>
          )}

          <p className="px-1 text-[10.5px] text-muted">日期为当地赛期；对阵开球时间均为北京时间。</p>
        </div>

        {/* 右粘性杂志边栏（仅 ≥1024px 显示） */}
        <EditorialSidebar
          rankings={rankings}
          invitationals={invitationals}
          whatIfShortZh={whatIfShortZh}
          onOpenPlayer={onOpenPlayer}
          onGoRankings={onGoRankings}
          onGoMajors={onGoMajors}
          onSimulate={onSimulate}
        />
      </div>
    </div>
  )
}
