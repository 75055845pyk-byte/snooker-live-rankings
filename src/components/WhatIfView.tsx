import { useEffect, useMemo, useRef, useState } from 'react'
import { FlaskConical, Plus, RotateCcw, Search, Trophy, X } from 'lucide-react'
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
        <div className="flex h-10 items-center justify-between gap-2 rounded-xl border border-brand/60 bg-brand/10 px-3">
          <span className="flex min-w-0 items-center gap-2 text-[13px] font-bold text-ink">
            <Flag code={selected.flag} />
            <span className="truncate">{playerName(selected)}</span>
            <span className="truncate text-[11px] font-medium text-muted">{selected.nameEn}</span>
          </span>
          <button type="button" onClick={() => { onChange(null); setQ(''); setOpen(true) }} className="text-muted hover:text-ink" aria-label="更换球员">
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
            className="h-10 w-full rounded-xl border border-line bg-panel px-9 text-[13px] text-ink placeholder:text-muted/80 outline-none focus:border-brand/70"
            aria-label="搜索并选择球员"
          />
        </div>
      )}
      {open && !selected && (
        <div className="scroll-thin absolute left-0 right-0 top-[calc(100%+6px)] z-50 max-h-72 overflow-y-auto rounded-xl border border-line2 bg-panel3 p-1 shadow-2xl">
          {list.length === 0 && <div className="px-3 py-3 text-[12.5px] text-muted">没有匹配的球员</div>}
          {list.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => { onChange(p.id); setOpen(false); setQ('') }}
              className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] hover:bg-panel2"
            >
              <span className="flex min-w-0 items-center gap-2">
                <span className="num w-6 shrink-0 text-right text-[11px] text-muted">#{p.provisionalRank}</span>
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
      <div className="card hidden overflow-hidden md:block">
        <div className="scroll-thin overflow-x-auto">
          <table className="tbl w-full min-w-[820px] border-collapse text-[13px]">
            <thead>
              <tr>
                <th className="text-left">选手</th>
                <th className="text-right">{off ? '正式积分（原 → 新）' : '实时总分（原 → 新）'}</th>
                <th className="text-right">{off ? '正式位次' : '实时位次'}</th>
                <th className="text-right">赛季末底盘（原 → 新）</th>
                <th className="text-right">赛季末位次</th>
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
                      <span className="font-bold text-ink">{playerName(p)}</span>
                      <span className="text-[11px] text-muted">{p.hasZh ? p.nameEn : p.countryZh}</span>
                    </div>
                  </td>
                  <td className="text-right">
                    <div className="num flex items-baseline justify-end gap-2">
                      <span className="text-[11.5px] text-muted line-through decoration-muted/50">{fmtMoney(baseTotal)}</span>
                      <span className="text-[14px] font-extrabold text-ink">{fmtMoney(sim.liveTotal)}</span>
                    </div>
                    {sim.liveDelta !== 0 && (
                      <div className={cx('num text-[11.5px] font-bold', sim.liveDelta > 0 ? 'text-accent' : 'text-danger')}>{fmtSignedMoney(sim.liveDelta)}</div>
                    )}
                  </td>
                  <td className="text-right">
                    <div className="inline-flex items-baseline gap-1.5">
                      <span className="num text-[13px] font-extrabold text-ink">#{sim.liveRank}</span>
                      <RankDelta delta={sim.liveRankDelta} />
                    </div>
                    {sim.liveRankDelta !== 0 && <div className="num text-[11px] text-muted">原 #{baseRank}</div>}
                  </td>
                  <td className="text-right">
                    <div className="num flex items-baseline justify-end gap-2">
                      <span className="text-[11.5px] text-muted line-through decoration-muted/50">{fmtMoney(p.floorTotal)}</span>
                      <span className="text-[14px] font-extrabold text-ink">{fmtMoney(sim.floorTotal)}</span>
                    </div>
                    {sim.floorDelta !== 0 && (
                      <div className={cx('num text-[11.5px] font-bold', sim.floorDelta > 0 ? 'text-accent' : 'text-danger')}>{fmtSignedMoney(sim.floorDelta)}</div>
                    )}
                  </td>
                  <td className="text-right">
                    <div className="inline-flex items-baseline gap-1.5">
                      <span className="num text-[13px] font-extrabold text-ink">#{sim.floorRank}</span>
                      <RankDelta delta={sim.floorRankDelta} />
                    </div>
                    {sim.floorRankDelta !== 0 && <div className="num text-[11px] text-muted">原 #{p.floorRank}</div>}
                  </td>
                </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>

      <ul className="space-y-2 md:hidden">
        {rows.map(({ p, sim }) => (
          <li key={p.id}>
            <button type="button" onClick={() => onOpenPlayer(p.id)} className="card block w-full px-3.5 py-3 text-left">
              <div className="flex items-center justify-between gap-2">
                <span className="flex min-w-0 items-center gap-2">
                  <Flag code={p.flag} />
                  <span className="truncate font-bold text-ink">{playerName(p)}</span>
                </span>
                <span className="flex items-center gap-1 text-[12px] text-ink2">
                  {off ? '正式' : '实时'} <span className="num font-extrabold text-ink">#{sim.liveRank}</span>
                  <RankDelta delta={sim.liveRankDelta} />
                </span>
              </div>
              <div className="mt-2 grid grid-cols-2 gap-2 text-[11.5px]">
                <div className="rounded-lg bg-panel2/70 px-2.5 py-1.5">
                  <div className="text-muted">{off ? '正式积分' : '实时总分'}</div>
                  <div className="num font-bold text-ink">{fmtMoney(sim.liveTotal)}</div>
                  {sim.liveDelta !== 0 && <div className={cx('num text-[11px] font-bold', sim.liveDelta > 0 ? 'text-accent' : 'text-danger')}>{fmtSignedMoney(sim.liveDelta)}</div>}
                </div>
                <div className="rounded-lg bg-panel2/70 px-2.5 py-1.5">
                  <div className="flex items-center justify-between text-muted">
                    <span>赛季末底盘 · #{sim.floorRank}</span>
                    <RankDelta delta={sim.floorRankDelta} />
                  </div>
                  <div className="num font-bold text-ink">{fmtMoney(sim.floorTotal)}</div>
                  {sim.floorDelta !== 0 && <div className={cx('num text-[11px] font-bold', sim.floorDelta > 0 ? 'text-accent' : 'text-danger')}>{fmtSignedMoney(sim.floorDelta)}</div>}
                </div>
              </div>
            </button>
          </li>
        ))}
      </ul>
    </>
  )
}

export function WhatIfView({ rankings, mode, onOpenPlayer }: { rankings: RankingsDoc; mode: RankMode; onOpenPlayer: (id: number) => void }) {
  const players = rankings.players
  const ce = rankings.currentEvent
  const off = mode === 'official'
  const playersById = useMemo(() => new Map(players.map((p) => [p.id, p])), [players])

  const [autoPick, setAutoPick] = useState<{ matchIdx: number; side: 'player1' | 'player2' } | null>(null)
  const [manual, setManual] = useState<Assumption[]>([])

  // ---- manual form state
  const eventOptions: EventOption[] = useMemo(() => {
    const opts: EventOption[] = []
    if (ce) {
      opts.push({
        key: 'current',
        scope: 'current',
        slug: ce.slug,
        label:
          mode === 'official'
            ? `下一待扣 · ${ce.nameZh}（${ce.inProgress ? `${ce.roundZh ?? '进行中'} · ` : ''}正式口径未结算）`
            : ce.inProgress
              ? `进行中 · ${ce.nameZh}（${ce.roundZh ?? '本站'} / 全部轮次）`
              : `下一站 · ${ce.nameZh}（${ce.datesLabel}）`,
        stages: ce.prizeTable,
      })
    }
    for (const ev of rankings.events) {
      // discontinued / unmatched historical columns are pure deduction sites:
      // never offer "assume result" options there (no invented new-event prize points)
      if (ev.discontinued || (ev.status ?? 'upcoming') !== 'upcoming' || !ev.prizeTable?.length) continue
      opts.push({ key: ev.slug, scope: 'remaining', slug: ev.slug, label: `${ev.nameZh}（${ev.datesLabel}）`, stages: ev.prizeTable })
    }
    return opts
  }, [ce, rankings.events, mode])

  const [playerId, setPlayerId] = useState<number | null>(null)
  const [eventKey, setEventKey] = useState<string>(eventOptions[0]?.key ?? '')
  const [stageKey, setStageKey] = useState<string>('')
  const selectedEvent = eventOptions.find((o) => o.key === eventKey) ?? eventOptions[0]
  const selectedStage = selectedEvent?.stages.find((s) => s.key === stageKey) ?? selectedEvent?.stages[0]

  useEffect(() => {
    if (!eventOptions.some((o) => o.key === eventKey) && eventOptions[0]) setEventKey(eventOptions[0].key)
  }, [eventOptions, eventKey])
  useEffect(() => {
    if (selectedEvent && !selectedEvent.stages.some((s) => s.key === stageKey)) {
      setStageKey(selectedEvent.stages[0]?.key ?? '')
    }
  }, [selectedEvent, stageKey])

  const autoAssumption: Assumption | null = useMemo(() => {
    if (!ce || !autoPick || !ce.pendingMatches[autoPick.matchIdx]) return null
    return matchWinnerAssumption(ce, autoPick.matchIdx, autoPick.side)
  }, [ce, autoPick])

  const assumptions = useMemo(() => {
    const list: Assumption[] = []
    if (autoAssumption) list.push(autoAssumption)
    list.push(...manual)
    return list
  }, [autoAssumption, manual])

  const sim = useMemo(
    () => applyAssumptions(players, rankings.events, ce, assumptions, mode),
    [players, rankings.events, ce, assumptions, mode],
  )

  const [showAll, setShowAll] = useState(false)
  const impactRows = useMemo(() => {
    const baseRank = (p: Player) => (mode === 'official' ? (p.officialRank ?? p.provisionalRank) : p.provisionalRank)
    const rows = players
      .map((p) => ({ p, sim: sim.get(p.id)! }))
      .filter(({ p, sim: s }) => showAll || s.liveDelta !== 0 || s.floorDelta !== 0 || s.liveRankDelta !== 0 || s.floorRankDelta !== 0 || assumptions.some((a) => a.playerId === p.id))
      .sort((a, b) => a.sim.liveRank - b.sim.liveRank || baseRank(a.p) - baseRank(b.p))
    return rows
  }, [players, sim, showAll, assumptions, mode])

  const addManual = () => {
    if (!playerId || !selectedEvent || !selectedStage) {
      showToast('请先选择球员、赛事与预计成绩。', 'warn')
      return
    }
    const evLabel = selectedEvent.scope === 'current' ? `${ce?.nameZh ?? selectedEvent.label}` : selectedEvent.label
    const a: Assumption = {
      id: `manual:${Date.now()}:${Math.random().toString(36).slice(2, 6)}`,
      scope: selectedEvent.scope,
      eventSlug: selectedEvent.slug,
      playerId,
      points: selectedStage.points,
      stageLabel: selectedStage.labelZh,
      source: 'manual',
    }
    setManual((prev) => [...prev.filter((x) => !(x.scope === a.scope && x.eventSlug === a.eventSlug && x.playerId === a.playerId)), a])
    const pl = playersById.get(playerId)
    showToast(`已添加假设：${pl ? playerName(pl) : playerId} · ${evLabel} · ${selectedStage.labelZh}（+${fmtMoney(selectedStage.points)}）`, 'ok')
  }

  const resetAll = () => {
    setAutoPick(null)
    setManual([])
  }

  return (
    <div className="space-y-4">
      {/* ------------------------- baseline mode banner ------------------------- */}
      <div className="card-soft flex flex-wrap items-center gap-x-2 gap-y-1 px-3.5 py-2.5 text-[12px] leading-relaxed text-ink2" data-testid="whatif-baseline">
        <span className={cx('pill border', off ? 'border-info/45 bg-info/10 text-info' : 'border-brand/45 bg-brand/15 text-brandtext')}>
          基准：{off ? '当前正式（T31）' : '下站临时（T35）'}
        </span>
        <span className="text-muted">
          {off
            ? `${rankings.officialNote || '官方世界排名'}：下一站 ${ce?.nameZh ?? '下一站'} 尚未结算——假设该站成绩时，正式积分 = 正式积分 − 该站两年前同站待扣 + 预计所得；赛季末底盘 = 底盘 + 预计所得 − 该站已计保底（与下站临时最终结果一致）。`
            : `已按下一站 ${ce?.nameZh ?? '下一站'} 预结算（扣两年前同站 + 计入本站资格赛保底/已得）：假设该站成绩只补「预计所得 − 已计入」差额；后续站假设按赛季末底盘口径（新得 − 已锁定保底）。`}
        </span>
      </div>

      {/* ------------------------- A. live match quick scenarios ------------------------- */}
      {ce && ce.pendingMatches.length > 0 && (
        <section className="card overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
            <div className="flex items-center gap-2">
              <span className="pill border border-brand/45 bg-brand/15 text-brandtext">进行中 · 一键速算</span>
              <h2 className="font-display text-[20px] font-extrabold uppercase leading-none tracking-wide text-ink">{ce.nameZh} · {ce.roundZh ?? '关键对阵'}</h2>
            </div>
            <span className="num text-[12px] text-muted">
              {ce.pendingMatches[0].bestOf ? `${ce.pendingMatches[0].bestOf} 局 ${Math.ceil(ce.pendingMatches[0].bestOf / 2)} 胜 · ` : ''}
              {ce.pendingMatches[0].scheduledBeijing ? `北京时间 ${fmtBeijingShort(ce.pendingMatches[0].scheduledBeijing)} · ` : ''}
              {ce.city}
            </span>
          </div>
          <div className="space-y-3 px-4 py-4">
            {ce.pendingMatches.map((m, mi) => {
              const sides: ('player1' | 'player2')[] = ['player1', 'player2']
              return (
                <div key={mi}>
                  {m.inProgress && m.score1 != null && m.score2 != null && (
                    <div className="mb-2 flex flex-wrap items-center gap-2 text-[12px] text-ink2">
                      <span className="pill anim-pulse border border-brand/45 bg-brand/15 text-brandtext">比赛进行中</span>
                      <span>
                        当前比分 <span className="num font-extrabold text-ink">{m.score1} : {m.score2}</span>（{playerName(m.player1)} : {playerName(m.player2)}）——冠军尚未决出，仍可提前模拟两种结局：
                      </span>
                    </div>
                  )}
                  <div className="grid gap-2 sm:grid-cols-2">
                    {sides.map((side) => {
                      const pl = m[side]
                      const active = autoPick?.matchIdx === mi && autoPick.side === side
                      const full = playersById.get(pl.id)
                      const gain = off ? m.winnerPrize - (full?.activeDefending ?? 0) : m.winDelta[side]
                      const gainSub = off
                        ? `冠军 ${fmtMoney(m.winnerPrize)} − 两年前同站待扣 ${fmtMoney(full?.activeDefending ?? 0)}`
                        : `冠军 ${fmtMoney(m.winnerPrize)} − 已计保底 ${fmtMoney(m.currentPoints[side])}`
                      return (
                        <button
                          key={side}
                          type="button"
                          onClick={() => setAutoPick(active ? null : { matchIdx: mi, side })}
                          className={cx(
                            'flex items-center justify-between gap-2 rounded-xl border px-3.5 py-3 text-left transition',
                            active
                              ? 'border-brand bg-brand/12 shadow-[0_0_0_2px_color-mix(in_srgb,var(--c-brand)_32%,transparent)]'
                              : 'border-line bg-panel2/50 hover:border-line2',
                          )}
                          aria-pressed={active}
                        >
                          <span className="flex min-w-0 items-center gap-2">
                            {full && <Flag code={full.flag} size="lg" />}
                            <span className="min-w-0">
                              <span className="block truncate text-[14.5px] font-extrabold text-ink">{playerName(pl)}</span>
                              <span className="block truncate text-[11px] text-muted">
                                {pl.nameEn} · {off ? `当前正式 #${full?.officialRank ?? '—'}` : `当前临时 #${full?.provisionalRank ?? '—'}`} · 赛季末底盘 #{full?.floorRank ?? '—'}
                              </span>
                            </span>
                          </span>
                          <span className="shrink-0 text-right">
                            <span className="flex items-center justify-end gap-1 text-[12.5px] font-extrabold text-accent">
                              <Trophy className="h-3.5 w-3.5" />
                              夺冠 +{fmtMoney(gain)}
                            </span>
                            <span className="block text-[10.5px] text-muted">{gainSub}</span>
                          </span>
                        </button>
                      )
                    })}
                  </div>
                  <p className="mt-2 text-[11.5px] leading-relaxed text-muted">
                    {off ? (
                      <>
                        当前正式口径下，两名选手的正式积分尚未结算本站：假设夺冠时正式积分追加「冠军 {fmtMoney(m.winnerPrize)} − 两年前同站待扣」，
                        赛季末底盘追加「冠军 {fmtMoney(m.winnerPrize)} − 已计保底」＝ <span className="num font-bold text-accent">+{fmtMoney(m.winDelta.player1)}</span>，与下站临时最终结果一致。
                      </>
                    ) : (
                      <>
                        两名决赛选手的实时总分与赛季末底盘均已计入亚军保底 {fmtMoney(m.loserPrize)}；选择夺冠只追加差额
                        （{fmtMoney(m.winnerPrize)} − {fmtMoney(m.loserPrize)} = <span className="num font-bold text-accent">+{fmtMoney(m.winDelta.player1)}</span>），
                        不重复累加。落败一方保持已计入的保底不变。
                      </>
                    )}
                  </p>
                </div>
              )
            })}
          </div>
        </section>
      )}

      {/* ------------------------- B. manual assumptions ------------------------- */}
      <section className="card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
          <div className="flex items-center gap-2">
            <FlaskConical className="h-4 w-4 text-gold" />
            <h2 className="font-display text-[20px] font-extrabold uppercase leading-none tracking-wide text-ink">自由情景模拟</h2>
            <span className="text-[12px] text-muted">任意球员 × 任意站 × 预计成绩</span>
          </div>
          {assumptions.length > 0 && (
            <button type="button" onClick={resetAll} className="inline-flex items-center gap-1 rounded-lg border border-line px-2.5 py-1.5 text-[12px] font-semibold text-ink2 hover:border-line2 hover:text-ink">
              <RotateCcw className="h-3.5 w-3.5" />
              清空全部假设
            </button>
          )}
        </div>

        <div className="space-y-3 px-4 py-4">
          <div className="flex flex-col gap-2 lg:flex-row lg:items-center">
            <PlayerPicker players={players} value={playerId} onChange={setPlayerId} />
            <select
              value={eventKey}
              onChange={(e) => setEventKey(e.target.value)}
              className="h-10 rounded-xl border border-line bg-panel px-3 text-[13px] font-semibold text-ink outline-none focus:border-brand/70 lg:w-72"
              aria-label="选择赛事"
            >
              {eventOptions.map((o) => (
                <option key={o.key} value={o.key}>{o.label}</option>
              ))}
            </select>
            <select
              value={stageKey}
              onChange={(e) => setStageKey(e.target.value)}
              className="h-10 rounded-xl border border-line bg-panel px-3 text-[13px] font-semibold text-ink outline-none focus:border-brand/70 lg:w-64"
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
              className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg bg-brand px-4 text-[13px] font-bold text-white shadow-[0_6px_18px_rgba(211,0,56,0.32)] transition hover:bg-brandhot"
            >
              <Plus className="h-4 w-4" />
              添加假设
            </button>
          </div>

          {assumptions.length === 0 ? (
            <p className="rounded-xl border border-dashed border-line px-3.5 py-3 text-[12.5px] leading-relaxed text-muted">
              还没有假设。{ce && ce.pendingMatches.length > 0 ? '上方选择决赛胜者即可一键速算；也可以' : ''}在下面为任意球员设定某站成绩（默认已选「{ce ? `${off ? '下一待扣' : ce.inProgress ? '进行中' : '下一站'} · ${ce.nameZh}` : 'T35 活跃站'}」，可切换任意后续站点），实时查看总分、位次与赛季末底盘的联动变化。
              成绩选项按上届同站各轮奖金整理；<span className="text-warn">0*</span> 选项表示「种子/高排位首轮出局只拿奖金不计分」。
            </p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {assumptions.map((a) => {
                const pl = playersById.get(a.playerId)
                const s = sim.get(a.playerId)
                const ev = a.scope === 'current' ? ce : rankings.events.find((e) => e.slug === a.eventSlug)
                const isAuto = a.source === 'auto'
                return (
                  <span key={a.id} className={cx('inline-flex max-w-full items-center gap-2 rounded-xl border px-3 py-1.5 text-[12px]', isAuto ? 'border-brand/50 bg-brand/10' : 'border-gold/45 bg-gold/10')}>
                    <span className="min-w-0">
                      <span className="block truncate font-bold text-ink">
                        {pl ? playerName(pl) : a.playerId} · {ev ? ev.nameZh : a.eventSlug} · {a.stageLabel ?? '自定义'}
                        <span className="ml-1 text-muted">(→ +{fmtMoney(a.points)})</span>
                      </span>
                      {s && (
                        <span className="block text-[11px] text-muted">
                          实时 {fmtSignedMoney(s.liveDelta)} · 赛季末 {fmtSignedMoney(s.floorDelta)} · 实时位次 {s.liveRankDelta === 0 ? '不变' : `${s.liveRankDelta > 0 ? '▲' : '▼'}${Math.abs(s.liveRankDelta)}`}
                        </span>
                      )}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        if (isAuto) setAutoPick(null)
                        else setManual((prev) => prev.filter((x) => x.id !== a.id))
                      }}
                      className="rounded-md p-0.5 text-muted hover:bg-panel2 hover:text-ink"
                      aria-label="移除假设"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </span>
                )
              })}
            </div>
          )}
        </div>
      </section>

      {/* ------------------------- C. impact ------------------------- */}
      <section className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 px-1">
          <div className="flex items-center gap-2">
            <h2 className="font-display text-[20px] font-extrabold uppercase leading-none tracking-wide text-ink">模拟结果</h2>
            {assumptions.length > 0 ? (
              <span className="text-[12px] text-muted">共 {assumptions.length} 条假设 · 受影响 {impactRows.filter((r) => r.sim.liveDelta !== 0 || r.sim.floorDelta !== 0 || r.sim.liveRankDelta !== 0 || r.sim.floorRankDelta !== 0).length} 人</span>
            ) : (
              <span className="text-[12px] text-muted">尚未添加假设，显示当前基线（与「{off ? '当前正式' : '下站临时'}」一致）</span>
            )}
          </div>
          <label className="inline-flex cursor-pointer items-center gap-1.5 text-[12px] font-semibold text-ink2">
            <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} className="h-3.5 w-3.5 accent-[var(--c-accent)]" />
            显示全部 {players.length} 人
          </label>
        </div>

        {assumptions.length === 0 && !showAll ? (
          <div className="card px-4 py-8 text-center text-[13px] text-muted">
            选择决赛胜者或添加一条假设后，这里会列出受影响的球员及其总分 / 位次联动。
          </div>
        ) : (
          <ImpactTable rows={impactRows} mode={mode} onOpenPlayer={onOpenPlayer} />
        )}
      </section>

      {/* rules */}
      <section className="card-soft grid gap-2 px-4 py-3 text-[11.5px] leading-relaxed text-muted sm:grid-cols-3">
        <div>
          <span className="font-bold text-ink2">① 活跃站（进行中/下一站）：两种基准结果一致</span>
          <br />下站临时下，本站已计入的积分/资格赛保底（如丁俊晖德国大师赛已计入 £5,400）同时存在于实时总分与赛季末底盘，假设只加「预计所得 − 已计入」；当前正式下，假设该站成绩 = 正式积分 − 两年前同站待扣 + 预计所得（底盘仍加「预计所得 − 已计保底」），最终总分与临时口径一致。
        </div>
        <div>
          <span className="font-bold text-ink2">② 后续待扣站：实时含待扣、底盘已剔除</span>
          <br />假设某后续站得 X 分：实时总分 = X − 两年前同站待扣；赛季末底盘 = X − 已提前锁定保底（仅晚于 T35 活跃列的赛事才计入锁定）。停办站（如沙特大师赛）只按节点扣分，不在可选赛事中。
        </div>
        <div>
          <span className="font-bold text-ink2">③ 同一球员同一站以最后一条为准</span>
          <br />假设只改变该站成绩，其余各站仍按当前已锁定保底口径结算；清零假设即可恢复当前快照。顶部切换「当前正式 / 下站临时」会同步切换本页基准与「原值」。
        </div>
      </section>
    </div>
  )
}
