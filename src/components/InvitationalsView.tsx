import { Fragment, type ReactNode } from 'react'
import { Award, CalendarDays, ExternalLink, Sparkles, Trophy } from 'lucide-react'
import type {
  BracketMatch,
  BracketRound,
  ChampionshipLeagueStage,
  InvitationalHonour,
  InvitationalsDoc,
  TripleCrownEvent,
  TripleCrownPlayer,
  TriplePlayerRef,
} from '../types'
import { cx, fmtBeijingShort, fmtMonthDayZh, fmtMoney } from '../lib/format'
import { Flag, SourceCredit } from './ui'
import { RackTrianglesSvg } from './Brand'

function refName(p: TriplePlayerRef | null | undefined): string {
  if (!p) return '待定'
  return p.nameZh || p.nameEn
}

function missingLabel(keys: string[]): string {
  return keys.map((k) => (k === 'uk' ? '英锦赛' : k === 'masters' ? '大师赛' : '世锦赛')).join('、')
}

function StatusPill({ status }: { status: 'upcoming' | 'in_progress' | 'completed' }) {
  if (status === 'completed') return <span className="pill border border-accent/30 bg-accent/10 text-accent">已完赛</span>
  if (status === 'in_progress') {
    return (
      <span className="pill border border-danger/30 bg-danger/10 text-danger">
        <i className="live-dot is-live !h-1.5 !w-1.5" aria-hidden="true" />
        进行中
      </span>
    )
  }
  return <span className="pill border border-line bg-panel2 text-muted">未开赛</span>
}

function SourceLink({ href, label = 'snooker.org 赛事页' }: { href?: string | null; label?: string }) {
  if (!href) return null
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer noopener"
      className="inline-flex items-center gap-1 text-[11px] font-medium text-muted underline decoration-line2 decoration-dotted underline-offset-2 transition hover:text-ink"
    >
      {label}
      <ExternalLink className="h-2.5 w-2.5" />
    </a>
  )
}

function PlayerInline({ p, onOpenPlayer }: { p: TriplePlayerRef | null | undefined; onOpenPlayer?: (id: number) => void }) {
  if (!p) return <span className="text-muted">待定</span>
  const inner = (
    <span className="inline-flex min-w-0 items-center gap-1.5">
      {p.flag && <Flag code={p.flag} size="sm" />}
      <span className="truncate">{refName(p)}</span>
    </span>
  )
  if (p.id != null && onOpenPlayer) {
    const pid = p.id
    return (
      <button
        type="button"
        onClick={() => onOpenPlayer(pid)}
        className="min-w-0 text-left font-semibold text-ink underline decoration-line2 decoration-dotted underline-offset-2 hover:text-brandtext"
        title={`查看 ${refName(p)} 排名详情`}
      >
        {inner}
      </button>
    )
  }
  return <span className="min-w-0 font-semibold text-ink">{inner}</span>
}

function TripleCard({ ev, onOpenPlayer }: { ev: TripleCrownEvent; onOpenPlayer?: (id: number) => void }) {
  const isMasters = ev.key === 'masters'
  const isWorld = ev.key === 'world'
  return (
    <div className="flex flex-col gap-1 border-t-2 border-line px-1 pt-2.5 first:border-t-0 sm:first:border-t-2" data-testid={`triple-card-${ev.key}`}>
      <div className="flex items-center gap-1.5">
        <span className="font-display text-[11px] font-semibold uppercase tracking-[0.16em] text-muted">{ev.nameEn}</span>
        <span className="ml-auto"><StatusPill status={ev.status} /></span>
      </div>
      <div className="flex items-baseline gap-2">
        <h3 className="text-[17px] font-bold tracking-[-0.01em] text-ink">{ev.nameZh}</h3>
        <span className="inline-flex items-center gap-1 truncate text-[11px] text-muted">
          <CalendarDays className="h-3 w-3 shrink-0" />
          {ev.datesLabel || (ev.start && ev.end ? `${fmtMonthDayZh(ev.start)}–${fmtMonthDayZh(ev.end)}` : '日期待定')}
        </span>
      </div>

      {ev.status === 'completed' && ev.winner ? (
        <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[12.5px]">
          <Trophy className="h-3.5 w-3.5 shrink-0 text-gold" />
          <PlayerInline p={ev.winner} onOpenPlayer={onOpenPlayer} />
          {ev.score && <span className="num font-bold text-ink">{ev.score}</span>}
          <PlayerInline p={ev.runnerUp} onOpenPlayer={onOpenPlayer} />
        </div>
      ) : (
        <div className="mt-0.5 text-[12px] leading-relaxed text-ink2">
          {ev.venue && <span className="block">{ev.venue}{ev.city ? `，${ev.city}` : ''}</span>}
          {isMasters && ev.prizePool && (
            <span className="whitespace-nowrap">
              <span className="num font-semibold text-ink">{fmtMoney(ev.prizePool)}</span>
              <span className="text-muted"> 总奖金</span>
            </span>
          )}
          {isMasters && ev.prizeWinner && <span className="num whitespace-nowrap font-semibold text-gold"> · {fmtMoney(ev.prizeWinner)} 冠军</span>}
          {isMasters && ev.formatZh && <div className="mt-0.5 text-[11px] text-muted">{ev.formatZh}</div>}
          {isWorld && ev.defendingChampion && (
            <div className="mt-0.5 text-[11.5px] text-muted">
              卫冕冠军 <span className="font-semibold text-ink">{ev.defendingChampion.nameZh || ev.defendingChampion.nameEn}</span>（{ev.defendingChampion.year}）
            </div>
          )}
        </div>
      )}
      <div className="mt-auto flex items-center justify-between gap-2 pt-1">
        <span className="text-[10px] text-muted">不计世界排名积分</span>
        <SourceLink href={ev.sourceUrl} />
      </div>
    </div>
  )
}

