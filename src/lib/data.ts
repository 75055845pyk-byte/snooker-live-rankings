import type { AppData, HistoryDoc, MetaDoc, OneYearDoc, RankingsDoc, ScheduleDoc } from '../types'

async function fetchJson<T>(name: string, bust?: number): Promise<T> {
  const url = `./data/${name}.json${bust ? `?t=${bust}` : ''}`
  const res = await fetch(url, { cache: 'no-cache' })
  if (!res.ok) throw new Error(`加载 data/${name}.json 失败（HTTP ${res.status}）`)
  return (await res.json()) as T
}

export async function loadData(opts?: { fresh?: boolean }): Promise<AppData> {
  const bust = opts?.fresh ? Date.now() : undefined
  const [meta, rankings, oneYear, schedule, history] = await Promise.all([
    fetchJson<MetaDoc>('meta', bust),
    fetchJson<RankingsDoc>('rankings', bust),
    fetchJson<OneYearDoc>('one_year', bust),
    fetchJson<ScheduleDoc>('schedule', bust),
    fetchJson<HistoryDoc>('history', bust).catch(() => ({ schemaVersion: 1, snapshots: [] }) as HistoryDoc),
  ])
  if (!rankings?.players?.length) throw new Error('rankings.json 为空，无法渲染')
  return { rankings, oneYear, schedule, meta, history }
}
