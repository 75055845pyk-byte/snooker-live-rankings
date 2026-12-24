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
import { RackTrianglesSvg, SnookerTableWatermark } from './Brand'
import { Flag, SourceCredit, TelemetryBar } from './ui'

type Phase = 'in_progress' | 'today_start' | 'upcoming' | 'completed'
type PhaseOrFinished = Phase | 'finished'
type MatchFilter = 'all' | 'today' | 'completed' | 'masters' | 'german'

const RECENT_MATCH_LIMIT = 8
const COMPACT_UPCOMING_LIMIT = 4
const COMPACT_RESULTS_LIMIT = 4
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
          'inline-flex items-center gap-1.5 border px-2 py-px text-[10px] font-bold leading-[1.5]',
          onDark
            ? 'border-[#ff8f85]/60 bg-[#a32019] text-[#fff6f4]'
            : 'border-danger/45 bg-danger/12 text-danger',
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
          'inline-flex items-center gap-1.5 border px-2 py-px text-[10px] font-bold leading-[1.5]',
          onDark
            ? 'border-[#e6c678]/65 bg-[#e6c678]/18 text-[#f6dc93]'
            : 'border-gold/50 bg-gold/10 text-gold',
        )}
      >
        <i className="ball-dot is-major !h-1.5 !w-1.5" aria-hidden="true" />
        今日开赛
      </span>
    )
  }
  if (phase === 'upcoming') {
    return <span className={cx('text-[10.5px] font-medium', onDark ? 'text-[#d6dfd9]' : 'text-muted')}>未开赛</span>
  }
  return <span className={cx('text-[10.5px] font-medium', onDark ? 'text-[#d6dfd9]' : 'text-muted')}>已完赛</span>
}

function ballDotClass(item: { slug?: string | null; type: string }): string {
  if (item.slug === 'masters' || item.slug === 'uk' || item.slug === 'world') return 'is-major'
  if (item.type === 'ranking') return 'is-ranking'
  return 'is-invite'
}

function microBadge(item: { slug?: string | null; type: string }): { text: '排名' | '邀请' | '三大赛'; cls: string; dot: string } {
  if (item.slug === 'masters' || item.slug === 'uk' || item.slug === 'world') {
    return { text: '三大赛', cls: 'border-gold/45 bg-gold/10 text-gold', dot: 'is-major' }
  }
  if (item.type === 'ranking') {
    return { text: '排名', cls: 'border-accent/40 bg-accent/10 text-accent', dot: 'is-ranking' }
  }
  return { text: '邀请', cls: 'border-info/40 bg-info/10 text-info', dot: 'is-invite' }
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
  if (!m.dateBeijing || m.dateBeijing !== tomorrow) return false
  const hour = Number((m.timeBeijing || '').split(':')[0])
  return Number.isFinite(hour) && hour >= 0 && hour < 5 && m.dateBeijing > today
}

function isTodayFixture(m: MatchEntry, today: string, tomorrow: string): boolean {
  return m.dateBeijing === today || isLateNightNextDay(m, today, tomorrow)
}