const BRACKET_CARD_W = 196
const BRACKET_LINE_CLS = 'bracket-line'

function BracketMatchCard({ m, round, onOpenPlayer }: { m: BracketMatch; round: BracketRound; onOpenPlayer?: (id: number) => void }) {
  const tbd = !!m.tbd || (!m.player1 && !m.player2)
  const p1Win = !tbd && m.status === 'completed' && m.winnerId != null && m.player1?.id === m.winnerId
  const p2Win = !tbd && m.status === 'completed' && m.winnerId != null && m.player2?.id === m.winnerId
  const hasScore = !tbd && m.score1 != null && m.score2 != null
  const live = !tbd && (m.status === 'live' || !!m.inProgress)
  const isTwoSessionFinal = m.slot === 'F1' && round.bestOf === 19
  const isSfOrderTentative = round.name === 'Semifinals' && tbd
  const timeText = m.scheduledBeijing
    ? isTwoSessionFinal
      ? `第一阶段 ${fmtBeijingShort(m.scheduledBeijing)} 起`
      : `北京时间 ${fmtBeijingShort(m.scheduledBeijing)}`
    : '时间待定'
  const formatLabel = round.bestOf
    ? `${round.bestOf} 局 ${Math.ceil(round.bestOf / 2)} 胜${isTwoSessionFinal ? '（两阶段）' : ''}`
    : ''
  return (
    <div
      className={cx(
        'shrink-0 rounded-[11px] border bg-panel px-2.5 py-2',
        live ? 'border-danger/45' : tbd ? 'border-line bg-panel2/25' : 'border-line',
      )}
      style={{ width: BRACKET_CARD_W }}
      data-testid={m.slot ? `bracket-match-${m.slot}` : undefined}
      data-slot={m.slot || undefined}
      data-tbd={tbd ? 'true' : 'false'}
      data-match-status={m.status}
    >
      <div className="mb-0.5 flex items-center justify-between gap-2 text-[10px] font-semibold leading-none text-muted">
        <span className="num truncate">{m.slot || m.roundZh}</span>
        {live ? (
          <span className="inline-flex items-center gap-1 font-bold text-danger">
            <i className="live-dot is-live !h-1.5 !w-1.5" aria-hidden="true" />进行中
          </span>
        ) : m.status === 'completed' && !tbd ? (
          <span className="font-semibold text-accent">已完赛</span>
        ) : tbd ? (
          <span className="font-semibold text-gold">待定</span>
        ) : (
          <span>未开赛</span>
        )}
      </div>
      {(['player1', 'player2'] as const).map((side) => {
        const p = tbd ? null : m[side]
        const label = side === 'player1' ? m.player1Label : m.player2Label
        const win = side === 'player1' ? p1Win : p2Win
        const score = side === 'player1' ? m.score1 : m.score2
        return (
          <div
            key={side}
            className="flex items-center justify-between gap-2 py-[3px]"
            data-player-row={side}
            data-confirmed={p ? 'true' : 'false'}
          >
            <span className="flex min-w-0 items-center gap-1.5">
              {p ? (
                <>
                  {p.seed != null && <span className="num w-4 shrink-0 text-right text-[10px] font-semibold text-muted">{p.seed}</span>}
                  <Flag code={p.flag || ''} size="sm" />
                  {p.id != null && onOpenPlayer ? (
                    <button
                      type="button"
                      onClick={() => {
                        if (p.id != null) onOpenPlayer(p.id)
                      }}
                      className={cx(
                        'truncate text-left text-[12px] underline decoration-line2 decoration-dotted underline-offset-2 hover:text-brandtext',
                        win ? 'font-bold text-accent' : 'font-semibold text-ink',
                      )}
                      title={`查看 ${refName(p)} 排名详情`}
                    >
                      {refName(p)}
                    </button>
                  ) : (
                    <span className={cx('truncate text-[12px]', win ? 'font-bold text-accent' : 'font-semibold text-ink')}>{refName(p)}</span>
                  )}
                </>
              ) : (
                <>
                  <span
                    className="inline-block h-3 w-3.5 shrink-0 rounded-[2px] border border-dashed border-line2 bg-panel2/40"
                    aria-hidden="true"
                    data-testid="tbd-marker"
                  />
                  <span className="truncate text-[11.5px] font-medium italic text-ink2" title={label || '待定'}>
                    {label || '待定'}
                  </span>
                </>
              )}
              {win && <Trophy className="h-3 w-3 shrink-0 text-gold" aria-label="胜者" />}
            </span>
            {hasScore && (
              <span className={cx('num shrink-0 text-[12.5px]', win ? 'font-bold text-accent' : 'font-semibold text-ink2')}>{score}</span>
            )}
          </div>
        )
      })}
      <div className="mt-1 space-y-0.5 border-t border-line pt-1 leading-none">
        <div className="flex items-center justify-between gap-1.5">
          <span className="num truncate whitespace-nowrap text-[11px] font-semibold text-ink2">{timeText}</span>
          {isSfOrderTentative && <span className="shrink-0 text-[9.5px] font-medium text-muted">时间暂定</span>}
        </div>
        <div className="flex items-center justify-between gap-2 text-[10px] font-medium text-muted">
          <span className="truncate">{round.nameZh || m.roundZh}</span>
          <span className="num whitespace-nowrap">{formatLabel}</span>
        </div>
      </div>
    </div>
  )
}

