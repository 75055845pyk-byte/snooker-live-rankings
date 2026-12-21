import type { AppData, HistoryDoc, MetaDoc, OneYearDoc, RankingsDoc, ScheduleDoc } from '../types'

async function fetchJson<T>(name: string): Promise<T> {
  const res = await fetch(`./data/${name}.json`, { cache: 'no-cache' })
  if (!res.ok) throw new Error(`加载 data/${name}.json 失败（HTTP ${res.status}）`)
  return (await res.json()) as T
}

export async function loadData(): Promise<AppData> {
  const [meta, rankings, oneYear, schedule, history] = await Promise.all([
    fetchJson<MetaDoc>('meta'),
    fetchJson<RankingsDoc>('rankings'),
    fetchJson<OneYearDoc>('one_year'),
    fetchJson<ScheduleDoc>('schedule'),
    fetchJson<HistoryDoc>('history').catch(() => ({ schemaVersion: 1, snapshots: [] }) as HistoryDoc),
  ])
  if (!rankings?.players?.length) throw new Error('rankings.json 为空，无法渲染')
  return { rankings, oneYear, schedule, meta, history }
}
