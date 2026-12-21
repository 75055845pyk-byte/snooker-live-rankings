import { useEffect, useMemo, useRef, useState } from 'react'
import { FlaskConical, Plus, Search, Trophy, X } from 'lucide-react'
import type { Player, RankingsDoc, RankMode } from '../types'
import { cx, fmtBeijingShort, fmtMoney, fmtSignedMoney, playerName } from '../lib/format'
import { matchesQuery } from '../lib/search'
import { applyAssumptions, matchWinnerAssumption, type Assumption, type SimResult } from '../lib/simulate'
import { showToast } from '../lib/toast'
import { Flag, RankDelta } from './ui'

interface EventOption {
  key: string
  scope: 'current' | 'remaining'
  slug: string
  label: string
  stages: { key: string; labelZh: string; points: number; prizeOnly?: boolean }[]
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
        <div className="flex h-10 items-center justify-between gap-2 rounded-xl border border-line bg-panel px-3">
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
            className="h-10 w-full rounded-xl border border-line bg-panel px-9 text-[13px] text-ink outline-none placeholder:text-muted focus:border-brand/60"
            aria-label="搜索并选择球员"
            data-testid="whatif-player-input"
          />
        </div>
      )}
      {open && !selected && (
        <div className="scroll-thin absolute left-0 right-0 top-[calc(100%+6px)] z-50 max-h-64 overflow-y-auto rounded-xl border border-line2 bg-panel3 p-1 shadow-2xl">
          {list.length === 0 && <div className="px-3 py-3 text-[12.5px] text-muted">没有匹配的球员</div>}
          {list.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => { onChange(p.id); setOpen(false); setQ('') }}
              className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-[12.5px] hover:bg-panel2"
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
}: {
  rows: { p: Player; sim: SimResult }[]
  mode: RankMode
  onOpenPlayer: (id: number) => void
}) {
  if (rows.length === 0) return null
  const off = mode === 'official'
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
                return (
                  <tr key={p.id} className="row-hover" onClick={() => onOpenPlayer(p.id)}>
                    <td>
                      <div className="flex items-center gap-2">
                        <Flag code={p.flag} />
                        <span className="font-semibold text-ink">{playerName(p)}</span>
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
        {rows.map(({ p, sim }) => (
          <li key={p.id}>
            <button type="button" onClick={() => onOpenPlayer(p.id)} className="w-full rounded-xl border border-line bg-panel px-3 py-2.5 text-left">
              <div className="flex items-center justify-between gap-2">
                <span className="flex min-w-0 items-center gap-2">
                  <Flag code={p.flag} />
                  <span className="truncate text-[13px] font-semibold text-ink">{playerName(p)}</span>
                </span>
                <span className="flex items-center gap-1 text-[11.5px] text-ink2">
                  {off ? '正式' : '预览'} <span className="num font-bold text-ink">#{sim.liveRank}</span>
                  <RankDelta delta={sim.liveRankDelta} />
                </span>
              </div>
              <div className="mt-1.5 grid grid-cols-2 gap-2 text-[11px]">
                <div>
                  <span className="text-muted">{off ? '正式积分' : '预览积分'} </span>
                  <span className="num font-bold text-ink">{fmtMoney(sim.liveTotal)}</span>
                  {sim.liveDelta !== 0 && <span className={cx('num ml-1 font-semibold', sim.liveDelta > 0 ? 'text-accent' : 'text-danger')}>{fmtSignedMoney(sim.liveDelta)}</span>}
                </div>
                <div className="text-right">
                  <span className="text-muted">底盘 #{sim.floorRank} </span>
                  <span className="num font-bold text-ink">{fmtMoney(sim.floorTotal)}</span>
                  {sim.floorDelta !== 0 && <span className={cx('num ml-1 font-semibold', sim.floorDelta > 0 ? 'text-accent' : 'text-danger')}>{fmtSignedMoney(sim.floorDelta)}</span>}
                </div>
              </div>
            </button>
          </li>
        ))}
      </ul>
    </>
  )
}