function BracketPair({ top, bottom, node }: { top: ReactNode; bottom: ReactNode; node: ReactNode }) {
  return (
    <div className="flex items-stretch" data-bracket-pair="">
      <div className="flex flex-col">
        <div className="relative flex items-center py-1 pr-3">
          {top}
          <span className={cx('pointer-events-none absolute right-0 top-1/2 h-px w-3', BRACKET_LINE_CLS)} aria-hidden="true" />
          <span className={cx('pointer-events-none absolute bottom-0 right-0 top-1/2 w-px', BRACKET_LINE_CLS)} aria-hidden="true" />
        </div>
        <div className="relative flex items-center py-1 pr-3">
          {bottom}
          <span className={cx('pointer-events-none absolute right-0 top-1/2 h-px w-3', BRACKET_LINE_CLS)} aria-hidden="true" />
          <span className={cx('pointer-events-none absolute right-0 top-0 h-1/2 w-px', BRACKET_LINE_CLS)} aria-hidden="true" />
        </div>
      </div>
      <div className="relative w-4 shrink-0 self-stretch" aria-hidden="true" data-testid="bracket-join">
        <span className={cx('pointer-events-none absolute left-0 right-0 top-1/2 h-px', BRACKET_LINE_CLS)} />
      </div>
      <div className="flex items-center">{node}</div>
    </div>
  )
}

function HalfBlock({ half, children }: { half: 'upper' | 'lower'; children: ReactNode }) {
  return (
    <div data-testid={`bracket-half-${half}`} data-half={half} className="flex flex-col">
      <div className="mb-1 flex items-center gap-2 pl-0.5 pr-7">
        <span className="shrink-0 text-[10px] font-semibold tracking-[0.12em] text-muted">
          {half === 'upper' ? '上半区' : '下半区'}
        </span>
        <span className={cx('h-px flex-1', BRACKET_LINE_CLS)} aria-hidden="true" />
      </div>
      {children}
    </div>
  )
}

