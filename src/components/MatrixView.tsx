import { useMemo, useState } from 'react'
import { Lock } from 'lucide-react'
import type { DefendingCell, RankingsDoc, Player } from '../types'
import { cx, fmtCompact, fmtMoney, fmtMonthDay, fmtSignedMoney, heatLevel, playerName, rankDeltaMeta } from '../lib/format'
import { nodeProjection } from '../lib/simulate'
import { showToast } from '../lib/toast'
import { EmptyState, Flag, RankDelta } from './ui'

interface DefEv {
  nameZh?: string
  deducts: { labelZh: string } | null
}

function cellTitle(cell: DefendingCell, ev: DefEv): string {
  const label = ev.deducts?.labelZh ?? '两年前同站赛事'
  switch (cell.kind) {
    case 'points':
      return `扣除 ${label}：£${cell.points.toLocaleString('en-US')}（2024/25 同站所得，本站结束后扣出）`
    case 'zero':
      return `${label}：参赛但 0 分，不产生待扣`
    case 'prize_only':
      return `0*：${label} 作为种子/高排位选手首轮出局，只拿奖金不计排名积分 → 后续不扣除`
    case 'carryover':
      return `${label} 遗留积分 £${cell.points.toLocaleString('en-US')}${cell.note ? `\n${cell.note}` : ''}`
    case 'reset':
      return `积分重置：${label} 的旧积分${cell.oldPoints ? ` £${cell.oldPoints.toLocaleString('en-US')}` : ''} 已不再计入滚动总分，不产生待扣`
    default:
      return `${label}：未参赛或无积分，不产生待扣`
  }
}

function DefCell({ cell, ev, settled }: { cell: DefendingCell; ev: DefEv; settled: boolean }) {
  const dim = settled ? 'is-deducted' : ''
  if (cell.kind === 'reset') {
    return (
      <span className={cx('cell-reset', dim)} title={cellTitle(cell, ev)}>
        –
      </span>
    )
  }
  if (cell.kind === 'prize_only') {
    return (
      <button
        type="button"
        className={cx('cell-prize-only', dim)}
        title={`${cellTitle(cell, ev)}（点击看说明）`}
        onClick={(e) => {
          e.stopPropagation()
          showToast(
            `0*：${ev.deducts?.labelZh ?? '两年前同站'} 中，该选手作为种子/高排位选手首轮出局——只拿奖金、不计排名积分，因此本站结束后不会扣除任何积分（区别于普通 0 = 未参赛/未得分）。`,
            'warn',
            5600,
          )
        }}
      >
        0*
      </button>
    )
  }
  if (cell.points > 0) {
    const lvl = heatLevel(cell.points)
    return (
      <span
        className={cx('heat-cell', `heat-${lvl}`, cell.kind === 'carryover' && 'cell-carryover', dim)}
        title={cellTitle(cell, ev)}
      >
        {fmtCompact(cell.points)}
        {cell.kind === 'carryover' && <sup className="ml-0.5 text-[9px]">†</sup>}
      </span>
    )
  }
  if (cell.kind === 'zero') {
    return (
      <span className={cx('heat-cell heat-0', dim)} title={cellTitle(cell, ev)}>
        0
      </span>
    )
  }
  return (
    <span className={cx('heat-cell heat-0', dim)} title={cellTitle(cell, ev)}>
      ·
    </span>
  )
}

