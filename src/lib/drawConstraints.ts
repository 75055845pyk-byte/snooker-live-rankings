/**
 * Pure What-If feasibility checks (no DOM / React): fixed knockout-tree constraints
 * plus a quota-only fallback for missing draws and random-redraw formats.
 *
 * The module is intentionally generic over `DrawsDoc` so future draws (e.g. the
 * 2027 Masters bracket) can be plugged in without touching the rules.
 */
import type { DrawsDoc, DrawMatch, DrawPlayerSummary, DrawRound } from '../types'

export interface ConstraintAssumption {
  id?: string
  playerId: number
  scope?: 'current' | 'remaining'
  eventSlug?: string
  points?: number
  stageKey?: string
  stageLabel?: string
  source?: 'auto' | 'manual'
}

export interface PrizeStageLite {
  key: string
  labelZh: string
  points: number
  prizeOnly?: boolean
}

export type ConstraintMode = 'bracket' | 'quota'

export interface ConstraintInfo {
  mode: ConstraintMode
  statusText: string
  hintText: string | null
  randomDraw: boolean
  hasDraw: boolean
  fieldSize: number
  roundCount: number
  matchCount: number
  pageGeneratedAt: string | null
}

export interface ConflictItem {
  id: string
  code: 'tree_winner_unique' | 'tree_meet' | 'quota' | 'locked' | 'not_in_draw' | 'unmapped_stage'
  eventSlug: string
  assumptionIds: string[]
  playerIds: number[]
  message: string
  /** Optional per-player perspective message for single assumption chips (e.g. "与对方同在上半区…"). */
  chipMessages?: Record<number, string>
  roundOrder?: number
}

export interface FixSuggestion {
  assumptionId: string
  playerId: number
  playerName: string
  eventSlug: string
  action: 'lower' | 'clear'
  stageKey?: string
  stageLabel?: string
  points?: number
  label: string
}

export interface AssumptionCheck {
  feasible: boolean
  conflictIds: string[]
  fixes: FixSuggestion[]
}

export interface ValidationResult {
  eventSlug: string
  info: ConstraintInfo
  feasible: boolean
  conflicts: ConflictItem[]
  byAssumption: Record<string, AssumptionCheck>
  conflictPlayerIds: number[]
  fixes: FixSuggestion[]
}

export interface StageOption {
  key: string
  labelZh: string
  points: number
  feasible: boolean
  reason: string | null
}

export interface CandidateResult {
  feasible: boolean
  options: StageOption[]
  bestFeasibleStageKey: string | null
}

export type NameResolver = (playerId: number) => string

interface StageQuota {
  group: string
  max: number
  tier: number
  short: string
}

/** canonical stage-key semantics for quota-only validation (128-player knockout ladder) */
const STAGE_QUOTA: Record<string, StageQuota> = {
  champion: { group: 'champion', max: 1, tier: 0, short: '冠军' },
  runnerUp: { group: 'runnerUp', max: 1, tier: 1, short: '亚军' },
  sf: { group: 'sf', max: 2, tier: 2, short: '4 强' },
  qf: { group: 'qf', max: 4, tier: 3, short: '8 强' },
  l16: { group: 'l16', max: 8, tier: 4, short: '16 强' },
  l32: { group: 'l32', max: 16, tier: 5, short: '32 强' },
  l64: { group: 'l64', max: 32, tier: 6, short: '64 强' },
  l64_seed: { group: 'l64', max: 32, tier: 6, short: '64 强（0*）' },
  l96: { group: 'l96', max: 32, tier: 7, short: '96 强' },
  l128: { group: 'l128', max: 64, tier: 8, short: '128 强' },
}

const CANONICAL_STAGE_ORDER = ['champion', 'runnerUp', 'sf', 'qf', 'l16', 'l32', 'l64', 'l64_seed', 'l96', 'l128']

const QUOTA_GROUP_LABEL: Record<string, string> = {
  champion: '冠军',
  runnerUp: '亚军',
  sf: '4 强',
  qf: '8 强',
  l16: '16 强',
  l32: '32 强',
  l64: '64 强',
  l96: '96 强',
  l128: '128 强',
}

