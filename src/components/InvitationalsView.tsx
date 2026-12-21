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
import { Flag, Pill } from './ui'

function refName(p: TriplePlayerRef | null | undefined): string {
  if (!p) return '待定'
  return p.nameZh || p.nameEn
}

function statusPill(status: 'upcoming' | 'in_progress' | 'completed') {
  if (status === 'completed') return <Pill tone="green">已完赛</Pill>
  if (status === 'in_progress') return <Pill tone="brand" className="anim-pulse">进行中</Pill>
  return <Pill tone="neutral">未开赛</Pill>
}

function SourceLink({ href, label = 'snooker.org 赛事页' }: { href?: string | null; label?: string }) {
  if (!href) return null
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer noopener"
      className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-brandtext underline decoration-dotted underline-offset-2 hover:text-brand"
    >
      {label}
      <ExternalLink className="h-3 w-3" />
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
        className="min-w-0 text-left font-bold text-ink underline decoration-line2 decoration-dotted underline-offset-2 hover:text-brandtext"
        title={`查看 ${refName(p)} 排名详情`}
      >
        {inner}
      </button>
    )
  }
  return <span className="min-w-0 font-bold text-ink">{inner}</span>
}

function TripleCard({ ev, onOpenPlayer }: { ev: TripleCrownEvent; onOpenPlayer?: (id: number) => void }) {
  const isMasters = ev.key === 'masters'
  const isWorld = ev.key === 'world'
  return (
    <div className="card flex flex-col gap-1.5 px-3.5 py-3" data-testid={`triple-card-${ev.key}`}>
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="font-display text-[17px] font-extrabold leading-none text-ink">{ev.nameZh}</span>
        <span className="truncate text-[11px] text-muted">{ev.nameEn}</span>
        <span className="ml-auto">{statusPill(ev.status)}</span>
      </div>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] text-ink2">
        <span className="inline-flex items-center gap-1">
          <CalendarDays className="h-3 w-3 text-muted" />
          {ev.datesLabel || (ev.start && ev.end ? `${fmtMonthDayZh(ev.start)}–${fmtMonthDayZh(ev.end)}` : '日期待定')}
        </span>
        {ev.venue && (
          <span className="truncate text-muted">
            · {ev.venue}
            {ev.city ? `，${ev.city}` : ''}
          </span>
        )}
      </div>

      {ev.status === 'completed' && ev.winner && (
        <div className="rounded-xl border border-gold/35 bg-gold/8 px-2.5 py-2 text-[12px] leading-relaxed">
          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
            <Trophy className="h-3.5 w-3.5 shrink-0 text-gold" />
            <PlayerInline p={ev.winner} onOpenPlayer={onOpenPlayer} />
            {ev.score && <span className="num font-extrabold text-ink">{ev.score}</span>}
            <PlayerInline p={ev.runnerUp} onOpenPlayer={onOpenPlayer} />
          </div>
          <div className="mt-0.5 text-[11px] text-muted">
            冠军 {refName(ev.winner)}
            {ev.prizeWinner ? ` · 奖金 ${fmtMoney(ev.prizeWinner)}` : ''}
            {ev.runnerUp ? ` · 亚军 ${refName(ev.runnerUp)}` : ''}
          </div>
        </div>
      )}

      {isMasters && (
        <div className="text-[11.5px] leading-relaxed text-ink2">
          {ev.prizePool ? <span className="font-bold text-ink">{fmtMoney(ev.prizePool)}</span> : null}
          {ev.prizePool ? <span className="text-muted"> 总奖金 · </span> : null}
          {ev.prizeWinner ? <span className="font-bold text-ink">{fmtMoney(ev.prizeWinner)}</span> : null}
          {ev.prizeWinner ? <span className="text-muted"> 冠军 · 16 强单败淘汰</span> : null}
          {ev.formatZh && <div className="text-muted">{ev.formatZh}</div>}
        </div>
      )}

      {isWorld && ev.defendingChampion && (
        <div className="text-[11.5px] leading-relaxed text-ink2">
          卫冕冠军：
          <span className="font-bold text-ink">{ev.defendingChampion.nameZh || ev.defendingChampion.nameEn}</span>
          <span className="text-muted">（{ev.defendingChampion.year} · 克鲁斯堡）</span>
        </div>
      )}

      {ev.noteZh && <div className="text-[11px] leading-snug text-muted">{ev.noteZh}</div>}
      <div className="mt-auto flex items-center justify-between gap-2 pt-0.5">
        <span className="text-[10.5px] text-muted">不计世界排名积分</span>
        <SourceLink href={ev.sourceUrl} />
      </div>
    </div>
  )
}

