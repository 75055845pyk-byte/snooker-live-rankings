import type { CellKind, CurrentEvent, LockedCell, Player, RankMode, RankingEvent } from '../types'

export interface Assumption {
  id: string
  scope: 'current' | 'remaining'
  eventSlug: string
  playerId: number
  /** total points the player is assumed to earn from this event */
  points: number
  stageLabel?: string
  /** prize-table stage key (champion / runnerUp / sf / qf / l16 …) used by draw feasibility checks */
  stageKey?: string
  source: 'auto' | 'manual'
}

export interface SimResult {
  liveTotal: number
  floorTotal: number
  liveRank: number
  floorRank: number
  liveDelta: number
  floorDelta: number
  liveRankDelta: number
  floorRankDelta: number
}

export function computeRanks(values: Map<number, number>, tiebreak: Map<number, number>): Map<number, number> {
  const ids = [...values.keys()].sort((a, b) => {
    const dv = (values.get(b) ?? 0) - (values.get(a) ?? 0)
    if (dv !== 0) return dv
    const dt = (tiebreak.get(a) ?? 1e9) - (tiebreak.get(b) ?? 1e9)
    if (dt !== 0) return dt
    return a - b
  })
  const ranks = new Map<number, number>()
  ids.forEach((id, i) => ranks.set(id, i + 1))
  return ranks
}

/**
 * Synthetic first column for 当前正式 mode: the template=31 active event (next stop,
 * not yet settled in official list) with its real two-years-ago defending points
 * (activeDefending) and the qualification guarantees already counted in template=35
 * (activeLocked).  Mirrors pipeline/snooker_tracker/simulate.py.
 */
export function activeEventAsRankingEvent(ce: CurrentEvent, players: Player[]): RankingEvent {
  let lockedPlayers = 0
  let lockedTotal = 0
  for (const p of players) {
    const v = p.activeLocked ?? 0
    if (v > 0) {
      lockedPlayers += 1
      lockedTotal += v
    }
  }
  return {
    id: ce.id,
    slug: ce.slug,
    code: ce.code,
    nameEn: ce.nameEn,
    nameZh: ce.nameZh,
    shortZh: ce.shortZh,
    start: ce.start,
    end: ce.end,
    datesLabel: ce.datesLabel,
    venue: ce.venue,
    city: ce.city,
    country: ce.country,
    countryZh: ce.countryZh,
    prizeWinner: ce.prizeWinner,
    status: 'upcoming',
    discontinued: false,
    estimated: false,
    renamed: false,
    renamedFrom: null,
    successor: null,
    cutoffDate: ce.start,
    badgeZh: null,
    noteZh: ce.statusNote,
    originalDatesLabel: ce.deductedFrom?.dateLabelEn ?? null,
    deducts: ce.deductedFrom,
    lockedPlayers,
    lockedTotal,
    prizeSourceSeason: ce.prizeSourceSeason,
    prizeTable: ce.prizeTable,
    activeOfficial: true,
  }
}

/** Matrix columns for a given mode: 当前正式 prepends the active event, 下站临时 stays as built. */
export function modeEvents(events: RankingEvent[], currentEvent: CurrentEvent | null, players: Player[], mode: RankMode): RankingEvent[] {
  if (mode === 'official' && currentEvent) {
    return [activeEventAsRankingEvent(currentEvent, players), ...events]
  }
  return events
}

/** Defending cell for column j of the matrix (mode-aware; j=0 is the active event in official mode). */
export function cellDefending(p: Player, j: number, mode: RankMode): { points: number; kind: CellKind; note?: string } {
  if (mode === 'official') {
    if (j === 0) {
      const rawKind = p.activeDefendingKind || 'blank'
      const kind: CellKind = rawKind === 'collapsed' ? 'blank' : (rawKind as CellKind)
      return { points: p.activeDefending ?? 0, kind, note: 'active' }
    }
    return p.defending[j - 1] ?? { points: 0, kind: 'blank' }
  }
  return p.defending[j] ?? { points: 0, kind: 'blank' }
}

/** Locked/guarantee cell for column j (mode-aware; j=0 = activeLocked in official mode). */
export function cellLocked(p: Player, j: number, mode: RankMode): LockedCell | undefined {
  if (mode === 'official') {
    if (j === 0) {
      const pts = p.activeLocked ?? 0
      if (pts <= 0) return undefined
      return { points: pts, status: p.currentEvent?.stillIn ? 'still_in' : 'earned' }
    }
    return p.locked[j - 1]
  }
  return p.locked[j]
}