export function shortPlayerLabel(name: string): string {
  if (name.includes('·')) return name.split('·').pop() || name
  return name
}

export function stageShortLabel(stageKey: string | null | undefined, fallback?: string): string {
  if (stageKey && STAGE_QUOTA[stageKey]) return STAGE_QUOTA[stageKey].short
  if (fallback) return fallback.replace(/（.*?）/g, '').trim()
  return stageKey || '未知档位'
}

export function inferStageKey(a: ConstraintAssumption, stages: PrizeStageLite[] = []): string | null {
  if (a.stageKey && (STAGE_QUOTA[a.stageKey] || stages.some((s) => s.key === a.stageKey))) return a.stageKey
  if (a.stageLabel) {
    const direct = stages.find((s) => s.labelZh === a.stageLabel)
    if (direct) return direct.key
    if (a.stageLabel.endsWith('夺冠')) return 'champion'
    const hit = Object.keys(STAGE_QUOTA).find((k) => STAGE_QUOTA[k].short === a.stageLabel || k === a.stageLabel)
    if (hit) return hit
  }
  if (a.points != null && stages.length > 0) {
    const byPts = stages.filter((s) => s.points === a.points)
    if (byPts.length === 1) return byPts[0].key
    if (byPts.length > 1) {
      const primary = byPts.find((s) => !s.prizeOnly)
      if (primary) return primary.key
    }
  }
  return null
}

export function constraintInfo(draws: DrawsDoc | null, eventSlug: string | null | undefined): ConstraintInfo {
  const matched = !!draws && !!eventSlug && draws.event?.slug === eventSlug
  if (matched && draws && draws.mode === 'bracket' && draws.parsed && !draws.randomDraw && draws.rounds.length >= 2) {
    const matchCount = draws.rounds.reduce((n, r) => n + r.matches.length, 0)
    return {
      mode: 'bracket',
      statusText: `已按 ${draws.fieldSize} 人签表实时校验`,
      hintText: null,
      randomDraw: false,
      hasDraw: true,
      fieldSize: draws.fieldSize,
      roundCount: draws.roundCount,
      matchCount,
      pageGeneratedAt: draws.event.pageGeneratedAt ?? null,
    }
  }
  if (matched && draws && draws.randomDraw) {
    return {
      mode: 'quota',
      statusText: '仅校验名额上限',
      hintText: '随机重抽赛制 · 仅校验名额上限',
      randomDraw: true,
      hasDraw: true,
      fieldSize: 0,
      roundCount: 0,
      matchCount: 0,
      pageGeneratedAt: null,
    }
  }
  return {
    mode: 'quota',
    statusText: '仅校验名额上限',
    hintText: '签表未出，仅校验名额上限',
    randomDraw: false,
    hasDraw: false,
    fieldSize: 0,
    roundCount: 0,
    matchCount: 0,
    pageGeneratedAt: null,
  }
}

// ---------------------------------------------------------------------------
// Tree index (cached per DrawsDoc object)
// ---------------------------------------------------------------------------

interface TreeIndex {
  rounds: DrawRound[]
  matchBySlot: Map<string, DrawMatch>
  roundByOrder: Map<number, DrawRound>
  parentOf: Map<string, string>
  playersById: Map<number, DrawPlayerSummary>
  finalSlot: string
  lastRoundOrder: number
}

const treeCache = new WeakMap<DrawsDoc, TreeIndex | null>()

function buildTree(draws: DrawsDoc): TreeIndex | null {
  if (treeCache.has(draws)) return treeCache.get(draws) ?? null
  let index: TreeIndex | null = null
  try {
    if (!draws.rounds.length || draws.mode !== 'bracket' || !draws.parsed) throw new Error('not bracket')
    const matchBySlot = new Map<string, DrawMatch>()
    const roundByOrder = new Map<number, DrawRound>()
    const parentOf = new Map<string, string>()
    for (const r of draws.rounds) {
      roundByOrder.set(r.order, r)
      for (const m of r.matches) {
        if (matchBySlot.has(m.slot)) throw new Error(`duplicate slot ${m.slot}`)
        matchBySlot.set(m.slot, m)
      }
    }
    for (const r of draws.rounds) {
      for (const m of r.matches) {
        for (const f of m.feeds) {
          if (!f) continue
          if (!matchBySlot.has(f)) throw new Error(`unknown feeder ${f}`)
          parentOf.set(f, m.slot)
        }
      }
    }
    const last = draws.rounds[draws.rounds.length - 1]
    const finalSlot = last.matches[0].slot
    const playersById = new Map(draws.players.map((p) => [p.id, p]))
    index = {
      rounds: draws.rounds,
      matchBySlot,
      roundByOrder,
      parentOf,
      playersById,
      finalSlot,
      lastRoundOrder: last.order,
    }
  } catch {
    index = null
  }
  treeCache.set(draws, index)
  return index
}

