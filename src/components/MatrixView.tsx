import { useEffect, useMemo, useState } from 'react'
import { HelpCircle, Lock } from 'lucide-react'
import type { DefendingCell, RankingsDoc, Player, RankMode } from '../types'
import { cx, fmtCompact, fmtMoney, fmtMonthDay, fmtSignedMoney, heatLevel, playerName, rankDeltaMeta } from '../lib/format'
import { cellDefending, cellLocked, modeEvents, nodeProjection } from '../lib/simulate'
import { showToast } from '../lib/toast'
import { EmptyState, Flag, RankDelta } from './ui'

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
    ? '下一站两年前同站所得，开打结算后扣出（当前正式榜尚未扣除）'
    : ev.discontinued
      ? '按原结束日 + 2 年 ~预估到期扣出（停办 · 纯扣无补）'
      : ev.estimated
        ? ev.renamed
          ? `按更名后档期 ~预估到期扣出（更名续办${ev.successor?.nameZh ? `：${ev.successor.nameZh}` : ''}，待赛历确认）`
          : '按原结束日 + 2 年 ~预估到期扣出（待赛历确认）'
        : '两年前同站所得，本站结束后扣出'
  switch (cell.kind) {
    case 'points':
      return `扣除 ${label}：£${cell.points.toLocaleString('en-US')}（${when}）`
    case 'zero':
      return `${label}：参赛但 0 分，不产生待扣`
    case 'prize_only':
      return `0*：${label} 作为种子/高排位选手首轮出局，只拿奖金不计排名积分 → 后续不扣除`
    case 'carryover':
      return `${label} 遗留积分 £${cell.points.toLocaleString('en-US')}${cell.note ? `\n${cell.note}` : ''}`
    case 'reset':
      return `积分重置：${label} 的旧积分${cell.oldPoints ? ` £${cell.oldPoints.toLocaleString('en-US')}` : ''} 已不再计入滚动总分，不产生待扣`
    default:
      return `${label}：未参赛 / 无积分，不产生待扣`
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
            `0*：${ev.deducts?.labelZh ?? '两年前同站'} 中，该选手作为种子/高排位选手首轮出局——只拿奖金、不计排名积分，因此本站结束后不会扣除任何积分（区别于普通 0 = 参赛/未参赛但 0 分）。`,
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
      <span className={cx('heat-cell cell-zero', dim)} title={cellTitle(cell, ev)}>
        0
      </span>
    )
  }
  return (
    <span className={cx('heat-cell cell-blank', dim)} title={cellTitle(cell, ev)}>
      —
    </span>
  )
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
}) {
  if (ev.discontinued) {
    return <span className="pill cell-disc-badge border text-[9px]">{ev.badgeZh ?? '停办 · 纯扣无补'}</span>
  }
  if (ev.estimated && ev.renamed) {
    return (
      <span className="pill border border-info/45 bg-info/10 text-[9px] text-info">
        {ev.badgeZh ?? `更名续办（${ev.successor?.nameZh ?? '新赛事'}）`}
      </span>
    )
  }
  if (ev.estimated) {
    return <span className="pill border border-gold/45 bg-gold/10 text-[9px] text-gold">{ev.badgeZh ?? '待确认到期'}</span>
  }
  if (ev.renamed && ev.renamedFrom) {
    return (
      <span className="pill border border-info/45 bg-info/10 text-[9px] text-info">
        含{ev.renamedFrom.shortZh || ev.renamedFrom.nameZh}更名续办
      </span>
    )
  }
  return null
}

