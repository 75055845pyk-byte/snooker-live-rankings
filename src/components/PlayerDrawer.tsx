import { useEffect, useMemo } from 'react'
import { Lock, Star, X } from 'lucide-react'
import type { HistoryDoc, MetaDoc, OneYearDoc, Player, RankingsDoc, RankMode } from '../types'
import { cx, fmtBeijing, fmtCompact, fmtMoney, fmtMonthDay, fmtSignedMoney, playerName } from '../lib/format'
import { nodeProjection } from '../lib/simulate'
import { Flag, Pill, RankDelta } from './ui'

function Stat({ label, value, sub, tone }: { label: string; value: string; sub?: React.ReactNode; tone?: 'gold' | 'accent' }) {
  return (
    <div className="rounded-xl border border-line bg-panel2/50 px-3 py-2.5">
      <div className="text-[10.5px] font-semibold tracking-wide text-muted">{label}</div>
      <div className={cx('num mt-0.5 text-[16px] font-extrabold leading-tight', tone === 'gold' ? 'text-gold' : tone === 'accent' ? 'text-accent' : 'text-ink')}>{value}</div>
      {sub && <div className="mt-0.5 text-[11px] leading-snug text-ink2">{sub}</div>}
    </div>
  )
}

function TimelineChart({ rankings, p }: { rankings: RankingsDoc; p: Player }) {
  const events = rankings.events
  const nodes = useMemo(() => {
    const labels = ['现在', ...events.slice(0, -1).map((e) => e.shortZh), '赛季末']
    const vals: { label: string; total: number; title: string }[] = []
    for (let k = 0; k <= events.length; k++) {
      const proj = nodeProjection(rankings.players, events, k).get(p.id)
      const label = k === 0 ? labels[0] : k === events.length ? '赛季末' : events[k - 1].shortZh
      const evK = k > 0 && k < events.length ? events[k - 1] : null
      const title = k === 0
        ? '当前实时总分'
        : k === events.length
          ? '赛季末底盘（template 42）'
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
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label="扣分时间轴：实时总分到赛季末底盘的变化">
        <defs>
          <linearGradient id="tl-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--c-accent)" stopOpacity="0.28" />
            <stop offset="100%" stopColor="var(--c-accent)" stopOpacity="0.02" />
          </linearGradient>
        </defs>
        <line x1={padL} y1={H - padB} x2={W - padR} y2={H - padB} stroke="var(--c-line2)" strokeWidth="1" />
        <line x1={padL} y1={y(p.liveTotal)} x2={W - padR} y2={y(p.liveTotal)} stroke="var(--c-line2)" strokeWidth="0.8" strokeDasharray="3 4" opacity="0.7" />
        <path d={area} fill="url(#tl-fill)" />
        <path d={line} fill="none" stroke="var(--c-accent)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
        {nodes.map((n, i) => {
          const isStart = i === 0
          const isEnd = i === nodes.length - 1
          const dropped = i > 0 && nodes[i - 1].total > n.total
          return (
            <g key={i}>
              <circle cx={x(i)} cy={y(n.total)} r={isStart || isEnd ? 4 : 2.8} fill={isEnd ? 'var(--c-gold)' : isStart ? 'var(--c-ink)' : 'var(--c-panel)'} stroke={isEnd ? 'var(--c-gold)' : 'var(--c-accent)'} strokeWidth="1.6">
                <title>{`${n.title}：£${n.total.toLocaleString('en-US')}`}</title>
              </circle>
              {dropped && (
                <text x={x(i)} y={y(Math.max(n.total, nodes[i - 1].total)) - 6} textAnchor="middle" fontSize="7.5" fill="var(--c-danger)" fontWeight="700">
                  {fmtCompact(nodes[i - 1].total - n.total)}
                </text>
              )}
            </g>
          )
        })}
        {nodes.map((n, i) => (
          <text key={i} x={x(i)} y={H - 9} textAnchor="middle" fontSize="8.4" fill="var(--c-muted)" fontWeight={i === 0 || i === nodes.length - 1 ? 700 : 500}>
            {n.label.length > 4 ? n.label.slice(0, 4) : n.label}
          </text>
        ))}
      </svg>
      <div className="mt-1 flex items-center justify-between text-[10.5px] text-muted">
        <span>实时 {fmtMoney(p.liveTotal)}</span>
        <span>红色小字 = 该站待扣额 · 保底口径（仅结算已锁定保底，不含新增积分）</span>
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
  watchlist,
  mode,
  onToggleWatch,
  onClose,
}: {
  playerId: number
  rankings: RankingsDoc
  oneYear: OneYearDoc
  meta: MetaDoc
  history: HistoryDoc
  watchlist: number[]
  mode: RankMode
  onToggleWatch: (id: number) => void
  onClose: () => void
}) {
  const p = rankings.players.find((x) => x.id === playerId)
  const oy = oneYear.players.find((x) => x.id === playerId)
  const events = rankings.events
  const ce = rankings.currentEvent
  const watched = watchlist.includes(playerId)
  const prev2Label = `${rankings.season.code - 2}/${String(rankings.season.code - 1).slice(2)}`

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = prev
    }
  }, [onClose])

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

  if (!p) return null

  const oneYearEvents = oneYear.events
  const oneYearTotal = p.oneYearTotal ?? 0

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center md:items-stretch md:justify-end" role="dialog" aria-modal="true" aria-label={`${playerName(p)} 详情`}>
      <div className="anim-fade absolute inset-0 bg-black/55 backdrop-blur-[2px]" onClick={onClose} />
      <aside className="anim-drawer relative flex max-h-[90vh] w-full flex-col overflow-hidden rounded-t-2xl border-t border-line bg-bgsoft shadow-2xl md:h-full md:max-h-none md:w-[480px] md:max-w-[92vw] md:rounded-none md:border-l md:border-t-0">
        <div className="wst-strip shrink-0" />
        {/* header */}
        <div className="flex items-start justify-between gap-2 border-b border-line bg-panel/80 px-4 py-3.5 backdrop-blur">
          <div className="flex min-w-0 items-start gap-3">
            <div className="mt-0.5"><Flag code={p.flag} size="lg" /></div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <h2 className="truncate font-display text-[24px] font-extrabold uppercase leading-none tracking-wide text-ink">{playerName(p)}</h2>
                <span className="truncate text-[12.5px] text-muted">{p.nameEn}</span>
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
                <Pill tone="green">临时 #{p.provisionalRank} <RankDelta delta={p.rankChange} className="!text-[10px]" /></Pill>
                <Pill>官方 #{p.officialRank}</Pill>
                {p.seeding != null && <Pill>种子 #{p.seeding}</Pill>}
                <span className="text-muted">{p.countryZh}</span>
              </div>
              <div className="mt-1.5 flex flex-wrap gap-1">
                {p.isCareerHigh && <Pill tone="green">★ 潜在生涯最高</Pill>}
                {p.isNewcomer && <Pill tone="blue">新秀</Pill>}
                {p.pointsReset && <Pill tone="amber" title={`新赛季以新职业资格起步：${prev2Label} 积分不再计入滚动总分`}>积分重置</Pill>}
                {p.tourCardSafe && <Pill tone="green" title="凭两年职业卡安全保级">两年卡安全</Pill>}
                {p.isCareerHigh === false && ce?.inProgress && p.currentEvent.stillIn && <Pill tone="green" className="anim-pulse">{ce.roundZh === '决赛' ? '决赛进行中' : '本站仍在赛'}</Pill>}
              </div>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => onToggleWatch(p.id)}
              className={cx(
                'inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-[12px] font-bold transition',
                watched ? 'border-gold/50 bg-gold/12 text-gold' : 'border-line text-ink2 hover:border-line2 hover:text-ink',
              )}
              aria-pressed={watched}
            >
              <Star className={cx('h-3.5 w-3.5', watched && 'fill-current')} />
              {watched ? '已关注' : '加入关注'}
            </button>
            <button type="button" onClick={onClose} className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-line text-ink2 hover:text-ink" aria-label="关闭详情">
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* body */}
        <div className="scroll-thin flex-1 space-y-4 overflow-y-auto px-4 py-4">
          {mode === 'official' && (
            <div className="rounded-xl border border-info/35 bg-info/10 px-3 py-2 text-[11.5px] leading-relaxed text-ink2" data-testid="drawer-mode-note">
              <span className="font-bold text-ink">当前顶部口径：当前正式（template=31 · {rankings.officialNote || '官方世界排名'}）</span>
              <br />
              官方 #{p.officialRank} · {fmtMoney(p.officialTotal ?? p.liveTotal)}（较上期 {fmtSignedMoney(p.officialChange ?? 0)}）。下方积分构成仍按临时口径（template=35）拆解：
              正式 {fmtMoney(p.officialTotal ?? p.liveTotal)} − 下一站 {ce?.nameZh ?? ''} 待扣 {fmtMoney(p.activeDefending)} + 该站已计 {fmtMoney(p.activeLocked)} = 临时 {fmtMoney(p.liveTotal)}。
            </div>
          )}
          {/* key stats */}
          <div className="grid grid-cols-2 gap-2">
            <Stat
              label="实时积分（template=35）"
              value={fmtMoney(p.liveTotal)}
              sub={
                <span>
                  本站净变动 <span className={cx('num font-bold', p.liveChange > 0 ? 'text-accent' : p.liveChange < 0 ? 'text-danger' : 'text-muted')}>{fmtSignedMoney(p.liveChange)}</span>
                  {p.officialTotal != null && <span className="text-muted"> · 官方 {fmtMoney(p.officialTotal)}</span>}
                </span>
              }
            />
            <Stat
              label={`未来合计待扣（${events.length} 站）`}
              value={p.defendingTotal > 0 ? fmtMoney(p.defendingTotal) : '£0'}
              tone={p.defendingTotal > 0 ? 'gold' : undefined}
              sub={p.pointsReset ? '积分重置：旧积分不再计入，无待扣' : p.defendingTotal > 0 ? `两年前（${prev2Label}）同站积分之和` : '无待扣分'}
            />
            <Stat
              label="扣完后保底基准（= 赛季末底盘）"
              value={fmtMoney(p.floorTotal)}
              sub={
                <span>
                  模拟位次 <span className="num font-extrabold text-ink">#{p.floorRank}</span> <RankDelta delta={p.floorRankDelta} />
                  {p.lockedGuaranteed > 0 && <span className="text-gold"> · 含锁定 {fmtMoney(p.lockedGuaranteed)}</span>}
                </span>
              }
            />
            <Stat
              label="单赛季榜"
              value={p.oneYearRank != null ? `#${p.oneYearRank}` : '未上榜'}
              sub={p.oneYearRank != null ? <span className="num">{fmtMoney(p.oneYearTotal)}（前 32 进世界大奖赛）</span> : '本赛季暂无单赛季积分'}
            />
          </div>

          <div className="rounded-xl border border-line bg-panel px-3 py-2.5 text-[12px] text-ink2">
            <span className="num font-bold text-ink">{fmtMoney(p.liveTotal)}</span>
            <span className="text-muted"> 实时 − </span>
            <span className="num font-bold text-warn">{fmtMoney(p.defendingTotal)}</span>
            <span className="text-muted"> 待扣 + </span>
            <span className="num font-bold text-gold">{fmtMoney(p.lockedGuaranteed)}</span>
            <span className="text-muted"> 已锁定保底 = </span>
            <span className="num font-extrabold text-accent">{fmtMoney(p.floorTotal)}</span>
            <span className="text-muted"> 赛季末底盘（裸扣分基准 {fmtMoney(p.baseTotal)}）</span>
          </div>

          {snapDelta && (
            <div className="text-[11.5px] text-muted">
              较上期快照（{fmtBeijing(snapDelta.prevAt).slice(5, 16)}）：临时 #{snapDelta.prevRank} → #{snapDelta.curRank}
              {snapDelta.curRank !== snapDelta.prevRank && (
                <span className={cx('num ml-1 font-bold', snapDelta.curRank < snapDelta.prevRank ? 'text-accent' : 'text-danger')}>
                  {snapDelta.curRank < snapDelta.prevRank ? `▲${snapDelta.prevRank - snapDelta.curRank}` : `▼${snapDelta.curRank - snapDelta.prevRank}`}
                </span>
              )}
              <span className="num ml-2">总分 {fmtMoney(snapDelta.prevTotal)} → {fmtMoney(snapDelta.curTotal)}</span>
            </div>
          )}

          {/* active event (T35 column): in progress or the next stop already settled in live */}
          {ce && (
            <section>
              <h3 className="mb-1.5 text-[13px] font-extrabold text-ink">{ce.inProgress ? '当前站（进行中）' : '下一站（T35 活跃列）'} · {ce.nameZh}</h3>
              <div className="overflow-hidden rounded-xl border border-line">
                <div className="flex items-center justify-between gap-2 bg-panel2/60 px-3 py-2 text-[12px]">
                  <span className="text-ink2">{ce.inProgress ? '本站已计入' : '本站已计入（资格赛保底/已得）'}（{ce.datesLabel}）</span>
                  <span className="num font-extrabold text-ink">{p.currentEvent.points != null && p.currentEvent.points > 0 ? `+${fmtMoney(p.currentEvent.points)}` : p.currentEvent.kind === 'zero' ? '£0（参赛未得分）' : '—（未参赛/未得分）'}</span>
                </div>
                <div className="flex flex-wrap gap-1.5 px-3 py-2">
                  <Pill tone="green">✓ 已计入实时总分</Pill>
                  <Pill tone="green">✓ 已计入赛季末底盘</Pill>
                  {p.currentEvent.stillIn && <Pill tone="amber">{ce.inProgress ? '仍在赛（当前为保底金额）' : '仍在签表（保底已计入）'}</Pill>}
                </div>
                {ce.deductedFrom && (
                  <div className="flex items-center justify-between gap-2 border-t border-line bg-panel2/30 px-3 py-2 text-[12px]">
                    <span className="text-ink2">两年前同站已扣（{ce.deductedFrom.labelZh}）</span>
                    <span className="num font-bold text-danger">−{fmtMoney(p.currentEvent.deductedPrev)}</span>
                  </div>
                )}
                <div className="flex items-center justify-between gap-2 border-t border-line px-3 py-2 text-[12px]">
                  <span className="font-semibold text-ink">本站净变动</span>
                  <span className={cx('num font-extrabold', p.currentEvent.netChange > 0 ? 'text-accent' : p.currentEvent.netChange < 0 ? 'text-danger' : 'text-muted')}>{fmtSignedMoney(p.currentEvent.netChange)}</span>
                </div>
              </div>
            </section>
          )}

          {/* checklist: remaining events */}
          <section>
            <h3 className="mb-1.5 flex items-center justify-between text-[13px] font-extrabold text-ink">
              <span>未来逐站待扣清单</span>
              <span className="text-[11px] font-medium text-muted">是否计入实时总分 / 赛季末底盘</span>
            </h3>
            <ul className="space-y-1.5">
              {events.map((ev, i) => {
                const d = p.defending[i]
                const locked = p.locked[i]
                const hasD = d && d.points > 0
                const isCarry = d?.kind === 'carryover'
                return (
                  <li key={ev.slug} className={cx('rounded-xl border px-3 py-2', hasD ? 'border-warn/30 bg-warn/[0.035]' : 'border-line bg-panel2/30')}>
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-x-1.5 text-[12.5px] font-bold text-ink">
                          {ev.nameZh}
                          <span className="num text-[10.5px] font-medium text-muted">
                            {ev.discontinued || ev.estimated ? `~${ev.cutoffDate?.slice(5) ?? fmtMonthDay(ev.end)} 到期` : `${fmtMonthDay(ev.start)}–${fmtMonthDay(ev.end)}`}
                          </span>
                          {ev.discontinued && (
                            <span className="pill cell-disc-badge border text-[9px]" title={ev.noteZh ?? undefined}>停办 · 纯扣无补</span>
                          )}
                          {!ev.discontinued && ev.renamed && ev.status === 'unmatched' && (
                            <span className="pill border border-info/45 bg-info/10 text-[9px] text-info" title={ev.noteZh ?? undefined}>
                              {ev.badgeZh ?? '更名续办'}
                            </span>
                          )}
                          {!ev.discontinued && ev.renamed && ev.status === 'upcoming' && (
                            <span className="pill border border-info/45 bg-info/10 text-[9px] text-info" title={ev.noteZh ?? undefined}>
                              含{ev.renamedFrom?.shortZh || ev.renamedFrom?.nameZh || '历史'}更名续办
                            </span>
                          )}
                          {!ev.discontinued && !ev.renamed && ev.estimated && (
                            <span className="pill border border-gold/45 bg-gold/10 text-[9px] text-gold" title={ev.noteZh ?? undefined}>待确认到期</span>
                          )}
                          {isCarry && <Pill tone="gold">† 遗留特例</Pill>}
                        </div>
                        <div className="text-[10.5px] text-muted">
                          扣 {ev.deducts?.labelZh ?? '两年前同站赛事'}
                          {ev.originalDatesLabel && (ev.discontinued || ev.estimated)
                            ? `（原 ${ev.originalDatesLabel}，${ev.renamed ? '按更名后档期 ~预估，待下季赛历确认' : '两年前 + 2 年 ~预估'}）`
                            : ''}
                          {d?.note && isCarry ? ' · 见说明' : ''}
                        </div>
                      </div>
                      <div className="shrink-0 text-right">
                        {d?.kind === 'prize_only' ? (
                          <span className="cell-prize-only" title="种子/高排位首轮出局：只拿奖金不计积分，后续不扣">0*</span>
                        ) : d?.kind === 'reset' ? (
                          <span className="num text-[13px] font-bold text-muted" title={d.oldPoints ? `${prev2Label} 本站 £${d.oldPoints.toLocaleString('en-US')} 已因积分重置不再计入` : '积分重置'}>–</span>
                        ) : hasD ? (
                          <span className="num text-[14px] font-extrabold text-warn">−{fmtMoney(d.points)}</span>
                        ) : d?.kind === 'zero' ? (
                          <span className="num text-[12.5px] font-semibold text-muted">0</span>
                        ) : (
                          <span className="text-[12.5px] text-muted/70">—</span>
                        )}
                      </div>
                    </div>
                    {d?.note && isCarry && <p className="mt-1 text-[10.5px] leading-relaxed text-gold/90">{d.note}</p>}
                    <div className="mt-1.5 flex flex-wrap gap-1.5 text-[10px]">
                      {hasD ? (
                        <>
                          <span className="pill border border-accent/30 bg-accent/8 text-accent">
                            {ev.discontinued || ev.estimated ? '实时总分：✓ 仍计入（~预估到期扣出，只扣不补）' : '实时总分：✓ 仍计入（本站结束时扣出）'}
                          </span>
                          <span className="pill border border-line bg-panel2 text-muted">赛季末底盘：✗ 已剔除</span>
                        </>
                      ) : (
                        <span className="pill border border-line bg-panel2 text-muted">实时总分：— 无待扣 · 赛季末底盘：— 无待扣</span>
                      )}
                    </div>
                    {(ev.discontinued || ev.estimated) && ev.noteZh && (
                      <p className="mt-1 text-[10.5px] leading-relaxed text-muted">{ev.noteZh}</p>
                    )}
                    {locked && locked.points > 0 && (
                      <div className="mt-1.5 rounded-lg border border-gold/35 bg-gold/[0.06] px-2.5 py-1.5">
                        <div className="flex items-center justify-between gap-2 text-[11.5px]">
                          <span className="flex items-center gap-1 font-bold text-gold">
                            <Lock className="h-3 w-3" />
                            已提前锁定 {ev.nameZh} 保底
                          </span>
                          <span className="num font-extrabold text-gold">{fmtMoney(locked.points)}</span>
                        </div>
                        <div className="mt-1 flex flex-wrap gap-1.5 text-[10px]">
                          <span className="pill border border-line bg-panel2 text-muted">实时总分：✗ 尚未计入</span>
                          <span className="pill border border-accent/30 bg-accent/8 text-accent">赛季末底盘：✓ 已计入</span>
                          <span className="text-muted">{locked.status === 'still_in' ? '仍在签表内（保底）' : '资格赛已锁定'}</span>
                        </div>
                      </div>
                    )}
                  </li>
                )
              })}
            </ul>
            {p.pointsReset && (
              <p className="mt-1.5 text-[11px] leading-relaxed text-muted">
                该球员本赛季以新职业资格起步（积分重置）：{prev2Label} 的旧积分已不再计入滚动总分，因此以上各站均无待扣（标 – 的格子在两年前原有积分）。
              </p>
            )}
          </section>

          {/* timeline chart */}
          <section className="rounded-xl border border-line bg-panel px-3 py-3">
            <h3 className="mb-1 flex items-center justify-between text-[13px] font-extrabold text-ink">
              <span>扣分时间轴</span>
              <span className="text-[10.5px] font-medium text-muted">现在 → 赛季末（共 {events.length} 站）</span>
            </h3>
            <TimelineChart rankings={rankings} p={p} />
          </section>

          {/* one-year breakdown */}
          {oy && (
            <section>
              <h3 className="mb-1.5 flex items-center justify-between text-[13px] font-extrabold text-ink">
                <span>单赛季榜积分构成（#{oy.rank}）</span>
                <span className="num text-[12px] text-accent">{fmtMoney(oy.total)}</span>
              </h3>
              <div className="rounded-xl border border-line bg-panel px-3 py-2.5">
                {oy.points.filter((v) => v != null && v > 0).length === 0 ? (
                  <div className="text-[12px] text-muted">本赛季暂无单赛季积分。</div>
                ) : (
                  <ul className="space-y-1.5">
                    {oy.points.map((v, i) => {
                      if (v == null || v <= 0) return null
                      const ev = oneYearEvents[i]
                      const champ = oy.championCols.includes(i)
                      const still = oy.stillInCols.includes(i)
                      return (
                        <li key={i} className="flex items-center gap-2 text-[11.5px]">
                          <span className="w-[92px] shrink-0 truncate font-semibold text-ink2" title={ev?.nameEn}>
                            {ev?.shortZh || ev?.nameEn}
                            {champ && <span className="ml-0.5 text-gold">★</span>}
                          </span>
                          <span className="relative h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-panel2">
                            <span
                              className={cx('absolute inset-y-0 left-0 rounded-full', champ ? 'bg-gold' : still ? 'bg-accent' : 'bg-info/80')}
                              style={{ width: `${Math.max(2, (v / Math.max(1, oneYearTotal)) * 100)}%` }}
                            />
                          </span>
                          <span className="num w-[70px] shrink-0 text-right font-bold text-ink">{fmtMoney(v)}</span>
                        </li>
                      )
                    })}
                  </ul>
                )}
                <div className="mt-2 text-[10.5px] text-muted">★ 冠军 · 绿色条 = 进行中赛事（保底/已得）· 含提前锁定的资格赛保底</div>
              </div>
            </section>
          )}

          <p className="pb-1 text-[10.5px] leading-relaxed text-muted">
            对账校验：{meta.reconciliation.ok ? '✓ 全部球员 £0 误差通过' : '⚠ 存在差异，详见顶部状态栏'}
            {' · '}积分口径：当前实时 = template=35（已按本站结算）；赛季末底盘 = template=42。
            {' · '}Data source: snooker.org
          </p>
        </div>
      </aside>
    </div>
  )
}
