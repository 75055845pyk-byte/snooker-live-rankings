import type { CurrentEvent, Player, RankingEvent } from '../types'

export interface Assumption {
  id: string
  scope: 'current' | 'remaining'
  eventSlug: string
  playerId: number
  /** total points the player is assumed to earn from this event */
  points: number
  stageLabel?: string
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
 * What-If engine. Mirrors pipeline/snooker_tracker/simulate.py.
 *
 *  - active event (scope 'current' = the template=35 active column: in progress or the next
 *    stop already settled in T35): its counted points (earned points + qualification
 *    guarantees) are part of BOTH liveTotal and floorTotal, so assuming a win adds only
 *    (prize - counted) to both.  E.g. Ding Junhui carries £5,400 for German Masters ->
 *    champion adds +£94,600 to live AND floor.
 *  - remaining event: liveTotal still contains the season-2 defending points, while
 *    floorTotal already dropped them; floorTotal already counts locked guarantees.
 *    live'  = live  + newPoints - defending[event]
 *    floor' = floor + newPoints - locked[event]
 *  - later assumptions for the same (scope, event, player) replace earlier ones.
 */
export function applyAssumptions(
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
 * `node` events (0 = now / full live total, events.length = season end == template 42).
 * Each settled event E adds (locked[E] - defending[E]); nothing else is assumed.
 */
export function nodeProjection(players: Player[], events: RankingEvent[], node: number): Map<number, NodeRow> {
  const k = Math.max(0, Math.min(node, events.length))
  const totals = new Map<number, number>()
  const tie = new Map<number, number>()
  for (const p of players) {
    let t = p.liveTotal
    for (let j = 0; j < k; j++) {
      t += (p.locked[j]?.points ?? 0) - (p.defending[j]?.points ?? 0)
    }
    totals.set(p.id, t)
    tie.set(p.id, p.provisionalRank)
  }
  const ranks = computeRanks(totals, tie)
  const out = new Map<number, NodeRow>()
  for (const p of players) {
    let rem = 0
    for (let j = k; j < events.length; j++) rem += p.defending[j]?.points ?? 0
    const total = totals.get(p.id) ?? 0
    const rank = ranks.get(p.id) ?? 0
    out.set(p.id, {
      total,
      rank,
      deltaVsLive: total - p.liveTotal,
      rankDelta: p.provisionalRank - rank,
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
    source: 'auto',
  }
}