interface MappedStage {
  roundOrder: number
  outcome: 'win' | 'lose'
}

interface Profile {
  id: number
  entrySlot: string
  entryRoundOrder: number
  entryRoundNameZh: string
  path: DrawMatch[]
  status: 'active' | 'eliminated' | 'champion'
  exitRoundOrder: number | null
  currentRoundOrder: number | null
  wonRoundOrders: Set<number>
}

function profileOf(tree: TreeIndex, playerId: number): Profile | null {
  const summary = tree.playersById.get(playerId)
  if (!summary) return null
  const path: DrawMatch[] = []
  const seen = new Set<string>()
  let cur: string | undefined = summary.entrySlot
  while (cur && !seen.has(cur)) {
    seen.add(cur)
    const m = tree.matchBySlot.get(cur)
    if (!m) break
    path.push(m)
    cur = tree.parentOf.get(cur)
  }
  if (path.length === 0) return null
  const won = new Set<number>()
  let currentRoundOrder: number | null = null
  for (const m of path) {
    const finished = (m.status === 'completed' || m.status === 'walkover') && m.winnerId != null
    if (finished && m.winnerId === playerId) {
      won.add(m.roundOrder)
      continue
    }
    if (currentRoundOrder == null) currentRoundOrder = m.roundOrder
  }
  return {
    id: playerId,
    entrySlot: summary.entrySlot,
    entryRoundOrder: summary.entryRoundOrder,
    entryRoundNameZh: summary.entryRoundNameZh,
    path,
    status: summary.status,
    exitRoundOrder: summary.exitRoundOrder,
    currentRoundOrder,
    wonRoundOrders: won,
  }
}

function mappingFor(draws: DrawsDoc, stageKey: string | null): MappedStage | null {
  if (!stageKey) return null
  const m = draws.stageMap?.[stageKey]
  if (m && (m.outcome === 'win' || m.outcome === 'lose')) return { roundOrder: m.roundOrder, outcome: m.outcome }
  return null
}

function roundNameZhOf(tree: TreeIndex, order: number): string {
  return tree.roundByOrder.get(order)?.nameZh || `第 ${order + 1} 轮`
}

function exitStageLabel(tree: TreeIndex, order: number): string {
  const r = tree.roundByOrder.get(order)
  if (!r) return `第 ${order + 1} 轮`
  if (r.name === 'Final') return '亚军'
  if (r.last) return `${r.last} 强`
  return `${r.matches.length * 2} 强`
}

function halfLabel(match: DrawMatch): string {
  if (match.half === 'upper') return '上半区'
  if (match.half === 'lower') return '下半区'
  return '同半区'
}

function halfPhrase(match: DrawMatch): string {
  if (match.half === 'upper') return '同在上半区'
  if (match.half === 'lower') return '同在下半区'
  return '同处半区'
}

function sectionLabel(tree: TreeIndex, match: DrawMatch): string {
  const r = tree.roundByOrder.get(match.roundOrder)
  const n = r?.matches.length ?? 2
  if (n === 1) return '决赛区'
  if (n === 2) return halfLabel(match)
  return `1/${n} 区`
}

function nextStageLabel(tree: TreeIndex, match: DrawMatch): string {
  const parentSlot = tree.parentOf.get(match.slot)
  const parent = parentSlot ? tree.matchBySlot.get(parentSlot) : null
  if (!parent) return '下一轮'
  if (parent.roundOrder === tree.lastRoundOrder) return '决赛'
  const pr = tree.roundByOrder.get(parent.roundOrder)
  if (pr?.last) return `${pr.last} 强`
  return `${(pr?.matches.length ?? 2) * 2} 强`
}