/** Total points still to be deducted from the baseline shown in the active mode. */
export function modeDefendingTotal(p: Player, mode: RankMode): number {
  return mode === 'official' ? p.defendingTotal + (p.activeDefending ?? 0) : p.defendingTotal
}

function applyOfficial(
  players: Player[],
  events: RankingEvent[],
  currentEvent: CurrentEvent | null,
  assumptions: Assumption[],
): Map<number, SimResult> {
  const base = new Map<number, Player>()
  const evIndex = new Map<string, number>()
  events.forEach((e, i) => evIndex.set(e.slug, i))

  const live = new Map<number, number>()
  const floor = new Map<number, number>()
  const liveTie = new Map<number, number>()
  const floorTie = new Map<number, number>()
  for (const p of players) {
    base.set(p.id, p)
    live.set(p.id, p.officialTotal ?? p.liveTotal)
    floor.set(p.id, p.floorTotal)
    liveTie.set(p.id, p.officialRank ?? p.provisionalRank)
    floorTie.set(p.id, p.floorRank)
  }

  const latest = new Map<string, Assumption>()
  for (const a of assumptions) {
    latest.set(`${a.scope}|${a.eventSlug}|${a.playerId}`, a)
  }

  for (const a of latest.values()) {
    const p = base.get(a.playerId)
    if (!p) continue
    if (a.scope === 'current') {
      if (!currentEvent || a.eventSlug !== currentEvent.slug) continue
      const def = p.activeDefending ?? 0
      const locked = p.activeLocked ?? 0
      live.set(p.id, (live.get(p.id) ?? 0) + a.points - def)
      floor.set(p.id, (floor.get(p.id) ?? 0) + a.points - locked)
    } else {
      const idx = evIndex.get(a.eventSlug)
      if (idx == null) continue
      const ev = events[idx]
      if (ev.discontinued || (ev.status ?? 'upcoming') !== 'upcoming') continue
      const defending = p.defending[idx]?.points ?? 0
      const locked = p.locked[idx]?.points ?? 0
      live.set(p.id, (live.get(p.id) ?? 0) + a.points - defending)
      floor.set(p.id, (floor.get(p.id) ?? 0) + a.points - locked)
    }
  }

  const liveRanks = computeRanks(live, liveTie)
  const floorRanks = computeRanks(floor, floorTie)

  const out = new Map<number, SimResult>()
  for (const p of players) {
    const l = live.get(p.id) ?? 0
    const f = floor.get(p.id) ?? 0
    const lr = liveRanks.get(p.id) ?? 0
    const fr = floorRanks.get(p.id) ?? 0
    const baseLive = p.officialTotal ?? p.liveTotal
    const baseRank = p.officialRank ?? p.provisionalRank
    out.set(p.id, {
      liveTotal: l,
      floorTotal: f,
      liveRank: lr,
      floorRank: fr,
      liveDelta: l - baseLive,
      floorDelta: f - p.floorTotal,
      liveRankDelta: baseRank - lr,
      floorRankDelta: p.floorRank - fr,
    })
  }
  return out
}

/**
 * What-If engine. Mirrors pipeline/snooker_tracker/simulate.py.
 *
 *  - 下站临时 (temporary, template=35): the active event is already settled into live/floor.
 *  - 当前正式 (official, template=31): baseline is officialTotal / officialRank; the active
 *    event is assumed like any other (live' = official - activeDefending + newPoints,
 *    floor' = floor + newPoints - activeLocked), so final totals converge with temporary.
 *  - later assumptions for the same (scope, event, player) replace earlier ones.
 */