function BracketTree({ rounds, onOpenPlayer }: { rounds: BracketRound[]; onOpenPlayer?: (id: number) => void }) {
  const cardAt = (ri: number, mi: number) => {
    const round = rounds[ri]
    const m = round?.matches?.[mi]
    if (!round || !m) return null
    return <BracketMatchCard key={m.slot || `${round.name}-${mi}`} m={m} round={round} onOpenPlayer={onOpenPlayer} />
  }
  const branch = (ri: number, mi: number): ReactNode => {
    const node = cardAt(ri, mi)
    if (ri === 0) return node
    return (
      <BracketPair
        key={`branch-${ri}-${mi}`}
        top={branch(ri - 1, mi * 2)}
        bottom={branch(ri - 1, mi * 2 + 1)}
        node={node}
      />
    )
  }
  const n = rounds.length
  let fits = n >= 2 && rounds[n - 1].matches.length === 1
  for (let i = 0; i < n - 1; i++) {
    if (rounds[i].matches.length !== rounds[i + 1].matches.length * 2) fits = false
  }
  if (fits && n >= 2 && rounds[n - 2].matches.length === 2) {
    return (
      <BracketPair
        top={<HalfBlock half="upper">{branch(n - 2, 0)}</HalfBlock>}
        bottom={<HalfBlock half="lower">{branch(n - 2, 1)}</HalfBlock>}
        node={cardAt(n - 1, 0)}
      />
    )
  }
  if (fits) return branch(n - 1, 0)
  return (
    <div className="flex items-start gap-2.5">
      {rounds.map((round) => (
        <div key={round.name} className="flex shrink-0 flex-col gap-2" style={{ width: BRACKET_CARD_W }}>
          {round.matches.map((m, i) => (
            <BracketMatchCard key={m.slot || `${round.name}-${i}`} m={m} round={round} onOpenPlayer={onOpenPlayer} />
          ))}
        </div>
      ))}
    </div>
  )
}

function GrandSlamCard({ p, onOpenPlayer }: { p: TripleCrownPlayer; onOpenPlayer?: (id: number) => void }) {
  const away = p.status === 'one_away'
  const gs = p.status === 'grand_slam'
  const missing = missingLabel(p.missing)
  const Wrapper = p.inCurrentRankings && onOpenPlayer ? 'button' : 'div'
  const wrapperProps =
    Wrapper === 'button'
      ? { type: 'button' as const, onClick: () => onOpenPlayer?.(p.pid), title: `查看 ${p.nameZh || p.nameEn} 排名详情` }
      : {}
  const badges: { key: 'uk' | 'masters' | 'world'; label: string; years: number[] }[] = [
    { key: 'uk', label: '英锦', years: p.uk },
    { key: 'masters', label: '大师', years: p.masters },
    { key: 'world', label: '世锦', years: p.world },
  ]
  return (
    <Wrapper
      {...wrapperProps}
      className="gs-card"
      data-testid={`gs-player-${p.pid}`}
      data-status={p.status}
    >
      <div className="flex items-start justify-between gap-2">
        <span className="flex min-w-0 items-center gap-2">
          {p.flag && <Flag code={p.flag} />}
          <span className="min-w-0">
            <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
              <span className="truncate text-[13px] font-semibold text-ink">{p.nameZh || p.nameEn}</span>
              {gs && (
                <span className="inline-flex items-center gap-0.5 text-[10px] font-bold text-gold">
                  <Sparkles className="h-2.5 w-2.5" />满贯
                </span>
              )}
              {away && <span className="text-[10px] font-bold text-brandtext">差 1 冠听牌</span>}
            </span>
            <span className="block truncate text-[10.5px] text-muted">
              {p.nameEn}{p.fieldOrder ? ` · 2027 大师赛 #${p.fieldOrder} 种子序` : ''}
            </span>
          </span>
        </span>
        <span className="shrink-0 text-right" title={`三大赛总冠数 ${p.total}（英锦 ${p.counts.uk} / 大师 ${p.counts.masters} / 世锦 ${p.counts.world}）`}>
          <span className="num block text-[17px] font-bold leading-none text-ink">{p.total}</span>
          <span className="text-[9px] text-muted">三大赛</span>
        </span>
      </div>
      <div className="gs-dots">
        {badges.map((b) => {
          const lit = b.years.length > 0
          return (
            <span
              key={b.key}
              className="gs-dot-wrap"
              data-lit={lit}
              data-testid={`gs-badge-${p.pid}-${b.key}`}
              title={`${b.label}：${lit ? `${b.years.length} 次（${b.years.join('、')}）` : '尚未夺冠'}`}
            >
              <i className="gs-dot" aria-hidden="true" />
              <span>{b.label}</span>
              <span className="gs-dot-year">{lit ? b.years.length : '—'}</span>
            </span>
          )
        })}
      </div>
      {p.missing.length > 0 && (
        <div className={cx('text-[11px] font-medium', away ? 'text-brandtext' : 'text-muted')}>
          {away ? `听牌：只差${missing}即可达成大满贯` : `还差 ${p.missing.length} 项：缺${missing}`}
        </div>
      )}
      {gs && <div className="text-[11px] font-semibold text-gold">大满贯达成 · 英锦 / 大师 / 世锦均曾夺冠</div>}
    </Wrapper>
  )
}