interface ResultAt {
  wins: boolean
  reaches: boolean
  losesHere: boolean
}

function resultAt(mapped: MappedStage, roundOrder: number): ResultAt {
  if (mapped.outcome === 'win') return { wins: true, reaches: true, losesHere: false }
  if (mapped.roundOrder > roundOrder) return { wins: true, reaches: true, losesHere: false }
  if (mapped.roundOrder === roundOrder) return { wins: false, reaches: true, losesHere: true }
  return { wins: false, reaches: false, losesHere: false }
}

function lcaMatch(pathA: DrawMatch[], pathB: DrawMatch[]): DrawMatch | null {
  const inB = new Set(pathB.map((m) => m.slot))
  for (const m of pathA) {
    if (inB.has(m.slot)) return m
  }
  return null
}

function shortList(names: string[]): string {
  const shown = names.slice(0, 4).join('、')
  return names.length > 4 ? `${shown} 等 ${names.length} 人` : shown
}

// ---------------------------------------------------------------------------
// Individual + pairwise bracket rules
// ---------------------------------------------------------------------------

function individualReason(
  tree: TreeIndex,
  draws: DrawsDoc,
  profile: Profile | null,
  name: string,
  stageKey: string | null,
  stageLabel: string | undefined,
): { code: ConflictItem['code']; message: string } | null {
  if (!profile) {
    return { code: 'not_in_draw', message: `${name} 未入围本站 ${draws.fieldSize} 人签表` }
  }
  const mapped = mappingFor(draws, stageKey)
  if (!mapped) {
    return { code: 'unmapped_stage', message: `${name} 所选档位暂无法按签表校验` }
  }
  const short = stageShortLabel(stageKey, stageLabel)
  if (mapped.outcome === 'win') {
    if (profile.status === 'eliminated' && profile.exitRoundOrder != null) {
      return { code: 'locked', message: `${name} 已实际止步 ${exitStageLabel(tree, profile.exitRoundOrder)}，不能假设夺冠` }
    }
    return null
  }
  // outcome === 'lose'
  const pathMatch = profile.path.find((m) => m.roundOrder === mapped.roundOrder)
  if (!pathMatch) {
    return {
      code: 'locked',
      message: `${name} 从 ${profile.entryRoundNameZh}打起，不能假设在 ${roundNameZhOf(tree, mapped.roundOrder)}出局`,
    }
  }
  if (profile.status === 'champion') {
    return { code: 'locked', message: `${name} 已实际夺冠（结果已锁定）` }
  }
  if (profile.status === 'eliminated' && profile.exitRoundOrder != null) {
    if (mapped.roundOrder > profile.exitRoundOrder) {
      return { code: 'locked', message: `${name} 已实际止步 ${exitStageLabel(tree, profile.exitRoundOrder)}，不能假设更高` }
    }
    if (mapped.roundOrder < profile.exitRoundOrder) {
      return { code: 'locked', message: `${name} 已锁定晋级，不能假设更早出局（若晋级则止步 ${short}）` }
    }
    return null
  }
  // active: matches already won are locked in; cannot assume an earlier exit
  if (profile.currentRoundOrder != null && mapped.roundOrder < profile.currentRoundOrder) {
    return { code: 'locked', message: `${name} 已锁定晋级，不能假设止步 ${short}` }
  }
  if (profile.wonRoundOrders.has(mapped.roundOrder)) {
    return { code: 'locked', message: `${name} 已锁定晋级，不能假设在该轮出局` }
  }
  return null
}