const BRACKET_CARD_W = 204
const BRACKET_LINE_STYLE = { backgroundColor: 'var(--c-line2)' }

function BracketMatchCard({ m, round, onOpenPlayer }: { m: BracketMatch; round: BracketRound; onOpenPlayer?: (id: number) => void }) {
  const tbd = !!m.tbd || (!m.player1 && !m.player2)
  const p1Win = !tbd && m.status === 'completed' && m.winnerId != null && m.player1?.id === m.winnerId
  const p2Win = !tbd && m.status === 'completed' && m.winnerId != null && m.player2?.id === m.winnerId
  const hasScore = !tbd && m.score1 != null && m.score2 != null
  const live = !tbd && (m.status === 'live' || !!m.inProgress)
  const timeText = m.scheduledBeijing ? `北京时间 ${fmtBeijingShort(m.scheduledBeijing)}` : '时间待定'
  const formatLabel = round.bestOf ? `${round.bestOf} 局 ${Math.ceil(round.bestOf / 2)} 胜` : ''
  return (
    <div
      className={cx(
        'shrink-0 rounded-xl border bg-panel px-2.5 py-2',
        live ? 'border-brand/60 shadow-[0_0_0_1px_color-mix(in_srgb,var(--c-brand)_25%,transparent)]' : tbd ? 'border-line/90' : 'border-line',
      )}
      style={{ width: BRACKET_CARD_W }}
      data-testid={m.slot ? `bracket-match-${m.slot}` : undefined}
      data-slot={m.slot || undefined}
      data-tbd={tbd ? 'true' : 'false'}
      data-match-status={m.status}
    >
      <div className="mb-1 flex items-center justify-between gap-2 text-[10.5px] font-bold leading-none text-ink2">
        <span className="num truncate">{m.slot || m.roundZh}</span>
        {live ? (
          <span className="anim-pulse shrink-0 text-brandtext">进行中</span>
        ) : m.status === 'completed' && !tbd ? (
          <span className="shrink-0 text-accent">已完赛</span>
        ) : tbd ? (
          <span className="shrink-0 text-gold">待定</span>
        ) : (
          <span className="shrink-0 text-muted">未开赛</span>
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
                  {p.seed != null && <span className="num w-5 shrink-0 text-right text-[10.5px] font-semibold text-muted">#{p.seed}</span>}
                  <Flag code={p.flag || ''} size="sm" />
                  {p.id != null && onOpenPlayer ? (
                    <button
                      type="button"
                      onClick={() => {
                        if (p.id != null) onOpenPlayer(p.id)
                      }}
                      className={cx(
                        'truncate text-left text-[12.5px] underline decoration-line2 decoration-dotted underline-offset-2 hover:text-brandtext',
                        win ? 'font-extrabold text-accent' : 'font-bold text-ink',
                      )}
                      title={`查看 ${refName(p)} 排名详情`}
                    >
                      {refName(p)}
                    </button>
                  ) : (
                    <span className={cx('truncate text-[12.5px]', win ? 'font-extrabold text-accent' : 'font-bold text-ink')}>{refName(p)}</span>
                  )}
                </>
              ) : (
                <>
                  <span
                    className="inline-block h-3 w-3.5 shrink-0 rounded-[2px] border border-dashed border-line2 bg-panel2/50"
                    aria-hidden="true"
                    data-testid="tbd-marker"
                  />
                  <span className="truncate text-[12px] font-medium italic text-ink2" title={label || '待定'}>
                    {label || '待定'}
                  </span>
                </>
              )}
              {win && <Trophy className="h-3 w-3 shrink-0 text-gold" aria-label="胜者" />}
            </span>
            {hasScore && (
              <span className={cx('num shrink-0 text-[13px]', win ? 'font-extrabold text-accent' : 'font-bold text-ink2')}>{score}</span>
            )}
          </div>
        )
      })}
      <div className="mt-1.5 space-y-1 border-t border-line/80 pt-1.5 leading-none">
        <div className="num whitespace-nowrap text-[11.5px] font-semibold text-ink2">{timeText}</div>
        <div className="flex items-center justify-between gap-2 text-[10.5px] font-bold text-ink2">
          <span className="truncate">{round.nameZh || m.roundZh}</span>
          <span className="num whitespace-nowrap text-ink2">{formatLabel}</span>
        </div>
      </div>
    </div>
  )
}