function HonourCard({ h, onOpenPlayer }: { h: InvitationalHonour; onOpenPlayer?: (id: number) => void }) {
  return (
    <div className="border-t border-line px-1 pt-3 first:border-t-0 sm:first:border-t" data-testid={`honour-${h.slug ?? h.id}`}>
      <div className="flex flex-wrap items-center gap-1.5">
        <Award className="h-3.5 w-3.5 shrink-0 text-gold" />
        <span className="text-[14px] font-bold text-ink">{h.nameZh}</span>
        <span className="truncate text-[10.5px] text-muted">{h.nameEn}</span>
        <span className="ml-auto"><StatusPill status={h.status} /></span>
      </div>
      <div className="mt-0.5 text-[11px] text-ink2">
        {h.datesLabel || (h.start && h.end ? `${fmtMonthDayZh(h.start)}–${fmtMonthDayZh(h.end)}` : '')}
        {h.venue ? ` · ${h.venue}` : ''}{h.city ? `，${h.city}` : ''}
      </div>
      {h.parsed && h.winner ? (
        <div className="mt-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[12px]">
          <Trophy className="h-3.5 w-3.5 shrink-0 text-gold" />
          <PlayerInline p={h.winner} onOpenPlayer={onOpenPlayer} />
          {h.score && <span className="num font-bold text-ink">{h.score}</span>}
          <PlayerInline p={h.runnerUp} onOpenPlayer={onOpenPlayer} />
          {h.prizeWinner && <span className="num ml-auto text-[11px] text-gold">{fmtMoney(h.prizeWinner)}</span>}
        </div>
      ) : (
        <div className="mt-1.5 text-[11.5px] text-muted">
          {h.status === 'completed' ? '赛果页面暂无可解析数据，请查看赛事页。' : '尚未完赛 / 签表待公布。'}
        </div>
      )}
      <div className="mt-1 flex justify-end"><SourceLink href={h.sourceUrl} /></div>
    </div>
  )
}

function ClStageCard({ st }: { st: ChampionshipLeagueStage }) {
  return (
    <div className="rounded-none border border-line bg-panel px-3 py-2" data-testid={`cl-stage-${st.id}`}>
      <div className="flex items-center justify-between gap-1.5">
        <span className="truncate text-[12px] font-semibold text-ink">{st.stageZh || st.nameZh}</span>
        <StatusPill status={st.status} />
      </div>
      <div className="num mt-0.5 text-[10.5px] text-muted">{st.datesLabel || (st.start ? `${fmtMonthDayZh(st.start)} 起` : '日期待定')}</div>
      {st.parsed && st.winner ? (
        <div className="mt-1 truncate text-[11px] font-semibold text-ink">
          冠军 {refName(st.winner)}{st.score && <span className="num"> {st.score}</span>}
        </div>
      ) : (
        <div className="mt-1 flex items-center justify-between gap-1">
          <span className="text-[10.5px] text-muted">{st.status === 'in_progress' ? '进行中 · 赛果待更新' : '签表 / 赛果尚未公布'}</span>
          <SourceLink href={st.sourceUrl} label="赛事页" />
        </div>
      )}
    </div>
  )
}