function pairConflict(
  tree: TreeIndex,
  a: { playerId: number; name: string; mapped: MappedStage; stageKey: string | null; stageLabel?: string; path: DrawMatch[] },
  b: { playerId: number; name: string; mapped: MappedStage; stageKey: string | null; stageLabel?: string; path: DrawMatch[] },
): { code: ConflictItem['code']; message: string; reasonForA: string; reasonForB: string; roundOrder: number } | null {
  if (a.playerId === b.playerId) return null
  const meet = lcaMatch(a.path, b.path)
  if (!meet) return null
  const r = meet.roundOrder
  const ra = resultAt(a.mapped, r)
  const rb = resultAt(b.mapped, r)
  if (ra.wins && rb.wins) {
    if (r === tree.lastRoundOrder) {
      const tail = '会师决赛，最多 1 人夺冠'
      return { code: 'tree_winner_unique', message: `${a.name}与${b.name}${tail}`, reasonForA: `与${b.name}${tail}`, reasonForB: `与${a.name}${tail}`, roundOrder: r }
    }
    if (r === tree.lastRoundOrder - 1) {
      const tail = `${halfPhrase(meet)}，最多 1 人进决赛`
      return { code: 'tree_winner_unique', message: `${a.name}与${b.name}${tail}`, reasonForA: `与${b.name}${tail}`, reasonForB: `与${a.name}${tail}`, roundOrder: r }
    }
    const tail = `同处 ${sectionLabel(tree, meet)}，最多 1 人进 ${nextStageLabel(tree, meet)}`
    return { code: 'tree_winner_unique', message: `${a.name}与${b.name}${tail}`, reasonForA: `与${b.name}${tail}`, reasonForB: `与${a.name}${tail}`, roundOrder: r }
  }
  if (ra.losesHere && rb.losesHere) {
    const shortA = stageShortLabel(a.stageKey, a.stageLabel)
    if (r === tree.lastRoundOrder) {
      const tail = '会师决赛，不能同时止步亚军'
      return { code: 'tree_meet', message: `${a.name}与${b.name}${tail}`, reasonForA: `与${b.name}${tail}`, reasonForB: `与${a.name}${tail}`, roundOrder: r }
    }
    if (r === tree.lastRoundOrder - 1) {
      const tail = `${halfPhrase(meet)}，将在半决赛直接相遇，不能同时止步 ${shortA}`
      return { code: 'tree_meet', message: `${a.name}与${b.name}${tail}`, reasonForA: `与${b.name}${tail}`, reasonForB: `与${a.name}${tail}`, roundOrder: r }
    }
    const tail = `将在 ${meet.roundNameZh || meet.round}直接相遇，不能同时止步 ${shortA}`
    return { code: 'tree_meet', message: `${a.name}与${b.name}${tail}`, reasonForA: `与${b.name}${tail}`, reasonForB: `与${a.name}${tail}`, roundOrder: r }
  }
  return null
}

// ---------------------------------------------------------------------------
// Quota-only rules
// ---------------------------------------------------------------------------

function quotaReasonForCandidate(
  playerId: number,
  stageKey: string | null,
  rest: { playerId: number; stageKey: string | null }[],
): string | null {
  if (!stageKey || !STAGE_QUOTA[stageKey]) return '未知成绩档位，无法校验名额上限'
  const info = STAGE_QUOTA[stageKey]
  const sameGroup = rest.filter((x) => x.stageKey && STAGE_QUOTA[x.stageKey]?.group === info.group && x.playerId !== playerId).length
  if (sameGroup + 1 > info.max) {
    return `${QUOTA_GROUP_LABEL[info.group] || info.short}名额仅 ${info.max} 个，已占满（${sameGroup} 人）`
  }
  return null
}

// ---------------------------------------------------------------------------
// Validation (single event)
// ---------------------------------------------------------------------------

function defaultNameResolver(draws: DrawsDoc | null): NameResolver {
  const map = new Map<number, string>()
  for (const p of draws?.players ?? []) {
    map.set(p.id, shortPlayerLabel(p.nameZh || p.nameEn || `#${p.id}`))
  }
  return (id) => map.get(id) ?? `#${id}`
}

function stageOrderedKeys(stages: PrizeStageLite[] = []): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const s of stages) {
    if (!seen.has(s.key)) {
      seen.add(s.key)
      out.push(s.key)
    }
  }
  if (out.length === 0) return [...CANONICAL_STAGE_ORDER]
  return out
}

function stageMeta(key: string, stages: PrizeStageLite[]): { labelZh: string; points: number } {
  const hit = stages.find((s) => s.key === key)
  if (hit) return { labelZh: hit.labelZh, points: hit.points }
  return { labelZh: stageShortLabel(key), points: 0 }
}