/** One binary bracket junction: two feeders on the left, one receiver centered on the right,
 *  joined by subtle thin lines (stub → vertical → stub → receiver). */
function BracketPair({ top, bottom, node }: { top: ReactNode; bottom: ReactNode; node: ReactNode }) {
  return (
    <div className="flex items-stretch" data-bracket-pair="">
      <div className="flex flex-col">
        <div className="relative flex items-center py-1 pr-3">
          {top}
          <span className="pointer-events-none absolute right-0 top-1/2 h-px w-3" style={BRACKET_LINE_STYLE} aria-hidden="true" />
          <span className="pointer-events-none absolute bottom-0 right-0 top-1/2 w-px" style={BRACKET_LINE_STYLE} aria-hidden="true" />
        </div>
        <div className="relative flex items-center py-1 pr-3">
          {bottom}
          <span className="pointer-events-none absolute right-0 top-1/2 h-px w-3" style={BRACKET_LINE_STYLE} aria-hidden="true" />
          <span className="pointer-events-none absolute right-0 top-0 h-1/2 w-px" style={BRACKET_LINE_STYLE} aria-hidden="true" />
        </div>
      </div>
      <div className="relative w-4 shrink-0 self-stretch" aria-hidden="true" data-testid="bracket-join">
        <span className="pointer-events-none absolute left-0 right-0 top-1/2 h-px" style={BRACKET_LINE_STYLE} />
      </div>
      <div className="flex items-center">{node}</div>
    </div>
  )
}