export function MatrixView({
  rankings,
  players,
  onOpenPlayer,
  onResetFilters,
}: {
  rankings: RankingsDoc
  players: Player[]
  onOpenPlayer: (id: number) => void
  onResetFilters: () => void
}) {
  const events = rankings.events
  const [scope, setScope] = useState<'current' | 'next'>('current')
  const [node, setNode] = useState(0)

  const projection = useMemo(() => nodeProjection(rankings.players, events, node), [rankings.players, events, node])

  const rows = useMemo(() => {
    const ids = new Set(players.map((p) => p.id))
    return rankings.players
      .filter((p) => ids.has(p.id))
      .sort((a, b) => (node === 0 ? a.provisionalRank - b.provisionalRank : (projection.get(a.id)?.rank ?? 0) - (projection.get(b.id)?.rank ?? 0) || a.provisionalRank - b.provisionalRank))
  }, [players, rankings.players, projection, node])

  const nodeStats = useMemo(() => {
    let moved = 0
    let riser: { p: Player; d: number } | null = null
    let faller: { p: Player; d: number } | null = null
    for (const p of rankings.players) {
      const row = projection.get(p.id)
      if (!row) continue
      if (row.rankDelta !== 0) moved += 1
      if (row.rankDelta > 0 && (!riser || row.rankDelta > riser.d)) riser = { p, d: row.rankDelta }
      if (row.rankDelta < 0 && (!faller || row.rankDelta < faller.d)) faller = { p, d: row.rankDelta }
    }
    return { moved, riser, faller }
  }, [projection, rankings.players])

  const atEnd = node === events.length
  const ce = rankings.currentEvent
  const endConsistent = useMemo(() => {
    if (!atEnd) return true
    return rankings.players.every((p) => (projection.get(p.id)?.total ?? -1) === p.floorTotal)
  }, [atEnd, projection, rankings.players])

  const nodeLabel = (k: number): string => {
    if (k === 0) return '当前'
    if (k === events.length) return '赛季末'
    return `${events[k - 1].shortZh}后`
  }
  const nodeTitle = (k: number): string => {
    if (k === 0) {
      if (ce) {
        return ce.inProgress
          ? `当前：${ce.nameZh}进行中（template=35 实时口径，已按本站结算：扣两年前同站 + 计入本站所得/保底）`
          : `当前：${ce.nameZh}开杆前（template=35 活跃列已按本站结算：扣两年前同站 + 计入资格赛保底/已得）`
      }
      return '当前：template=35 实时口径'
    }
    if (k === events.length) return '赛季末：世锦赛结束后（= template=42 赛季末底盘，已用 £0 校验）'
    return `扣至「${events[k - 1].nameZh}」结束后：假设该站及之前各站仅结算当前已锁定保底、不计其他新增积分`
  }

  const nextEvents = rankings.nextSeason.events

  return (
    <div className="space-y-3">
      {/* scope switch */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="segmented" role="tablist" aria-label="矩阵范围">
          <button type="button" role="tab" aria-selected={scope === 'current'} data-active={scope === 'current'} onClick={() => setScope('current')}>
            本赛季剩余（{events.length} 站排名赛）
          </button>
          <button type="button" role="tab" aria-selected={scope === 'next'} data-active={scope === 'next'} onClick={() => setScope('next')}>
            下一赛季初（{rankings.nextSeason.season.label} · {nextEvents.length} 站）
          </button>
        </div>
        <div className="text-[11.5px] text-muted">单位：£ · 悬停看精确金额与说明 · 点击 0* 看规则</div>
      </div>

      {scope === 'current' ? (
        <>
          {ce && (
            <div className="card-soft flex flex-wrap items-center gap-x-2 gap-y-1 px-3.5 py-2.5 text-[12px] leading-relaxed text-ink2" data-testid="active-event-note">
              <span className="pill border border-brand/45 bg-brand/15 text-brandtext">
                T35 活跃站{ce.inProgress ? ' · 进行中' : ' · 下一站'}
              </span>
              <span className="font-bold text-ink">{ce.nameZh}</span>
              <span className="text-muted">
                {ce.datesLabel}
                {ce.deductedFrom ? ` · 已扣 ${ce.deductedFrom.labelZh}` : ''}
                {' '}· 本站已得/资格赛保底已计入实时总分，不再列作待扣列；下方 {events.length} 站为后续待扣。
              </span>
            </div>
          )}
          {/* node stepper */}
          <div className="card px-3 py-3 sm:px-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-display text-[13px] font-bold uppercase tracking-[0.1em] text-ink2">时间节点 · 扣至</span>
              <div className="scroll-thin -mx-1 flex flex-1 items-center gap-1 overflow-x-auto px-1 py-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                {Array.from({ length: events.length + 1 }, (_, k) => k).map((k) => (
                  <button
                    key={k}
                    type="button"
                    title={nodeTitle(k)}
                    onClick={() => setNode(k)}
                    data-active={node === k}
                    className={cx(
                      'chip shrink-0',
                      k === events.length && 'border-gold/40',
                    )}
                  >
                    {nodeLabel(k)}
                    {k > 0 && k < events.length && <span className="num text-[10px] opacity-60">{fmtMonthDay(events[k - 1].end)}</span>}
                  </button>
                ))}
              </div>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[12px] text-ink2">
              <span className="font-bold text-ink">{nodeTitle(node)}</span>
              {atEnd ? (
                <span className={cx('pill border', endConsistent ? 'border-accent/40 bg-accent/12 text-accent' : 'border-danger/50 bg-danger/12 text-danger')}>
                  {endConsistent ? `✓ 与 template=42 赛季末底盘 £0 误差一致（${rankings.players.length} 人）` : '⚠ 与 template=42 底盘存在差异，请查看对账明细'}
                </span>
              ) : (
                <span className="text-muted">
                  较当前实时口径：{nodeStats.moved} 人位次变化
                  {nodeStats.riser ? ` · 最大升幅 ${playerName(nodeStats.riser.p)} ▲${nodeStats.riser.d}` : ''}
                  {nodeStats.faller ? ` · 最大降幅 ${playerName(nodeStats.faller.p)} ▼${-nodeStats.faller.d}` : ''}
                </span>
              )}
            </div>
          </div>

          {rows.length === 0 ? (
            <div className="card">
              <EmptyState
                title="当前筛选下没有匹配的球员"
                hint="试试切换筛选条件或清空搜索关键词。"
                action={
                  <button type="button" onClick={onResetFilters} className="mt-2 rounded-lg bg-brand px-4 py-2 text-[13px] font-bold text-white transition hover:bg-brandhot">
                    重置筛选与搜索
                  </button>
                }
              />
            </div>
          ) : (
            <div className="card overflow-hidden">
              <div className="scroll-thin sticky-table">
                <table className="tbl border-collapse text-[12.5px]">
                  <thead>
                    <tr>
                      <th className="sticky-col left-0 w-[62px] min-w-[62px] text-center font-display text-[13px] font-bold uppercase tracking-[0.08em]" title="按当前节点重算的模拟位次（较实时临时排名升降）">
                        位次
                      </th>
                      <th className="sticky-col left-[62px] min-w-[168px] text-left font-display text-[13px] font-bold uppercase tracking-[0.08em]">选手</th>
                      <th className="min-w-[104px] text-right" title={`节点总积分（${nodeTitle(node)}）`}>
                        节点总分
                      </th>
                      <th className="min-w-[92px] text-right" title="节点总分 − 当前实时积分（保底口径下的变化）">
                        较实时
                      </th>
                      {events.map((ev, j) => (
                        <th
                          key={ev.slug}
                          className={cx('min-w-[92px] text-center align-bottom', j === node && 'border-b-2 border-b-accent')}
                          title={`${ev.nameZh} ${ev.datesLabel}\n${ev.venue}, ${ev.city}, ${ev.countryZh}\n扣除：${ev.deducts?.labelZh ?? '—'}（两年前同站）\n${j < node ? '已按保底口径结算（已扣除）' : j === node ? '下一站待结算' : '待扣'}`}
                        >
                          <div className="flex flex-col items-center gap-0.5 leading-tight">
                            <span className="text-[12px] font-extrabold text-ink">
                              {ev.shortZh}
                              {j === node && <span className="ml-1 rounded bg-brand px-1 py-px text-[9px] font-bold uppercase tracking-wide text-white">下一站</span>}
                            </span>
                            <span className="num text-[10px] font-medium text-muted">
                              {fmtMonthDay(ev.start)}–{fmtMonthDay(ev.end)} · {ev.city}
                            </span>
                            <span className="text-[10px] font-semibold text-gold/90">扣 {ev.deducts ? `${ev.deducts.editionYear} ${ev.shortZh}` : '—'}</span>
                            {ev.lockedPlayers > 0 && (
                              <span className="pill border border-gold/40 bg-gold/10 text-[9px] text-gold" title={`${ev.lockedPlayers} 人已提前锁定本站 ${ev.start.slice(0, 4)} 保底，合计 ${fmtMoney(ev.lockedTotal)}（已计入赛季末底盘，尚未计入实时总分）`}>
                                <Lock className="h-2.5 w-2.5" />锁定 {ev.lockedPlayers}
                              </span>
                            )}
                          </div>
                        </th>
                      ))}
                      <th className="min-w-[86px] text-right" title="尚未结算的各站待扣分合计（不含已扣）">
                        剩余待扣
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((p) => {
                      const row = projection.get(p.id)
                      if (!row) return null
                      const rd = rankDeltaMeta(row.rankDelta)
                      return (
                        <tr key={p.id} className="row-hover" onClick={() => onOpenPlayer(p.id)}>
                          <td className="sticky-col left-0 w-[62px] min-w-[62px] text-center" title={`节点位次 #${row.rank} · 当前临时 #${p.provisionalRank}（${rd.dir === 'up' ? '上升' : rd.dir === 'down' ? '下降' : '不变'}）`}>
                            <div className="num text-[15px] font-extrabold leading-none text-ink">{row.rank}</div>
                            <RankDelta delta={row.rankDelta} className="mt-1" />
                          </td>
                          <td className="sticky-col left-[62px] min-w-[168px]">
                            <div className="flex items-center gap-2">
                              <Flag code={p.flag} />
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                  <span className="truncate font-bold text-ink">{playerName(p)}</span>
                                  {p.pointsReset && <span className="pill border border-line bg-panel2 text-[9px] text-muted" title="积分重置：两年前旧积分已不再计入滚动总分">重置</span>}
                                  {p.lockedGuaranteed > 0 && (
                                    <span className="pill border border-gold/40 bg-gold/10 text-[9px] text-gold" title={`已提前锁定保底 ${fmtMoney(p.lockedGuaranteed)}`}>
                                      <Lock className="h-2.5 w-2.5" />
                                      {fmtCompact(p.lockedGuaranteed)}
                                    </span>
                                  )}
                                </div>
                                <div className="truncate text-[10.5px] text-muted">{p.hasZh ? p.nameEn : p.countryZh}</div>
                              </div>
                            </div>
                          </td>
                          <td className="num text-right text-[13.5px] font-extrabold text-ink">{fmtMoney(row.total)}</td>
                          <td className={cx('num text-right text-[12px] font-bold', row.deltaVsLive > 0 ? 'text-accent' : row.deltaVsLive < 0 ? 'text-danger' : 'text-muted')}>
                            {row.deltaVsLive === 0 ? '—' : fmtSignedMoney(row.deltaVsLive)}
                          </td>
                          {events.map((ev, j) => {
                            const locked = p.locked[j]
                            return (
                              <td key={ev.slug} className={cx('text-center', j < node && 'bg-panel2/30')}>
                                <div className="flex flex-col items-center gap-0.5">
                                  <DefCell cell={p.defending[j]} ev={ev} settled={j < node} />
                                  {locked && locked.points > 0 && (
                                    <span
                                      className="inline-flex items-center gap-0.5 text-[9.5px] font-bold text-gold"
                                      title={`已提前锁定 ${ev.nameZh} ${events[j].start.slice(0, 4)} 保底 ${fmtMoney(locked.points)}（${locked.status === 'still_in' ? '仍在签表内' : '资格赛已锁定'}）\n已计入赛季末底盘 ✓ · 尚未计入实时总分 ✗`}
                                    >
                                      <Lock className="h-2.5 w-2.5" />
                                      {fmtCompact(locked.points)}
                                    </span>
                                  )}
                                </div>
                              </td>
                            )
                          })}
                          <td className="num text-right text-[12.5px] font-bold text-warn">
                            {row.remainingDefending > 0 ? fmtMoney(row.remainingDefending) : <span className="text-muted/70">—</span>}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      ) : (
        <>
          <div className="card border-gold/30 px-4 py-3 text-[12.5px] leading-relaxed text-ink2">
            <span className="font-bold text-gold">{rankings.nextSeason.season.label} 赛季初已公布赛程 · 参考视角</span>
            <div className="mt-0.5 text-muted">{rankings.nextSeason.note}</div>
          </div>
          {rows.length === 0 ? (
            <div className="card">
              <EmptyState
                title="当前筛选下没有匹配的球员"
                hint="试试切换筛选条件或清空搜索关键词。"
                action={
                  <button type="button" onClick={onResetFilters} className="mt-2 rounded-lg bg-brand px-4 py-2 text-[13px] font-bold text-white transition hover:bg-brandhot">
                    重置筛选与搜索
                  </button>
                }
              />
            </div>
          ) : (
            <div className="card overflow-hidden">
              <div className="scroll-thin sticky-table">
                <table className="tbl border-collapse text-[12.5px]">
                  <thead>
                    <tr>
                      <th className="sticky-col left-0 w-[62px] min-w-[62px] text-center font-display text-[13px] font-bold uppercase tracking-[0.08em]">临时排名</th>
                      <th className="sticky-col left-[62px] min-w-[168px] text-left font-display text-[13px] font-bold uppercase tracking-[0.08em]">选手</th>
                      {nextEvents.map((ev) => (
                        <th
                          key={ev.slug}
                          className="min-w-[108px] text-center align-bottom"
                          title={`${ev.nameZh} ${ev.datesLabel}\n${ev.venue ?? ''}, ${ev.city}, ${ev.countryZh}\n届时扣除：${ev.deducts?.labelZh ?? '—'}（2025/26 同站积分，参考）`}
                        >
                          <div className="flex flex-col items-center gap-0.5 leading-tight">
                            <span className="text-[12px] font-extrabold text-ink">{ev.shortZh}</span>
                            <span className="num text-[10px] font-medium text-muted">
                              {fmtMonthDay(ev.start)}–{fmtMonthDay(ev.end)} · {ev.city}
                            </span>
                            <span className="text-[10px] font-semibold text-gold/90">扣 {ev.deducts?.labelZh ?? '—'}</span>
                          </div>
                        </th>
                      ))}
                      <th className="min-w-[92px] text-right">参考待扣合计</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((p) => {
                      const total = p.nextDefending.reduce((s, c) => s + (c?.points ?? 0), 0)
                      return (
                        <tr key={p.id} className="row-hover" onClick={() => onOpenPlayer(p.id)}>
                          <td className="sticky-col left-0 w-[62px] min-w-[62px] text-center">
                            <span className="num text-[15px] font-extrabold text-ink">{p.provisionalRank}</span>
                            <div><RankDelta delta={p.rankChange} className="mt-1" /></div>
                          </td>
                          <td className="sticky-col left-[62px] min-w-[168px]">
                            <div className="flex items-center gap-2">
                              <Flag code={p.flag} />
                              <div className="min-w-0">
                                <div className="truncate font-bold text-ink">{playerName(p)}</div>
                                <div className="truncate text-[10.5px] text-muted">{p.hasZh ? p.nameEn : p.countryZh}</div>
                              </div>
                            </div>
                          </td>
                          {nextEvents.map((ev, j) => (
                            <td key={ev.slug} className="text-center">
                              <DefCell cell={p.nextDefending[j] ?? { points: 0, kind: 'blank' }} ev={ev} settled={false} />
                            </td>
                          ))}
                          <td className="num text-right text-[12.5px] font-bold text-warn">
                            {total > 0 ? fmtMoney(total) : <span className="text-muted/70">—</span>}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}

      {/* legend */}
      <div className="card-soft flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 text-[11.5px] text-muted">
        <span className="font-bold text-ink2">热力色阶（待扣金额）</span>
        <span className="inline-flex items-center gap-1">
          <span className="heat-cell heat-1 !min-w-0 !px-1.5 !text-[10px]">1k</span>
          <span className="heat-cell heat-2 !min-w-0 !px-1.5 !text-[10px]">5.4k</span>
          <span className="heat-cell heat-3 !min-w-0 !px-1.5 !text-[10px]">13.2k</span>
          <span className="heat-cell heat-4 !min-w-0 !px-1.5 !text-[10px]">35k</span>
          <span className="heat-cell heat-5 !min-w-0 !px-1.5 !text-[10px]">100k</span>
          <span className="heat-cell heat-6 !min-w-0 !px-1.5 !text-[10px]">500k</span>
        </span>
        <span><span className="cell-prize-only !min-w-0 !px-1.5 !text-[10px]">0*</span> 种子/高排位首轮出局：只拿奖金不计积分，后续不扣</span>
        <span><span className="heat-cell heat-0 !min-w-0 !px-1 !text-[11px]">0</span> 参赛 0 分 · <span className="heat-cell heat-0 !min-w-0 !px-1 !text-[11px]">·</span> 未参赛 / 无积分</span>
        <span><span className="text-gold">†</span> 遗留积分特例（如 2025 世锦赛业余冠军）</span>
        <span><span className="text-muted underline decoration-dotted">–</span> 积分重置（旧积分不再计入）</span>
        <span><Lock className="inline h-3 w-3 text-gold" /> 已提前锁定的资格赛保底（计入赛季末底盘，未计入实时总分；仅晚于 T35 活跃列的赛事）</span>
        <span className="text-muted/90">已结算列的色块会淡出；锁定数标在对应待扣格下方。</span>
      </div>
    </div>
  )
}
