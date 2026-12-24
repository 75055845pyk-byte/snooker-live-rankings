import { useEffect, useMemo, useState } from 'react'
import { Lock } from 'lucide-react'
import type { DefendingCell, RankingsDoc, Player, RankMode } from '../types'
import { cx, fmtCompact, fmtMoney, fmtMonthDay, fmtSignedMoney, heatLevel, playerName, rankDeltaMeta } from '../lib/format'
import { cellDefending, cellLocked, modeEvents, nodeProjection } from '../lib/simulate'
import { showToast } from '../lib/toast'
import { EmptyState, Flag, RankDelta, SourceCredit } from './ui'

/** 中文短名：拉丁转写名取「·」后的姓，超过 5 字精简避免手机 98px 冻结列截断。 */
function shortName(p: Player): string {
  const name = playerName(p)
  let s = name.includes('·') ? (name.split('·').pop() || name) : p.nameZh ? p.nameZh : (name.split(/\s+/).pop() || name)
  if (/[\u4e00-\u9fff]/.test(s) && s.length > 5) s = s.slice(0, 4)
  else if (!name.includes('·') && p.nameZh && s.length > 3) s = s.slice(-3)
  return s
}

interface DefEv {
  nameZh?: string
  shortZh?: string
  deducts: { labelZh: string; editionYear?: number } | null
  discontinued?: boolean
  estimated?: boolean
  renamed?: boolean
  renamedFrom?: { slug?: string; nameZh?: string; shortZh?: string } | null
  successor?: { nameZh?: string } | null
  status?: string
  cutoffDate?: string
  noteZh?: string | null
  activeOfficial?: boolean
}

function cellTitle(cell: DefendingCell, ev: DefEv): string {
  const label = ev.deducts?.labelZh ?? '两年前同站赛事'
  const when = ev.activeOfficial
    ? '下一站两年前同站所得，开打结算后扣出（正式榜尚未扣除）'
    : ev.discontinued
      ? '停办 · 纯扣无补：按原结束日 + 2 年 ~预估到期扣出'
      : ev.estimated
        ? ev.renamed
          ? `更名续办${ev.successor?.nameZh ? `（${ev.successor.nameZh}）` : ''}：按新档期 ~预估到期`
          : '待确认到期：按原结束日 + 2 年 ~预估'
        : '两年前同站所得，本站结束后扣出'
  switch (cell.kind) {
    case 'points':
      return `扣除 ${label}：£${cell.points.toLocaleString('en-US')}（${when}）`
    case 'zero':
      return `${label}：参赛但 0 分，不产生待扣`
    case 'prize_only':
      return `0*：${label} 种子/高排位首轮出局，只拿奖金不计积分 → 后续不扣除`
    case 'carryover':
      return `${label} 遗留积分 £${cell.points.toLocaleString('en-US')}${cell.note ? `\n${cell.note}` : ''}`
    case 'reset':
      return `积分重置：${label} 的旧积分${cell.oldPoints ? ` £${cell.oldPoints.toLocaleString('en-US')}` : ''} 已不再计入滚动总分`
    default:
      return `${label}：未参赛 / 无积分，不产生待扣`
  }
}

function DefCell({ cell, ev, settled }: { cell: DefendingCell; ev: DefEv; settled: boolean }) {
  const dim = settled ? 'is-deducted' : ''
  if (cell.kind === 'reset') {
    return <span className={cx('cell-reset', dim)} title={cellTitle(cell, ev)}>–</span>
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
            `0*：${ev.deducts?.labelZh ?? '两年前同站'} 中，该选手作为种子/高排位选手首轮出局——只拿奖金、不计排名积分，因此本站结束后不会扣除积分（区别于普通 · = 无待扣）。`,
            'warn',
            5200,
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
      <span className={cx('heat-cell', `heat-${lvl}`, cell.kind === 'carryover' && 'cell-carryover', dim)} title={cellTitle(cell, ev)}>
        {fmtCompact(cell.points)}
        {cell.kind === 'carryover' && <sup className="ml-0.5 text-[8px]">†</sup>}
      </span>
    )
  }
  if (cell.kind === 'zero') {
    return <span className={cx('heat-cell cell-zero', dim)} title={cellTitle(cell, ev)}>0</span>
  }
  return <span className={cx('heat-cell cell-blank', dim)} title={cellTitle(cell, ev)}>–</span>
}