interface Effective {
  id: string
  a: ConstraintAssumption
  playerId: number
  name: string
  stageKey: string | null
}

function effectiveAssumptions(
  assumptions: ConstraintAssumption[],
  stages: PrizeStageLite[],
  nameOf: NameResolver,
): Effective[] {
  const byPlayer = new Map<number, ConstraintAssumption>()
  for (const a of assumptions) byPlayer.set(a.playerId, a) // last one wins (mirrors applyAssumptions)
  return [...byPlayer.values()].map((a, i) => ({
    id: a.id || `p:${a.playerId}:${i}`,
    a,
    playerId: a.playerId,
    name: nameOf(a.playerId),
    stageKey: inferStageKey(a, stages),
  }))
}

function candidateBracketReason(
  tree: TreeIndex,
  draws: DrawsDoc,
  playerId: number,
  name: string,
  stageKey: string | null,
  stageLabel: string | undefined,
  rest: { playerId: number; name: string; stageKey: string | null; stageLabel?: string; mapped: MappedStage; path: DrawMatch[] }[],
): string | null {
  const profile = profileOf(tree, playerId)
  const own = individualReason(tree, draws, profile, name, stageKey, stageLabel)
  if (own) return own.message
  const mapped = mappingFor(draws, stageKey)!
  const me = { playerId, name, mapped, stageKey, stageLabel, path: profile!.path }
  for (const other of rest) {
    const c = pairConflict(tree, me, other)
    if (c) return c.reasonForA
  }
  return null
}

function quotaReasonForEffective(
  e: Effective,
  all: Effective[],
): { code: ConflictItem['code']; message: string } | null {
  if (!e.stageKey || !STAGE_QUOTA[e.stageKey]) {
    return { code: 'unmapped_stage', message: `${e.name} 所选档位暂无法校验名额上限` }
  }
  const info = STAGE_QUOTA[e.stageKey]
  const same = all.filter((x) => x.stageKey && STAGE_QUOTA[x.stageKey]?.group === info.group)
  if (same.length > info.max) {
    return {
      code: 'quota',
      message: `${QUOTA_GROUP_LABEL[info.group] || info.short}名额仅 ${info.max} 个，已有 ${same.length} 人（${shortList(same.map((x) => x.name))}）`,
    }
  }
  return null
}

