import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, FlaskConical, Plus, Search, ShieldAlert, ShieldCheck, Trophy, Wand2, X } from 'lucide-react'
import type { DrawsDoc, Player, RankingsDoc, RankMode } from '../types'
import { cx, fmtBeijingShort, fmtMoney, fmtSignedMoney, playerName } from '../lib/format'
import { matchesQuery } from '../lib/search'
import { applyAssumptions, matchWinnerAssumption, type Assumption, type SimResult } from '../lib/simulate'
import {
  constraintInfo,
  evaluateStageOptions,
  shortPlayerLabel,
  stageShortLabel,
  validateAssumptions,
  type AssumptionCheck,
  type ConflictItem,
  type FixSuggestion,
  type PrizeStageLite,
} from '../lib/drawConstraints'
import { showToast } from '../lib/toast'
import { useModalA11y } from '../lib/useModalA11y'
import { Flag, RankDelta, SourceCredit } from './ui'

interface EventOption {
  key: string
  scope: 'current' | 'remaining'
  slug: string
  nameZh: string
  label: string
  stages: PrizeStageLite[]
}

function PlayerPicker({
  players,
  value,
  onChange,
}: {
  players: Player[]
  value: number | null
  onChange: (id: number | null) => void
}) {
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const boxRef = useRef<HTMLDivElement>(null)
  const selected = players.find((p) => p.id === value) || null

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [])

  const list = useMemo(() => {
    const arr = q.trim() ? players.filter((p) => matchesQuery(p, q)) : players
    return arr.slice(0, 40)
  }, [players, q])

  return (
    <div ref={boxRef} className="relative min-w-0 flex-1">
      {selected ? (
        <div className="flex h-10 items-center justify-between gap-2 rounded-none border border-line bg-panel px-3">
          <span className="flex min-w-0 items-center gap-2 text-[13px] font-semibold text-ink">
            <Flag code={selected.flag} />
            <span className="truncate">{playerName(selected)}</span>
            <span className="truncate text-[11px] font-normal text-muted">{selected.nameEn}</span>
          </span>
          <button type="button" onClick={() => { onChange(null); setOpen(true) }} className="text-muted hover:text-ink" aria-label="更换球员">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ) : (
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
          <input
            value={q}
            onChange={(e) => { setQ(e.target.value); setOpen(true) }}
            onFocus={() => setOpen(true)}
            placeholder="选择球员：中文 / 英文 / 拼音 / 首字母"
            className="h-10 w-full rounded-none border border-line bg-panel px-9 text-[13px] text-ink outline-none placeholder:text-muted focus:border-brand/60"
            aria-label="搜索并选择球员"
            data-testid="whatif-player-input"
          />
        </div>
      )}
      {open && !selected && (
        <div className="scroll-thin absolute left-0 right-0 top-[calc(100%+6px)] z-50 max-h-64 overflow-y-auto rounded-none border border-line2 bg-panel3 p-1">
          {list.length === 0 && <div className="px-3 py-3 text-[12.5px] text-muted">没有匹配的球员</div>}
          {list.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => { onChange(p.id); setOpen(false); setQ('') }}
              className="flex w-full items-center justify-between gap-2 rounded-none px-2.5 py-2 text-left text-[12.5px] hover:bg-panel2"
            >
              <span className="flex min-w-0 items-center gap-2">
                <span className="num w-6 shrink-0 text-right text-[10.5px] text-muted">#{p.provisionalRank}</span>
                <Flag code={p.flag} />
                <span className="truncate font-semibold text-ink">{playerName(p)}</span>
                <span className="truncate text-[11px] text-muted">{p.nameEn}</span>
              </span>
              <span className="num shrink-0 text-[11px] text-muted">{fmtMoney(p.liveTotal)}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

function ImpactTable({
  rows,
  mode,
  onOpenPlayer,
  conflictPlayerIds,
}: {
  rows: { p: Player; sim: SimResult }[]
  mode: RankMode
  onOpenPlayer: (id: number) => void
  conflictPlayerIds: number[]
}) {
  if (rows.length === 0) return null
  const off = mode === 'official'
  const isConflict = (id: number) => conflictPlayerIds.includes(id)
  return (
    <>
      <div className="sheet hidden md:block">
        <div className="scroll-thin overflow-x-auto">
          <table className="tbl w-full min-w-[560px] border-collapse text-[12px]" data-testid="whatif-impact-table">
            <thead>
              <tr>
                <th className="text-left">选手</th>
                <th className="text-right">{off ? '正式积分' : '预览积分'}</th>
                <th className="text-right">位次</th>
                <th className="text-right">赛季末底盘</th>
                <th className="text-right">底盘位次</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ p, sim }) => {
                const baseTotal = off ? (p.officialTotal ?? p.liveTotal) : p.liveTotal
                const baseRank = off ? (p.officialRank ?? p.provisionalRank) : p.provisionalRank
                const conflict = isConflict(p.id)
                return (
                  <tr
                    key={p.id}
                    className={cx('row-hover', conflict && 'whatif-conflict-row')}
                    data-testid={`impact-row-${p.id}`}
                    data-conflict={conflict ? 'true' : undefined}
                    onClick={() => onOpenPlayer(p.id)}
                  >
                    <td>
                      <div className="flex items-center gap-2">
                        <Flag code={p.flag} />
                        <span className="font-semibold text-ink">{playerName(p)}</span>
                        {conflict && (
                          <span className="pill border border-danger/45 bg-danger/10 !text-[9px] font-bold text-danger">冲突</span>
                        )}
                      </div>
                    </td>
                    <td className="text-right">
                      <div className="num flex items-baseline justify-end gap-1.5">
                        <span className="text-[11px] text-muted line-through">{fmtMoney(baseTotal)}</span>
                        <span className="text-[13px] font-bold text-ink">{fmtMoney(sim.liveTotal)}</span>
                      </div>
                      {sim.liveDelta !== 0 && (
                        <div className={cx('num text-[10.5px] font-semibold', sim.liveDelta > 0 ? 'text-accent' : 'text-danger')}>{fmtSignedMoney(sim.liveDelta)}</div>
                      )}
                    </td>
                    <td className="text-right">
                      <div className="inline-flex items-baseline gap-1">
                        <span className="num text-[12.5px] font-bold text-ink">#{sim.liveRank}</span>
                        <RankDelta delta={sim.liveRankDelta} />
                      </div>
                    </td>
                    <td className="text-right">
                      <div className="num flex items-baseline justify-end gap-1.5">
                        <span className="text-[11px] text-muted line-through">{fmtMoney(p.floorTotal)}</span>
                        <span className="text-[13px] font-bold text-ink">{fmtMoney(sim.floorTotal)}</span>
                      </div>
                      {sim.floorDelta !== 0 && (
                        <div className={cx('num text-[10.5px] font-semibold', sim.floorDelta > 0 ? 'text-accent' : 'text-danger')}>{fmtSignedMoney(sim.floorDelta)}</div>
                      )}
                    </td>
                    <td className="text-right">
                      <div className="inline-flex items-baseline gap-1">
                        <span className="num text-[12.5px] font-bold text-ink">#{sim.floorRank}</span>
                        <RankDelta delta={sim.floorRankDelta} />
                      </div>
                      {sim.liveRankDelta !== 0 && <div className="num text-[10px] text-muted">原 #{baseRank}</div>}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>

      <ul className="space-y-1.5 md:hidden">
        {rows.map(({ p, sim }) => {
          const off = mode === 'official'
          const conflict = isConflict(p.id)
          return (
            <li key={p.id}>
              <button
                type="button"
                onClick={() => onOpenPlayer(p.id)}
                data-testid={`impact-card-${p.id}`}
                data-conflict={conflict ? 'true' : undefined}
                className={cx(
                  'w-full rounded-none border px-3 py-2.5 text-left',
                  conflict ? 'border-danger/45 bg-danger/[0.05]' : 'border-line bg-panel',
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-2">
                    <Flag code={p.flag} />
                    <span className="truncate text-[13px] font-semibold text-ink">{playerName(p)}</span>
                    {conflict && (
                      <span className="pill border border-danger/45 bg-danger/10 !text-[9px] font-bold text-danger">冲突</span>
                    )}
                  </span>
                  <span className="flex items-center gap-1 text-[11.5px] text-ink2">
                    {off ? '正式' : '预览'} <span className="num font-bold text-ink">#{sim.liveRank}</span>
                    <RankDelta delta={sim.liveRankDelta} />
                  </span>
                </div>
                <div className="mt-1.5 grid grid-cols-2 gap-2 text-[11px]">
                  <div className="flex flex-wrap items-baseline gap-x-1 gap-y-0.5">
                    <span className="text-muted">{off ? '正式积分' : '预览积分'}</span>
                    <span className="num whitespace-nowrap font-bold text-ink">{fmtMoney(sim.liveTotal)}</span>
                    {sim.liveDelta !== 0 && <span className={cx('num whitespace-nowrap font-semibold', sim.liveDelta > 0 ? 'text-accent' : 'text-danger')}>{fmtSignedMoney(sim.liveDelta)}</span>}
                  </div>
                  <div className="flex flex-wrap items-baseline justify-end gap-x-1 gap-y-0.5 text-right">
                    <span className="text-muted">底盘 #{sim.floorRank}</span>
                    <span className="num whitespace-nowrap font-bold text-ink">{fmtMoney(sim.floorTotal)}</span>
                    {sim.floorDelta !== 0 && <span className={cx('num whitespace-nowrap font-semibold', sim.floorDelta > 0 ? 'text-accent' : 'text-danger')}>{fmtSignedMoney(sim.floorDelta)}</span>}
                  </div>
                </div>
              </button>
            </li>
          )
        })}
      </ul>
    </>
  )
}

export function WhatIfView({
  rankings,
  draws,
  mode,
  assumptions,
  onAssumptionsChange,
  onOpenPlayer,
  seedPlayerId,
}: {
  rankings: RankingsDoc
  draws: DrawsDoc | null
  mode: RankMode
  assumptions: Assumption[]
  onAssumptionsChange: (next: Assumption[]) => void
  onOpenPlayer: (id: number) => void
  seedPlayerId?: number | null
}) {
  const players = rankings.players
  const ce = rankings.currentEvent
  const off = mode === 'official'
  const playersById = useMemo(() => new Map(players.map((p) => [p.id, p])), [players])
  const nameOf = useCallback(
    (id: number) => {
      const p = playersById.get(id)
      return p ? shortPlayerLabel(playerName(p)) : `#${id}`
    },
    [playersById],
  )

  const eventOptions: EventOption[] = useMemo(() => {
    const opts: EventOption[] = []
    if (ce) {
      opts.push({
        key: 'current',
        scope: 'current',
        slug: ce.slug,
        nameZh: ce.nameZh,
        label:
          mode === 'official'
            ? `下一待扣 · ${ce.nameZh}（当前正式未结算）`
            : ce.inProgress
              ? `进行中 · ${ce.nameZh}（${ce.roundZh ?? '本站'}）`
              : `下一站 · ${ce.nameZh}（${ce.datesLabel}）`,
        stages: ce.prizeTable,
      })
    }
    for (const ev of rankings.events) {
      if (ev.discontinued || (ev.status ?? 'upcoming') !== 'upcoming' || !ev.prizeTable?.length) continue
      opts.push({ key: ev.slug, scope: 'remaining', slug: ev.slug, nameZh: ev.nameZh, label: `${ev.nameZh}（${ev.datesLabel}）`, stages: ev.prizeTable })
    }
    return opts
  }, [ce, rankings.events, mode])

  const stageSourceBySlug = useMemo(() => {
    const m = new Map<string, PrizeStageLite[]>()
    if (ce) m.set(ce.slug, ce.prizeTable)
    for (const ev of rankings.events) {
      if (ev.prizeTable?.length) m.set(ev.slug, ev.prizeTable)
    }
    return m
  }, [ce, rankings.events])

  const [playerId, setPlayerId] = useState<number | null>(seedPlayerId ?? null)
  const [eventKey, setEventKey] = useState<string>(eventOptions[0]?.key ?? '')
  const [stageKey, setStageKey] = useState<string>('')
  const [stageHint, setStageHint] = useState<{ pid: number; key: string; reason: string } | null>(null)
  const selectedEvent = eventOptions.find((o) => o.key === eventKey) ?? eventOptions[0]
  const selectedSlug = selectedEvent?.slug ?? ''
  const selectedStage = selectedEvent?.stages.find((s) => s.key === stageKey) ?? selectedEvent?.stages[0]

  useEffect(() => {
    if (seedPlayerId != null) setPlayerId(seedPlayerId)
  }, [seedPlayerId])
  useEffect(() => {
    if (!eventOptions.some((o) => o.key === eventKey) && eventOptions[0]) setEventKey(eventOptions[0].key)
  }, [eventOptions, eventKey])
  useEffect(() => {
    if (selectedEvent && !selectedEvent.stages.some((s) => s.key === stageKey)) {
      setStageKey(selectedEvent.stages[0]?.key ?? '')
    }
  }, [selectedEvent, stageKey])
  useEffect(() => {
    setStageHint(null)
  }, [playerId, eventKey])

  const sim = useMemo(
    () => applyAssumptions(players, rankings.events, ce, assumptions, mode),
    [players, rankings.events, ce, assumptions, mode],
  )

  // ---- feasibility checks (bracket tree when available, otherwise quota-only) ----
  const selInfo = useMemo(() => constraintInfo(draws, selectedSlug), [draws, selectedSlug])

  const validation = useMemo(() => {
    const conflictList: ConflictItem[] = []
    const byAssumption: Record<string, AssumptionCheck> = {}
    const fixes: FixSuggestion[] = []
    const conflictPlayerSet = new Set<number>()
    const slugs = new Set<string>()
    if (selectedSlug) slugs.add(selectedSlug)
    for (const a of assumptions) if (a.eventSlug) slugs.add(a.eventSlug)
    const multi = slugs.size > 1
    for (const slug of slugs) {
      const res = validateAssumptions({
        draws,
        eventSlug: slug,
        assumptions,
        stages: stageSourceBySlug.get(slug) ?? [],
        nameOf,
      })
      const evName = slug === ce?.slug ? (ce?.nameZh ?? slug) : (rankings.events.find((e) => e.slug === slug)?.nameZh ?? slug)
      for (const c of res.conflicts) {
        conflictList.push({
          ...c,
          id: `${slug}:${c.id}`,
          message: multi ? `${evName}：${c.message}` : c.message,
        })
        c.playerIds.forEach((pid) => conflictPlayerSet.add(pid))
      }
      for (const [aid, chk] of Object.entries(res.byAssumption)) {
        const cur = byAssumption[aid] ?? { feasible: true, conflictIds: [], fixes: [] }
        cur.feasible = cur.feasible && chk.feasible
        cur.conflictIds.push(...chk.conflictIds.map((x) => `${slug}:${x}`))
        cur.fixes.push(...chk.fixes)
        byAssumption[aid] = cur
      }
      fixes.push(...res.fixes)
    }
    return {
      feasible: conflictList.length === 0,
      conflicts: conflictList,
      byAssumption,
      conflictPlayerIds: [...conflictPlayerSet],
      fixes,
    }
  }, [assumptions, ce, draws, rankings.events, selectedSlug, stageSourceBySlug, nameOf])

  const candidate = useMemo(
    () =>
      evaluateStageOptions({
        draws,
        eventSlug: selectedSlug,
        assumptions,
        playerId,
        stages: selectedEvent?.stages ?? [],
        nameOf,
      }),
    [draws, selectedSlug, assumptions, playerId, selectedEvent, nameOf],
  )
  const candidateByKey = useMemo(
    () => Object.fromEntries(candidate.options.map((o) => [o.key, o])) as Record<string, (typeof candidate.options)[number]>,
    [candidate],
  )
  const activeOpt = candidateByKey[stageKey] ?? candidate.options[0]
  const hasInfeasible = candidate.options.some((o) => !o.feasible)
  const shownStageReason =
    playerId == null
      ? null
      : stageHint && stageHint.pid === playerId
        ? stageHint.reason
        : activeOpt && !activeOpt.feasible
          ? activeOpt.reason
          : null
  const stageHintText =
    playerId == null
      ? ''
      : shownStageReason
        ? shownStageReason
        : activeOpt?.feasible
          ? hasInfeasible
            ? `所选「${stageShortLabel(activeOpt.key, activeOpt.labelZh)}」可行 · 灰色档位与现有假设冲突，点击可看原因`
            : `所选「${stageShortLabel(activeOpt.key, activeOpt.labelZh)}」可行`
          : hasInfeasible
            ? '灰色档位与现有假设冲突，点击查看原因'
            : ''

  const [showAll, setShowAll] = useState(false)
  const impactRows = useMemo(() => {
    const baseRank = (p: Player) => (mode === 'official' ? (p.officialRank ?? p.provisionalRank) : p.provisionalRank)
    return players
      .map((p) => ({ p, sim: sim.get(p.id)! }))
      .filter(({ p, sim: s }) => showAll || s.liveDelta !== 0 || s.floorDelta !== 0 || s.liveRankDelta !== 0 || s.floorRankDelta !== 0 || assumptions.some((a) => a.playerId === p.id))
      .sort((a, b) => a.sim.liveRank - b.sim.liveRank || baseRank(a.p) - baseRank(b.p))
  }, [players, sim, showAll, assumptions, mode])

  const addManual = () => {
    if (!playerId || !selectedEvent || !selectedStage) {
      showToast('请先选择球员、赛事与预计成绩。', 'warn')
      return
    }
    const chosen = candidateByKey[selectedStage.key]
    const willConflict = !!chosen && !chosen.feasible
    const a: Assumption = {
      id: `manual:${Date.now()}:${Math.random().toString(36).slice(2, 6)}`,
      scope: selectedEvent.scope,
      eventSlug: selectedEvent.slug,
      playerId,
      points: selectedStage.points,
      stageLabel: selectedStage.labelZh,
      stageKey: selectedStage.key,
      source: 'manual',
    }
    onAssumptionsChange([
      ...assumptions.filter((x) => !(x.source === 'manual' && x.scope === a.scope && x.eventSlug === a.eventSlug && x.playerId === a.playerId)),
      a,
    ])
    const pl = playersById.get(playerId)
    showToast(
      `已添加假设：${pl ? playerName(pl) : playerId} · ${selectedEvent.nameZh} · ${selectedStage.labelZh}（+${fmtMoney(selectedStage.points)}）${willConflict ? ' · 与现有假设冲突' : ''}`,
      willConflict ? 'warn' : 'ok',
    )
  }

  const applyFix = (fix: FixSuggestion) => {
    if (fix.action === 'clear') {
      onAssumptionsChange(assumptions.filter((a) => a.id !== fix.assumptionId))
      showToast(`已清除冲突项：${fix.playerName}`, 'ok')
      return
    }
    if (!fix.stageKey) return
    const target = assumptions.find((a) => a.id === fix.assumptionId)
    if (!target) return
    onAssumptionsChange(
      assumptions.map((a) =>
        a.id === fix.assumptionId
          ? {
              ...a,
              stageKey: fix.stageKey,
              stageLabel: fix.stageLabel ?? a.stageLabel,
              points: fix.points ?? a.points,
              source: a.source === 'auto' ? 'manual' : a.source,
            }
          : a,
      ),
    )
    showToast(`已调整 ${fix.playerName}：${fix.label}`, 'ok')
  }

  const drawUpdatedLabel =
    selInfo.mode === 'bracket' && draws?.event.pageGeneratedAt
      ? new Date(draws.event.pageGeneratedAt).toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai', month: 'numeric', day: 'numeric' })
      : null

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px] leading-relaxed text-ink2" data-testid="whatif-baseline">
        <span className="pill border border-brand/35 bg-brand/10 font-semibold text-brandtext">
          基准 · {off ? '正式' : '预览'}
        </span>
        <span className="text-muted">
          {off
            ? `下一站 ${ce?.nameZh ?? ''} 尚未结算：假设该站成绩时，正式积分 − 该站两年前同站待扣 + 预计所得；底盘 + 预计所得 − 该站已计保底。`
            : `已按下一站 ${ce?.nameZh ?? ''} 预结算：假设该站成绩只补「预计所得 − 已计入」差额。`}
        </span>
      </div>

      {/* 约束状态：固定签表实时校验 / 名额上限兜底 */}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px]" data-testid="constraint-status" data-mode={selInfo.mode}>
        {selInfo.mode === 'bracket' ? (
          <span className="pill border border-accent/35 bg-accent/10 font-semibold text-accent" data-testid="constraint-mode-pill">
            <ShieldCheck className="h-3 w-3" />
            {selInfo.statusText}
          </span>
        ) : (
          <span className="pill border border-warn/40 bg-warn/10 font-semibold text-warn" data-testid="constraint-mode-pill">
            <ShieldAlert className="h-3 w-3" />
            {selInfo.statusText}
          </span>
        )}
        {selInfo.hintText && (
          <span className="font-medium text-warn" data-testid="constraint-hint">
            {selInfo.hintText}
          </span>
        )}
        {selInfo.mode === 'bracket' && selectedEvent && (
          <span className="text-[11px] text-muted">
            {selectedEvent.nameZh} · {draws?.roundCount} 轮 {selInfo.matchCount} 场
            {drawUpdatedLabel ? ` · 签表更新 ${drawUpdatedLabel}` : ''}
          </span>
        )}
        {!validation.feasible && (
          <span className="pill border border-danger/45 bg-danger/10 font-semibold text-danger" data-testid="constraint-infeasible">
            当前组合不可行
          </span>
        )}
      </div>

      {ce && ce.pendingMatches.length > 0 && (
        <section className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-[13px] font-bold text-ink">{ce.nameZh} · {ce.roundZh ?? '关键对阵'} · 一键速算</h3>
            <span className="num text-[11px] text-muted">
              {ce.pendingMatches[0].bestOf ? `${ce.pendingMatches[0].bestOf} 局 ${Math.ceil(ce.pendingMatches[0].bestOf / 2)} 胜 · ` : ''}
              {ce.pendingMatches[0].scheduledBeijing ? `北京时间 ${fmtBeijingShort(ce.pendingMatches[0].scheduledBeijing)}` : ''}
            </span>
          </div>
          {ce.pendingMatches.map((m, mi) => (
            <div key={mi} className="space-y-1.5">
              {m.inProgress && m.score1 != null && m.score2 != null && (
                <div className="flex items-center gap-1.5 text-[11.5px] text-ink2">
                  <span className="pill border border-danger/30 bg-danger/10 text-danger"><i className="live-dot is-live !h-1.5 !w-1.5" />进行中</span>
                  <span>当前比分 <span className="num font-bold text-ink">{m.score1} : {m.score2}</span></span>
                </div>
              )}
              <div className="grid gap-2 sm:grid-cols-2">
                {(['player1', 'player2'] as const).map((side) => {
                  const pl = m[side]
                  const autoA = matchWinnerAssumption(ce, mi, side)
                  const active = assumptions.some((a) => a.id === autoA.id)
                  const full = playersById.get(pl.id)
                  const gain = off ? m.winnerPrize - (full?.activeDefending ?? 0) : m.winDelta[side]
                  const gainSub = off
                    ? `冠军 ${fmtMoney(m.winnerPrize)} − 同站待扣 ${fmtMoney(full?.activeDefending ?? 0)}`
                    : `冠军 ${fmtMoney(m.winnerPrize)} − 已计保底 ${fmtMoney(m.currentPoints[side])}`
                  return (
                    <button
                      key={side}
                      type="button"
                      onClick={() => {
                        if (active) onAssumptionsChange(assumptions.filter((a) => a.source !== 'auto'))
                        else onAssumptionsChange([...assumptions.filter((a) => a.source !== 'auto'), autoA])
                      }}
                      className={cx(
                        'flex items-center justify-between gap-2 rounded-none border px-3 py-2 text-left transition',
                        active ? 'border-brand bg-brand/10' : 'border-line bg-panel hover:border-line2',
                      )}
                      aria-pressed={active}
                      data-testid={`whatif-auto-${mi}-${side}`}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        {full && <Flag code={full.flag} size="lg" />}
                        <span className="min-w-0">
                          <span className="block truncate text-[13.5px] font-semibold text-ink">{playerName(pl)}</span>
                          <span className="block truncate text-[10.5px] text-muted">
                            {off ? `正式 #${full?.officialRank ?? '—'}` : `预览 #${full?.provisionalRank ?? '—'}`} · 底盘 #{full?.floorRank ?? '—'}
                          </span>
                        </span>
                      </span>
                      <span className="shrink-0 text-right">
                        <span className="flex items-center justify-end gap-1 text-[12px] font-bold text-accent">
                          <Trophy className="h-3 w-3" />
                          夺冠 +{fmtMoney(gain)}
                        </span>
                        <span className="block text-[10px] text-muted">{gainSub}</span>
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>
          ))}
        </section>
      )}

      <section className="space-y-2.5 border-t border-line pt-3">
        <div className="flex items-center gap-2">
          <Plus className="h-3.5 w-3.5 text-gold" />
          <h3 className="text-[13px] font-bold text-ink">自由推演</h3>
          <span className="text-[11px] text-muted">任意球员 × 任意站 × 预计成绩</span>
        </div>
        <div className="flex flex-col gap-2">
          <PlayerPicker players={players} value={playerId} onChange={setPlayerId} />
          <div className="flex flex-col gap-2 sm:flex-row">
            <select
              value={eventKey}
              onChange={(e) => setEventKey(e.target.value)}
              className="h-10 min-w-0 flex-1 rounded-none border border-line bg-panel px-3 text-[13px] font-medium text-ink outline-none focus:border-brand/60 md:font-semibold"
              aria-label="选择赛事"
            >
              {eventOptions.map((o) => (
                <option key={o.key} value={o.key}>{o.label}</option>
              ))}
            </select>
            <button
              type="button"
              onClick={addManual}
              className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-none bg-brand px-4 text-[13px] font-bold text-[var(--c-brand-fg)] transition hover:bg-brandhot"
            >
              <Plus className="h-4 w-4" />
              添加假设
            </button>
          </div>

          {/* 预计成绩：冲突档位淡灰显示 + 1 行白话原因 */}
          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="font-semibold text-ink2">预计成绩</span>
              <span className="num text-[10.5px] text-muted">
                {activeOpt ? `${stageShortLabel(activeOpt.key, activeOpt.labelZh)} · +${fmtMoney(activeOpt.points)}` : '选择档位'}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3" data-testid="stage-options">
              {candidate.options.map((opt) => {
                const selected = activeOpt?.key === opt.key
                const chipLabel =
                  opt.key === 'l64_seed'
                    ? '64 强（0*）'
                    : opt.key === 'l96' || opt.key === 'l128'
                      ? stageShortLabel(opt.key)
                      : opt.labelZh
                return (
                  <button
                    key={opt.key}
                    type="button"
                    data-testid={`stage-option-${opt.key}`}
                    data-feasible={opt.feasible ? 'true' : 'false'}
                    data-reason={opt.reason ?? ''}
                    aria-pressed={selected}
                    data-dimmed={!opt.feasible ? 'true' : 'false'}
                    aria-label={`${chipLabel} +${fmtMoney(opt.points)}${opt.feasible ? '' : `，冲突：${opt.reason}`}`}
                    title={opt.feasible ? `${opt.labelZh} +${fmtMoney(opt.points)}` : opt.reason ?? undefined}
                    onClick={() => {
                      setStageKey(opt.key)
                      if (!opt.feasible) setStageHint({ pid: playerId ?? -1, key: opt.key, reason: opt.reason || '与现有假设冲突' })
                      else setStageHint(null)
                    }}
                    onMouseEnter={() => {
                      if (!opt.feasible) setStageHint({ pid: playerId ?? -1, key: opt.key, reason: opt.reason || '与现有假设冲突' })
                    }}
                    onFocus={() => {
                      if (!opt.feasible) setStageHint({ pid: playerId ?? -1, key: opt.key, reason: opt.reason || '与现有假设冲突' })
                    }}
                    className={cx(
                      'flex min-w-0 items-center justify-between gap-1.5 rounded-none border px-2.5 py-2 text-left text-[11.5px] leading-tight transition',
                      !opt.feasible
                        ? selected
                          ? 'border-dashed border-danger/55 bg-danger/[0.08] text-ink2'
                          : 'border-dashed border-line2 bg-panel2/60 text-muted hover:border-line2 hover:bg-panel2'
                        : selected
                          ? 'border-brand bg-brand/10 font-semibold text-ink'
                          : 'border-line bg-panel text-ink2 hover:border-line2',
                    )}
                  >
                    <span className="min-w-0">
                      <span className="block truncate" title={opt.labelZh}>
                        {chipLabel}
                      </span>
                      {!opt.feasible && <span className="mt-0.5 block text-[9.5px] font-bold text-warn">冲突</span>}
                    </span>
                    <span className="num shrink-0 text-[11px] font-semibold text-muted">+{fmtMoney(opt.points)}</span>
                  </button>
                )
              })}
            </div>
            <p
              className={cx('min-h-[34px] text-[11px] leading-snug', shownStageReason ? 'font-medium text-warn' : 'text-muted')}
              data-testid="stage-conflict-reason"
              data-conflict={shownStageReason ? 'true' : 'false'}
            >
              {stageHintText}
            </p>
          </div>
        </div>

        {assumptions.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {assumptions.map((a) => {
              const pl = playersById.get(a.playerId)
              const s = sim.get(a.playerId)
              const ev = a.scope === 'current' ? ce : rankings.events.find((e) => e.slug === a.eventSlug)
              const isAuto = a.source === 'auto'
              const chk = validation.byAssumption[a.id]
              const chipConflict = !!chk && !chk.feasible
              const conflictItem = chipConflict ? validation.conflicts.find((c) => c.assumptionIds.includes(a.id)) : null
              const conflictMsg = conflictItem
                ? conflictItem.chipMessages?.[a.playerId] ?? conflictItem.message
                : null
              return (
                <span
                  key={a.id}
                  data-testid="assumption-chip"
                  data-conflict={chipConflict ? 'true' : 'false'}
                  data-player-id={a.playerId}
                  className={cx(
                    'inline-flex max-w-full items-center gap-1.5 rounded-none border px-2.5 py-1.5 text-[11.5px]',
                    chipConflict
                      ? 'border-danger/50 bg-danger/10'
                      : isAuto
                        ? 'border-brand/40 bg-brand/8'
                        : 'border-gold/40 bg-gold/8',
                  )}
                >
                  <span className="min-w-0">
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span className="truncate font-semibold text-ink">
                        {pl ? playerName(pl) : a.playerId} · {ev ? ev.nameZh : a.eventSlug} · {a.stageLabel ?? '自定义'}
                      </span>
                      {chipConflict && (
                        <span className="pill shrink-0 border border-danger/45 bg-danger/10 !text-[9px] font-bold text-danger" title={conflictMsg ?? undefined}>
                          冲突
                        </span>
                      )}
                    </span>
                    {s && (
                      <span className="block text-[10.5px] text-muted">
                        实时 {fmtSignedMoney(s.liveDelta)} · 底盘 {fmtSignedMoney(s.floorDelta)}
                      </span>
                    )}
                    {conflictMsg && <span className="block text-[10px] leading-snug text-danger">{conflictMsg}</span>}
                  </span>
                  <button
                    type="button"
                    onClick={() => onAssumptionsChange(isAuto ? assumptions.filter((x) => x.source !== 'auto') : assumptions.filter((x) => x.id !== a.id))}
                    className="hit-expand inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-none text-muted hover:bg-panel2 hover:text-ink"
                    aria-label="移除假设"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </span>
              )
            })}
          </div>
        )}
      </section>

      {/* 未解决冲突：明确标出不可行 + 一键调整建议 */}
      {!validation.feasible && (
        <section
          className="rounded-none border border-danger/45 bg-danger/[0.06] px-3 py-2.5 text-[12px]"
          data-testid="conflict-banner"
          role="alert"
        >
          <div className="flex flex-wrap items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-danger" />
            <span className="font-bold text-danger">当前组合不可行</span>
            <span className="pill border border-danger/35 bg-danger/10 text-danger">{validation.conflicts.length} 项冲突</span>
            <span className="text-[11px] text-muted">以下推演结果基于无法同时成立的假设，仅供参考</span>
          </div>
          <ul className="mt-1.5 space-y-1 text-ink2">
            {validation.conflicts.map((c) => (
              <li key={c.id} className="flex gap-1.5">
                <span className="text-danger">•</span>
                <span>{c.message}</span>
              </li>
            ))}
          </ul>
          {validation.fixes.length > 0 && (
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-semibold text-muted">一键调整：</span>
              {validation.fixes.map((f, i) => (
                <button
                  key={`${f.assumptionId}-${f.action}-${i}`}
                  type="button"
                  onClick={() => applyFix(f)}
                  data-testid={`fix-${f.action}-${f.playerId}`}
                  className={cx(
                    'inline-flex items-center gap-1 rounded-none border px-2.5 py-1 text-[11px] font-semibold transition',
                    f.action === 'lower'
                      ? 'border-brand/40 bg-brand/10 text-brandtext hover:bg-brand/15'
                      : 'border-line bg-panel text-ink2 hover:border-line2 hover:text-ink',
                  )}
                >
                  {f.action === 'lower' ? <Wand2 className="h-3 w-3" /> : <X className="h-3 w-3" />}
                  {f.action === 'lower' ? `${f.playerName} · ${f.label}` : `${f.label}（${f.playerName}）`}
                </button>
              ))}
            </div>
          )}
        </section>
      )}

      <section className="space-y-2 border-t border-line pt-3" data-testid="whatif-result-section" data-feasible={validation.feasible ? 'true' : 'false'}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-baseline gap-2">
            <h3 className="text-[13px] font-bold text-ink">推演结果</h3>
            <span className="text-[11px] text-muted">
              {assumptions.length > 0
                ? `${assumptions.length} 条假设 · 受影响 ${impactRows.filter((r) => r.sim.liveDelta !== 0 || r.sim.floorDelta !== 0 || r.sim.liveRankDelta !== 0 || r.sim.floorRankDelta !== 0).length} 人`
                : `当前基线（${off ? '正式' : '预览'}）`}
            </span>
            {!validation.feasible && (
              <span className="pill border border-danger/45 bg-danger/10 font-semibold text-danger" data-testid="result-infeasible">
                当前组合不可行 · 结果仅参考
              </span>
            )}
          </div>
          <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-medium text-muted">
            <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} className="h-3.5 w-3.5 accent-[var(--c-accent)]" />
            显示全部 {players.length} 人
          </label>
        </div>
        {assumptions.length === 0 && !showAll ? (
          <div className="rounded-none border border-dashed border-line px-3 py-6 text-center text-[12px] text-muted">
            选择决赛胜者或添加一条假设后，这里会列出受影响的球员及其总分 / 位次变化。
          </div>
        ) : (
          <ImpactTable rows={impactRows} mode={mode} onOpenPlayer={onOpenPlayer} conflictPlayerIds={validation.conflictPlayerIds} />
        )}
      </section>

      <details className="text-[11px] leading-relaxed text-muted">
        <summary className="cursor-pointer list-none font-semibold text-ink2">推演规则</summary>
        <div className="mt-1.5 space-y-1">
          <p>① 当前站两种基准最终结果一致：预览只补「预计所得 − 已计入」；正式 = 正式积分 − 该站两年前同站待扣 + 预计所得，底盘 + 预计所得 − 该站已计保底。</p>
          <p>② 后续站：预览积分 = 新得 − 两年前同站待扣；底盘 = 新得 − 已提前锁定保底。停办站只按节点扣分，不在可选赛事中。</p>
          <p>③ 可行性校验：下一站签表可用时按固定淘汰树实时校验（同半区最多 1 人进决赛、相遇必分胜负、已完赛/已淘汰锁定）；签表未出或随机重抽赛制仅校验各档名额上限。</p>
          <p>④ 同一球员同一站以最后一条为准；清空假设即可恢复当前快照。</p>
        </div>
      </details>
    </div>
  )
}

/** 推演抽屉：桌面右侧滑出，手机底部上滑；包含标题、清空与关闭。 */
export function WhatIfDrawer({
  rankings,
  draws,
  mode,
  assumptions,
  onAssumptionsChange,
  onOpenPlayer,
  onClose,
  seedPlayerId,
}: {
  rankings: RankingsDoc
  draws: DrawsDoc | null
  mode: RankMode
  assumptions: Assumption[]
  onAssumptionsChange: (next: Assumption[]) => void
  onOpenPlayer: (id: number) => void
  onClose: () => void
  seedPlayerId?: number | null
}) {
  const dialogRef = useRef<HTMLElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  useModalA11y(dialogRef, onClose, closeRef)

  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center md:items-stretch md:justify-end" role="dialog" aria-modal="true" aria-label="情景推演" data-testid="whatif-drawer">
      <div className="anim-fade absolute inset-0 bg-black/45 backdrop-blur-[2px]" onClick={onClose} />
      <aside ref={dialogRef} tabIndex={-1} className="anim-drawer relative flex max-h-[92vh] w-full flex-col overflow-hidden rounded-none border-t border-line2 bg-bgsoft outline-none md:h-full md:max-h-none md:w-[620px] md:max-w-[96vw] md:border-l md:border-t-0">
        <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-3">
          <div className="flex min-w-0 items-center gap-2">
            <FlaskConical className="h-4 w-4 text-gold" />
            <h2 className="text-[15px] font-bold text-ink">情景推演</h2>
            {assumptions.length > 0 && (
              <span className="num pill border border-brand/30 bg-brand/10 text-brandtext" data-testid="whatif-drawer-count">
                {assumptions.length} 条假设
              </span>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {assumptions.length > 0 && (
              <button
                type="button"
                onClick={() => onAssumptionsChange([])}
                className="hit-expand rounded-none border border-line px-2.5 py-1.5 text-[11.5px] font-semibold text-ink2 transition hover:border-line2 hover:text-ink"
              >
                清空全部假设
              </button>
            )}
            <button
              ref={closeRef}
              type="button"
              onClick={onClose}
              className="hit-expand inline-flex h-9 w-9 items-center justify-center rounded-none border border-line text-ink2 transition hover:text-ink"
              aria-label="关闭推演"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
        <div className="scroll-thin flex-1 overflow-y-auto px-4 py-4">
          <WhatIfView
            rankings={rankings}
            draws={draws}
            mode={mode}
            assumptions={assumptions}
            onAssumptionsChange={onAssumptionsChange}
            onOpenPlayer={onOpenPlayer}
            seedPlayerId={seedPlayerId}
          />
          <p className="mt-3 text-[10px] text-muted">
            <SourceCredit prefix="推演基线 ·" />
          </p>
        </div>
      </aside>
    </div>
  )
}
