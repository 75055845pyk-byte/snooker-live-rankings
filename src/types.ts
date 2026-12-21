export interface SeasonRef {
  code: number
  label: string
  labelZh?: string
}

export interface DeductsInfo {
  eventId: number | null
  code?: string | null
  season: number
  seasonLabel: string
  nameEn: string
  nameZh: string
  dateLabelEn?: string
  editionYear?: number
  labelZh: string
}

export interface PrizeStage {
  key: string
  labelZh: string
  points: number
  prizeOnly?: boolean
}

export interface MatchPlayer {
  id: number
  nameEn: string
  nameZh: string | null
  seed?: number | null
}

export interface PendingMatch {
  round: string
  roundZh: string
  bestOf: number | null
  player1: MatchPlayer
  player2: MatchPlayer
  inProgress?: boolean
  score1?: number | null
  score2?: number | null
  scheduledUtc: string | null
  scheduledBeijing: string | null
  winnerPrize: number
  loserPrize: number
  currentPoints: { player1: number; player2: number }
  winDelta: { player1: number; player2: number }
}

export interface CurrentEvent {
  id: number
  slug: string
  code: string | null
  nameEn: string
  nameZh: string
  shortZh: string
  start: string
  end: string
  datesLabel: string
  venue: string
  city: string
  country: string
  countryZh: string
  prizeWinner: number | null
  /** true while the calendar says the event is running; false = next stop already settled inside T35 */
  inProgress: boolean
  statusNote: string
  deductedFrom: DeductsInfo | null
  stillInPlayerIds: number[]
  round: string | null
  roundZh: string | null
  bestOf: number | null
  pendingMatches: PendingMatch[]
  prizeSourceSeason: string | null
  prizeTable: PrizeStage[]
}

export interface RenamedEventRef {
  slug: string
  nameEn: string
  nameZh: string
  shortZh?: string
}

export interface SuccessorInfo {
  slug: string
  nameEn: string
  nameZh: string
  shortZh?: string
  start?: string
  end?: string
  currentStart?: string | null
  currentEnd?: string | null
}

export interface RankingEvent {
  id: number
  slug: string
  code: string | null
  nameEn: string
  nameZh: string
  shortZh: string
  start: string
  end: string
  datesLabel: string
  venue: string
  city: string
  country: string
  countryZh: string
  prizeWinner: number | null
  /** upcoming = matched to the calendar; unmatched = historical column not on the calendar */
  status: 'upcoming' | 'unmatched'
  /** true = event no longer on the calendar (pure deduction, no new event to earn points) */
  discontinued: boolean
  /** true = dates estimated from original end + 2 years (or the renamed successor's slot) */
  estimated: boolean
  /** true = historical column whose event was relocated / renamed (e.g. Xi'an GP -> Shenzhen Open) */
  renamed?: boolean
  renamedFrom?: RenamedEventRef | null
  successor?: SuccessorInfo | null
  cutoffDate: string
  badgeZh: string | null
  noteZh?: string | null
  originalDatesLabel?: string | null
  deducts: DeductsInfo | null
  lockedPlayers: number
  lockedTotal: number
  prizeSourceSeason: string | null
  prizeTable: PrizeStage[]
}

export interface NextSeasonEvent {
  id: number
  slug: string
  code?: string | null
  nameEn: string
  nameZh: string
  shortZh: string
  start: string
  end: string
  datesLabel: string
  venue: string
  city: string
  country: string
  countryZh: string
  prizeWinner: number | null
  status: 'upcoming' | 'unmatched'
  discontinued: boolean
  estimated: boolean
  renamed?: boolean
  renamedFrom?: RenamedEventRef | null
  successor?: SuccessorInfo | null
  cutoffDate: string
  badgeZh: string | null
  noteZh?: string | null
  originalDatesLabel?: string | null
  deducts: DeductsInfo | null
  deductsAvailable?: boolean
}

export type CellKind = 'points' | 'zero' | 'prize_only' | 'blank' | 'carryover' | 'reset'