export function validateAssumptions(opts: {
  draws: DrawsDoc | null
  eventSlug: string
  assumptions: ConstraintAssumption[]
  stages?: PrizeStageLite[]
  nameOf?: NameResolver
}): ValidationResult {
  const { draws, eventSlug } = opts
  const stages = opts.stages ?? []
  const info = constraintInfo(draws, eventSlug)
  const nameOf = opts.nameOf ?? defaultNameResolver(draws)
  const eventAssumptions = opts.assumptions.filter((a) => !a.eventSlug || a.eventSlug === eventSlug)
  const eff = effectiveAssumptions(eventAssumptions, stages, nameOf)
  const tree = info.mode === 'bracket' && draws ? buildTree(draws) : null
  const bracket = info.mode === 'bracket' && draws && tree

  const conflicts: ConflictItem[] = []
  const byAssumption: Record<string, AssumptionCheck> = {}
  for (const e of eff) byAssumption[e.id] = { feasible: true, conflictIds: [], fixes: [] }

  if (bracket && draws && tree) {
    const valid: { e: Effective; mapped: MappedStage; path: DrawMatch[] }[] = []
    for (const e of eff) {
      const profile = profileOf(tree, e.playerId)
      const reason = individualReason(tree, draws, profile, e.name, e.stageKey, e.a.stageLabel)
      if (reason) {
        conflicts.push({
          id: `c${conflicts.length + 1}`,
          code: reason.code,
          eventSlug,
          assumptionIds: [e.id],
          playerIds: [e.playerId],
          message: reason.message,
        })
      } else if (profile) {
        valid.push({ e, mapped: mappingFor(draws, e.stageKey)!, path: profile.path })
      }
    }
    for (let i = 0; i < valid.length; i++) {
      for (let j = i + 1; j < valid.length; j++) {
        const a = valid[i]
        const b = valid[j]
        const c = pairConflict(
          tree,
          { playerId: a.e.playerId, name: a.e.name, mapped: a.mapped, stageKey: a.e.stageKey, stageLabel: a.e.a.stageLabel, path: a.path },
          { playerId: b.e.playerId, name: b.e.name, mapped: b.mapped, stageKey: b.e.stageKey, stageLabel: b.e.a.stageLabel, path: b.path },
        )
        if (c) {
          conflicts.push({
            id: `c${conflicts.length + 1}`,
            code: c.code,
            eventSlug,
            assumptionIds: [a.e.id, b.e.id],
            playerIds: [a.e.playerId, b.e.playerId],
            message: c.message,
            chipMessages: {
              [a.e.playerId]: c.reasonForA,
              [b.e.playerId]: c.reasonForB,
            },
            roundOrder: c.roundOrder,
          })
        }
      }
    }
  } else {
    for (const e of eff) {
      const reason = quotaReasonForEffective(e, eff)
      if (!reason) continue
      if (reason.code === 'quota') {
        const infoKey = STAGE_QUOTA[e.stageKey!]
        const same = eff.filter((x) => x.stageKey && STAGE_QUOTA[x.stageKey]?.group === infoKey.group)
        const dup = conflicts.find((c) => c.code === 'quota' && c.message === reason.message)
        if (dup) {
          if (!dup.assumptionIds.includes(e.id)) dup.assumptionIds.push(e.id)
          if (!dup.playerIds.includes(e.playerId)) dup.playerIds.push(e.playerId)
        } else {
          conflicts.push({
            id: `c${conflicts.length + 1}`,
            code: 'quota',
            eventSlug,
            assumptionIds: same.map((x) => x.id),
            playerIds: same.map((x) => x.playerId),
            message: reason.message,
          })
        }
      } else {
        conflicts.push({
          id: `c${conflicts.length + 1}`,
          code: reason.code,
          eventSlug,
          assumptionIds: [e.id],
          playerIds: [e.playerId],
          message: reason.message,
        })
      }
    }
  }

  // by-assumption links
  for (const c of conflicts) {
    for (const aid of c.assumptionIds) {
      if (!byAssumption[aid]) byAssumption[aid] = { feasible: true, conflictIds: [], fixes: [] }
      byAssumption[aid].conflictIds.push(c.id)
      byAssumption[aid].feasible = false
    }
  }

  // one-click fixes for conflicting assumptions: highest feasible stage + clear
  const orderedKeys = stageOrderedKeys(stages)
  const fixes: FixSuggestion[] = []
  const conflictAssumptionIds = [...new Set(conflicts.flatMap((c) => c.assumptionIds))]
  for (const aid of conflictAssumptionIds) {
    const e = eff.find((x) => x.id === aid)
    if (!e) continue
    const rest = eff.filter((x) => x.id !== aid)
    let best: string | null = null
    if (bracket && draws && tree) {
      const restValid = rest
        .map((x) => {
          const p = profileOf(tree, x.playerId)
          const mapped = mappingFor(draws, x.stageKey)
          const own = individualReason(tree, draws, p, x.name, x.stageKey, x.a.stageLabel)
          if (own || !p || !mapped) return null
          return { playerId: x.playerId, name: x.name, stageKey: x.stageKey, stageLabel: x.a.stageLabel, mapped, path: p.path }
        })
        .filter((x): x is NonNullable<typeof x> => !!x)
      for (const key of orderedKeys) {
        const reason = candidateBracketReason(tree, draws, e.playerId, e.name, key, undefined, restValid)
        if (!reason) {
          best = key
          break
        }
      }
    } else {
      const restSimple = rest.map((x) => ({ playerId: x.playerId, stageKey: x.stageKey }))
      for (const key of orderedKeys) {
        if (quotaReasonForCandidate(e.playerId, key, restSimple) == null) {
          best = key
          break
        }
      }
    }
    const check = byAssumption[aid] ?? (byAssumption[aid] = { feasible: false, conflictIds: [], fixes: [] })
    if (best && best !== e.stageKey) {
      const meta = stageMeta(best, stages)
      const lower: FixSuggestion = {
        assumptionId: aid,
        playerId: e.playerId,
        playerName: e.name,
        eventSlug,
        action: 'lower',
        stageKey: best,
        stageLabel: meta.labelZh,
        points: meta.points,
        label: `调至最高可行：${stageShortLabel(best, meta.labelZh)}`,
      }
      check.fixes.push(lower)
      fixes.push(lower)
    }
    const clear: FixSuggestion = {
      assumptionId: aid,
      playerId: e.playerId,
      playerName: e.name,
      eventSlug,
      action: 'clear',
      label: '清除冲突项',
    }
    check.fixes.push(clear)
    fixes.push(clear)
  }

  const conflictPlayerIds = [...new Set(conflicts.flatMap((c) => c.playerIds))]
  return {
    eventSlug,
    info,
    feasible: conflicts.length === 0,
    conflicts,
    byAssumption,
    conflictPlayerIds,
    fixes,
  }
}