export function MatrixView({
  rankings,
  players,
  mode,
  onOpenPlayer,
  onResetFilters,
}: {
  rankings: RankingsDoc
  players: Player[]
  mode: RankMode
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
  // the node index means different things in the two modes (0 = 当前正式 vs 当前临时)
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
          ? `当前：当前正式（template=31 · ${officialNote}）—— 下一站 ${ce.nameZh} 尚未开打：未扣两年前同站分、未加本站保底；节点「${nodeLabel(1)}」= 下站临时（template=35）口径`
          : '当前：当前正式（template=31 官方世界排名）'
      }
      if (ce) {
        return ce.inProgress
          ? `当前：${ce.nameZh}进行中（template=35 实时口径，已按本站结算：扣两年前同站 + 计入本站所得/保底）`
          : `当前：${ce.nameZh}开杆前（template=35 活跃列已按本站结算：扣两年前同站 + 计入资格赛保底/已得）`
      }
      return '当前：template=35 实时口径'
    }
    if (k === totalNodes) return '赛季末：世锦赛结束后（= template=42 赛季末底盘，已用 £0 校验）'
    const ev = events[k - 1]
    if (ev.activeOfficial && ce) {
      return `扣至「${ev.nameZh}」开打结算后：= 下站临时（template=35）口径（扣两年前同站 + 计入本站已得/保底）`
    }
    if (ev.discontinued || ev.estimated) {
      return `扣至「${ev.nameZh}」~预估到期（${ev.cutoffDate}）：停办/未公布站只扣两年前积分、无新赛事可补分`
    }
    return `扣至「${ev.nameZh}」结束后：假设该站及之前各站仅结算当前已锁定保底、不计其他新增积分`
  }

  const nextEvents = rankings.nextSeason.events
  const discCount = events.filter((e) => e.discontinued).length
  const officialNote = rankings.officialNote || '官方世界排名'
  const activeNote = ce ? (
    off ? (
      <>
        <span className="font-bold text-ink">{ce.nameZh}</span>
        <span className="text-muted">
          {ce.datesLabel}
          {ce.deductedFrom ? ` · 待扣 ${ce.deductedFrom.labelZh}` : ''}
          {' '}· 当前正式（template=31）：下一站尚未开打，首列即「下一待扣」，显示两年前同站真实待扣与本站资格赛保底/已得（后者已在临时口径计入）；
          切到「下站临时」查看已预结算的后续 {baseEvents.length} 站。终点均为 template=42 底盘。
        </span>
      </>
    ) : (
      <>
        <span className="font-bold text-ink">{ce.nameZh}</span>
        <span className="text-muted">
          {ce.datesLabel}
          {ce.deductedFrom ? ` · 已扣 ${ce.deductedFrom.labelZh}` : ''}
          {' '}· 本站已得/资格赛保底已计入实时总分，不再列作待扣列；下方 {baseEvents.length} 站为后续待扣
          {discCount > 0 ? `（含 ${discCount} 站停办 · 纯扣无补）` : ''}。
        </span>
      </>
    )
  ) : null

  return (
    <div className="space-y-3">
      {/* scope switch */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="segmented" role="tablist" aria-label="矩阵范围">
          <button type="button" role="tab" aria-selected={scope === 'current'} data-active={scope === 'current'} onClick={() => setScope('current')}>
            本赛季剩余（{events.length} 站）
          </button>
          <button type="button" role="tab" aria-selected={scope === 'next'} data-active={scope === 'next'} onClick={() => setScope('next')}>
            下一赛季初（{rankings.nextSeason.season.label} · {nextEvents.length} 站）
          </button>
        </div>
        <div className="hidden text-[11.5px] text-muted sm:block">单位：£ · 悬停看精确金额与说明 · 点击 0* 看规则</div>
      </div>

      {scope === 'current' ? (
        <>
          {ce && (
            <>
              <div className="card-soft hidden flex-wrap items-center gap-x-2 gap-y-1 px-3.5 py-2.5 text-[12px] leading-relaxed text-ink2 md:flex" data-testid="active-event-note">
                <span className="pill border border-brand/45 bg-brand/15 text-brandtext">
                  {off ? 'T31 当前正式 · 下一待扣' : `T35 活跃站${ce.inProgress ? ' · 进行中' : ' · 下一站'}`}
                </span>
                {activeNote}
              </div>
              <details className="card-soft px-3.5 py-2 text-[12px] text-ink2 md:hidden" data-testid="active-event-note-mobile">
                <summary className="flex cursor-pointer list-none items-center gap-1.5 text-[12px] font-semibold text-ink2">
                  <HelpCircle className="h-3.5 w-3.5 shrink-0 text-gold" />
                  {off ? `口径说明 · 当前正式：首列 ${ce.shortZh} 为「下一待扣」` : `口径说明 · T35 活跃站已结算（${ce.nameZh}）`}
                </summary>
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5 leading-relaxed text-muted">
                  <span className="pill border border-brand/45 bg-brand/15 text-brandtext">
                    {off ? 'T31 当前正式 · 下一待扣' : `T35 活跃站${ce.inProgress ? ' · 进行中' : ' · 下一站'}`}
                  </span>
                  {activeNote}
                </div>
              </details>
            </>
          )}
          {/* node stepper */}
          <div className="card px-3 py-3 sm:px-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-display text-[13px] font-bold uppercase tracking-[0.1em] text-ink2">时间节点 · 扣至</span>
              <div className="relative min-w-0 flex-1">
                <div className="node-scroller scroll-thin -mx-1 flex items-center gap-1 overflow-x-auto px-1 py-0.5">
                  {Array.from({ length: totalNodes + 1 }, (_, k) => k).map((k) => (
                    <button
                      key={k}
                      type="button"
                      title={nodeTitle(k)}
                      onClick={() => setNode(k)}
                      data-active={activeNode === k}
                      data-testid={`node-chip-${k}`}
                      className={cx('chip node-chip shrink-0', k === totalNodes && 'border-gold/40')}
                    >
                      {nodeLabel(k)}
                    </button>
                  ))}
                </div>
                <div className="scroll-fade-r" aria-hidden="true" />
              </div>
            </div>
            {/* desktop: full explanatory line */}
            <div className="mt-2 hidden flex-wrap items-center gap-x-3 gap-y-1.5 text-[12px] text-ink2 md:flex">
              <span className="font-bold text-ink">{nodeTitle(activeNode)}</span>
              {atEnd ? (
                <span className={cx('pill border', endConsistent ? 'border-accent/40 bg-accent/12 text-accent' : 'border-danger/50 bg-danger/12 text-danger')}>
                  {endConsistent ? `✓ 与 template=42 赛季末底盘 £0 误差一致（${rankings.players.length} 人）` : '⚠ 与 template=42 底盘存在差异，请查看对账明细'}
                </span>
              ) : (
                <span className="text-muted">
                  较当前{off ? '正式' : '实时'}口径：{nodeStats.moved} 人位次变化
                  {nodeStats.riser ? ` · 最大升幅 ${playerName(nodeStats.riser.p)} ▲${nodeStats.riser.d}` : ''}
                  {nodeStats.faller ? ` · 最大降幅 ${playerName(nodeStats.faller.p)} ▼${-nodeStats.faller.d}` : ''}
                </span>
              )}
            </div>
            {/* mobile: keep the first screen slim — long explanation folded behind 口径说明 */}
            <div className="mt-2 space-y-1.5 text-[12px] text-ink2 md:hidden">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                {atEnd ? (
                  <span className={cx('pill border', endConsistent ? 'border-accent/40 bg-accent/12 text-accent' : 'border-danger/50 bg-danger/12 text-danger')}>
                    {endConsistent ? '✓ 与 template=42 底盘 £0 一致' : '⚠ 与 template=42 底盘有差异'}
                  </span>
                ) : (
                  <span className="text-[11.5px] text-muted">较当前{off ? '正式' : '实时'}口径：{nodeStats.moved} 人位次变化</span>
                )}
              </div>
              <details className="node-help">
                <summary className="inline-flex cursor-pointer list-none items-center gap-1 text-[11.5px] font-semibold text-ink2">
                  <HelpCircle className="h-3.5 w-3.5 text-gold" />
                  口径说明
                </summary>
                <div className="mt-1 text-[11.5px] leading-relaxed text-muted">
                  {nodeTitle(activeNode)}；色块 = 两年前同站待扣，<b className="text-ink2">0</b> = 参赛 0 分，<b className="text-ink2">—</b> = 未参赛 / 无积分，
                  <b className="text-warn">0*</b> = 种子首轮出局只拿奖金不计分（后续不扣）。
                </div>
              </details>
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
            <div className="card relative overflow-hidden">
              <div className="scroll-thin sticky-table" data-testid="matrix-scroll">
                <table className="tbl matrix-table border-collapse text-[12.5px]" data-testid="matrix-table">
                  <thead>
                    <tr>
                      <th data-sticky="rank" className="sticky-col sticky-col-rank text-center font-display text-[13px] font-bold uppercase tracking-[0.08em]" title={`按当前节点重算的模拟位次（较当前${off ? '正式' : '临时'}排名升降）`}>
                        位次
                      </th>
                      <th data-sticky="name" className="sticky-col sticky-col-name text-left font-display text-[13px] font-bold uppercase tracking-[0.08em]">选手</th>
                      <th className="hidden min-w-[84px] text-right md:table-cell" title={`节点总积分（${nodeTitle(activeNode)}）`}>
                        节点总分
                      </th>
                      <th className="hidden min-w-[72px] text-right md:table-cell" title={`节点总分 − 当前${off ? '正式' : '实时'}积分（保底口径下的变化）`}>
                        {off ? '较正式' : '较实时'}
                      </th>
                      {events.map((ev, j) => (
                        <th
                          key={ev.slug}
                          data-col={ev.slug}
                          data-active-official={ev.activeOfficial || undefined}
                          className={cx('matrix-ev-th min-w-[94px] text-center align-bottom', j === activeNode && 'border-b-2 border-b-accent')}
                          title={
                            ev.activeOfficial
                              ? `${ev.nameZh} ${ev.datesLabel}\n下一站尚未开打（当前正式 template=31）：首列为「下一待扣」\n待扣：${ev.deducts?.labelZh ?? '—'}（两年前同站）\n${j < activeNode ? '已结算' : '下一待扣'}`
                              : `${ev.nameZh} ${ev.datesLabel}\n${ev.discontinued ? '停办 · 纯扣无补（不在赛历）' : ev.renamed ? `更名续办（${ev.successor?.nameZh ?? '新赛事'}，待下季赛历确认）` : ev.estimated ? '待确认到期（赛历未列出）' : `${ev.venue}, ${ev.city}, ${ev.countryZh}`}\n扣除：${ev.deducts?.labelZh ?? '—'}（两年前同站）\n${j < activeNode ? '已按保底口径结算（已扣除）' : j === activeNode ? '下一待扣' : '待扣'}`
                          }
                        >
                          <div className="flex flex-col items-center gap-0.5 leading-tight">
                            <span className="flex flex-wrap items-center justify-center gap-x-1 gap-y-0.5 text-[12px] font-extrabold text-ink">
                              {ev.shortZh}
                              {j === activeNode && <span className="rounded bg-brand px-1 py-px text-[9px] font-bold tracking-wide text-white">下一待扣</span>}
                            </span>
                            <span className="num text-[10px] font-medium text-muted">
                              {ev.discontinued || ev.estimated ? `~${fmtMonthDay(ev.cutoffDate || ev.end)} 到期` : `${fmtMonthDay(ev.start)}–${fmtMonthDay(ev.end)}`}
                            </span>
                            {statusBadge(ev) ?? (
                              <span className="truncate text-[10px] font-medium text-muted">{ev.city}</span>
                            )}
                            <span className="th-deduct text-[10px] font-semibold text-gold/90">扣 {ev.deducts ? `${ev.deducts.editionYear} ${ev.shortZh}` : '—'}</span>
                            {ev.lockedPlayers > 0 && (ev.activeOfficial ? (
                              <span
                                className="pill border border-gold/40 bg-gold/10 text-[9px] text-gold"
                                title={`${ev.lockedPlayers} 人已在「下站临时」口径计入本站 ${ev.start.slice(0, 4)} 资格赛保底/已得，合计 ${fmtMoney(ev.lockedTotal)}（当前正式榜 template=31 尚未计入；开打结算时加入）`}
                              >
                                <Lock className="h-2.5 w-2.5" />已含 {ev.lockedPlayers}
                              </span>
                            ) : (
                              <span className="pill border border-gold/40 bg-gold/10 text-[9px] text-gold" title={`${ev.lockedPlayers} 人已提前锁定本站 ${ev.start.slice(0, 4)} 保底，合计 ${fmtMoney(ev.lockedTotal)}（已计入赛季末底盘，尚未计入实时总分）`}>
                                <Lock className="h-2.5 w-2.5" />锁定 {ev.lockedPlayers}
                              </span>
                            ))}
                          </div>
                        </th>
                      ))}
                      <th className="hidden min-w-[80px] text-right md:table-cell" title="尚未结算的各站待扣分合计（不含已扣）">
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
                          <td className="sticky-col sticky-col-rank text-center" title={`节点位次 #${row.rank} · 当前${off ? `正式 #${p.officialRank}` : `临时 #${p.provisionalRank}`}（${rd.dir === 'up' ? '上升' : rd.dir === 'down' ? '下降' : '不变'}）`}>
                            <div className="num text-[13px] font-extrabold leading-none text-ink md:text-[15px]">{row.rank}</div>
                            <RankDelta delta={row.rankDelta} className="mt-0.5 md:mt-1" />
                          </td>
                          <td className="sticky-col sticky-col-name">
                            <div className="sticky-name-inner">
                              <div className="flex items-start gap-1.5 md:items-center md:gap-2">
                                <span className="mt-px shrink-0 md:mt-0"><Flag code={p.flag} /></span>
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-1 md:gap-1.5">
                                    <span className="text-[12px] font-bold leading-[1.15] text-ink md:truncate md:text-[13px]">{playerName(p)}</span>
                                    {p.pointsReset && <span className="pill hidden border border-line bg-panel2 text-[9px] text-muted md:inline-flex" title="积分重置：两年前旧积分已不再计入滚动总分">重置</span>}
                                    {p.lockedGuaranteed > 0 && (
                                      <span className="pill hidden border border-gold/40 bg-gold/10 text-[9px] text-gold md:inline-flex" title={`已提前锁定保底 ${fmtMoney(p.lockedGuaranteed)}`}>
                                        <Lock className="h-2.5 w-2.5" />
                                        {fmtCompact(p.lockedGuaranteed)}
                                      </span>
                                    )}
                                  </div>
                                  <div className="hidden truncate text-[10.5px] text-muted md:block">{p.hasZh ? p.nameEn : p.countryZh}</div>
                                  <div className="num flex flex-wrap items-center gap-x-1 text-[10.5px] font-bold leading-tight text-ink2 md:hidden">
                                    <span>{fmtMoney(row.total)}</span>
                                    {row.deltaVsLive !== 0 && (
                                      <span className={row.deltaVsLive > 0 ? 'text-accent' : 'text-danger'}>{fmtSignedMoney(row.deltaVsLive)}</span>
                                    )}
                                  </div>
                                </div>
                              </div>
                            </div>
                          </td>
                          <td className="num hidden text-right text-[13px] font-extrabold text-ink md:table-cell md:text-[13.5px]">{fmtMoney(row.total)}</td>
                          <td className={cx('num hidden text-right text-[12px] font-bold md:table-cell', row.deltaVsLive > 0 ? 'text-accent' : row.deltaVsLive < 0 ? 'text-danger' : 'text-muted')}>
                            {row.deltaVsLive === 0 ? '—' : fmtSignedMoney(row.deltaVsLive)}
                          </td>
                          {events.map((ev, j) => {
                            const locked = cellLocked(p, j, mode)
                            const defCell = cellDefending(p, j, mode)
                            return (
                              <td key={ev.slug} className={cx('text-center', j < activeNode && 'bg-panel2/30')}>
                                <div className="flex flex-col items-center gap-0.5">
                                  <DefCell cell={defCell} ev={ev} settled={j < activeNode} />
                                  {locked && locked.points > 0 && (
                                    <span
                                      className="inline-flex items-center gap-0.5 text-[9.5px] font-bold text-gold"
                                      title={
                                        ev.activeOfficial
                                          ? `已在「下站临时」口径计入 ${ev.nameZh} ${ev.start.slice(0, 4)} 保底/已得 ${fmtMoney(locked.points)}（${locked.status === 'still_in' ? '仍在签表内' : '资格赛已锁定'}）\n已计入下站临时实时总分 ✓ · 当前正式榜（template=31）尚未计入 ✗`
                                          : `已提前锁定 ${ev.nameZh} ${ev.start.slice(0, 4)} 保底 ${fmtMoney(locked.points)}（${locked.status === 'still_in' ? '仍在签表内' : '资格赛已锁定'}）\n已计入赛季末底盘 ✓ · 尚未计入实时总分 ✗`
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
                          <td className="num hidden text-right text-[12.5px] font-bold text-warn md:table-cell">
                            {row.remainingDefending > 0 ? fmtMoney(row.remainingDefending) : <span className="text-muted/70">—</span>}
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
          <div className="card border-gold/30 px-4 py-3 text-[12.5px] leading-relaxed text-ink2">
            <span className="font-bold text-gold">{rankings.nextSeason.season.label} 赛季 · 历史列驱动参考视角</span>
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
            <div className="card relative overflow-hidden">
              <div className="scroll-thin sticky-table" data-testid="matrix-next-scroll">
                <table className="tbl matrix-table border-collapse text-[12.5px]" data-testid="matrix-next-table">
                  <thead>
                    <tr>
                      <th data-sticky="rank" className="sticky-col sticky-col-rank text-center font-display text-[13px] font-bold uppercase tracking-[0.08em]">临时排名</th>
                      <th data-sticky="name" className="sticky-col sticky-col-name text-left font-display text-[13px] font-bold uppercase tracking-[0.08em]">选手</th>
                      {nextEvents.map((ev) => (
                        <th
                          key={ev.slug}
                          data-col={ev.slug}
                          className="matrix-ev-th min-w-[104px] text-center align-bottom"
                          title={`${ev.nameZh} ${ev.datesLabel}\n${ev.discontinued ? '停办 · 纯扣无补（不在赛历）' : ev.renamed ? `更名续办（${ev.successor?.nameZh ?? '新赛事'}，待下季赛历确认）` : ev.estimated ? '待确认到期（赛历未列出）' : `${ev.venue ?? ''}, ${ev.city}, ${ev.countryZh}`}\n届时扣除：${ev.deducts?.labelZh ?? '—'}（2025/26 同站积分）${ev.noteZh ? `\n${ev.noteZh}` : ''}`}
                        >
                          <div className="flex flex-col items-center gap-0.5 leading-tight">
                            <span className="text-[12px] font-extrabold text-ink">{ev.shortZh}</span>
                            <span className="num text-[10px] font-medium text-muted">
                              {ev.discontinued || ev.estimated ? `~${fmtMonthDay(ev.cutoffDate || ev.end)} 到期` : `${fmtMonthDay(ev.start)}–${fmtMonthDay(ev.end)}`}
                            </span>
                            {statusBadge(ev) ?? (
                              <span className="truncate text-[10px] font-medium text-muted">{ev.city || '—'}</span>
                            )}
                            <span className="th-deduct text-[10px] font-semibold text-gold/90">扣 {ev.deducts?.labelZh ?? '—'}</span>
                          </div>
                        </th>
                      ))}
                      <th className="hidden min-w-[80px] text-right md:table-cell">参考待扣合计</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((p) => {
                      const total = p.nextDefending.reduce((s, c) => s + (c?.points ?? 0), 0)
                      return (
                        <tr key={p.id} className="row-hover" onClick={() => onOpenPlayer(p.id)}>
                          <td className="sticky-col sticky-col-rank text-center">
                            <span className="num text-[13px] font-extrabold text-ink md:text-[15px]">{p.provisionalRank}</span>
                            <div><RankDelta delta={p.rankChange} className="mt-0.5 md:mt-1" /></div>
                          </td>
                          <td className="sticky-col sticky-col-name">
                            <div className="sticky-name-inner">
                              <div className="flex items-start gap-1.5 md:items-center md:gap-2">
                                <span className="mt-px shrink-0 md:mt-0"><Flag code={p.flag} /></span>
                                <div className="min-w-0 flex-1">
                                  <div className="text-[12px] font-bold leading-[1.15] text-ink md:truncate md:text-[13px]">{playerName(p)}</div>
                                  <div className="hidden truncate text-[10.5px] text-muted md:block">{p.hasZh ? p.nameEn : p.countryZh}</div>
                                  <div className="num text-[10.5px] font-bold leading-tight text-warn md:hidden">
                                    {total > 0 ? fmtMoney(total) : <span className="text-muted/70">—</span>}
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
                          <td className="num hidden text-right text-[12.5px] font-bold text-warn md:table-cell">
                            {total > 0 ? fmtMoney(total) : <span className="text-muted/70">—</span>}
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
      )}

      {/* legend */}
      <div className="card-soft flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 text-[11.5px] text-muted">
        <span className="font-bold text-ink2">热力色阶（待扣金额）</span>
        <span className="inline-flex items-center gap-1">
          <span className="heat-cell heat-2 !min-w-0 !px-1.5 !text-[10px]">5.4k</span>
          <span className="heat-cell heat-3 !min-w-0 !px-1.5 !text-[10px]">13.2k</span>
          <span className="heat-cell heat-4 !min-w-0 !px-1.5 !text-[10px]">35k</span>
          <span className="heat-cell heat-5 !min-w-0 !px-1.5 !text-[10px]">100k</span>
          <span className="heat-cell heat-6 !min-w-0 !px-1.5 !text-[10px]">500k</span>
        </span>
        <span><span className="cell-prize-only !min-w-0 !px-1.5 !text-[10px]">0*</span> 种子/高排位首轮出局：只拿奖金不计积分，后续不扣</span>
        <span><span className="heat-cell cell-zero !min-w-0 !px-1.5 !text-[10px]">0</span> 参赛 0 分 · <span className="heat-cell cell-blank !min-w-0 !px-1.5 !text-[10px]">—</span> 未参赛 / 无积分</span>
        <span><span className="text-gold">†</span> 遗留积分特例（如 2025 世锦赛业余冠军）</span>
        <span><span className="text-muted underline decoration-dotted">–</span> 积分重置（旧积分不再计入）</span>
        <span><Lock className="inline h-3 w-3 text-gold" /> 已提前锁定的资格赛保底（计入赛季末底盘，未计入实时总分；仅晚于 T35 活跃列的赛事）</span>
        <span className={cx('pill border text-[10px]', 'cell-disc-badge')}>停办 · 纯扣无补</span>
        <span>确认停办的历史列：按原结束日 + 2 年 ~预估到期，只扣不补（What-If 不参与加分）</span>
        <span><span className="pill border border-info/45 bg-info/10 text-[10px] text-info">更名续办（深圳公开赛）</span> 迁址/更名：按新赛事当前档期 ~预估到期，下季赛历公布后自动并入新赛事列</span>
        <span className="text-muted/90">
          {off
            ? '「下一待扣」= 当前节点之后最近要扣的列；当前正式口径下首列即下一站（重新纳入矩阵），节点 1 起与下站临时一致；已结算列的色块会淡出；锁定数标在对应待扣格下方。'
            : '「下一待扣」= 当前节点之后最近要扣的列（T35 活跃站已单独结算）；已结算列的色块会淡出；锁定数标在对应待扣格下方。'}
        </span>
      </div>
    </div>
  )
}
