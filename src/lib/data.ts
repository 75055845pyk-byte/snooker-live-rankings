import type { AppData, DrawsDoc, HistoryDoc, InvitationalsDoc, MatchesDoc, MetaDoc, OddsDoc, OneYearDoc, RankingsDoc, ScheduleDoc } from '../types'

const FETCH_TIMEOUT_MS = 12_000

async function fetchJson<T>(name: string, bust?: number): Promise<T> {
  const url = `./data/${name}.json${bust ? `?t=${bust}` : ''}`
  const ctrl = new AbortController()
  const timer = window.setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS)
  try {
    const res = await fetch(url, { cache: 'no-cache', signal: ctrl.signal })
    if (!res.ok) throw new Error(`加载 data/${name}.json 失败（HTTP ${res.status}）`)
    return (await res.json()) as T
  } catch (e: unknown) {
    if (e instanceof DOMException && e.name === 'AbortError') {
      throw new Error(`加载 data/${name}.json 超时（>${FETCH_TIMEOUT_MS / 1000}s），请检查网络后重试`)
    }
    throw e
  } finally {
    window.clearTimeout(timer)
  }
}

export function fallbackInvitationals(errorZh: string): InvitationalsDoc {
  return {
    schemaVersion: 1,
    season: { code: 0, label: '' },
    builtAtUtc: '',
    attribution: 'Data source: snooker.org',
    disclaimerZh: '邀请赛 / 三大赛专区：不计入世界排名积分 · 不参与扣分（仅作荣誉与赛程展示）。',
    errorZh,
    tripleCrown: { events: [], players: [], grandSlam: [] },
    invitationals: {
      honours: [],
      championshipLeague: { nameZh: '冠军联赛（邀请赛版）', stages: [] },
      masters: null,
    },
  }
}

export async function loadData(opts?: { fresh?: boolean }): Promise<AppData> {
  const bust = opts?.fresh ? Date.now() : undefined
  const [meta, rankings, oneYear, schedule, history, invitationals, draws, matches, odds] = await Promise.all([
    fetchJson<MetaDoc>('meta', bust),
    fetchJson<RankingsDoc>('rankings', bust),
    fetchJson<OneYearDoc>('one_year', bust),
    fetchJson<ScheduleDoc>('schedule', bust),
    fetchJson<HistoryDoc>('history', bust).catch(() => ({ schemaVersion: 1, snapshots: [] }) as HistoryDoc),
    fetchJson<InvitationalsDoc>('invitationals', bust).catch(() =>
      fallbackInvitationals('邀请赛数据暂不可用（data/invitationals.json 加载失败），不影响排名数据。'),
    ),
    // optional: next-event draw tree for What-If feasibility checks (missing -> quota-only)
    fetchJson<DrawsDoc>('draws', bust).catch(() => null),
    // optional: concrete fixtures for the schedule home (missing -> station calendar only)
    fetchJson<MatchesDoc>('matches', bust).catch(() => null),
    // optional: pre-match reference odds (default-off; missing/empty -> no odds slot at all)
    fetchJson<OddsDoc>('odds', bust).catch(() => null),
  ])
  if (!rankings?.players?.length) throw new Error('rankings.json 为空，无法渲染')
  const drawsDoc = draws && (draws.mode === 'bracket' || draws.mode === 'quota') ? draws : null
  const matchesDoc = matches && Array.isArray(matches.matches) ? matches : null
  const oddsDoc = odds && Array.isArray(odds.matches) ? odds : null
  return { rankings, oneYear, schedule, meta, history, invitationals, draws: drawsDoc, matches: matchesDoc, odds: oddsDoc }
}