export function InvitationalsView({ data, onOpenPlayer }: { data: InvitationalsDoc; onOpenPlayer?: (id: number) => void }) {
  const tc = data.tripleCrown
  const inv = data.invitationals
  const masters = tc.events.find((e) => e.key === 'masters')
  const uk = tc.events.find((e) => e.key === 'uk')
  const world = tc.events.find((e) => e.key === 'world')
  const rounds = masters?.rounds ?? []
  const cl = inv.championshipLeague
  const grand = tc.players.filter((p) => p.status === 'grand_slam')
  const oneAway = tc.players.filter((p) => p.status === 'one_away')
  const qf = rounds.find((r) => r.name === 'Quarterfinals')
  const qfTbd = qf ? qf.matches.filter((m) => m.tbd).length : 0

  return (
    <div className="space-y-5 pb-2" data-testid="majors-view">
      {data.errorZh && (
        <div className="card border-warn/40 bg-warn/[0.06] px-4 py-3 text-[12px] leading-relaxed text-ink2" data-testid="inv-error">
          {data.errorZh}
        </div>
      )}

      {/* 焦点头卡 — 收藏级实体球票美学（仅用于三大赛 2027 大师赛主卡） */}
      <section className="masters-ticket" data-testid="majors-focus" aria-label="2027 伦敦大师赛纪念球票">
        <span className="masters-ticket-notch-l hidden sm:block" aria-hidden="true" />
        <span className="masters-ticket-notch-r hidden sm:block" aria-hidden="true" />

        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_270px]">
          {/* 主票面 */}
          <div className="relative space-y-2.5 px-5 py-5 sm:px-7 sm:py-6">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 border border-[#0c4630]/35 bg-[#0c4630] px-2.5 py-0.5 text-[10.5px] font-bold text-white">
                <i className="ball-dot is-major !h-1.5 !w-1.5" aria-hidden="true" />
                不计排名积分
              </span>
              <span className="font-display text-[11.5px] font-bold uppercase tracking-[0.2em] text-gold">
                {tc.seasonLabel || data.season.label} · TRIPLE CROWN SERIES
              </span>
              <span className="num ml-auto text-[10.5px] opacity-70">
                更新 {data.builtAtUtc ? new Date(data.builtAtUtc).toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai', month: 'numeric', day: 'numeric' }) : '—'}
              </span>
            </div>

            <div className="flex flex-wrap items-end justify-between gap-3">
              <h1 className="text-[30px] font-extrabold leading-[1.04] tracking-[-0.025em] sm:text-[42px]">
                2027 大师赛
              </h1>
              <span className="font-display text-[13px] font-bold uppercase tracking-[0.16em] opacity-75">
                ALEXANDRA PALACE · LONDON
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-y border-current/15 py-2 text-[12.5px]">
              <span className="inline-flex items-center gap-1.5 font-bold">
                <CalendarDays className="h-3.5 w-3.5 text-gold" />
                {masters?.datesLabel || '2027-01-10 ~ 01-17'}
              </span>
              {masters?.venue && (
                <span className="opacity-85">
                  {masters.venue}
                  {masters.city ? `，${masters.city}` : ''}
                </span>
              )}
              {masters?.prizePool && <span className="num font-semibold">总奖金 {fmtMoney(masters.prizePool)}</span>}
              {masters?.prizeWinner && <span className="num font-bold text-gold">冠军 {fmtMoney(masters.prizeWinner)}</span>}
            </div>

            <div className="space-y-1.5 text-[12.5px] leading-relaxed">
              <p>
                <i className="ball-dot is-major mr-2 align-middle" aria-hidden="true" />
                16 强签表已就位：首轮 8 场静候开杆{qfTbd > 0 ? `，1/4 决赛起全部待定（${qfTbd} 场待定）` : ''}。
                {masters?.status && (
                  <span className="ml-2 inline-flex align-middle border border-current/25 px-2 py-px text-[10px] font-bold">
                    {masters.status === 'completed' ? '已完赛' : masters.status === 'in_progress' ? '进行中' : '未开赛'}
                  </span>
                )}
              </p>
              {oneAway.length > 0 && (
                <p>
                  <i className="ball-dot is-major mr-2 align-middle" aria-hidden="true" />
                  听牌悬念：
                  {oneAway.map((p, i) => (
                    <span key={p.pid} className="inline-block whitespace-nowrap">
                      {i > 0 && '、'}
                      <span className="font-bold">{p.nameZh || p.nameEn}</span>
                      <span className="opacity-75">（缺{missingLabel(p.missing)}）</span>
                    </span>
                  ))}
                  —— 谁先补上最后一块拼图？
                </p>
              )}
              {uk?.status === 'completed' && uk.winner && (
                <p>
                  <i className="ball-dot is-major mr-2 align-middle" aria-hidden="true" />
                  英锦赛已落幕：<span className="font-bold">{refName(uk.winner)}</span>
                  {uk.score ? ` ${uk.score} ` : ' '}
                  <span className="font-bold">{refName(uk.runnerUp)}</span>；世界冠军 {world?.defendingChampion ? refName(world.defendingChampion) : '—'} 静待克鲁斯堡。
                </p>
              )}
            </div>

            <p className="text-[11px] opacity-70" data-testid="inv-disclaimer">
              {data.disclaimerZh || '邀请赛 / 三大赛专区：不计入世界排名积分 · 不参与扣分（仅作荣誉与赛程展示）。'}
            </p>
          </div>

          {/* 副券（虚线齿孔 + 印章 + 15 红球 SVG + 条形码） */}
          <div className="masters-ticket-stub flex flex-row items-center justify-between gap-4 px-5 py-4 lg:flex-col lg:items-start lg:justify-between lg:px-6 lg:py-6">
            <div className="space-y-2">
              <div className="font-display text-[10.5px] font-bold uppercase tracking-[0.2em] opacity-70">
                OFFICIAL STUB · NO. 0016
              </div>
              <div className="masters-ticket-stamp">MASTERS · BO11</div>
              <div className="num font-display text-[24px] font-extrabold leading-none tracking-[0.04em] lg:text-[28px]">
                JAN 10–17
              </div>
            </div>

            <div className="flex flex-col items-end gap-2 lg:w-full lg:items-start">
              <RackTrianglesSvg className="masters-ticket-rack h-11 w-12" />
              <div className="masters-barcode" aria-hidden="true" />
              <div className="num font-mono text-[10px] tracking-[0.14em] opacity-70">
                WST-TC-2027-LDN
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 三大赛进度 */}
      <section className="grid gap-x-5 gap-y-4 sm:grid-cols-3" data-testid="triple-crown-cards">
        {tc.events.map((ev) => (
          <TripleCard key={ev.key} ev={ev} onOpenPlayer={onOpenPlayer} />
        ))}
      </section>

      {/* 2027 大师赛签表（递归淘汰树） */}
      <section className="sheet" data-testid="masters-bracket-section">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 border-b border-line px-4 py-3">
          <h2 className="text-[18px] font-bold tracking-[-0.01em] text-ink">2027 大师赛签表</h2>
          {masters && <StatusPill status={masters.status} />}
          <span className="text-[11.5px] text-muted">
            {masters?.formatZh || '首轮至半决赛 11 局 6 胜 · 决赛 19 局 10 胜'}
          </span>
          <span className="ml-auto"><SourceLink href={masters?.sourceUrl || inv.masters?.sourceUrl} /></span>
        </div>
        <div className="px-3 pb-3 pt-2.5 sm:px-4">
          {rounds.length === 0 ? (
            <div className="rounded-none border border-dashed border-line px-3.5 py-6 text-center text-[12.5px] text-muted">
              大师赛签表暂未解析到数据。
            </div>
          ) : (
            <div className="scroll-thin -mx-3 overflow-x-auto px-3 pb-1.5 sm:-mx-4 sm:px-4" data-testid="masters-bracket">
              <div className="min-w-max pb-1">
                <div className="mb-2 flex items-center" data-testid="bracket-round-head">
                  {rounds.map((round, i) => (
                    <Fragment key={round.name}>
                      {i > 0 && <span className="w-7 shrink-0" aria-hidden="true" />}
                      <div className="flex shrink-0 items-center justify-between gap-2 px-1" style={{ width: BRACKET_CARD_W }}>
                        <span className="text-[12px] font-semibold text-ink2">{round.nameZh || round.name}</span>
                        <span className="num whitespace-nowrap text-[10px] font-medium text-muted">
                          {round.bestOf ? `${round.bestOf} 局 ${Math.ceil(round.bestOf / 2)} 胜` : `${round.matches.length} 场`}
                        </span>
                      </div>
                    </Fragment>
                  ))}
                </div>
                <BracketTree rounds={rounds} onOpenPlayer={onOpenPlayer} />
              </div>
            </div>
          )}
          <p className="mt-2 text-[10.5px] leading-relaxed text-muted">
            未开赛轮次只显示「胜者」待定标签，上一轮完赛后才落位具体选手与国旗；时间均为北京时间。签表来自 snooker.org 赛事页（生成 {masters?.pageGeneratedAt || '—'}）。
          </p>
        </div>
      </section>

      {/* 大满贯亮灯表 */}
      <section className="space-y-3" data-testid="grand-slam-section">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1 px-0.5">
          <h2 className="text-[18px] font-bold tracking-[-0.01em] text-ink">大满贯亮灯表</h2>
          <span className="text-[11.5px] text-muted">2027 大师赛 16 强 · <i className="gs-dot !h-2 !w-2 !border-gold !bg-gold" /> 已夺冠 <i className="gs-dot ml-1 !h-2 !w-2" /> 未得</span>
          <span className="ml-auto flex items-center gap-2 text-[11px]">
            <span className="font-semibold text-gold">满贯 {grand.length} 人</span>
            <span className="text-brandtext">差 1 冠听牌 {oneAway.length} 人</span>
          </span>
        </div>
        {tc.players.length === 0 ? (
          <div className="sheet px-3.5 py-5 text-center text-[12px] text-muted">大满贯亮灯表暂未解析到数据。</div>
        ) : (
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3" data-testid="grand-slam-grid">
            {tc.players.map((p) => (
              <GrandSlamCard key={p.pid} p={p} onOpenPlayer={onOpenPlayer} />
            ))}
          </div>
        )}
        {(tc.noteZh || tc.grandSlamNoteZh) && (
          <details className="px-1 text-[11px] leading-relaxed text-muted">
            <summary className="cursor-pointer list-none font-medium text-ink2">亮灯口径</summary>
            <div className="mt-1 space-y-1">
              {tc.noteZh && <p>{tc.noteZh}</p>}
              {tc.grandSlamNoteZh && <p>{tc.grandSlamNoteZh}</p>}
            </div>
          </details>
        )}
        {tc.grandSlam.length > 0 && (
          <div className="border-t border-line pt-3" data-testid="grand-slam-history">
            <div className="mb-2 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <span className="text-[12px] font-semibold text-ink2">历史大满贯得主</span>
              <span className="text-[10.5px] text-muted">英锦赛 + 大师赛 + 世锦赛 均至少 1 冠</span>
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-1.5">
              {tc.grandSlam.map((g, i) => (
                <span
                  key={g.nameEn}
                  className={cx('inline-flex items-baseline gap-1.5 text-[11.5px]', i === 0 ? 'text-ink' : 'text-ink2')}
                  title={`${g.nameZh}：英锦 ${g.uk} · 大师 ${g.masters} · 世锦 ${g.world}`}
                >
                  <span className="font-semibold">{g.nameZh}</span>
                  <span className="num font-bold text-gold">{g.total}</span>
                  <span className="num text-[10px] text-muted">{g.uk}/{g.masters}/{g.world}</span>
                </span>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* 冠军联赛（邀请赛版） */}
      <section className="space-y-2.5" data-testid="championship-league-section">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1 px-0.5">
          <h2 className="text-[18px] font-bold tracking-[-0.01em] text-ink">{cl.nameZh}</h2>
          <span className="text-[11.5px] text-muted">{cl.datesLabel || (cl.start && cl.end ? `${cl.start} ~ ${cl.end}` : '')}</span>
          <span className="ml-auto text-[11px] font-semibold text-gold">邀请赛 · 不计积分</span>
        </div>
        {cl.noteZh && <p className="px-0.5 text-[11px] leading-relaxed text-muted">{cl.noteZh}</p>}
        {cl.stages.length === 0 ? (
          <div className="sheet px-3.5 py-4 text-center text-[12px] text-muted">冠军联赛赛程暂未解析到数据。</div>
        ) : (
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4" data-testid="cl-stages">
            {cl.stages.map((st) => (
              <ClStageCard key={st.id} st={st} />
            ))}
          </div>
        )}
      </section>

      {/* 已完赛邀请赛荣誉 */}
      <section className="space-y-2.5">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1 px-0.5">
          <h2 className="text-[18px] font-bold tracking-[-0.01em] text-ink">本赛季邀请赛荣誉</h2>
          <span className="text-[11.5px] text-muted">上海大师赛 · 冠中冠 — 仅荣誉展示，不参与扣分</span>
        </div>
        {inv.honours.length === 0 ? (
          <div className="sheet px-3.5 py-5 text-center text-[12px] text-muted">暂无已完赛邀请赛记录。</div>
        ) : (
          <div className="grid gap-x-6 gap-y-3 md:grid-cols-2" data-testid="inv-honours">
            {inv.honours.map((h) => (
              <HonourCard key={h.id} h={h} onOpenPlayer={onOpenPlayer} />
            ))}
          </div>
        )}
      </section>

      <p className="px-0.5 text-[10.5px] leading-relaxed text-muted">
        本专区与排名积分、扣分矩阵完全隔离：邀请赛 / 大师赛 / 冠军联赛均不计世界排名积分，也不会出现在待扣矩阵或推演中。
        数据来源：<SourceCredit prefix="赛事页 / 历史决赛页 ·" />
      </p>
    </div>
  )
}