const NODE_AFTER: Record<string, string> = {
  '威尔士赛': '威尔士后',
  '大奖赛': '大奖赛后',
  '球员赛': '球员赛后',
  '世界公开赛': '公开赛后',
  '巡回赛': '巡回赛后',
  '世锦赛': '世锦赛后',
  '德国赛': '德国后',
}

function statusBadge(ev: {
  discontinued?: boolean
  estimated?: boolean
  renamed?: boolean
  renamedFrom?: { nameZh?: string; shortZh?: string } | null
  successor?: { nameZh?: string } | null
  badgeZh?: string | null
  noteZh?: string | null
}) {
  if (ev.discontinued) {
    return (
      <span className="pill cell-disc-badge border text-[9px]" title={`${ev.badgeZh ?? '停办 · 纯扣无补'}${ev.noteZh ? `\n${ev.noteZh}` : ''}`}>
        停办
      </span>
    )
  }
  if (ev.estimated && ev.renamed) {
    return (
      <span className="pill border border-info/40 bg-info/10 text-[9px] text-info" title={`${ev.badgeZh ?? `更名续办（${ev.successor?.nameZh ?? '新赛事'}）`}${ev.noteZh ? `\n${ev.noteZh}` : ''}`}>
        更名
      </span>
    )
  }
  if (ev.estimated) {
    return (
      <span className="pill border border-gold/40 bg-gold/10 text-[9px] text-gold" title={`${ev.badgeZh ?? '待确认到期'}${ev.noteZh ? `\n${ev.noteZh}` : ''}`}>
        待定
      </span>
    )
  }
  if (ev.renamed && ev.renamedFrom) {
    return (
      <span className="pill border border-info/40 bg-info/10 text-[9px] text-info" title={`含${ev.renamedFrom.shortZh || ev.renamedFrom.nameZh || '历史'}更名续办`}>
        更名
      </span>
    )
  }
  return null
}