/** 焦点对阵：live 优先；无 live 时取最近一场未开赛 upcoming；全部完赛才回退到首行。 */
function pickFocusMatch(list: MatchEntry[]): MatchEntry | null {
  if (!list.length) return null
  const live = list.find((m) => m.status === 'live')
  if (live) return live
  const pending = list.filter((m) => m.status === 'pending')
  if (pending.length) {
    const timed = pending.filter((m) => m.scheduledUtc)
    if (timed.length) {
      return timed.reduce((best, m) => ((m.scheduledUtc as string) < (best.scheduledUtc as string) ? m : best))
    }
    return pending[0]
  }
  return list[0]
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

function MatchOrderRow({
  m,
  odds,
  duplicateSurnames,
  rankById,
  onOpenPlayer,
  recent = false,
}: {
  m: MatchEntry
  odds?: OddsMatchRef
  duplicateSurnames: Set<string>
  rankById: Map<number, number>
  onOpenPlayer?: (id: number) => void
  recent?: boolean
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

  const renderPlayer = (
    p: MatchEntry['player1'],
    rank: number | undefined,
    side: 'left' | 'right',
    win: boolean,
  ) => {
    const canOpen = !!onOpenPlayer && rank != null
    const label = shortMatchPlayer(p, duplicateSurnames)
    const content = (
      <>
        {side === 'left' ? (
          <>
            {rank != null && <span className="match-rank-tag">#{rank}</span>}
            <span className={cx('truncate text-[13px] leading-tight sm:text-[13.5px]', win ? 'font-bold' : 'font-semibold')}>
              {label}
            </span>
            <Flag code={p.flag} size="sm" />
          </>
        ) : (
          <>
            <Flag code={p.flag} size="sm" />
            <span className={cx('truncate text-[13px] leading-tight sm:text-[13.5px]', win ? 'font-bold' : 'font-semibold')}>
              {label}
            </span>
            {rank != null && <span className="match-rank-tag">#{rank}</span>}
          </>
        )}
      </>
    )

    const cls = cx(
      'flex min-w-0 items-center gap-1.5',
      side === 'left' ? 'justify-end text-right' : 'justify-start text-left',
      win ? 'text-brandtext' : 'text-ink',
      canOpen && 'cursor-pointer hover:underline',
    )

    if (canOpen) {
      return (
        <button
          type="button"
          onClick={() => onOpenPlayer(p.id)}
          className={cls}
          title={`${p.nameZh || p.nameEn} · 点击查看积分详情`}
        >
          {content}
        </button>
      )
    }
    return (
      <span className={cls} title={p.nameZh || p.nameEn}>
        {content}
      </span>
    )
  }

  return (
    <li
      className="swiss-mrow"
      data-testid="match-row"
      data-recent={recent ? 'true' : undefined}
      data-series={m.seriesKey || ''}
      data-match-id={m.id}
      data-status={m.status}
      data-date={m.dateBeijing ?? ''}
    >
      {/* 赛制 / 轮次标签 */}
      <div className="flex items-center gap-1.5 text-[10.5px] font-semibold text-muted">
        <span
          className={cx(
            'ball-dot !h-1.5 !w-1.5',
            live ? 'is-live' : m.seriesKey === 'masters' ? 'is-major' : 'is-ranking',
          )}
          aria-hidden="true"
        />
        <span className="num truncate">
          {[m.roundZh, m.bestOf ? `BO${m.bestOf}` : null].filter(Boolean).join(' · ') || '待赛'}
        </span>
        {live && (
          <span className="inline-flex shrink-0 items-center border border-danger/50 bg-danger/12 px-1 py-px text-[9px] font-extrabold leading-none tracking-[0.08em] text-danger sm:hidden">
            IN PLAY · 进行中
          </span>
        )}
      </div>

      {/* 球员对决居中记分铭牌 */}
      <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 sm:gap-2.5">
        {renderPlayer(m.player1, r1, 'left', p1Win)}

        <span className={cx('match-vs-badge', live && 'is-live', done && 'is-done')}>
          {hasScore ? `${m.score1} - ${m.score2}` : 'VS'}
        </span>

        {renderPlayer(m.player2, r2, 'right', p2Win)}
      </div>

      {/* 右侧状态 / 可选赔率参考（手机端 live 行把 进行中 合并进 IN PLAY 徽标，避免多占一行） */}
      {(live || done || showOdds) && (
        <div
          className={cx(
            'flex items-center justify-between gap-2 text-[10.5px] sm:justify-end',
            live && !showOdds && 'hidden sm:flex',
          )}
        >
          {live ? (
            <span className="inline-flex items-center gap-1 font-bold tracking-[0.04em] text-danger">
              <i className="ball-dot is-live !h-1.5 !w-1.5" aria-hidden="true" />
              IN PLAY · 进行中
            </span>
          ) : done ? (
            <span className="font-semibold text-ink2">完赛</span>
          ) : null}
          {showOdds && odds && oddsTime && (
            <span
              className="num inline-flex items-center gap-1.5 border border-line bg-panel2 px-1.5 py-0.5 text-[10.5px] font-semibold text-ink2"
              data-testid="match-odds"
              title={`赛前参考 · 非实时 · ${oddsTime}`}
            >
              <span>{odds.player1Odds.toFixed(2)}</span>
              <span className="text-muted">/</span>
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
              <span className="hidden sm:inline">{expanded ? '收起' : `展开全部 ${stages.length} 组`}</span>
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
  const top6: Player[] = useMemo(() => {
    if (!rankings) return []
    return [...rankings.players]
      .sort((a, b) => (a.officialRank ?? a.provisionalRank) - (b.officialRank ?? b.provisionalRank))
      .slice(0, 6)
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
    <aside className="hidden space-y-4 lg:block" data-testid="schedule-sidebar" aria-label="赛事导读边栏">
      <div className="space-y-4 lg:sticky lg:top-[70px]">
        {/* 1. 绯红大满贯通告块 */}
        {masters && (
          <section className="crimson-slab px-4 py-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="font-display text-[11px] font-bold uppercase tracking-[0.2em] text-[#ffd6cf]">
                  TRIPLE CROWN · 2027
                </div>
                <h3 className="mt-1 flex items-center gap-1.5 text-[18px] font-bold leading-tight text-white">
                  <Trophy className="h-4 w-4 shrink-0 text-[#f6dc93]" />
                  <span>2027 伦敦大师赛</span>
                </h3>
                <p className="num mt-0.5 font-display text-[13px] font-semibold tracking-[0.06em] text-[#ffd6cf]">
                  {masters.datesLabel || 'JAN 10 – 17'}
                </p>
              </div>
              <RackTrianglesSvg className="h-10 w-11 shrink-0 text-[#f6dc93]/85" />
            </div>

            {oneAway.length > 0 ? (
              <div className="mt-3 border-t border-white/20 pt-2.5 text-[12px] leading-relaxed text-[#fff2ef]">
                <span className="font-semibold text-[#f6dc93]">大满贯听牌：</span>
                <span className="inline-flex flex-wrap gap-x-2 gap-y-0.5">
                  {oneAway.slice(0, 4).map((p) => {
                    const missingKey = p.missing?.[0]
                    const missing =
                      missingKey === 'world' ? '缺世锦' : missingKey === 'uk' ? '缺英锦' : missingKey === 'masters' ? '缺大师' : ''
                    return (
                      <span key={p.pid} className="inline-block whitespace-nowrap">
                        {p.nameZh || p.nameEn}
                        {missing ? `（${missing}）` : ''}
                      </span>
                    )
                  })}
                </span>
              </div>
            ) : (
              <p className="mt-3 border-t border-white/20 pt-2.5 text-[12px] leading-relaxed text-[#fff2ef]">
                伦敦亚历山大宫 16 强签表已就位，不计世界排名积分。
              </p>
            )}

            {onGoMajors && (
              <button
                type="button"
                onClick={onGoMajors}
                className="mt-3 inline-flex h-8 w-full items-center justify-between border border-white/35 bg-white/10 px-3 text-[12px] font-bold text-white transition hover:bg-white hover:text-[#0d100f]"
              >
                <span>查看 16 强签表</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            )}
          </section>
        )}

        {/* 2. 世界排名 Top 6（含双色底盘 vs 待扣遥测条） */}
        {top6.length > 0 && (
          <section className="editorial-card overflow-hidden" data-testid="sidebar-top6">
            <div className="flex items-center justify-between border-b border-line px-3.5 py-2.5">
              <div>
                <div className="editorial-kicker">World Top 06</div>
                <h3 className="text-[14px] font-bold text-ink">世界排名速览</h3>
              </div>
              <button
                type="button"
                onClick={onGoRankings}
                className="inline-flex items-center gap-0.5 text-[11.5px] font-semibold text-brandtext transition hover:underline"
              >
                完整榜单
                <ArrowRight className="h-3 w-3" />
              </button>
            </div>

            <div className="flex items-center justify-between border-b border-line bg-panel2/60 px-3.5 py-1 text-[10px] text-muted">
              <span className="inline-flex items-center gap-1.5">
                <i className="inline-block h-1.5 w-3 bg-brand" aria-hidden="true" />
                安全底盘
                <i className="ml-1 inline-block h-1.5 w-3 bg-danger" aria-hidden="true" />
                待扣积分
              </span>
              <span className="num">点击开球员详情</span>
            </div>

            <div>
              {top6.map((p, idx) => {
                const rank = p.officialRank ?? p.provisionalRank
                const rankLabel = String(idx + 1).padStart(2, '0')
                const total = p.officialTotal ?? p.liveTotal
                const chg = p.officialChange ?? 0
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => onOpenPlayer?.(p.id)}
                    className="block w-full border-b border-line px-3.5 py-2.5 text-left transition last:border-b-0 hover:bg-[var(--c-row-hover)]"
                  >
                    <div className="grid grid-cols-[24px_auto_minmax(0,1fr)_auto] items-center gap-2">
                      <span
                        className={cx(
                          'num font-display text-[17px] font-extrabold leading-none',
                          rank <= 3 ? 'text-brandtext' : 'text-ink',
                        )}
                      >
                        {rankLabel}
                      </span>
                      <Flag code={p.flag} size="sm" />
                      <span className="truncate text-[13px] font-bold text-ink">{playerName(p)}</span>
                      <span className="text-right leading-tight">
                        <span className="num block text-[12.5px] font-bold text-ink">{fmtMoney(total)}</span>
                        <span
                          className={cx(
                            'num block text-[10px] font-semibold',
                            chg > 0 ? 'text-accent' : chg < 0 ? 'text-danger' : 'text-muted',
                          )}
                        >
                          {chg !== 0 ? fmtSignedMoney(chg) : p.defendingTotal > 0 ? `扣 ${fmtCompact(p.defendingTotal)}` : '无待扣'}
                        </span>
                      </span>
                    </div>
                    <TelemetryBar floor={p.floorTotal} defending={p.defendingTotal} className="mt-1.5" />
                  </button>
                )
              })}
            </div>
          </section>
        )}

        {/* 3. 下站待扣焦点 */}
        {ce && (
          <section className="editorial-card px-3.5 py-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="editorial-kicker">Next To Defend</div>
                <h3 className="text-[14px] font-bold text-ink">{ce.nameZh}</h3>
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
                      <span className="num shrink-0 text-[11.5px] font-bold text-danger">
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
              className="mt-2.5 inline-flex h-8 w-full items-center justify-center gap-1.5 border border-ink bg-ink text-[11.5px] font-bold text-panel transition hover:border-brand hover:bg-brand hover:text-white"
            >
              <FlaskConical className="h-3.5 w-3.5" />
              推演{whatIfShortZh || '下站'}
            </button>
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

  // Hero 标题副行里的焦点赛事进度：仅当存在混合状态（或 live）时展示 已完 X 场 · 待赛 Y 场 [· 进行中 Z 场]
  const focusProgress = useMemo(() => {
    if (!focus) return null
    const evMatches = matchesList.filter((m) => Number(m.eventId) === Number(focus.targetId))
    if (!evMatches.length) return null
    const live = evMatches.filter((m) => m.status === 'live').length
    const done = evMatches.filter((m) => m.status === 'completed').length
    const pending = evMatches.length - live - done
    const kinds = (live > 0 ? 1 : 0) + (done > 0 ? 1 : 0) + (pending > 0 ? 1 : 0)
    if (kinds < 2 && live === 0) return null
    return { live, done, pending }
  }, [focus, matchesList])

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
      completed: matchesList.filter((m) => m.status === 'completed').length,
      masters: matchesList.filter((m) => m.seriesKey === 'masters').length,
      german: matchesList.filter((m) => m.seriesKey === 'german-masters').length,
    }),
    [matchesList, today, tomorrow],
  )
  const completedMatches = useMemo(() => matchesList.filter((m) => m.status === 'completed'), [matchesList])
  // 默认折叠态「已完赛 · 最新赛果」：焦点赛事最后登记的 4 场，最新在前
  const recentFocusCompleted = useMemo(() => {
    if (!focus) return []
    return matchesList
      .filter((m) => Number(m.eventId) === Number(focus.targetId) && m.status === 'completed')
      .reverse()
      .slice(0, COMPACT_RESULTS_LIMIT)
  }, [focus, matchesList])
  const filteredMatches = useMemo(() => {
    if (matchFilter === 'today') return matchesList.filter((m) => isTodayFixture(m, today, tomorrow))
    if (matchFilter === 'completed') return completedMatches
    if (matchFilter === 'masters') return matchesList.filter((m) => m.seriesKey === 'masters')
    if (matchFilter === 'german') return matchesList.filter((m) => m.seriesKey === 'german-masters')
    return matchesList
  }, [completedMatches, matchesList, matchFilter, today, tomorrow])
  const showRecentResults = matchFilter === 'all' && !showAllMatches && recentFocusCompleted.length > 0
  const visibleMatches = useMemo(() => {
    if (showRecentResults) {
      // 默认折叠态：IN PLAY / 进行中 行置顶，其次按开球时间
      return matchesList
        .filter((m) => m.status !== 'completed')
        .sort((a, b) => {
          const al = a.status === 'live' ? 0 : 1
          const bl = b.status === 'live' ? 0 : 1
          if (al !== bl) return al - bl
          return (a.scheduledUtc || '9999').localeCompare(b.scheduledUtc || '9999')
        })
        .slice(0, COMPACT_UPCOMING_LIMIT)
    }
    return showAllMatches ? filteredMatches : filteredMatches.slice(0, RECENT_MATCH_LIMIT)
  }, [filteredMatches, matchesList, showAllMatches, showRecentResults])

  // 先按 日期 + 赛事/组别/BO 分组，再按 开球时间档 形成左侧宽时间轨；无开球时间的场次归入「进行中」/「已完赛」
  const groupedMatchSections = useMemo(() => {
    const sections: {
      key: string
      dateLabel: string
      metaLabel: string
      timeSlots: { key: string; time: string | null; live: boolean; lateNext: boolean; items: MatchEntry[] }[]
    }[] = []
    for (const m of visibleMatches) {
      const hasTime = !!m.dateBeijing && !!m.timeBeijing
      const lateNext = hasTime && isLateNightNextDay(m, today, tomorrow)
      const undatedKey = m.status === 'live' ? 'live' : 'completed'
      const displayDate = hasTime ? (lateNext ? today : (m.dateBeijing as string)) : undatedKey
      const d = splitDate(hasTime ? displayDate : today)
      const dateLabel = hasTime
        ? displayDate === today
          ? `今日 · ${d.m}/${d.d}`
          : `${d.m}/${d.d}`
        : m.status === 'live'
          ? '进行中'
          : '已完赛'
      const metaLabel = `${[m.eventShortZh, m.stageZh, m.roundZh].filter(Boolean).join(' · ')}${m.bestOf ? ` · BO${m.bestOf}` : ''}`
      const secKey = `${displayDate}|${metaLabel}`
      let sec = sections[sections.length - 1]
      if (!sec || sec.key !== secKey) {
        sec = { key: secKey, dateLabel, metaLabel, timeSlots: [] }
        sections.push(sec)
      }
      const timeKey = hasTime ? `${m.dateBeijing}|${m.timeBeijing}` : undatedKey
      let slot = sec.timeSlots[sec.timeSlots.length - 1]
      if (!slot || slot.key !== timeKey) {
        slot = { key: timeKey, time: hasTime ? (m.timeBeijing as string) : null, live: m.status === 'live', lateNext, items: [] }
        sec.timeSlots.push(slot)
      }
      slot.items.push(m)
    }
    return sections
  }, [visibleMatches, today, tomorrow])

  const matchFilterTabs: { key: MatchFilter; label: string }[] = [
    { key: 'all', label: '全部' },
    { key: 'today', label: '今日' },
    ...(filterCounts.completed > 0 ? [{ key: 'completed' as const, label: '已完赛' }] : []),
    { key: 'masters', label: '大师赛' },
    { key: 'german', label: '德国赛' },
  ]

  const [expandedSeries, setExpandedSeries] = useState<Record<string, boolean>>({})

  // Hero 右区时间锚点与焦点对阵：live 优先，其次最近一场 upcoming，绝不把旧完赛当 NEXT MATCH
  const heroMatch = useMemo(() => pickFocusMatch(matchesList), [matchesList])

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
  const heroIsLive = heroMatch?.status === 'live'
  const heroIsDone = heroMatch?.status === 'completed'
  const heroHasScore =
    heroMatch && (heroMatch.status === 'live' || heroMatch.status === 'completed') && heroMatch.score1 != null && heroMatch.score2 != null
  const heroR1 = heroMatch ? rankById.get(heroMatch.player1.id) : undefined
  const heroR2 = heroMatch ? rankById.get(heroMatch.player2.id) : undefined
  const heroKickoff = heroIsLive ? 'LIVE' : heroIsDone ? '完赛' : (heroMatch?.timeBeijing ?? '—')
  const heroKicker = heroIsLive ? 'IN PLAY NOW' : heroIsDone ? 'FINAL RESULT · 最新赛果' : 'BEIJING TIME · 下一场开球'
  const heroDateLine = heroMatch?.dateBeijing
    ? heroMatch.dateBeijing === today
      ? `今日 · ${heroMatch.dateBeijing.slice(5)}`
      : heroMatch.dateBeijing
    : heroIsLive
      ? '实时局分 · 进行中'
      : heroIsDone
        ? '已完赛'
        : ''
  const heroStrap = heroIsLive ? 'LIVE SCOREBOARD' : heroIsDone ? 'LATEST RESULT · 最新赛果' : 'NEXT MATCH · 焦点对阵'
  const heroFoot = heroIsLive
    ? '实时更新中'
    : heroIsDone
      ? '已完赛'
      : `${heroMatch?.dateBeijing ?? ''} · ${heroMatch?.timeBeijing ?? ''} CST`

  return (
    <div className="space-y-5" data-testid="schedule-view">
      {/* A. 瑞士海报 7:5 撕裂 Hero */}
      {focus && (
        <section className="swiss-poster-band" data-testid="schedule-focus" aria-label="近期焦点赛事">
          {/* 左 7/12：台呢翠绿海报块 */}
          <div className="swiss-hero-felt flex flex-col justify-between px-4 py-3 sm:px-6 sm:py-5">
            <span
              className="pointer-events-none absolute -bottom-5 right-3 select-none font-display text-[112px] font-extrabold leading-none text-white/[0.08] sm:text-[148px]"
              aria-hidden="true"
            >
              01
            </span>

            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="felt-hero-kicker">Fixture In Focus</span>
                <PhasePill phase={focus.phase} onDark />
              </div>

              {heroMatch && (
                <div className="mt-1.5 flex items-baseline gap-3 sm:mt-2">
                  <span
                    data-testid="hero-kickoff"
                    className={cx(
                      'num font-display font-extrabold leading-[0.88] tracking-[-0.02em] text-[#f6dc93]',
                      heroIsDone ? 'text-[38px] sm:text-[48px] lg:text-[54px]' : 'text-[48px] sm:text-[66px] lg:text-[74px]',
                    )}
                  >
                    {heroKickoff}
                  </span>
                  <div className="min-w-0">
                    <div className="font-display text-[11px] font-bold uppercase tracking-[0.16em] text-[#d0ddd5]">
                      {heroKicker}
                    </div>
                    <div className="num text-[12px] font-medium text-[#e9f0eb]">{heroDateLine}</div>
                  </div>
                </div>
              )}

              <h1 className="mt-2 text-[21px] font-bold leading-tight tracking-[-0.015em] text-[#ffffff] sm:mt-2.5 sm:text-[26px] lg:text-[28px]">
                {focus.title}
              </h1>
              <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px] text-[#d4e0d9] sm:mt-1">
                <span className="num">{focus.datesLabel}</span>
                {focus.venueLine && <span>· {focus.venueLine}</span>}
                {focusProgress && (
                  <span
                    data-testid="hero-progress"
                    className="num inline-flex items-center gap-x-1.5 whitespace-nowrap border border-white/25 bg-white/10 px-1.5 py-px text-[11px] font-bold leading-[1.55]"
                  >
                    {focusProgress.done > 0 && <span className="text-[#f6dc93]">已完 {focusProgress.done} 场</span>}
                    {focusProgress.pending > 0 && (
                      <>
                        {focusProgress.done > 0 && (
                          <span className="text-white/40" aria-hidden="true">
                            ·
                          </span>
                        )}
                        <span className="text-[#f4f7f5]">待赛 {focusProgress.pending} 场</span>
                      </>
                    )}
                    {focusProgress.live > 0 && (
                      <>
                        {focusProgress.done > 0 || focusProgress.pending > 0 ? (
                          <span className="text-white/40" aria-hidden="true">
                            ·
                          </span>
                        ) : null}
                        <span className="inline-flex items-center gap-1 text-[#ffb4ac]">
                          <i className="ball-dot is-live !h-1.5 !w-1.5" aria-hidden="true" />
                          进行中 {focusProgress.live} 场
                        </span>
                      </>
                    )}
                  </span>
                )}
              </div>
            </div>

            <div className="relative z-10 mt-3 flex flex-wrap items-center gap-2 sm:mt-4">
              <button
                type="button"
                onClick={onGoRankings}
                data-testid="schedule-go-rankings"
                className="felt-hero-btn-brass"
              >
                <ListOrdered className="h-3.5 w-3.5" />
                查看世界排名
              </button>
              <button
                type="button"
                onClick={onSimulate}
                data-testid="schedule-simulate"
                title={simulateIsCurrentTarget ? '打开情景推演（本站）' : `打开情景推演（目标：${whatIfShortZh || '下一站'}）`}
                className="felt-hero-btn-ghost"
              >
                <FlaskConical className="h-3.5 w-3.5" />
                {simulateLabel}
              </button>
            </div>
          </div>

          {/* 右 5/12：深墨黑演播室记分台（严禁写假比分，纯数据驱动） */}
          <div className="swiss-hero-slate flex flex-col justify-between px-4 py-4 sm:px-6 sm:py-5">
            <SnookerTableWatermark className="hero-table-watermark pointer-events-none absolute inset-0 h-full w-full" />

            {heroMatch ? (
              <>
                <div className="relative z-10 flex items-center justify-between gap-2 border-b border-white/15 pb-2">
                  <span data-testid="hero-strap" className="font-display text-[11px] font-bold uppercase tracking-[0.18em] text-[#e6c678]">
                    {heroStrap}
                  </span>
                  <span className="num font-display text-[12px] font-bold tracking-[0.08em] text-[#c8d4cd]">
                    {[heroMatch.stageZh, heroMatch.roundZh, heroMatch.bestOf ? `BO${heroMatch.bestOf}` : null]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </div>

                <div className="relative z-10 my-3 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3 sm:my-4">
                  {/* 球员 A */}
                  <div className="min-w-0 text-right">
                    <div className="flex items-center justify-end gap-1.5 text-[11px] font-semibold text-[#b8c6be]">
                      {heroR1 != null && <span className="num font-display text-[13px] font-bold text-[#e6c678]">#{heroR1}</span>}
                      <Flag code={heroMatch.player1.flag} size="sm" />
                    </div>
                    <div className="mt-0.5 truncate text-[16px] font-bold text-white sm:text-[18px]">
                      {shortMatchPlayer(heroMatch.player1, duplicateSurnames)}
                    </div>
                    <div className="truncate text-[10.5px] font-medium text-[#9fb0a6]">{heroMatch.player1.nameEn}</div>
                  </div>

                  {/* 居中大比分或锋利 VS */}
                  <div className="flex flex-col items-center justify-center">
                    {heroHasScore ? (
                      <div
                        data-testid="hero-score"
                        data-live={heroIsLive ? 'true' : 'false'}
                        className={cx(
                          'num border font-display font-extrabold leading-none',
                          heroIsLive
                            ? 'border-[#ff8f85]/75 bg-[#a32019] px-4 py-1.5 text-[40px] tracking-[0.02em] text-white shadow-[0_0_0_1px_rgba(255,143,133,0.25),0_0_26px_rgba(227,74,64,0.4)] sm:px-5 sm:text-[52px]'
                            : 'border-white/30 bg-white/10 px-3 py-1 text-[30px] tracking-[0.04em] text-white sm:text-[36px]',
                        )}
                      >
                        {heroMatch.score1} : {heroMatch.score2}
                      </div>
                    ) : (
                      <div className="border border-[#e6c678]/65 bg-white/[0.06] px-3 py-1.5 font-display text-[22px] font-extrabold leading-none tracking-[0.12em] text-[#f6dc93] sm:text-[26px]">
                        VS
                      </div>
                    )}
                  </div>

                  {/* 球员 B */}
                  <div className="min-w-0 text-left">
                    <div className="flex items-center justify-start gap-1.5 text-[11px] font-semibold text-[#b8c6be]">
                      <Flag code={heroMatch.player2.flag} size="sm" />
                      {heroR2 != null && <span className="num font-display text-[13px] font-bold text-[#e6c678]">#{heroR2}</span>}
                    </div>
                    <div className="mt-0.5 truncate text-[16px] font-bold text-white sm:text-[18px]">
                      {shortMatchPlayer(heroMatch.player2, duplicateSurnames)}
                    </div>
                    <div className="truncate text-[10.5px] font-medium text-[#9fb0a6]">{heroMatch.player2.nameEn}</div>
                  </div>
                </div>

                <div className="relative z-10 flex items-center justify-between gap-2 border-t border-white/15 pt-2 text-[11px] text-[#c4d1ca]">
                  <span className="inline-flex items-center gap-1.5">
                    <i className={cx('ball-dot !h-1.5 !w-1.5', heroIsLive ? 'is-live' : 'is-ranking')} aria-hidden="true" />
                    {heroMatch.eventShortZh}
                  </span>
                  <span className="num font-display font-bold tracking-[0.06em] text-[#f6dc93]">{heroFoot}</span>
                </div>
              </>
            ) : (
              <div className="relative z-10 flex h-full flex-col justify-center py-4 text-left">
                <span className="font-display text-[11px] font-bold uppercase tracking-[0.18em] text-[#e6c678]">
                  ORDER OF PLAY
                </span>
                <p className="mt-1.5 text-[14px] font-semibold text-white">暂无近期对阵明细</p>
                <p className="mt-1 text-[12px] text-[#b4c2ba]">可在下方站级赛程查看本季及下赛季全部排期。</p>
              </div>
            )}
          </div>
        </section>
      )}

      {/* B. 桌面双栏 8:4 杂志网格（≥1024px 生效，手机单栏直看对阵） */}
      <div className="swiss-schedule-grid">
        {/* 左主栏：近期对阵秩序表 + 站级赛程 */}
        <div className="min-w-0 space-y-6">
          {matchesList.length > 0 && (
            <section className="space-y-2.5" data-testid="matches-section">
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b-2 border-ink pb-2">
                <div className="flex items-baseline gap-2.5">
                  <h2 className="text-[16px] font-bold tracking-[-0.01em] text-ink">近期对阵秩序表</h2>
                  <span className="num text-[11.5px] text-muted">北京时间 · 共 {matchesList.length} 场</span>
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
                      <span className="num ml-0.5 text-[10px] opacity-70">{filterCounts[f.key]}</span>
                    </button>
                  ))}
                </div>
              </div>

              {filteredMatches.length === 0 ? (
                <div className="sheet flex flex-col items-center gap-2.5 px-4 py-7 text-center text-[12.5px] text-muted">
                  <span>
                    {matchFilter === 'today'
                      ? '今日及次日凌晨暂无待赛对阵'
                      : matchFilter === 'completed'
                        ? '暂无已完赛赛果'
                        : '该筛选下暂无对阵'}
                  </span>
                  {matchFilter !== 'all' && matchesList.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setMatchFilter('all')}
                      className="border border-ink bg-ink px-4 py-1.5 text-[12px] font-bold text-panel transition hover:bg-brand hover:border-brand hover:text-white"
                    >
                      查看全部对阵（{matchesList.length}）
                    </button>
                  )}
                </div>
              ) : (
                <>
                  {groupedMatchSections.length > 0 && (
                    <div className="sheet" data-testid="matches-list">
                      {groupedMatchSections.map((sec) => (
                        <div key={sec.key} className="border-b border-line2 last:border-b-0">
                          <div className="match-group-head" data-testid="match-group-head">
                            <span className="num shrink-0 font-bold text-ink">{sec.dateLabel}</span>
                            <span className="truncate font-medium text-ink2">{sec.metaLabel}</span>
                          </div>

                          {sec.timeSlots.map((slot) => (
                            <div key={slot.key} className="swiss-time-slot">
                              <div className="swiss-time-rail" data-testid="match-time-head">
                                <div className="flex items-baseline gap-2 md:block">
                                  <span
                                    className={cx(
                                      'num font-display font-extrabold leading-none',
                                      slot.time
                                        ? 'text-[22px] text-ink md:text-[26px]'
                                        : slot.live
                                          ? 'text-[17px] text-danger md:text-[19px]'
                                          : 'text-[17px] text-ink md:text-[19px]',
                                    )}
                                  >
                                    {slot.time ?? (slot.live ? '进行中' : '完赛')}
                                  </span>
                                  <span className="num text-[10.5px] font-semibold text-muted md:mt-1 md:block">
                                    {slot.items.length} 场
                                  </span>
                                </div>
                                {slot.lateNext && (
                                  <span className="border border-gold/50 bg-gold/12 px-1.5 py-px text-[10px] font-bold text-gold">
                                    次日凌晨
                                  </span>
                                )}
                              </div>
                              <ul className="min-w-0">
                                {slot.items.map((m) => (
                                  <MatchOrderRow
                                    key={m.id}
                                    m={m}
                                    odds={oddsByKey.get(m.matchKey)}
                                    duplicateSurnames={duplicateSurnames}
                                    rankById={rankById}
                                    onOpenPlayer={onOpenPlayer}
                                  />
                                ))}
                              </ul>
                            </div>
                          ))}
                        </div>
                      ))}
                    </div>
                  )}
                  {showRecentResults && (
                    <div className="sheet" data-testid="match-recent-results">
                      <div className="match-recent-head" data-testid="match-recent-head">
                        <span className="truncate">已完赛 · 最新赛果</span>
                        <button
                          type="button"
                          onClick={() => setMatchFilter('completed')}
                          data-testid="match-recent-all"
                          className="match-recent-all"
                        >
                          查看全部 {filterCounts.completed} 场 →
                        </button>
                      </div>
                      <ul className="min-w-0">
                        {recentFocusCompleted.map((m) => (
                          <MatchOrderRow
                            key={m.id}
                            m={m}
                            recent
                            odds={oddsByKey.get(m.matchKey)}
                            duplicateSurnames={duplicateSurnames}
                            rankById={rankById}
                            onOpenPlayer={onOpenPlayer}
                          />
                        ))}
                      </ul>
                    </div>
                  )}
                </>
              )}

              {filteredMatches.length > RECENT_MATCH_LIMIT && (
                <button
                  type="button"
                  onClick={() => setShowAllMatches((v) => !v)}
                  data-testid="match-expand"
                  aria-expanded={showAllMatches}
                  className="inline-flex h-9 w-full items-center justify-center gap-1 border border-line2 bg-panel text-[12px] font-bold text-ink transition hover:border-ink hover:bg-panel2"
                >
                  {showAllMatches
                    ? matchFilter === 'all' && recentFocusCompleted.length > 0
                      ? '收起，仅看近期与最新赛果'
                      : `收起，仅看最近 ${RECENT_MATCH_LIMIT} 场`
                    : `展开全部 ${filteredMatches.length} 场`}
                  <ChevronDown className={cx('h-3.5 w-3.5 transition-transform', showAllMatches && 'rotate-180')} />
                </button>
              )}
            </section>
          )}

          {/* 站级赛程：0px 报纸网格结构 + 收起图例说明 */}
          <section className="space-y-2.5" data-testid="schedule-agenda">
            <div className="flex items-center justify-between gap-2 border-b-2 border-ink pb-2">
              <div className="flex items-baseline gap-2.5">
                <h2 className="text-[16px] font-bold tracking-[-0.01em] text-ink">站级赛程</h2>
                <span className="text-[11.5px] text-muted">本季剩余站点</span>
              </div>
              <details className="relative text-[11px] text-muted">
                <summary
                  className="inline-flex cursor-pointer list-none items-center gap-1 border border-line bg-panel px-2.5 py-1 text-[11px] font-semibold text-ink2 transition hover:border-line2 hover:text-ink"
                  title="查看类别彩球说明"
                >
                  <HelpCircle className="h-3 w-3" />
                  <span>图例</span>
                </summary>
                <div className="absolute right-0 top-[calc(100%+6px)] z-30 flex w-max flex-wrap items-center gap-x-3 gap-y-1 border border-line2 bg-panel px-3 py-2 text-[11px] text-ink2">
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
              <summary className="flex cursor-pointer list-none items-center gap-2 text-[12.5px] font-bold text-ink">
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
              <summary className="flex cursor-pointer list-none items-center gap-2 text-[12.5px] font-bold text-ink">
                <span>已完赛（{finished.length}）</span>
                <span className="ml-auto text-[11px] font-normal text-muted">最近结束在前 · 已结算</span>
                <ChevronDown className="h-3.5 w-3.5 text-muted" />
              </summary>
              <div className="-mx-3.5 mt-2 border-t border-line">
                <ul>{finished.map((it) => agendaRow(it, { finished: true }))}</ul>
              </div>
            </details>
          )}

          <p className="px-0.5 text-[11px] text-muted">
            日期为当地赛期；对阵开球时间均为北京时间。 <SourceCredit prefix="赛程与对阵 ·" />
          </p>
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