export interface DefendingCell {
  points: number
  kind: CellKind
  oldPoints?: number
  note?: string
}

export interface LockedCell {
  points: number
  status: 'still_in' | 'earned' | 'none'
}

export interface PlayerCurrentEvent {
  points: number | null
  kind: string
  stillIn: boolean
  deductedPrev: number
  netChange: number
}

export interface Player {
  id: number
  nameEn: string
  nameZh: string | null
  hasZh: boolean
  pinyin: string
  pinyinFull: string
  initials: string
  country: string
  countryZh: string
  flag: string
  provisionalRank: number
  rankChange: number
  officialRank: number
  officialTotal: number | null
  seeding: number | null
  liveTotal: number
  liveChange: number
  currentEvent: PlayerCurrentEvent
  defending: DefendingCell[]
  defendingTotal: number
  locked: LockedCell[]
  lockedGuaranteed: number
  nextDefending: DefendingCell[]
  floorRank: number
  floorTotal: number
  baseTotal: number
  baseRank: number
  floorRankDelta: number
  oneYearRank: number | null
  oneYearTotal: number | null
  pointsReset: boolean
  isNewcomer: boolean
  isCareerHigh: boolean
  tourCardSafe: boolean
  onCutoff: boolean
  highestCareer?: number | null
}

export interface RankingsDoc {
  schemaVersion: number
  season: SeasonRef
  snapshot: {
    generatedAtUtc: string | null
    generatedAtBeijing: string | null
    officialListUpdatedAfter: { eventId: number; nameEn: string; nameZh: string; generatedAtUtc?: string } | null
    prevSnapshot?: { generatedAtUtc: string | null; generatedAtBeijing: string | null } | null
  }
  attribution: string
  currentEvent: CurrentEvent | null
  events: RankingEvent[]
  nextSeason: {
    season: { code: number; label: string }
    note: string
    events: NextSeasonEvent[]
  }
  players: Player[]
  summary: {
    playerCount: number
    remainingEventCount: number
    chinaCount: number
    unfinishedPlayerIds: number[]
    stillInRound: string | null
  }
}

export interface OneYearEvent {
  eventId: number | null
  code: string
  slug: string | null
  nameEn: string
  nameZh: string
  shortZh: string
  dateLabelEn: string
}

export interface OneYearPlayer {
  id: number
  nameEn: string
  nameZh: string | null
  hasZh: boolean
  pinyin: string
  initials: string
  country: string
  countryZh: string
  flag: string
  rank: number
  change: number
  total: number
  insideCutoff: boolean
  newcomer: boolean
  stillIn: boolean
  stillInCols: number[]
  championCols: number[]
  points: (number | null)[]
}

export interface CutoffDef {
  key: 'tc' | 'pc' | 'wgp'
  rank: number
  nameZh: string
  nameEn: string
  noteZh: string
  eventId: number | null
  start: string | null
  end: string | null
  datesLabel: string | null
  city: string | null
  countryZh: string | null
}

export interface CutBrief {
  id: number
  nameEn: string
  nameZh: string | null
  rank: number
  total: number
}

export interface CutLine {
  rank: number
  lineTotal: number | null
  inside: CutBrief | null
  outside: CutBrief | null
  gap: number | null
}

export interface OneYearDoc {
  schemaVersion: number
  season: SeasonRef
  titleEn: string
  generatedAtUtc: string | null
  info: string
  events: OneYearEvent[]
  cutoffs: CutoffDef[]
  cutLines: Record<'tc' | 'pc' | 'wgp', CutLine>
  players: OneYearPlayer[]
}

export interface QualifierItem {
  id: number
  nameEn: string
  nameZh: string
  start: string
  end: string
  datesLabel: string
  venue: string
  city: string
  country: string
  countryZh: string
}