export function MatrixView({
  rankings,
  players,
  mode,
  modePref,
  onSelectMode,
  onFollowAuto,
  onOpenPlayer,
  onResetFilters,
}: {
  rankings: RankingsDoc
  players: Player[]
  mode: RankMode
  modePref: RankMode | null
  onSelectMode: (m: RankMode) => void
  onFollowAuto: () => void
  onOpenPlayer: (id: number) => void
  onResetFilters: () => void
}) {
  const baseEvents = rankings.events
  const ce = rankings.currentEvent
  const events = useMemo(() => modeEvents(baseEvents, ce, rankings.players, mode), [baseEvents, ce, rankings.players, mode])
  const totalNodes = events.length
  const [scope, setScope] = useState<'current' | 'next'>('current')
  const [node, setNode] = useState(0)
  const activeNode = Math.min(node, totalNodes)
  const off = mode === 'official'
  useEffect(() => {
    setNode(0)
  }, [mode])

  const projection = useMemo(
    () => nodeProjection(rankings.players, baseEvents, activeNode, mode),
    [rankings.players, baseEvents, activeNode, mode],
  )

  const rows = useMemo(() => {
    const ids = new Set(players.map((p) => p.id))
    const baseRank = (p: Player) => (mode === 'official' ? (p.officialRank ?? p.provisionalRank) : p.provisionalRank)
    return rankings.players
      .filter((p) => ids.has(p.id))
      .sort((a, b) => (activeNode === 0 ? baseRank(a) - baseRank(b) : (projection.get(a.id)?.rank ?? 0) - (projection.get(b.id)?.rank ?? 0) || baseRank(a) - baseRank(b)))
  }, [players, rankings.players, projection, activeNode, mode])

  const nodeStats = useMemo(() => {
    let moved = 0
    for (const p of rankings.players) {
      const row = projection.get(p.id)
      if (row && row.rankDelta !== 0) moved += 1
    }
    return { moved }
  }, [projection, rankings.players])

  const atEnd = activeNode === totalNodes
  const endConsistent = useMemo(() => {
    if (!atEnd) return true
    return rankings.players.every((p) => (projection.get(p.id)?.total ?? -1) === p.floorTotal)
  }, [atEnd, projection, rankings.players])

  const nodeLabel = (k: number): string => {
    if (k === 0) return '当前'
    if (k === totalNodes) return '赛季末'
    const ev = events[k - 1]
    if (ev.discontinued || ev.estimated) return `${ev.shortZh}到期`
    return NODE_AFTER[ev.shortZh] ?? `${ev.shortZh}后`
  }
  const nodeTitle = (k: number): string => {
    if (k === 0) {
      if (off) {
        return ce
          ? `当前正式：${ce.nameZh} 尚未开打，未扣两年前同站分、未加本站保底；节点「${nodeLabel(1)}」= 下一站打完后的预览口径`
          : '当前正式：官方最新世界排名'
      }
      return ce
        ? `当前预览：${ce.nameZh}${ce.inProgress ? '进行中' : '开杆前'}，已按本站结算口径预扣/计入`
        : '当前预览：已按下一站完赛口径预估'
    }
    if (k === totalNodes) return '赛季末：世锦赛结束后（赛季末底盘，与口径无关）'
    const ev = events[k - 1]
    if (ev.activeOfficial && ce) {
      return `扣至「${ev.nameZh}」开打结算后：与预览口径一致（扣两年前同站 + 计入本站已得/保底）`
    }
    if (ev.discontinued || ev.estimated) {
      return `扣至「${ev.nameZh}」~预估到期：只扣两年前积分、无新赛事可补分`
    }
    return `扣至「${ev.nameZh}」结束后：假设该站及之前各站仅结算已锁定保底`
  }

  const nextEvents = rankings.nextSeason.events

  return (
    <div className="space-y-2.5" data-testid="matrix-view">
      <div className="flex flex-wrap items-center gap-2">
        <div className="segmented" role="tablist" aria-label="矩阵范围" data-testid="matrix-scope">
          <button type="button" role="tab" aria-selected={scope === 'current'} data-active={scope === 'current'} data-testid="matrix-scope-current" onClick={() => setScope('current')}>
            本赛季
          </button>
          <button type="button" role="tab" aria-selected={scope === 'next'} data-active={scope === 'next'} data-testid="matrix-scope-next" onClick={() => setScope('next')}>
            下季
          </button>
        </div>
        {scope === 'current' && (
          <>
            <div className="segmented" role="group" aria-label="排名口径" data-testid="matrix-mode-capsule">
              <button type="button" data-active={mode === 'official'} data-testid="matrix-mode-official" onClick={() => onSelectMode('official')} title="正式：下一站尚未开打，矩阵首列为下一待扣">
                正式
              </button>
              <button type="button" data-active={mode === 'temporary'} data-testid="matrix-mode-preview" onClick={() => onSelectMode('temporary')} title="预览：下一站已预先结算，矩阵从之后的赛事开始">
                预览
              </button>
            </div>
            {modePref && (
              <button
                type="button"
                onClick={onFollowAuto}
                data-testid="matrix-mode-follow"
                className="rounded-none px-1.5 py-1 text-[11.5px] font-semibold text-muted transition hover:text-brandtext"
                title="清除手动选择，跟随当前窗口自动切换"
              >
                跟随自动
              </button>
            )}
          </>
        )}
        <span className="ml-auto hidden text-[11px] text-muted sm:inline">
          {scope === 'current' ? `接下来 ${events.length} 站 · 单位 £` : `历史列参考 · ${nextEvents.length} 站`}
        </span>
      </div>

      {scope === 'current' ? (
        <>
          {/* 单行节点时间条 */}
          <div className="matrix-bar" data-testid="node-bar">
            <span className="shrink-0 text-[11px] font-semibold text-muted">节点</span>
            <div className="relative min-w-0 flex-1">
              <div className="node-scroller scroll-thin -mx-1 flex items-center gap-0.5 overflow-x-auto px-1">
                {Array.from({ length: totalNodes + 1 }, (_, k) => k).map((k) => (
                  <button
                    key={k}
                    type="button"
                    title={nodeTitle(k)}
                    onClick={() => setNode(k)}
                    data-active={activeNode === k}
                    data-testid={`node-chip-${k}`}
                    className="chip node-chip shrink-0 !px-2.5 !py-1 text-[11.5px]"
                  >
                    {nodeLabel(k)}
                  </button>
                ))}
              </div>
              <div className="scroll-fade-r" aria-hidden="true" />
            </div>
            <span className="hidden shrink-0 text-[11px] text-muted md:inline" data-testid="node-summary">
              {atEnd ? (
                <span className={endConsistent ? 'text-accent' : 'text-danger'}>{endConsistent ? '✓ 赛季末底盘一致' : '⚠ 赛季末底盘有差异'}</span>
              ) : (
                `较当前${off ? '正式' : '预览'}：${nodeStats.moved} 人位次变化`
              )}
            </span>
            {atEnd && (
              <span className={cx('shrink-0 text-[11px] md:hidden', endConsistent ? 'text-accent' : 'text-danger')}>
                {endConsistent ? '✓ 一致' : '⚠ 差异'}
              </span>
            )}
          </div>

          {rows.length === 0 ? (
            <div className="rank-list">
              <EmptyState
                title="当前筛选下没有匹配的球员"
                hint="试试切换筛选条件或清空搜索关键词。"
                action={
                  <button type="button" onClick={onResetFilters} className="mt-2 rounded-none border border-line px-4 py-1.5 text-[12.5px] font-semibold text-ink2 hover:border-line2 hover:text-ink">
                    重置筛选与搜索
                  </button>
                }
              />
            </div>
          ) : (
            <div className="sheet relative">
              <div className="scroll-thin sticky-table" data-testid="matrix-scroll">
                <table className="tbl matrix-table w-full border-collapse text-[12px]" data-testid="matrix-table">
                  <thead>
                    <tr>
                      <th data-sticky="rank" className="sticky-col sticky-col-rank text-center font-display text-[12px] font-bold uppercase tracking-[0.06em]" title="按当前节点重算的模拟位次（较当前排名升降）">
                        位次
                      </th>
                      <th data-sticky="name" className="sticky-col sticky-col-name text-left font-display text-[12px] font-bold uppercase tracking-[0.06em]">选手</th>
                      <th className="hidden min-w-[82px] text-right text-[11px] md:table-cell" title={`节点总积分（${nodeTitle(activeNode)}）`}>
                        节点总分
                      </th>
                      <th className="hidden min-w-[68px] text-right text-[11px] md:table-cell" title="节点总分 − 当前积分（保底口径下的变化）">
                        较当前
                      </th>
                      {events.map((ev, j) => (
                        <th
                          key={ev.slug}
                          data-col={ev.slug}
                          data-active-official={ev.activeOfficial || undefined}
                          className={cx('matrix-ev-th min-w-[88px] text-center align-bottom', j === activeNode && 'border-b-2 border-b-brand')}
                          title={
                            ev.activeOfficial
                              ? `${ev.nameZh} ${ev.datesLabel}\n当前正式：下一站尚未开打，首列为「下一待扣」\n待扣：${ev.deducts?.labelZh ?? '—'}（两年前同站）\n${j < activeNode ? '已结算' : '下一待扣'}`
                              : `${ev.nameZh} ${ev.datesLabel}\n${ev.discontinued ? '停办 · 纯扣无补（不在赛历）' : ev.renamed ? `更名续办（${ev.successor?.nameZh ?? '新赛事'}，待下季赛历确认）` : ev.estimated ? '待确认到期（赛历未列出）' : `${ev.venue}, ${ev.city}, ${ev.countryZh}`}\n扣除：${ev.deducts?.labelZh ?? '—'}（两年前同站）\n${j < activeNode ? '已按保底口径结算（已扣除）' : j === activeNode ? '下一待扣' : '待扣'}`
                          }
                        >
                          <div className="flex flex-col items-center gap-0.5 leading-tight">
                            <span className="flex flex-wrap items-center justify-center gap-x-1 gap-y-0.5 text-[12px] font-bold text-ink">
                              {ev.shortZh}
                              {j === activeNode && <span className="rounded-none bg-brand px-1.5 py-px text-[8.5px] font-bold leading-[1.5] text-[var(--c-brand-fg)]">下一待扣</span>}
                            </span>
                            <span className="num text-[9.5px] font-medium text-muted">
                              {ev.discontinued || ev.estimated ? `~${fmtMonthDay(ev.cutoffDate || ev.end)} 到期` : `${fmtMonthDay(ev.start)}–${fmtMonthDay(ev.end)}`}
                            </span>
                            {statusBadge(ev) ?? (
                              <span className="truncate text-[9.5px] font-medium text-muted">{ev.city}</span>
                            )}
                            <span className="th-deduct text-[9.5px] font-medium text-muted">扣 {ev.deducts ? `${ev.deducts.editionYear} ${ev.shortZh}` : '—'}</span>
                            {ev.lockedPlayers > 0 && (ev.activeOfficial ? (
                              <span
                                className="pill border border-gold/35 bg-gold/10 text-[8.5px] text-gold"
                                title={`${ev.lockedPlayers} 人已在预览口径计入本站 ${ev.start.slice(0, 4)} 资格赛保底/已得，合计 ${fmtMoney(ev.lockedTotal)}（正式榜尚未计入）`}
                              >
                                <Lock className="h-2.5 w-2.5" />已含 {ev.lockedPlayers}
                              </span>
                            ) : (
                              <span
                                className="pill border border-gold/35 bg-gold/10 text-[8.5px] text-gold"
                                title={`${ev.lockedPlayers} 人已提前锁定本站 ${ev.start.slice(0, 4)} 保底，合计 ${fmtMoney(ev.lockedTotal)}（已计入赛季末底盘，尚未计入实时总分）`}
                              >
                                <Lock className="h-2.5 w-2.5" />锁定 {ev.lockedPlayers}
                              </span>
                            ))}
                          </div>
                        </th>
                      ))}
                      <th className="hidden min-w-[78px] text-right text-[11px] md:table-cell" title="尚未结算的各站待扣分合计">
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
                          <td className="sticky-col sticky-col-rank text-center" title={`节点位次 #${row.rank} · 当前第 ${off ? p.officialRank : p.provisionalRank} 位（${rd.dir === 'up' ? '上升' : rd.dir === 'down' ? '下降' : '不变'}）`}>
                            <div className="num text-[13px] font-bold leading-none text-ink md:text-[14px]">{row.rank}</div>
                            <RankDelta delta={row.rankDelta} className="mt-0.5 !text-[10px] md:mt-1" />
                          </td>
                          <td className="sticky-col sticky-col-name">
                            <div className="sticky-name-inner">
                              <div className="flex items-center gap-1.5 md:gap-2">
                                <Flag code={p.flag} />
                                <div className="min-w-0 flex-1">
                                  <div className="hidden items-center gap-1.5 md:flex">
                                    <span className="truncate text-[12.5px] font-semibold leading-[1.2] text-ink">{playerName(p)}</span>
                                    {p.pointsReset && <span className="pill border border-line bg-panel2 text-[9px] text-muted">重置</span>}
                                    {p.lockedGuaranteed > 0 && (
                                      <span className="pill border border-gold/35 bg-gold/10 text-[9px] text-gold" title={`已提前锁定保底 ${fmtMoney(p.lockedGuaranteed)}`}>
                                        <Lock className="h-2.5 w-2.5" />{fmtCompact(p.lockedGuaranteed)}
                                      </span>
                                    )}
                                  </div>
                                  <div className="truncate text-[12px] font-semibold leading-[1.2] text-ink md:hidden" title={playerName(p)}>{shortName(p)}</div>
                                  {!p.hasZh && <div className="hidden truncate text-[10px] text-muted md:block">{p.countryZh}</div>}
                                  <div className="num flex items-center gap-1 text-[9.5px] font-semibold leading-tight text-muted md:hidden">
                                    <span>{fmtMoney(row.total)}</span>
                                    {row.deltaVsLive !== 0 && (
                                      <span className={row.deltaVsLive > 0 ? 'text-accent' : 'text-danger'}>{fmtSignedMoney(row.deltaVsLive)}</span>
                                    )}
                                  </div>
                                </div>
                              </div>
                            </div>
                          </td>
                          <td className="num hidden text-right text-[12.5px] font-bold text-ink md:table-cell">{fmtMoney(row.total)}</td>
                          <td className={cx('num hidden text-right text-[11.5px] font-semibold md:table-cell', row.deltaVsLive > 0 ? 'text-accent' : row.deltaVsLive < 0 ? 'text-danger' : 'text-muted')}>
                            {row.deltaVsLive === 0 ? '—' : fmtSignedMoney(row.deltaVsLive)}
                          </td>
                          {events.map((ev, j) => {
                            const locked = cellLocked(p, j, mode)
                            const defCell = cellDefending(p, j, mode)
                            return (
                              <td key={ev.slug} className={cx('text-center', j < activeNode && 'bg-panel2/25')}>
                                <div className="flex flex-col items-center gap-0.5">
                                  <DefCell cell={defCell} ev={ev} settled={j < activeNode} />
                                  {locked && locked.points > 0 && (
                                    <span
                                      className="inline-flex items-center gap-0.5 text-[9px] font-bold text-gold"
                                      title={
                                        ev.activeOfficial
                                          ? `已在预览口径计入 ${ev.nameZh} ${ev.start.slice(0, 4)} 保底/已得 ${fmtMoney(locked.points)}（${locked.status === 'still_in' ? '仍在签表内' : '资格赛已锁定'}）；正式榜尚未计入`
                                          : `已提前锁定 ${ev.nameZh} ${ev.start.slice(0, 4)} 保底 ${fmtMoney(locked.points)}（${locked.status === 'still_in' ? '仍在签表内' : '资格赛已锁定'}）\n已计入赛季末底盘 · 尚未计入实时总分`
                                      }
                                    >
                                      <Lock className="h-2.5 w-2.5" />
                                      {fmtCompact(locked.points)}
                                    </span>
                                  )}
                                </div>
                              </td>
                            )
                          })}
                          <td className="num hidden text-right text-[12px] font-semibold text-warn md:table-cell">
                            {row.remainingDefending > 0 ? fmtMoney(row.remainingDefending) : <span className="text-muted/60">·</span>}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
              <div className="scroll-fade-r md:hidden" aria-hidden="true" />
            </div>
          )}
        </>
      ) : (
        <>
          {rows.length === 0 ? (
            <div className="rank-list">
              <EmptyState
                title="当前筛选下没有匹配的球员"
                hint="试试切换筛选条件或清空搜索关键词。"
                action={
                  <button type="button" onClick={onResetFilters} className="mt-2 rounded-none border border-line px-4 py-1.5 text-[12.5px] font-semibold text-ink2 hover:border-line2 hover:text-ink">
                    重置筛选与搜索
                  </button>
                }
              />
            </div>
          ) : (
            <div className="sheet relative">
              <div className="scroll-thin sticky-table" data-testid="matrix-next-scroll">
                <table className="tbl matrix-table w-full border-collapse text-[12px]" data-testid="matrix-next-table">
                  <thead>
                    <tr>
                      <th data-sticky="rank" className="sticky-col sticky-col-rank text-center font-display text-[12px] font-bold uppercase tracking-[0.06em]">位次</th>
                      <th data-sticky="name" className="sticky-col sticky-col-name text-left font-display text-[12px] font-bold uppercase tracking-[0.06em]">选手</th>
                      {nextEvents.map((ev) => (
                        <th
                          key={ev.slug}
                          data-col={ev.slug}
                          className="matrix-ev-th min-w-[96px] text-center align-bottom"
                          title={`${ev.nameZh} ${ev.datesLabel}\n${ev.discontinued ? '停办 · 纯扣无补（不在赛历）' : ev.renamed ? `更名续办（${ev.successor?.nameZh ?? '新赛事'}，待下季赛历确认）` : ev.estimated ? '待确认到期（赛历未列出）' : `${ev.venue ?? ''}, ${ev.city}, ${ev.countryZh}`}\n届时扣除：${ev.deducts?.labelZh ?? '—'}（2025/26 同站积分）${ev.noteZh ? `\n${ev.noteZh}` : ''}`}
                        >
                          <div className="flex flex-col items-center gap-0.5 leading-tight">
                            <span className="text-[12px] font-bold text-ink">{ev.shortZh}</span>
                            <span className="num text-[9.5px] font-medium text-muted">
                              {ev.discontinued || ev.estimated ? `~${fmtMonthDay(ev.cutoffDate || ev.end)} 到期` : `${fmtMonthDay(ev.start)}–${fmtMonthDay(ev.end)}`}
                            </span>
                            {statusBadge(ev) ?? (
                              <span className="truncate text-[9.5px] font-medium text-muted">{ev.city || '—'}</span>
                            )}
                            <span className="th-deduct text-[9.5px] font-medium text-muted">扣 {ev.deducts?.labelZh ?? '—'}</span>
                          </div>
                        </th>
                      ))}
                      <th className="hidden min-w-[76px] text-right text-[11px] md:table-cell">待扣合计</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((p) => {
                      const total = p.nextDefending.reduce((s, c) => s + (c?.points ?? 0), 0)
                      return (
                        <tr key={p.id} className="row-hover" onClick={() => onOpenPlayer(p.id)}>
                          <td className="sticky-col sticky-col-rank text-center">
                            <span className="num text-[13px] font-bold text-ink md:text-[14px]">
                              {off ? (p.officialRank ?? p.provisionalRank) : p.provisionalRank}
                            </span>
                            <div>
                              <RankDelta
                                delta={off ? (p.officialRankChange ?? 0) : p.rankChange}
                                className="mt-0.5 !text-[10px] md:mt-1"
                              />
                            </div>
                          </td>
                          <td className="sticky-col sticky-col-name">
                            <div className="sticky-name-inner">
                              <div className="flex items-center gap-1.5 md:gap-2">
                                <Flag code={p.flag} />
                                <div className="min-w-0 flex-1">
                                  <div className="hidden truncate text-[12.5px] font-semibold leading-[1.2] text-ink md:block">{playerName(p)}</div>
                                  <div className="truncate text-[12px] font-semibold leading-[1.2] text-ink md:hidden" title={playerName(p)}>{shortName(p)}</div>
                                  <div className="num text-[9.5px] font-semibold leading-tight text-warn md:hidden">
                                    {total > 0 ? fmtMoney(total) : <span className="text-muted/60">·</span>}
                                  </div>
                                </div>
                              </div>
                            </div>
                          </td>
                          {nextEvents.map((ev, j) => (
                            <td key={ev.slug} className="text-center">
                              <DefCell cell={p.nextDefending[j] ?? { points: 0, kind: 'blank' }} ev={ev} settled={false} />
                            </td>
                          ))}
                          <td className="num hidden text-right text-[12px] font-semibold text-warn md:table-cell">
                            {total > 0 ? fmtMoney(total) : <span className="text-muted/60">·</span>}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
              <div className="scroll-fade-r md:hidden" aria-hidden="true" />
            </div>
          )}
          <p className="px-1 text-[11px] leading-relaxed text-muted">
            {rankings.nextSeason.season.label} 赛季历史列参考：停办列只扣不补，更名列按继任赛事档期预估；点击行查看球员明细。
          </p>
        </>
      )}

      {/* 图例与规则：默认折叠，渐进披露 */}
      <details className="card-soft px-3.5 py-2.5 text-[11.5px] text-muted">
        <summary className="cursor-pointer list-none font-semibold text-ink2">
          图例与说明 <span className="ml-1 font-normal text-muted">色块 = 待扣金额 · 0 = 参赛 0 分 · – = 未参赛 · 0* = 仅奖金不计分</span>
        </summary>
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 leading-relaxed">
          <span className="inline-flex items-center gap-1">
            <span className="heat-cell heat-2 !min-w-0 !px-1.5 !py-0.5 !text-[10px]">5.4k</span>
            <span className="heat-cell heat-4 !min-w-0 !px-1.5 !py-0.5 !text-[10px]">35k</span>
            <span className="heat-cell heat-5 !min-w-0 !px-1.5 !py-0.5 !text-[10px]">100k</span>
          </span>
          <span><span className="cell-prize-only !min-w-0 !px-1.5 !py-0.5 !text-[10px]">0*</span> 种子/高排位首轮出局只拿奖金不计积分</span>
          <span><span className="heat-cell cell-zero !min-w-0 !px-1 !py-0 !text-[11px]">0</span> 参赛但 0 分</span>
          <span><span className="heat-cell cell-blank !min-w-0 !px-1 !py-0 !text-[12px]">–</span> 未参赛 / 无待扣</span>
          <span><span className="text-muted underline decoration-dotted">–</span> 积分重置</span>
          <span><span className="text-gold">†</span> 遗留特例（如 2025 世锦赛业余冠军）</span>
          <span><Lock className="inline h-3 w-3 text-gold" /> 已提前锁定 / 已计入的资格赛保底</span>
          <span><span className="pill cell-disc-badge border !text-[9px]">停办</span> 只扣不补</span>
          <span><span className="pill border border-info/40 bg-info/10 !text-[9px] text-info">更名</span> 更名续办</span>
          <span><span className="pill border border-gold/40 bg-gold/10 !text-[9px] text-gold">待定</span> 待确认到期</span>
        </div>
      </details>

      <p className="px-1 pt-1 text-[10.5px] text-muted">
        <SourceCredit prefix="逐站积分与历史列基于 snooker.org 数据整理 ·" />
      </p>
    </div>
  )
}