export function applyAssumptions(
  players: Player[],
  events: RankingEvent[],
  currentEvent: CurrentEvent | null,
  assumptions: Assumption[],
  mode: RankMode = 'temporary',
): Map<number, SimResult> {
  if (mode === 'official') return applyOfficial(players, events, currentEvent, assumptions)

  const base = new Map<number, Player>()
  const evIndex = new Map<string, number>()
  events.forEach((e, i) => evIndex.set(e.slug, i))

  const live = new Map<number, number>()
  const floor = new Map<number, number>()
  const provTie = new Map<number, number>()
  const floorTie = new Map<number, number>()
  for (const p of players) {
    base.set(p.id, p)
    live.set(p.id, p.liveTotal)
    floor.set(p.id, p.floorTotal)
    provTie.set(p.id, p.provisionalRank)
    floorTie.set(p.id, p.floorRank)
  }

  const latest = new Map<string, Assumption>()
  for (const a of assumptions) {
    latest.set(`${a.scope}|${a.eventSlug}|${a.playerId}`, a)
  }

  for (const a of latest.values()) {
    const p = base.get(a.playerId)
    if (!p) continue
    if (a.scope === 'current') {
      if (currentEvent && a.eventSlug !== currentEvent.slug) continue
      const counted = p.currentEvent.points ?? 0
      live.set(p.id, (live.get(p.id) ?? 0) + a.points - counted)
      floor.set(p.id, (floor.get(p.id) ?? 0) + a.points - counted)
    } else {
      const idx = evIndex.get(a.eventSlug)
      if (idx == null) continue
      const ev = events[idx]
      // discontinued / unmatched historical columns are pure deduction sites:
      // never invent new-event prize points there (only the node cut-off applies)
      if (ev.discontinued || (ev.status ?? 'upcoming') !== 'upcoming') continue
      const defending = p.defending[idx]?.points ?? 0
      const locked = p.locked[idx]?.points ?? 0
      live.set(p.id, (live.get(p.id) ?? 0) + a.points - defending)
      floor.set(p.id, (floor.get(p.id) ?? 0) + a.points - locked)
    }
  }

  const liveRanks = computeRanks(live, provTie)
  const floorRanks = computeRanks(floor, floorTie)

  const out = new Map<number, SimResult>()
  for (const p of players) {
    const l = live.get(p.id) ?? 0
    const f = floor.get(p.id) ?? 0
    const lr = liveRanks.get(p.id) ?? 0
    const fr = floorRanks.get(p.id) ?? 0
    out.set(p.id, {
      liveTotal: l,
      floorTotal: f,
      liveRank: lr,
      floorRank: fr,
      liveDelta: l - p.liveTotal,
      floorDelta: f - p.floorTotal,
      liveRankDelta: p.provisionalRank - lr,
      floorRankDelta: p.floorRank - fr,
    })
  }
  return out
}

export interface NodeRow {
  total: number
  rank: number
  deltaVsLive: number
  rankDelta: number
  remainingDefending: number
}

/**
 * Matrix time-node projection: apply the minimum scenario up to and including
 * `node` events (0 = baseline of the active mode, N = season end == template 42).
 * In official mode the synthetic active event is node 0→1:
 * total(1) = officialTotal - activeDefending + activeLocked == liveTotal.
 */
export function nodeProjection(
  players: Player[],
  events: RankingEvent[],
  node: number,
  mode: RankMode = 'temporary',
): Map<number, NodeRow> {
  const official = mode === 'official'
  const totalNodes = events.length + (official ? 1 : 0)
  const k = Math.max(0, Math.min(node, totalNodes))

  const defAt = (p: Player, j: number): number =>
    official && j === 0 ? (p.activeDefending ?? 0) : (p.defending[official ? j - 1 : j]?.points ?? 0)
  const lockAt = (p: Player, j: number): number =>
    official && j === 0 ? (p.activeLocked ?? 0) : (p.locked[official ? j - 1 : j]?.points ?? 0)

  const totals = new Map<number, number>()
  const tie = new Map<number, number>()
  for (const p of players) {
    const baseTotal = official ? (p.officialTotal ?? p.liveTotal) : p.liveTotal
    let t = baseTotal
    for (let j = 0; j < k; j++) t += lockAt(p, j) - defAt(p, j)
    totals.set(p.id, t)
    tie.set(p.id, official ? (p.officialRank ?? p.provisionalRank) : p.provisionalRank)
  }
  const ranks = computeRanks(totals, tie)
  const out = new Map<number, NodeRow>()
  for (const p of players) {
    let rem = 0
    for (let j = k; j < totalNodes; j++) rem += defAt(p, j)
    const total = totals.get(p.id) ?? 0
    const rank = ranks.get(p.id) ?? 0
    const baseTotal = official ? (p.officialTotal ?? p.liveTotal) : p.liveTotal
    const baseRank = official ? (p.officialRank ?? p.provisionalRank) : p.provisionalRank
    out.set(p.id, {
      total,
      rank,
      deltaVsLive: total - baseTotal,
      rankDelta: baseRank - rank,
      remainingDefending: rem,
    })
  }
  return out
}

/** Convert a pending match into the two one-click winner assumptions. */
export function matchWinnerAssumption(
  currentEvent: CurrentEvent,
  matchIndex: number,
  side: 'player1' | 'player2',
): Assumption {
  const m = currentEvent.pendingMatches[matchIndex]
  const winner = m[side]
  return {
    id: `auto:${currentEvent.slug}:${matchIndex}:${side}`,
    scope: 'current',
    eventSlug: currentEvent.slug,
    playerId: winner.id,
    points: m.winnerPrize,
    stageLabel: `${m.roundZh}夺冠`,
    stageKey: 'champion',
    source: 'auto',
  }
}