function HalfBlock({ half, children }: { half: 'upper' | 'lower'; children: ReactNode }) {
  return (
    <div
      data-testid={`bracket-half-${half}`}
      data-half={half}
      className="flex flex-col"
    >
      <div className="mb-1.5 flex items-center gap-2 pl-0.5 pr-7">
        <span className="pill shrink-0 border border-line bg-panel2 text-[10px] font-bold text-ink2">
          {half === 'upper' ? '上半区' : '下半区'}
        </span>
        <span className="h-px flex-1" style={BRACKET_LINE_STYLE} aria-hidden="true" />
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
  // fallback for non-binary / partial draws: independent columns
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

function LightBadge({ label, years, tone }: { label: string; years: number[]; tone: 'uk' | 'masters' | 'world' }) {
  const lit = years.length > 0
  const toneCls =
    tone === 'uk'
      ? 'border-info/45 bg-info/12 text-info'
      : tone === 'masters'
        ? 'border-gold/50 bg-gold/12 text-gold'
        : 'border-brand/50 bg-brand/12 text-brandtext'
  return (
    <span
      className={cx(
        'inline-flex min-w-0 flex-1 flex-col items-center rounded-lg border px-1.5 py-1 leading-tight',
        lit ? toneCls : 'border-dashed border-line bg-panel2/40 text-muted/70',
      )}
      title={`${label}：${lit ? `${years.length} 次（${years.join('、')}）` : '尚未夺冠'}`}
      data-lit={lit}
    >
      <span className="text-[10px] font-semibold">{label}</span>
      <span className={cx('num text-[12.5px] font-extrabold', lit ? '' : 'opacity-50')}>{lit ? years.length : '—'}</span>
      <span className="num max-w-full truncate text-[9px] font-medium opacity-80">
        {lit ? years.slice(-2).join('·') : '未夺冠'}
      </span>
    </span>
  )
}

function GrandSlamCard({ p, onOpenPlayer }: { p: TripleCrownPlayer; onOpenPlayer?: (id: number) => void }) {
  const away = p.status === 'one_away'
  const gs = p.status === 'grand_slam'
  const missingLabel = p.missing.map((k) => (k === 'uk' ? '英锦赛' : k === 'masters' ? '大师赛' : '世锦赛')).join('、')
  const Wrapper = p.inCurrentRankings && onOpenPlayer ? 'button' : 'div'
  const wrapperProps =
    Wrapper === 'button'
      ? { type: 'button' as const, onClick: () => onOpenPlayer?.(p.pid), title: `查看 ${p.nameZh || p.nameEn} 排名详情` }
      : {}
  return (
    <Wrapper
      {...wrapperProps}
      className={cx(
        'block w-full rounded-xl border px-2.5 py-2 text-left transition',
        gs
          ? 'border-gold/55 bg-gradient-to-br from-gold/12 via-panel to-panel'
          : away
            ? 'border-brand/50 bg-gradient-to-br from-brand/10 via-panel to-panel'
            : 'border-line bg-panel',
        p.inCurrentRankings && onOpenPlayer ? 'hover:border-brand/60' : '',
      )}
      data-testid={`gs-player-${p.pid}`}
      data-status={p.status}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="flex min-w-0 items-center gap-1.5">
          {p.flag && <Flag code={p.flag} />}
          <span className="min-w-0">
            <span className="flex items-center gap-1.5">
              <span className="truncate text-[13.5px] font-extrabold text-ink">{p.nameZh || p.nameEn}</span>
              {gs && (
                <span className="pill inline-flex shrink-0 items-center gap-0.5 border border-gold/55 bg-gold/15 text-[9.5px] font-bold text-gold">
                  <Sparkles className="h-2.5 w-2.5" />满贯
                </span>
              )}
              {away && (
                <span className="pill shrink-0 border border-brand/55 bg-brand/15 text-[9.5px] font-extrabold text-brandtext">
                  差 1 冠听牌
                </span>
              )}
            </span>
            <span className="block truncate text-[10.5px] text-muted">
              {p.nameEn}
              {p.fieldOrder ? ` · 2027 大师赛 #${p.fieldOrder} 种子序` : ''}
            </span>
          </span>
        </span>
        <span className="shrink-0 text-right">
          <span className="num block text-[17px] font-extrabold leading-none text-ink" title={`三大赛总冠数 ${p.total}（英锦 ${p.counts.uk} / 大师 ${p.counts.masters} / 世锦 ${p.counts.world}）`}>
            {p.total}
          </span>
          <span className="text-[9.5px] text-muted">三大赛冠军</span>
        </span>
      </div>
      <div className="mt-1.5 flex items-stretch gap-1.5">
        <LightBadge label="英锦" years={p.uk} tone="uk" />
        <LightBadge label="大师" years={p.masters} tone="masters" />
        <LightBadge label="世锦" years={p.world} tone="world" />
      </div>
      {p.missing.length > 0 && (
        <div className={cx('mt-1.5 text-[11px] font-semibold', away ? 'text-brandtext' : 'text-muted')}>
          {away ? `听牌：只差${missingLabel}即可达成大满贯` : `还差 ${p.missing.length} 项：缺${missingLabel}`}
        </div>
      )}
      {gs && <div className="mt-1.5 text-[11px] font-semibold text-gold">大满贯达成 · 英锦 / 大师 / 世锦均曾夺冠</div>}
    </Wrapper>
  )
}

function HonourCard({ h, onOpenPlayer }: { h: InvitationalHonour; onOpenPlayer?: (id: number) => void }) {
  return (
    <div className="card px-3.5 py-3" data-testid={`honour-${h.slug ?? h.id}`}>
      <div className="flex flex-wrap items-center gap-1.5">
        <Award className="h-4 w-4 shrink-0 text-gold" />
        <span className="font-display text-[15px] font-extrabold leading-none text-ink">{h.nameZh}</span>
        <span className="truncate text-[10.5px] text-muted">{h.nameEn}</span>
        <span className="ml-auto">{statusPill(h.status)}</span>
      </div>
      <div className="mt-1 text-[11.5px] text-ink2">
        {h.datesLabel || (h.start && h.end ? `${fmtMonthDayZh(h.start)}–${fmtMonthDayZh(h.end)}` : '')}
        {h.venue ? ` · ${h.venue}` : ''}
        {h.city ? `，${h.city}` : ''}
        {h.countryZh ? `（${h.countryZh}）` : ''}
      </div>
      {h.parsed && h.winner ? (
        <div className="mt-1.5 rounded-lg border border-gold/30 bg-gold/8 px-2.5 py-1.5 text-[12px]">
          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
            <Trophy className="h-3.5 w-3.5 shrink-0 text-gold" />
            <PlayerInline p={h.winner} onOpenPlayer={onOpenPlayer} />
            {h.score && <span className="num font-extrabold text-ink">{h.score}</span>}
            <PlayerInline p={h.runnerUp} onOpenPlayer={onOpenPlayer} />
          </div>
          <div className="mt-0.5 text-[11px] text-muted">
            冠军 {refName(h.winner)}
            {h.prizeWinner ? ` · ${fmtMoney(h.prizeWinner)}` : ''}
            {h.runnerUp ? ` · 亚军 ${refName(h.runnerUp)}` : ''}
          </div>
        </div>
      ) : (
        <div className="mt-1.5 rounded-lg border border-dashed border-line px-2.5 py-1.5 text-[11.5px] text-muted">
          {h.status === 'completed' ? '赛果页面暂无可解析数据，请看赛事页。' : '尚未完赛 / 签表待公布。'}
        </div>
      )}
      <div className="mt-1.5 flex justify-end">
        <SourceLink href={h.sourceUrl} />
      </div>
    </div>
  )
}

function ClStageCard({ st }: { st: ChampionshipLeagueStage }) {
  return (
    <div className="rounded-xl border border-line bg-panel px-2.5 py-2" data-testid={`cl-stage-${st.id}`}>
      <div className="flex items-center justify-between gap-1.5">
        <span className="truncate text-[12.5px] font-extrabold text-ink">{st.stageZh || st.nameZh}</span>
        {statusPill(st.status)}
      </div>
      <div className="num mt-0.5 text-[11px] text-muted">{st.datesLabel || (st.start ? `${fmtMonthDayZh(st.start)} 起` : '日期待定')}</div>
      {st.parsed && st.winner ? (
        <div className="mt-1 truncate text-[11.5px] font-semibold text-ink">
          冠军 {refName(st.winner)}
          {st.score && <span className="num"> {st.score}</span>}
          {st.runnerUp && <span className="font-normal text-muted"> vs {refName(st.runnerUp)}</span>}
        </div>
      ) : (
        <div className="mt-1 text-[11px] text-muted">
          {st.status === 'in_progress' ? '进行中 · 赛果待页面更新' : '签表/赛果尚未公布'}
        </div>
      )}
      <div className="mt-1 flex items-center justify-between gap-1">
        <span className="truncate text-[10px] text-muted">{st.venue || ''}</span>
        <SourceLink href={st.sourceUrl} label="赛事页" />
      </div>
    </div>
  )
}

export function InvitationalsView({ data, onOpenPlayer }: { data: InvitationalsDoc; onOpenPlayer?: (id: number) => void }) {
  const tc = data.tripleCrown
  const inv = data.invitationals
  const masters = tc.events.find((e) => e.key === 'masters')
  const rounds = masters?.rounds ?? []
  const cl = inv.championshipLeague
  const lightsByStatus = {
    grand: tc.players.filter((p) => p.status === 'grand_slam'),
    oneAway: tc.players.filter((p) => p.status === 'one_away'),
  }
  const updated = data.builtAtUtc ? new Date(data.builtAtUtc) : null
  const updatedLabel =
    updated && !Number.isNaN(updated.getTime())
      ? updated.toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).replace(/\//g, '-')
      : '—'

  return (
    <div className="space-y-3.5">
      {/* disclaimer: strictly isolated from ranking points */}
      <div className="card flex flex-wrap items-center gap-x-2.5 gap-y-1.5 px-3.5 py-2.5" data-testid="inv-disclaimer">
        <div className="flex w-full items-center gap-2 md:contents">
          <span className="pill order-1 shrink-0 border border-gold/45 bg-gold/10 font-bold text-gold">不计入世界排名积分 · 不参与扣分</span>
          <span className="num order-3 ml-auto shrink-0 text-[11px] text-muted">
            {tc.seasonLabel || data.season.label} 赛季 · 更新 {updatedLabel}
          </span>
        </div>
        <span className="order-2 w-full text-[12px] leading-snug text-ink2 md:w-auto md:min-w-0 md:flex-1">{data.disclaimerZh}</span>
      </div>
      {data.errorZh && (
        <div className="card border-danger/50 bg-danger/10 px-3.5 py-2.5 text-[12px] leading-relaxed text-ink2" data-testid="inv-error">
          {data.errorZh}
        </div>
      )}

      {/* ---------------- 1. Triple Crown progress ---------------- */}
      <section className="space-y-2">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-1">
          <Trophy className="h-4 w-4 text-gold" />
          <h2 className="font-display text-[20px] font-extrabold uppercase leading-none tracking-wide text-ink">
            {tc.seasonLabel || data.season.label} 三大赛进度
          </h2>
          <span className="text-[12px] text-muted">英锦赛 · 大师赛 · 世锦赛 — 仅荣誉与赛程，无排名积分</span>
        </div>
        <div className="grid gap-2 md:grid-cols-3" data-testid="triple-crown-cards">
          {tc.events.map((ev) => (
            <TripleCard key={ev.key} ev={ev} onOpenPlayer={onOpenPlayer} />
          ))}
        </div>
      </section>

      {/* ---------------- 2. Masters 2027 bracket ---------------- */}
      <section className="card overflow-hidden" data-testid="masters-bracket-section">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 border-b border-line px-3.5 py-3">
          <span className="font-display text-[20px] font-extrabold uppercase leading-none tracking-wide text-ink">2027 大师赛签表</span>
          {masters && statusPill(masters.status)}
          {masters?.status === 'upcoming' && (
            <span className="text-[12px] text-muted">{masters.datesLabel} · {masters.venue}{masters.city ? `，${masters.city}` : ''}</span>
          )}
          <span className="ml-auto flex flex-wrap items-center gap-1.5 text-[11px] text-muted">
            {masters?.prizePool ? <span className="pill border border-line bg-panel2">总奖金 {fmtMoney(masters.prizePool)}</span> : null}
            {masters?.prizeWinner ? <span className="pill border border-gold/40 bg-gold/10 text-gold">冠军 {fmtMoney(masters.prizeWinner)}</span> : null}
            {masters?.fieldIds?.length ? <span className="pill border border-line bg-panel2">16 强</span> : null}
          </span>
        </div>
        <div className="px-3 pb-3 pt-2.5">
          {masters?.formatZh && <div className="mb-2 text-[11.5px] text-muted">{masters.formatZh} · 签表横向滑动查看各轮</div>}
          {rounds.length === 0 ? (
            <div className="rounded-xl border border-dashed border-line px-3.5 py-6 text-center text-[12.5px] text-muted">
              大师赛签表暂未解析到数据。
              <div className="mt-1.5"><SourceLink href={masters?.sourceUrl || inv.masters?.sourceUrl} /></div>
            </div>
          ) : (
            <div className="scroll-thin -mx-3 overflow-x-auto px-3 pb-2" data-testid="masters-bracket">
              <div className="min-w-max pb-1">
                <div className="mb-2 flex items-center" data-testid="bracket-round-head">
                  {rounds.map((round, i) => (
                    <Fragment key={round.name}>
                      {i > 0 && <span className="w-7 shrink-0" aria-hidden="true" />}
                      <div
                        className="flex shrink-0 items-center justify-between gap-2 rounded-lg bg-panel2 px-2.5 py-1.5"
                        style={{ width: BRACKET_CARD_W }}
                      >
                        <span className="font-display text-[12.5px] font-extrabold text-ink">{round.nameZh || round.name}</span>
                        <span className="num whitespace-nowrap text-[10.5px] font-semibold text-ink2">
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
          <div className="mt-2 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-[11px] text-muted">
            <span>
              签表与场次时间来自 snooker.org 赛事页（页面生成 {masters?.pageGeneratedAt || '—'}），时间已换算为北京时间；
              未开赛轮次只在上一轮完赛后才显示具体选手与国旗，其余显示「胜者」待定标签；QF 槽位时间与对应 R1 场次按源站签表顺序绑定；外卡/退赛以官网为准。
            </span>
            <SourceLink href={masters?.sourceUrl || inv.masters?.sourceUrl} />
          </div>
        </div>
      </section>

      {/* ---------------- 3. Grand Slam lights ---------------- */}
      <section className="card overflow-hidden" data-testid="grand-slam-section">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 border-b border-line px-3.5 py-3">
          <Sparkles className="h-4 w-4 text-gold" />
          <span className="font-display text-[20px] font-extrabold uppercase leading-none tracking-wide text-ink">大满贯亮灯表</span>
          <span className="text-[11.5px] text-muted">
            2027 大师赛 16 强 · 英锦 / 大师 / 世锦 三盏灯
          </span>
          <span className="ml-auto flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="pill border border-gold/50 bg-gold/10 font-bold text-gold">满贯 {lightsByStatus.grand.length} 人</span>
            <span className="pill border border-brand/50 bg-brand/12 font-bold text-brandtext">差 1 冠听牌 {lightsByStatus.oneAway.length} 人</span>
          </span>
        </div>
        <div className="space-y-2 px-3 pb-3 pt-2.5">
          {tc.noteZh && <p className="text-[11.5px] leading-relaxed text-ink2">{tc.noteZh}</p>}
          {tc.grandSlamNoteZh && <p className="text-[11px] leading-relaxed text-muted">{tc.grandSlamNoteZh}</p>}
          {tc.players.length === 0 ? (
            <div className="rounded-xl border border-dashed border-line px-3.5 py-5 text-center text-[12px] text-muted">大满贯亮灯表暂未解析到数据。</div>
          ) : (
            <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3" data-testid="grand-slam-grid">
              {tc.players.map((p) => (
                <GrandSlamCard key={p.pid} p={p} onOpenPlayer={onOpenPlayer} />
              ))}
            </div>
          )}

          {/* historical grand slam winners */}
          {tc.grandSlam.length > 0 && (
            <div className="rounded-xl border border-line bg-panel2/40 px-3 py-2.5" data-testid="grand-slam-history">
              <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
                <span className="font-display text-[13px] font-extrabold uppercase tracking-wide text-ink2">历史大满贯得主</span>
                <span className="text-[11px] text-muted">英锦赛 + 大师赛 + 世锦赛 均至少 1 冠（现代克鲁斯堡时代）</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {tc.grandSlam.map((g, i) => (
                  <span
                    key={g.nameEn}
                    className={cx(
                      'inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[11.5px]',
                      i === 0 ? 'border-gold/50 bg-gold/10' : 'border-line bg-panel',
                    )}
                    title={`${g.nameZh}：英锦 ${g.uk} · 大师 ${g.masters} · 世锦 ${g.world}`}
                  >
                    <span className="font-bold text-ink">{g.nameZh}</span>
                    <span className="num font-extrabold text-gold">{g.total}</span>
                    <span className="num text-[10px] text-muted">{g.uk}/{g.masters}/{g.world}</span>
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      </section>

      {/* ---------------- 4. Championship League (invitational) ---------------- */}
      <section className="card overflow-hidden" data-testid="championship-league-section">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 border-b border-line px-3.5 py-3">
          <span className="pill border border-line bg-panel2 text-[10.5px] font-bold text-ink2">邀请赛</span>
          <span className="font-display text-[20px] font-extrabold uppercase leading-none tracking-wide text-ink">{cl.nameZh}</span>
          <span className="text-[12px] text-muted">{cl.datesLabel || (cl.start && cl.end ? `${cl.start} ~ ${cl.end}` : '')}</span>
          <span className="pill ml-auto border border-gold/40 bg-gold/10 text-[10px] font-bold text-gold">不计积分</span>
        </div>
        <div className="space-y-2 px-3 pb-3 pt-2.5">
          {cl.noteZh && <p className="text-[11.5px] leading-relaxed text-muted">{cl.noteZh}</p>}
          {cl.stages.length === 0 ? (
            <div className="rounded-xl border border-dashed border-line px-3.5 py-4 text-center text-[12px] text-muted">冠军联赛赛程暂未解析到数据。</div>
          ) : (
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4" data-testid="cl-stages">
              {cl.stages.map((st) => (
                <ClStageCard key={st.id} st={st} />
              ))}
            </div>
          )}
        </div>
      </section>

      {/* ---------------- 5. Completed invitational honours ---------------- */}
      <section className="space-y-2">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-1">
          <Award className="h-4 w-4 text-gold" />
          <h2 className="font-display text-[20px] font-extrabold uppercase leading-none tracking-wide text-ink">本赛季邀请赛荣誉</h2>
          <span className="text-[12px] text-muted">上海大师赛 · 冠中冠等 — 仅荣誉展示，不参与扣分</span>
        </div>
        {inv.honours.length === 0 ? (
          <div className="card px-3.5 py-5 text-center text-[12px] text-muted">暂无已完赛邀请赛记录。</div>
        ) : (
          <div className="grid gap-2 md:grid-cols-2" data-testid="inv-honours">
            {inv.honours.map((h) => (
              <HonourCard key={h.id} h={h} onOpenPlayer={onOpenPlayer} />
            ))}
          </div>
        )}
      </section>

      <p className="px-1 text-[11px] leading-relaxed text-muted">
        本专区与排名积分、扣分矩阵完全隔离：邀请赛 / 大师赛 / 冠军联赛均不计世界排名积分，也不会出现在待扣矩阵或 What-If 中。
        数据来源：{data.attribution || 'snooker.org'}（赛事页 / 历史决赛页）；大满贯奖杯数与 2027 大师赛奖金以公开权威页面核对整理，若解析失败仅影响本专区并自动降级为文字提示，不影响排名刷新与部署。
      </p>
    </div>
  )
}