export interface ScheduleItem {
  id: number
  nameEn: string
  nameZh: string
  slug?: string | null
  start: string
  end: string
  datesLabel: string
  venue: string
  city: string
  country: string
  countryZh: string
  prizeWinner: number | null
  type: 'ranking' | 'invitational'
  typeLabelZh: string
  countsForRanking: boolean
  status: 'in_progress' | 'upcoming' | 'finished'
  /** the ranking event matching the template=35 active column (next stop already settled in T35) */
  isNext?: boolean
  tagZh: string
  noteZh: string
  deducts?: DeductsInfo | null
  defendingPlayersCount?: number
  qualifiers?: QualifierItem[]
}

export interface ScheduleDoc {
  schemaVersion: number
  today: string
  season: SeasonRef
  attribution: string
  current: ScheduleItem[]
  remaining: ScheduleItem[]
  finished: ScheduleItem[]
  nextSeason: { season: { code: number; label: string }; note: string; events: ScheduleItem[] }
}

export interface ReconcileMismatch {
  playerId: number
  name: string
  nameZh: string | null
  provisionalRank?: number
  liveTotal: number
  defendingTotal: number
  lockedGuaranteed: number
  floorTotal: number
  expectedFloor: number
  diff: number
  defendingSites: { eventSlug: string; points: number; kind: string }[]
  lockedSites?: { eventSlug: string; points: number }[]
}

export interface GroupStat {
  checked: number
  ok: number
  mismatchCount: number
  maxAbsDiff: number
}

export interface MetaDoc {
  schemaVersion: number
  season: SeasonRef
  updatedAtUtc: string
  updatedAtBeijing: string
  snapshot: {
    generatedAtUtc: string | null
    generatedAtBeijing: string | null
    officialListUpdatedAfter: { eventId: number; nameEn: string; nameZh: string } | null
    prevSnapshotAtUtc: { generatedAtUtc: string | null; generatedAtBeijing: string | null } | null
  }
  dataSource: {
    mode: 'html' | 'api'
    buildMode: string
    name: string
    attribution: string
    nonCommercial: boolean
    lowFrequency?: { minIntervalSeconds?: number }
    docs: { key: string; url: string; fetchedAtUtc: string; generatedAtUtc: string | null; bytes: number; sha256: string }[]
    notes: string[]
    requestedByConfigured: boolean
  }
  apiAdapter: {
    configured: boolean
    headerEnv: string
    reachable: boolean | null
    status: string
    lastError: string | null
    endpoints: string[]
  } | null
  reconciliation: {
    ok: boolean
    tolerance: number
    rule: string
    activeEvent?: { slug: string | null; code?: string | null; nameEn?: string | null; dateLabel?: string } | null
    remainingSlugs?: string[]
    historicalCoverage?: {
      ok: boolean
      uncovered: { eventSlug: string; code?: string | null; nameEn?: string | null; dateLabel?: string; players: number; points: number }[]
      active?: string | null
      pending: string[]
      expired: string[]
    } | null
    groups: { top20: GroupStat; top64: GroupStat; all: GroupStat }
    mismatchCount: number
    mismatches: ReconcileMismatch[]
    pointsResetPlayers: number[]
    overridesApplied: { playerId: number; name?: string; eventSlug: string; points: number; note?: string }[]
    checks: { name: string; ok: boolean; detail?: string }[]
  }
  stats: Record<string, number>
  names?: { zhMapped: number; fallbackEnglish: string[] }
  prevColumns?: Record<string, { code: string; nameEn: string; eventId: number | null; dateLabel?: string }>
  currentColumns?: Record<string, { code: string; nameEn: string; eventId: number | null }>
}

export interface HistoryDoc {
  schemaVersion: number
  snapshots: { generatedAtUtc: string; season: number; players: [number, number, number][] }[]
}

export interface AppData {
  rankings: RankingsDoc
  oneYear: OneYearDoc
  schedule: ScheduleDoc
  meta: MetaDoc
  history: HistoryDoc
}

export type FilterKey = 'top20' | 'top32' | 'top64' | 'all' | 'china' | 'watch'
export type ViewKey = 'rankings' | 'matrix' | 'whatif' | 'oneyear' | 'schedule'
