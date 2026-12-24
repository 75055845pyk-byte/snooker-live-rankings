import { useMemo, useRef } from 'react'
import { ArrowRight, FlaskConical, Lock, Star, X } from 'lucide-react'
import type { HistoryDoc, InvitationalsDoc, MetaDoc, OneYearDoc, Player, RankingsDoc, RankMode } from '../types'
import { cx, fmtBeijing, fmtCompact, fmtMoney, fmtMonthDay, fmtSignedMoney, playerName } from '../lib/format'
import { nodeProjection } from '../lib/simulate'
import { useModalA11y } from '../lib/useModalA11y'
import { Flag, Pill, RankDelta, SourceCredit, TelemetryBar } from './ui'

function Stat({ label, value, sub, tone }: { label: string; value: string; sub?: React.ReactNode; tone?: 'gold' | 'accent' }) {
  return (
    <div className="px-3 py-2.5">
      <div className="text-[10.5px] font-semibold tracking-wide text-muted">{label}</div>
      <div className={cx('num mt-0.5 text-[16px] font-bold leading-tight', tone === 'gold' ? 'text-gold' : tone === 'accent' ? 'text-accent' : 'text-ink')}>{value}</div>
      {sub && <div className="mt-0.5 text-[11px] leading-snug text-ink2">{sub}</div>}
    </div>
  )
}