// ---------------------------------------------------------------------------
// Candidate evaluation for the stage picker
// ---------------------------------------------------------------------------

export function evaluateStageOptions(opts: {
  draws: DrawsDoc | null
  eventSlug: string
  assumptions: ConstraintAssumption[]
  playerId: number | null
  stages: PrizeStageLite[]
  nameOf?: NameResolver
}): CandidateResult {
  const { draws, eventSlug, playerId, stages } = opts
  const nameOf = opts.nameOf ?? defaultNameResolver(draws)
  const info = constraintInfo(draws, eventSlug)
  const others = effectiveAssumptions(
    opts.assumptions.filter((a) => (!a.eventSlug || a.eventSlug === eventSlug) && a.playerId !== playerId),
    stages,
    nameOf,
  )
  const tree = info.mode === 'bracket' && draws ? buildTree(draws) : null
  const bracket = info.mode === 'bracket' && draws && tree
  const name = playerId != null ? nameOf(playerId) : ''

  let restBracket: { playerId: number; name: string; stageKey: string | null; stageLabel?: string; mapped: MappedStage; path: DrawMatch[] }[] = []
  if (bracket && draws && tree) {
    restBracket = others
      .map((x) => {
        const p = profileOf(tree, x.playerId)
        const mapped = mappingFor(draws, x.stageKey)
        if (!p || !mapped) return null
        const own = individualReason(tree, draws, p, x.name, x.stageKey, x.a.stageLabel)
        if (own) return null
        return { playerId: x.playerId, name: x.name, stageKey: x.stageKey, stageLabel: x.a.stageLabel, mapped, path: p.path }
      })
      .filter((x): x is NonNullable<typeof x> => !!x)
  }

  const seen = new Set<string>()
  const options: StageOption[] = []
  for (const st of stages) {
    if (seen.has(st.key)) continue
    seen.add(st.key)
    let reason: string | null = null
    if (playerId == null) {
      reason = null
    } else if (bracket && draws && tree) {
      reason = candidateBracketReason(tree, draws, playerId, name, st.key, st.labelZh, restBracket)
    } else {
      reason = quotaReasonForCandidate(
        playerId,
        st.key,
        others.map((x) => ({ playerId: x.playerId, stageKey: x.stageKey })),
      )
    }
    options.push({
      key: st.key,
      labelZh: st.labelZh,
      points: st.points,
      feasible: reason == null,
      reason,
    })
  }
  const best = options.find((o) => o.feasible)?.key ?? null
  return {
    feasible: options.some((o) => o.feasible),
    options,
    bestFeasibleStageKey: best,
  }
}

/** Human-readable explanation for a single assumption in bracket/quota mode (debug + tests). */
export function explainAssumption(opts: {
  draws: DrawsDoc | null
  eventSlug: string
  assumption: ConstraintAssumption
  stages?: PrizeStageLite[]
  nameOf?: NameResolver
}): string | null {
  const res = validateAssumptions({
    draws: opts.draws,
    eventSlug: opts.eventSlug,
    assumptions: [opts.assumption],
    stages: opts.stages,
    nameOf: opts.nameOf,
  })
  return res.conflicts[0]?.message ?? null
}
