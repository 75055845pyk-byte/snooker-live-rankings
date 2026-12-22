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
  /** synthetic marker: the template=31 active event prepended in 当前正式 matrix mode */
  activeOfficial?: boolean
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
  officialRankChange?: number | null
  officialTotal: number | null
  officialChange: number | null
  /** two-years-ago points of the active event that template=31 has not deducted yet */
  activeDefending: number
  activeDefendingKind: string
  /** active-event points / guarantees already counted in template=35 but not yet in template=31 */
  activeLocked: number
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
  officialUpdatedAt?: string | null
  officialNote?: string | null
  snapshot: {
    generatedAtUtc: string | null
    generatedAtBeijing: string | null
    officialListUpdatedAfter: { eventId: number; nameEn: string; nameZh: string; generatedAtUtc?: string } | null
    officialUpdatedAt?: string | null
    officialNote?: string | null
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
  officialUpdatedAt?: string | null
  officialNote?: string | null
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

// ---------------------------------------------------------------------------
// Invitationals / Triple Crown (strictly isolated from ranking points)
// ---------------------------------------------------------------------------

export interface TriplePlayerRef {
  id?: number | null
  nameEn: string
  nameZh?: string | null
  flag?: string | null
}

export interface BracketMatch {
  slot?: string
  half?: 'upper' | 'lower' | null
  feeds?: string[]
  round: string
  roundZh: string
  player1: (TriplePlayerRef & { seed?: number | null; inRankings?: boolean }) | null
  player2: (TriplePlayerRef & { seed?: number | null; inRankings?: boolean }) | null
  /** pending side labels used when feeders are not finished (e.g. "威尔逊 / 奥沙利文 胜者" or "R1-1 胜者") */
  player1Label?: string | null
  player2Label?: string | null
  /** true = at least one side is not decided yet (never treat placeholder seeds as confirmed) */
  tbd?: boolean
  score1: number | null
  score2: number | null
  status: 'completed' | 'pending' | 'live' | 'unknown'
  inProgress?: boolean
  winnerId?: number | null
  scheduledUtc?: string | null
  scheduledBeijing?: string | null
}

export interface BracketRound {
  name: string
  nameZh: string
  bestOf: number | null
  matches: BracketMatch[]
}

export interface TripleCrownEvent {
  key: 'uk' | 'masters' | 'world'
  nameZh: string
  nameEn: string
  slug?: string
  eventId?: number | null
  start?: string | null
  end?: string | null
  datesLabel?: string
  venue?: string
  city?: string
  countryZh?: string
  status: 'upcoming' | 'in_progress' | 'completed'
  winner?: TriplePlayerRef | null
  runnerUp?: TriplePlayerRef | null
  score?: string | null
  noteZh?: string
  prizePool?: number | null
  prizeWinner?: number | null
  prizeRunnerUp?: number | null
  formatZh?: string
  sourceUrl?: string | null
  parsed?: boolean
  pageGeneratedAt?: string | null
  rounds?: BracketRound[]
  fieldIds?: number[]
  defendingChampion?: { nameEn: string; nameZh: string; year: number } | null
}

export interface TripleCrownPlayer {
  pid: number
  nameEn: string
  nameZh: string | null
  flag: string | null
  fieldOrder?: number
  uk: number[]
  masters: number[]
  world: number[]
  counts: { uk: number; masters: number; world: number }
  total: number
  missing: string[]
  status: 'grand_slam' | 'one_away' | 'two_away' | 'none'
  hasGrandSlam: boolean
  inCurrentRankings?: boolean
}

export interface GrandSlamEntry {
  nameEn: string
  nameZh: string
  uk: number
  masters: number
  world: number
  total: number
}

export interface InvitationalHonour {
  id: number
  slug?: string | null
  nameEn: string
  nameZh: string
  start?: string
  end?: string
  datesLabel?: string
  venue?: string
  city?: string
  countryZh?: string
  status: 'upcoming' | 'in_progress' | 'completed'
  parsed?: boolean
  winner?: TriplePlayerRef | null
  runnerUp?: TriplePlayerRef | null
  score?: string | null
  prizeWinner?: number | null
  prizeRunnerUp?: number | null
  sourceUrl?: string | null
  pageGeneratedAt?: string | null
}

export interface ChampionshipLeagueStage {
  id: number
  nameEn: string
  nameZh: string
  stageZh?: string
  start?: string
  end?: string
  datesLabel?: string
  venue?: string
  city?: string
  countryZh?: string
  status: 'upcoming' | 'in_progress' | 'completed'
  parsed?: boolean
  winner?: TriplePlayerRef | null
  runnerUp?: TriplePlayerRef | null
  score?: string | null
  sourceUrl?: string | null
  isFinalStage?: boolean
}

export interface InvitationalsDoc {
  schemaVersion: number
  season: SeasonRef
  builtAtUtc: string
  attribution: string
  disclaimerZh: string
  errorZh?: string | null
  tripleCrown: {
    seasonLabel?: string
    noteZh?: string
    grandSlamNoteZh?: string
    events: TripleCrownEvent[]
    players: TripleCrownPlayer[]
    grandSlam: GrandSlamEntry[]
  }
  invitationals: {
    honours: InvitationalHonour[]
    championshipLeague: {
      nameZh: string
      nameEn?: string
      start?: string | null
      end?: string | null
      datesLabel?: string
      noteZh?: string
      stages: ChampionshipLeagueStage[]
    }
    masters?: { eventId?: number | null; nameZh?: string; nameEn?: string; sourceUrl?: string | null; noteZh?: string } | null
  }
}

export interface DrawPlayerRef {
  id: number
  nameEn: string
  nameZh: string | null
  flag: string
  seed: number | null
  inRankings?: boolean
}

export interface DrawMatch {
  slot: string
  index: number
  round: string
  roundOrder: number
  roundNameZh: string
  half: 'upper' | 'lower' | null
  /** [feeder for player1 side, feeder for player2 side] */
  feeds: [string | null, string | null]
  player1: DrawPlayerRef | null
  player2: DrawPlayerRef | null
  player1Label: string | null
  player2Label: string | null
  placeholderText1?: string | null
  placeholderText2?: string | null
  tbd: boolean
  status: 'pending' | 'live' | 'completed' | 'walkover' | 'unknown'
  winnerId: number | null
  walkover: boolean
  score1: number | null
  score2: number | null
  scheduledUtc: string | null
  scheduledBeijing: string | null
}

export interface DrawRound {
  name: string
  nameZh: string
  order: number
  bestOf: number | null
  last: number | null
  winnerPrize: number | null
  runnerUpPrize: number | null
  loserPrizes: number[]
  winnerStageKeys: string[]
  loserStageKeys: string[]
  matches: DrawMatch[]
}

export interface DrawPlayerSummary {
  id: number
  nameEn: string
  nameZh: string | null
  flag: string
  seed: number | null
  inRankings: boolean
  entrySlot: string
  entryRoundOrder: number
  entryRoundName: string
  entryRoundNameZh: string
  status: 'active' | 'eliminated' | 'champion'
  exitRoundOrder: number | null
  exitRoundName: string | null
  exitRoundNameZh: string | null
  completedWins: number
}

export interface DrawsDoc {
  schemaVersion: number
  season: SeasonRef
  builtAtUtc: string
  attribution: string
  event: {
    id: number | null
    slug: string | null
    code?: string | null
    nameEn: string
    nameZh: string
    shortZh: string
    start: string
    end: string
    datesLabel: string
    venue: string
    city: string
    countryZh: string
    sourceUrl: string | null
    pageGeneratedAt: string | null
  }
  mode: 'bracket' | 'quota'
  randomDraw: boolean
  parsed: boolean
  errorZh: string | null
  noteZh?: string | null
  fieldSize: number
  roundCount: number
  rounds: DrawRound[]
  players: DrawPlayerSummary[]
  stageMap: Record<string, { roundOrder: number; outcome: 'win' | 'lose' }>
}

export interface MatchPlayerLite {
  id: number
  nameEn: string
  nameZh: string | null
  flag: string
  seed?: number | null
  inRankings?: boolean
}

export interface MatchEntry {
  id: string
  matchKey: string
  eventId: number
  eventSlug: string | null
  seriesKey: string | null
  eventShortZh: string
  eventNameZh: string
  stageZh: string | null
  badgeZh: string
  round: string
  roundZh: string
  slot: string | null
  bestOf: number | null
  /** null on finished rows whose source page publishes no kickoff time */
  scheduledUtc: string | null
  scheduledBeijing: string | null
  dateBeijing: string | null
  timeBeijing: string | null
  player1: MatchPlayerLite
  player2: MatchPlayerLite
  status: 'pending' | 'live' | 'completed'
  score1: number | null
  score2: number | null
  winnerId: number | null
}

export interface MatchEventInfo {
  id: number
  slug: string | null
  seriesKey: string | null
  nameEn: string
  nameZh: string
  shortZh: string
  stageZh: string | null
  badgeZh: string
  type: 'ranking' | 'invitational' | 'tripleCrown'
  start: string
  end: string
  datesLabel: string
  venue: string
  city: string
  countryZh: string
  sourceUrl: string | null
  pageGeneratedAt: string | null
  matchCount: number
  status: 'in_progress' | 'today_start' | 'upcoming' | 'completed'
}

export interface MatchesDoc {
  schemaVersion: number
  season: SeasonRef
  generatedAtUtc: string
  today: string
  attribution: string
  provider: string
  noteZh: string | null
  errorZh: string | null
  events: MatchEventInfo[]
  matches: MatchEntry[]
}

export interface OddsMatchRef {
  matchKey: string
  eventId?: number | null
  eventSlug?: string | null
  player1Id?: number | null
  player2Id?: number | null
  player1Odds: number
  player2Odds: number
  startUtc?: string | null
  fetchedAtUtc: string
}

export interface OddsOutrightRef {
  eventSlug: string
  playerId?: number | null
  playerName: string
  odds: number
  fetchedAtUtc: string
}

export interface OddsDoc {
  schemaVersion: number
  generatedAtUtc: string
  updatedAtUtc: string | null
  provider: string
  sportId: number
  enabled: boolean
  attribution: string
  disclaimerZh: string
  noteZh: string | null
  dailyLimit: number
  requestsUsedToday: number
  matches: OddsMatchRef[]
  outrights: OddsOutrightRef[]
}

export interface AppData {
  rankings: RankingsDoc
  oneYear: OneYearDoc
  schedule: ScheduleDoc
  meta: MetaDoc
  history: HistoryDoc
  invitationals: InvitationalsDoc
  draws: DrawsDoc | null
  matches: MatchesDoc | null
  odds: OddsDoc | null
}

export type RankMode = 'official' | 'temporary'

export type FilterKey = 'top16' | 'china' | 'all' | 'watch'
export type ViewKey = 'rankings' | 'matrix' | 'majors' | 'schedule'