function TimelineChart({ rankings, p }: { rankings: RankingsDoc; p: Player }) {
  const events = rankings.events
  const nodes = useMemo(() => {
    const vals: { label: string; total: number; title: string }[] = []
    for (let k = 0; k <= events.length; k++) {
      const proj = nodeProjection(rankings.players, events, k).get(p.id)
      const label = k === 0 ? '现在' : k === events.length ? '赛季末' : events[k - 1].shortZh
      const evK = k > 0 && k < events.length ? events[k - 1] : null
      const title = k === 0
        ? '当前预览总分'
        : k === events.length
          ? '赛季末底盘'
          : evK?.discontinued
            ? `${evK.nameZh} ~预估到期（停办 · 纯扣无补）`
            : evK?.renamed && evK?.status === 'unmatched'
              ? `${evK.nameZh} ~预估到期（更名续办${evK.successor?.nameZh ? `：${evK.successor.nameZh}` : ''}）`
              : evK?.estimated
                ? `${evK.nameZh} ~预估到期（待确认）`
                : `${events[k - 1].nameZh}结束后（保底口径）`
      vals.push({ label, total: proj?.total ?? p.liveTotal, title })
    }
    return vals
  }, [rankings.players, events, p])

  const W = 380
  const H = 128
  const padL = 10
  const padR = 10
  const padT = 16
  const padB = 26
  const maxV = Math.max(...nodes.map((n) => n.total), p.liveTotal)
  const minV = Math.min(...nodes.map((n) => n.total), p.floorTotal)
  const span = Math.max(1, maxV - minV)
  const x = (i: number) => padL + (i * (W - padL - padR)) / (nodes.length - 1)
  const y = (v: number) => padT + ((maxV - v) / span) * (H - padT - padB)
  const line = nodes.map((n, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(n.total).toFixed(1)}`).join(' ')
  const area = `${line} L${x(nodes.length - 1).toFixed(1)},${H - padB} L${x(0).toFixed(1)},${H - padB} Z`

  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label="扣分时间轴：预览总分到赛季末底盘的变化">
        <defs>
          <linearGradient id="tl-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--c-accent)" stopOpacity="0.22" />
            <stop offset="100%" stopColor="var(--c-accent)" stopOpacity="0.02" />
          </linearGradient>
        </defs>
        <line x1={padL} y1={H - padB} x2={W - padR} y2={H - padB} stroke="var(--c-line2)" strokeWidth="1" />
        <line x1={padL} y1={y(p.liveTotal)} x2={W - padR} y2={y(p.liveTotal)} stroke="var(--c-line2)" strokeWidth="0.8" strokeDasharray="3 4" opacity="0.7" />
        <path d={area} fill="url(#tl-fill)" />
        <path d={line} fill="none" stroke="var(--c-accent)" strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" />
        {nodes.map((n, i) => {
          const isStart = i === 0
          const isEnd = i === nodes.length - 1
          const dropped = i > 0 && nodes[i - 1].total > n.total
          return (
            <g key={i}>
              <circle cx={x(i)} cy={y(n.total)} r={isStart || isEnd ? 3.6 : 2.5} fill={isEnd ? 'var(--c-gold)' : isStart ? 'var(--c-ink)' : 'var(--c-panel)'} stroke={isEnd ? 'var(--c-gold)' : 'var(--c-accent)'} strokeWidth="1.4">
                <title>{`${n.title}：£${n.total.toLocaleString('en-US')}`}</title>
              </circle>
              {dropped && (
                <text x={x(i)} y={y(Math.max(n.total, nodes[i - 1].total)) - 5} textAnchor="middle" fontSize="7.5" fill="var(--c-danger)" fontWeight="700">
                  {fmtCompact(nodes[i - 1].total - n.total)}
                </text>
              )}
            </g>
          )
        })}
        {nodes.map((n, i) => (
          <text key={i} x={x(i)} y={H - 9} textAnchor="middle" fontSize="8.2" fill="var(--c-muted)" fontWeight={i === 0 || i === nodes.length - 1 ? 700 : 500}>
            {n.label.length > 4 ? n.label.slice(0, 4) : n.label}
          </text>
        ))}
      </svg>
      <div className="mt-1 flex items-center justify-between text-[10px] text-muted">
        <span>预览 {fmtMoney(p.liveTotal)}</span>
        <span>小字 = 该站待扣 · 保底口径</span>
        <span className="text-gold">底盘 {fmtMoney(p.floorTotal)}</span>
      </div>
    </div>
  )
}

export function PlayerDrawer({
  playerId,
  rankings,
  oneYear,
  meta,
  history,
  invitationals,
  watchlist,
  mode,
  onToggleWatch,
  onSimulate,
  onClose,
}: {
  playerId: number
  rankings: RankingsDoc
  oneYear: OneYearDoc
  meta: MetaDoc
  history: HistoryDoc
  invitationals: InvitationalsDoc
  watchlist: number[]
  mode: RankMode
  onToggleWatch: (id: number) => void
  onSimulate: (id: number) => void
  onClose: () => void
}) {
  const p = rankings.players.find((x) => x.id === playerId)
  const oy = oneYear.players.find((x) => x.id === playerId)
  const events = rankings.events
  const ce = rankings.currentEvent
  const watched = watchlist.includes(playerId)
  const prev2Label = `${rankings.season.code - 2}/${String(rankings.season.code - 1).slice(2)}`

  const dialogRef = useRef<HTMLElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  useModalA11y(dialogRef, onClose, closeRef)

  const snapDelta = useMemo(() => {
    if (!p || !history?.snapshots?.length) return null
    const snaps = history.snapshots
    const cur = snaps[snaps.length - 1]
    if (!cur || cur.generatedAtUtc !== rankings.snapshot.generatedAtUtc) return null
    const prev = snaps[snaps.length - 2]
    if (!prev) return null
    const a = prev.players.find((r) => r[0] === playerId)
    const b = cur.players.find((r) => r[0] === playerId)
    if (!a || !b) return null
    return { prevAt: prev.generatedAtUtc, prevRank: a[1], curRank: b[1], prevTotal: a[2], curTotal: b[2] }
  }, [history, rankings.snapshot.generatedAtUtc, playerId, p])

  const honour = useMemo(() => {
    if (!p) return null
    const tc = invitationals.tripleCrown
    const hit = tc.players.find((x) => x.pid === p.id || x.nameEn.toLowerCase() === p.nameEn.toLowerCase())
    if (hit) return { player: hit, history: tc.grandSlam.find((g) => g.nameEn.toLowerCase() === p.nameEn.toLowerCase()) || null }
    const hist = tc.grandSlam.find((g) => g.nameEn.toLowerCase() === p.nameEn.toLowerCase())
    if (hist) return { player: null, history: hist }
    return null
  }, [p, invitationals])

  if (!p) return null

  const oneYearEvents = oneYear.events
  const oneYearTotal = p.oneYearTotal ?? 0
  const officialTotal = p.officialTotal ?? p.liveTotal
  const diff = p.liveTotal - officialTotal

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center md:items-stretch md:justify-end" role="dialog" aria-modal="true" aria-label={`${playerName(p)} 详情`} data-testid="player-drawer">
      <div className="anim-fade absolute inset-0 bg-black/45 backdrop-blur-[2px]" onClick={onClose} />
      <aside ref={dialogRef} tabIndex={-1} className="anim-drawer relative flex max-h-[90vh] w-full flex-col overflow-hidden rounded-t-2xl border-t border-line bg-bgsoft shadow-2xl outline-none md:h-full md:max-h-none md:w-[480px] md:max-w-[92vw] md:rounded-none md:border-l md:border-t-0">
        {/* header */}
        <div className="flex items-start justify-between gap-2 border-b border-line bg-panel/80 px-4 py-3 backdrop-blur">
          <div className="flex min-w-0 items-start gap-2.5">
            <div className="mt-0.5"><Flag code={p.flag} size="lg" /></div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <h2 className="truncate text-[20px] font-bold leading-tight tracking-[-0.01em] text-ink">{playerName(p)}</h2>
                <span className="truncate text-[12px] text-muted">{p.nameEn}</span>
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
                <span className="pill border border-accent/30 bg-accent/10 text-accent">
                  #{mode === 'official' ? p.officialRank : p.provisionalRank}
                  <RankDelta delta={mode === 'official' ? (p.officialRankChange ?? 0) : p.rankChange} className="!text-[10px]" />
                </span>
                <span className="text-muted">{p.countryZh}</span>
                {p.seeding != null && <span className="text-muted">· 种子 #{p.seeding}</span>}
                {p.isCareerHigh && <Pill tone="green">★ 生涯新高</Pill>}
                {p.pointsReset && <Pill tone="neutral" title={`新赛季以新职业资格起步：${prev2Label} 积分不再计入滚动总分`}>积分重置</Pill>}
                {p.tourCardSafe && <Pill tone="green" title="凭两年职业卡安全保级">两年卡安全</Pill>}
              </div>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => onToggleWatch(p.id)}
              className={cx(
                'hit-expand inline-flex h-9 w-9 items-center justify-center rounded-none border transition',
                watched ? 'border-gold/50 bg-gold/10 text-gold' : 'border-line text-muted hover:text-ink',
              )}
              aria-pressed={watched}
              aria-label={watched ? '取消关注' : '加入关注'}
              title={watched ? '取消关注' : '加入关注'}
            >
              <Star className={cx('h-3.5 w-3.5', watched && 'fill-current')} />
            </button>
            <button
              ref={closeRef}
              type="button"
              onClick={onClose}
              className="hit-expand inline-flex h-9 w-9 items-center justify-center rounded-none text-muted hover:bg-panel2 hover:text-ink"
              aria-label="关闭详情"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* body */}
        <div className="scroll-thin flex-1 space-y-4 overflow-y-auto px-4 py-4">
          {/* 官方 → 预览 差额 */}
          <div className="rounded-none border border-line bg-panel px-3 py-2.5" data-testid="drawer-window-bridge">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="text-[11px] font-semibold text-muted">官方 → 预览</span>
              <span className="num text-[13px] font-semibold text-ink2">{fmtMoney(officialTotal)}</span>
              <ArrowRight className="h-3.5 w-3.5 text-muted" />
              <span className="num text-[14px] font-bold text-ink">{fmtMoney(p.liveTotal)}</span>
              <span className={cx('num text-[12px] font-bold', diff > 0 ? 'text-accent' : diff < 0 ? 'text-danger' : 'text-muted')}>
                {fmtSignedMoney(diff)}
              </span>
            </div>
            <div className="mt-1 text-[10.5px] leading-relaxed text-muted">
              {ce ? `${ce.nameZh}：扣 ${fmtMoney(p.activeDefending)} · 计 ${fmtMoney(p.activeLocked)}（正式榜尚未计入；预览榜已提前结算）` : '当前没有活跃站差异'}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-px overflow-hidden rounded-none border border-line bg-line">
            <div className="bg-panel">
              <Stat
                label="预览积分"
                value={fmtMoney(p.liveTotal)}
                sub={
                  <span>
                    净变动 <span className={cx('num font-semibold', p.liveChange > 0 ? 'text-accent' : p.liveChange < 0 ? 'text-danger' : 'text-muted')}>{fmtSignedMoney(p.liveChange)}</span>
                    <span className="text-muted"> · 官方 {fmtMoney(officialTotal)}</span>
                  </span>
                }
              />
            </div>
            <div className="bg-panel">
              <Stat
                label={`未来待扣（${events.length} 站）`}
                value={p.defendingTotal > 0 ? fmtMoney(p.defendingTotal) : '£0'}
                tone={p.defendingTotal > 0 ? 'gold' : undefined}
                sub={p.pointsReset ? '积分重置：无待扣' : p.defendingTotal > 0 ? `两年前（${prev2Label}）同站积分之和` : '无待扣分'}
              />
            </div>
            <div className="bg-panel">
              <Stat
                label="赛季末底盘"
                value={fmtMoney(p.floorTotal)}
                sub={<span>模拟位次 <span className="num font-bold text-ink">#{p.floorRank}</span> <RankDelta delta={p.floorRankDelta} /></span>}
              />
            </div>
            <div className="bg-panel">
              <Stat
                label="单赛季榜"
                value={p.oneYearRank != null ? `#${p.oneYearRank}` : '未上榜'}
                sub={p.oneYearRank != null ? <span className="num">{fmtMoney(p.oneYearTotal)}（前 32 进世界大奖赛）</span> : '本赛季暂无单赛季积分'}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onSimulate(p.id)}
              data-testid="drawer-simulate"
              className="inline-flex h-9 items-center gap-1.5 rounded-none border border-ink bg-ink px-3.5 text-[12.5px] font-bold text-panel transition hover:border-brand hover:bg-brand hover:text-white"
            >
              <FlaskConical className="h-3.5 w-3.5" />
              快速推演该球员
            </button>
            {snapDelta && (
              <span className="text-[10.5px] text-muted">
                较上期 {fmtBeijing(snapDelta.prevAt).slice(5, 16)}：#{snapDelta.prevRank} → #{snapDelta.curRank}
              </span>
            )}
          </div>

          {/* 三大赛荣誉徽章 */}
          <section className="rounded-none border border-line bg-panel px-3 py-2.5" data-testid="drawer-honours">
            <h3 className="mb-1.5 text-[12px] font-bold text-ink">三大赛荣誉</h3>
            {honour?.player ? (
              <>
                <div className="gs-dots">
                  {([
                    { key: 'uk' as const, label: '英锦', years: honour.player.uk },
                    { key: 'masters' as const, label: '大师', years: honour.player.masters },
                    { key: 'world' as const, label: '世锦', years: honour.player.world },
                  ]).map((b) => {
                    const lit = b.years.length > 0
                    return (
                      <span key={b.key} className="gs-dot-wrap" data-lit={lit} title={`${b.label}：${lit ? `${b.years.length} 次（${b.years.join('、')}）` : '尚未夺冠'}`}>
                        <i className="gs-dot" aria-hidden="true" />
                        <span>{b.label}</span>
                        <span className="gs-dot-year">{lit ? b.years.length : '—'}</span>
                      </span>
                    )
                  })}
                </div>
                <div className={cx('mt-1.5 text-[11px] font-medium', honour.player.status === 'grand_slam' ? 'text-gold' : honour.player.status === 'one_away' ? 'text-brandtext' : 'text-muted')}>
                  {honour.player.status === 'grand_slam'
                    ? '大满贯达成 · 英锦 / 大师 / 世锦均曾夺冠'
                    : honour.player.status === 'one_away'
                      ? `差 1 冠听牌：缺${{ uk: '英锦赛', masters: '大师赛', world: '世锦赛' }[honour.player.missing[0] as 'uk' | 'masters' | 'world'] || honour.player.missing[0]}`
                      : `三大赛共 ${honour.player.total} 冠`}
                </div>
              </>
            ) : honour?.history ? (
              <div className="text-[11.5px] text-ink2">
                历史大满贯得主 · 共 <span className="num font-bold text-gold">{honour.history.total}</span> 冠（英锦 {honour.history.uk} / 大师 {honour.history.masters} / 世锦 {honour.history.world}）
              </div>
            ) : (
              <div className="text-[11px] text-muted">未列入 2027 大师赛 16 强亮灯表；邀请赛 / 三大赛不计世界排名积分。</div>
            )}
          </section>

          <div className="rounded-none border border-line bg-panel px-3 py-2.5 text-[11.5px] leading-relaxed text-ink2">
            <div>
              <span className="num font-semibold text-ink">{fmtMoney(p.liveTotal)}</span> 预览 − <span className="num font-semibold text-danger">{fmtMoney(p.defendingTotal)}</span> 待扣 + <span className="num font-semibold text-gold">{fmtMoney(p.lockedGuaranteed)}</span> 锁定保底 = <span className="num font-bold text-brandtext">{fmtMoney(p.floorTotal)}</span> 底盘
            </div>
            <TelemetryBar floor={p.floorTotal} defending={p.defendingTotal} className="mt-2" />
          </div>

          {/* 当前站 */}
          {ce && (
            <section>
              <h3 className="mb-1.5 text-[12.5px] font-bold text-ink">{ce.inProgress ? '当前站 · 进行中' : '下一站'} · {ce.nameZh}</h3>
              <div className="overflow-hidden rounded-none border border-line bg-panel">
                <div className="flex items-center justify-between gap-2 border-b border-line px-3 py-2 text-[11.5px]">
                  <span className="text-ink2">{ce.inProgress ? '本站已计入' : '已计入预览的资格赛保底/已得'}（{ce.datesLabel}）</span>
                  <span className="num font-bold text-ink">{p.currentEvent.points != null && p.currentEvent.points > 0 ? `+${fmtMoney(p.currentEvent.points)}` : p.currentEvent.kind === 'zero' ? '£0' : '—'}</span>
                </div>
                {ce.deductedFrom && (
                  <div className="flex items-center justify-between gap-2 border-b border-line px-3 py-1.5 text-[11.5px]">
                    <span className="text-ink2">两年前同站已扣（{ce.deductedFrom.labelZh}）</span>
                    <span className="num font-semibold text-danger">−{fmtMoney(p.currentEvent.deductedPrev)}</span>
                  </div>
                )}
                <div className="flex items-center justify-between gap-2 px-3 py-1.5 text-[11.5px]">
                  <span className="font-semibold text-ink">本站净变动</span>
                  <span className={cx('num font-bold', p.currentEvent.netChange > 0 ? 'text-accent' : p.currentEvent.netChange < 0 ? 'text-danger' : 'text-muted')}>{fmtSignedMoney(p.currentEvent.netChange)}</span>
                </div>
              </div>
            </section>
          )}

          {/* 未来逐站待扣清单 */}
          <section>
            <h3 className="mb-1.5 flex items-baseline justify-between text-[12.5px] font-bold text-ink">
              <span>未来逐站待扣清单</span>
              <span className="text-[10px] font-normal text-muted">实时含待扣 · 底盘已剔除</span>
            </h3>
            <ul className="overflow-hidden rounded-none border border-line bg-panel">
              {events.map((ev, i) => {
                const d = p.defending[i]
                const locked = p.locked[i]
                const hasD = d && d.points > 0
                const isCarry = d?.kind === 'carryover'
                return (
                  <li key={ev.slug} className="border-b border-line px-3 py-2 last:border-b-0">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[12px] font-semibold text-ink">
                          {ev.nameZh}
                          <span className="num text-[10px] font-normal text-muted">
                            {ev.discontinued || ev.estimated ? `~${ev.cutoffDate?.slice(5) ?? fmtMonthDay(ev.end)} 到期` : `${fmtMonthDay(ev.start)}–${fmtMonthDay(ev.end)}`}
                          </span>
                          {ev.discontinued && <span className="pill cell-disc-badge border !text-[9px]" title={ev.noteZh ?? undefined}>停办</span>}
                          {!ev.discontinued && ev.renamed && <span className="pill border border-info/40 bg-info/10 !text-[9px] text-info" title={ev.noteZh ?? undefined}>{ev.badgeZh ?? '更名续办'}</span>}
                          {!ev.discontinued && !ev.renamed && ev.estimated && <span className="pill border border-gold/40 bg-gold/10 !text-[9px] text-gold" title={ev.noteZh ?? undefined}>待确认</span>}
                          {isCarry && <span className="text-[9.5px] font-semibold text-gold">† 遗留特例</span>}
                        </div>
                        <div className="text-[10px] leading-relaxed text-muted">
                          扣 {ev.deducts?.labelZh ?? '两年前同站'}
                          {hasD ? ' · 实时计入 / 底盘已剔除' : ''}
                          {d?.note && isCarry ? ` · ${d.note}` : ''}
                        </div>
                        {(ev.discontinued || ev.estimated) && ev.noteZh && (
                          <div className="mt-0.5 text-[10px] leading-relaxed text-muted">{ev.noteZh}</div>
                        )}
                      </div>
                      <div className="shrink-0 text-right">
                        {d?.kind === 'prize_only' ? (
                          <span className="cell-prize-only" title="种子/高排位首轮出局：只拿奖金不计积分，后续不扣">0*</span>
                        ) : d?.kind === 'reset' ? (
                          <span className="num text-[12px] font-semibold text-muted" title={d.oldPoints ? `${prev2Label} 本站 £${d.oldPoints.toLocaleString('en-US')} 已因积分重置不再计入` : '积分重置'}>–</span>
                        ) : hasD ? (
                          <span className="num text-[13px] font-bold text-warn">−{fmtMoney(d.points)}</span>
                        ) : d?.kind === 'zero' ? (
                          <span className="num text-[12px] text-muted">·</span>
                        ) : (
                          <span className="num text-[12px] text-muted/60">·</span>
                        )}
                      </div>
                    </div>
                    {locked && locked.points > 0 && (
                      <div className="mt-1 flex items-center justify-between gap-2 text-[10.5px] text-gold">
                        <span className="inline-flex items-center gap-1"><Lock className="h-3 w-3" />已提前锁定 {ev.nameZh} 保底（底盘已计入 · 实时未计入）</span>
                        <span className="num font-bold">{fmtMoney(locked.points)}</span>
                      </div>
                    )}
                  </li>
                )
              })}
            </ul>
            {p.pointsReset && (
              <p className="mt-1 text-[10.5px] leading-relaxed text-muted">
                该球员本赛季以新职业资格起步（积分重置）：{prev2Label} 的旧积分已不再计入滚动总分，因此以上各站均无待扣。
              </p>
            )}
          </section>

          {/* 扣分时间轴 */}
          <section className="rounded-none border border-line bg-panel px-3 py-3">
            <h3 className="mb-1 flex items-baseline justify-between text-[12.5px] font-bold text-ink">
              <span>扣分时间轴</span>
              <span className="text-[10px] font-normal text-muted">现在 → 赛季末（{events.length} 站）</span>
            </h3>
            <TimelineChart rankings={rankings} p={p} />
          </section>

          {/* 单赛季积分构成 */}
          {oy && (
            <section>
              <h3 className="mb-1.5 flex items-baseline justify-between text-[12.5px] font-bold text-ink">
                <span>单赛季积分构成（#{oy.rank}）</span>
                <span className="num text-[12px] text-accent">{fmtMoney(oy.total)}</span>
              </h3>
              <div className="rounded-none border border-line bg-panel px-3 py-2.5">
                {oy.points.filter((v) => v != null && v > 0).length === 0 ? (
                  <div className="text-[11.5px] text-muted">本赛季暂无单赛季积分。</div>
                ) : (
                  <ul className="space-y-1.5">
                    {oy.points.map((v, i) => {
                      if (v == null || v <= 0) return null
                      const ev = oneYearEvents[i]
                      const champ = oy.championCols.includes(i)
                      const still = oy.stillInCols.includes(i)
                      return (
                        <li key={i} className="flex items-center gap-2 text-[11px]">
                          <span className="w-[86px] shrink-0 truncate font-medium text-ink2" title={ev?.nameEn}>
                            {ev?.shortZh || ev?.nameEn}
                            {champ && <span className="ml-0.5 text-gold">★</span>}
                          </span>
                          <span className="relative h-1.5 min-w-0 flex-1 overflow-hidden rounded-none bg-panel2">
                            <span className={cx('absolute inset-y-0 left-0 rounded-none', champ ? 'bg-gold' : still ? 'bg-accent' : 'bg-info/70')} style={{ width: `${Math.max(2, (v / Math.max(1, oneYearTotal)) * 100)}%` }} />
                          </span>
                          <span className="num w-[64px] shrink-0 text-right font-semibold text-ink">{fmtMoney(v)}</span>
                        </li>
                      )
                    })}
                  </ul>
                )}
                <div className="mt-2 text-[10px] text-muted">★ 冠军 · 绿色条 = 进行中赛事（保底/已得）· 含提前锁定的资格赛保底</div>
              </div>
            </section>
          )}

          <p className="pb-1 text-[10px] leading-relaxed text-muted">
            对账：{meta.reconciliation.ok ? '✓ 全部球员 £0 误差通过' : '⚠ 存在差异，详见数据状态'} · 以 WST 官方公布为准 · <SourceCredit />
          </p>
        </div>
      </aside>
    </div>
  )
}