export function WhatIfView({
  rankings,
  mode,
  assumptions,
  onAssumptionsChange,
  onOpenPlayer,
  seedPlayerId,
}: {
  rankings: RankingsDoc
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

  const eventOptions: EventOption[] = useMemo(() => {
    const opts: EventOption[] = []
    if (ce) {
      opts.push({
        key: 'current',
        scope: 'current',
        slug: ce.slug,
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
      opts.push({ key: ev.slug, scope: 'remaining', slug: ev.slug, label: `${ev.nameZh}（${ev.datesLabel}）`, stages: ev.prizeTable })
    }
    return opts
  }, [ce, rankings.events, mode])

  const [playerId, setPlayerId] = useState<number | null>(seedPlayerId ?? null)
  const [eventKey, setEventKey] = useState<string>(eventOptions[0]?.key ?? '')
  const [stageKey, setStageKey] = useState<string>('')
  const selectedEvent = eventOptions.find((o) => o.key === eventKey) ?? eventOptions[0]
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

  const sim = useMemo(
    () => applyAssumptions(players, rankings.events, ce, assumptions, mode),
    [players, rankings.events, ce, assumptions, mode],
  )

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
    const a: Assumption = {
      id: `manual:${Date.now()}:${Math.random().toString(36).slice(2, 6)}`,
      scope: selectedEvent.scope,
      eventSlug: selectedEvent.slug,
      playerId,
      points: selectedStage.points,
      stageLabel: selectedStage.labelZh,
      source: 'manual',
    }
    onAssumptionsChange([
      ...assumptions.filter((x) => !(x.source === 'manual' && x.scope === a.scope && x.eventSlug === a.eventSlug && x.playerId === a.playerId)),
      a,
    ])
    const pl = playersById.get(playerId)
    showToast(`已添加假设：${pl ? playerName(pl) : playerId} · ${selectedEvent.slug === ce?.slug ? ce?.nameZh : selectedEvent.label} · ${selectedStage.labelZh}（+${fmtMoney(selectedStage.points)}）`, 'ok')
  }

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
                        'flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left transition',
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
              className="h-10 min-w-0 flex-1 rounded-xl border border-line bg-panel px-3 text-[13px] font-semibold text-ink outline-none focus:border-brand/60"
              aria-label="选择赛事"
            >
              {eventOptions.map((o) => (
                <option key={o.key} value={o.key}>{o.label}</option>
              ))}
            </select>
            <select
              value={stageKey}
              onChange={(e) => setStageKey(e.target.value)}
              className="h-10 min-w-0 flex-1 rounded-xl border border-line bg-panel px-3 text-[13px] font-semibold text-ink outline-none focus:border-brand/60"
              aria-label="选择预计成绩"
            >
              {(selectedEvent?.stages ?? []).map((s) => (
                <option key={s.key} value={s.key}>
                  {s.labelZh} · +{fmtMoney(s.points)}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={addManual}
              className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-brand px-4 text-[13px] font-bold text-[var(--c-brand-fg)] transition hover:bg-brandhot"
            >
              <Plus className="h-4 w-4" />
              添加假设
            </button>
          </div>
        </div>

        {assumptions.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {assumptions.map((a) => {
              const pl = playersById.get(a.playerId)
              const s = sim.get(a.playerId)
              const ev = a.scope === 'current' ? ce : rankings.events.find((e) => e.slug === a.eventSlug)
              const isAuto = a.source === 'auto'
              return (
                <span key={a.id} className={cx('inline-flex max-w-full items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11.5px]', isAuto ? 'border-brand/40 bg-brand/8' : 'border-gold/40 bg-gold/8')}>
                  <span className="min-w-0">
                    <span className="block truncate font-semibold text-ink">
                      {pl ? playerName(pl) : a.playerId} · {ev ? ev.nameZh : a.eventSlug} · {a.stageLabel ?? '自定义'}
                    </span>
                    {s && (
                      <span className="block text-[10.5px] text-muted">
                        实时 {fmtSignedMoney(s.liveDelta)} · 底盘 {fmtSignedMoney(s.floorDelta)}
                      </span>
                    )}
                  </span>
                  <button
                    type="button"
                    onClick={() => onAssumptionsChange(isAuto ? assumptions.filter((x) => x.source !== 'auto') : assumptions.filter((x) => x.id !== a.id))}
                    className="rounded p-0.5 text-muted hover:text-ink"
                    aria-label="移除假设"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              )
            })}
          </div>
        )}
      </section>

      <section className="space-y-2 border-t border-line pt-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-baseline gap-2">
            <h3 className="text-[13px] font-bold text-ink">推演结果</h3>
            <span className="text-[11px] text-muted">
              {assumptions.length > 0
                ? `${assumptions.length} 条假设 · 受影响 ${impactRows.filter((r) => r.sim.liveDelta !== 0 || r.sim.floorDelta !== 0 || r.sim.liveRankDelta !== 0 || r.sim.floorRankDelta !== 0).length} 人`
                : `当前基线（${off ? '正式' : '预览'}）`}
            </span>
          </div>
          <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-medium text-muted">
            <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} className="h-3.5 w-3.5 accent-[var(--c-accent)]" />
            显示全部 {players.length} 人
          </label>
        </div>
        {assumptions.length === 0 && !showAll ? (
          <div className="rounded-xl border border-dashed border-line px-3 py-6 text-center text-[12px] text-muted">
            选择决赛胜者或添加一条假设后，这里会列出受影响的球员及其总分 / 位次变化。
          </div>
        ) : (
          <ImpactTable rows={impactRows} mode={mode} onOpenPlayer={onOpenPlayer} />
        )}
      </section>

      <details className="text-[11px] leading-relaxed text-muted">
        <summary className="cursor-pointer list-none font-semibold text-ink2">推演规则</summary>
        <div className="mt-1.5 space-y-1">
          <p>① 当前站两种基准最终结果一致：预览只补「预计所得 − 已计入」；正式 = 正式积分 − 该站两年前同站待扣 + 预计所得，底盘 + 预计所得 − 该站已计保底。</p>
          <p>② 后续站：预览积分 = 新得 − 两年前同站待扣；底盘 = 新得 − 已提前锁定保底。停办站只按节点扣分，不在可选赛事中。</p>
          <p>③ 同一球员同一站以最后一条为准；清空假设即可恢复当前快照。</p>
        </div>
      </details>
    </div>
  )
}

/** 推演抽屉：桌面右侧滑出，手机底部上滑；包含标题、清空与关闭。 */
export function WhatIfDrawer({
  rankings,
  mode,
  assumptions,
  onAssumptionsChange,
  onOpenPlayer,
  onClose,
  seedPlayerId,
}: {
  rankings: RankingsDoc
  mode: RankMode
  assumptions: Assumption[]
  onAssumptionsChange: (next: Assumption[]) => void
  onOpenPlayer: (id: number) => void
  onClose: () => void
  seedPlayerId?: number | null
}) {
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

  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center md:items-stretch md:justify-end" role="dialog" aria-modal="true" aria-label="情景推演" data-testid="whatif-drawer">
      <div className="anim-fade absolute inset-0 bg-black/45 backdrop-blur-[2px]" onClick={onClose} />
      <aside className="anim-drawer relative flex max-h-[92vh] w-full flex-col overflow-hidden rounded-t-2xl border-t border-line bg-bgsoft shadow-2xl md:h-full md:max-h-none md:w-[620px] md:max-w-[96vw] md:rounded-none md:border-l md:border-t-0">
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
                className="rounded-full border border-line px-2.5 py-1 text-[11.5px] font-semibold text-ink2 transition hover:border-line2 hover:text-ink"
              >
                清空全部假设
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-line text-ink2 transition hover:text-ink"
              aria-label="关闭推演"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
        <div className="scroll-thin flex-1 overflow-y-auto px-4 py-4">
          <WhatIfView
            rankings={rankings}
            mode={mode}
            assumptions={assumptions}
            onAssumptionsChange={onAssumptionsChange}
            onOpenPlayer={onOpenPlayer}
            seedPlayerId={seedPlayerId}
          />
        </div>
      </aside>
    </div>
  )
}
