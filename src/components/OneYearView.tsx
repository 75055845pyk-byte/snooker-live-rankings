import { useMemo } from 'react'
import type { OneYearDoc, OneYearPlayer } from '../types'
import { cx, fmtMoney, playerName, rankDeltaMeta } from '../lib/format'
import { EmptyState, Flag, Pill, SourceCredit } from './ui'

const ZONE_STYLE: Record<string, string> = {
  tc: 'bg-gold',
  pc: 'bg-accent',
  wgp: 'bg-info/75',
  out: 'bg-line2',
}

function zoneOf(rank: number): 'tc' | 'pc' | 'wgp' | 'out' {
  if (rank <= 12) return 'tc'
  if (rank <= 16) return 'pc'
  if (rank <= 32) return 'wgp'
  return 'out'
}

export function OneYearView({
  oneYear,
  players,
  onOpenPlayer,
  onResetFilters,
}: {
  oneYear: OneYearDoc
  players: OneYearPlayer[]
  onOpenPlayer: (id: number) => void
  onResetFilters: () => void
}) {
  const maxTotal = useMemo(() => Math.max(1, ...oneYear.players.map((p) => p.total)), [oneYear.players])
  const edgeRanks = useMemo(() => {
    const s = new Set<number>()
    for (const key of ['tc', 'pc', 'wgp'] as const) {
      const l = oneYear.cutLines[key]
      if (l?.inside) s.add(l.inside.rank)
      if (l?.outside) s.add(l.outside.rank)
    }
    return s
  }, [oneYear.cutLines])

  const cutByKey = useMemo(() => Object.fromEntries(oneYear.cutoffs.map((c) => [c.key, c])), [oneYear.cutoffs])
  const thresholds = [12, 16, 32]
  const sorted = useMemo(() => [...players].sort((a, b) => a.rank - b.rank), [players])

  const rendered: Array<{ type: 'divider'; key: string; threshold: number } | { type: 'player'; p: OneYearPlayer }> = []
  let tIdx = 0
  const seenInside = [false, false, false]
  for (const p of sorted) {
    while (tIdx < thresholds.length && p.rank > thresholds[tIdx]) {
      if (seenInside[tIdx]) rendered.push({ type: 'divider', key: `d-${thresholds[tIdx]}`, threshold: thresholds[tIdx] })
      tIdx += 1
    }
    for (let i = 0; i < thresholds.length; i++) {
      if (p.rank <= thresholds[i]) seenInside[i] = true
    }
    rendered.push({ type: 'player', p })
  }

  const dividerLabel = (rank: number) => {
    if (rank === 12) return { title: '巡回锦标赛资格线（前 12）', line: oneYear.cutLines.tc, tone: 'gold' as const }
    if (rank === 16) return { title: '球员锦标赛资格线（前 16）', line: oneYear.cutLines.pc, tone: 'green' as const }
    return { title: '世界大奖赛资格线（前 32）', line: oneYear.cutLines.wgp, tone: 'blue' as const }
  }

  return (
    <div className="space-y-2.5" data-testid="oneyear-view">
      {/* 三条资格线：单张 sheet 内的分栏摘要 */}
      <section className="sheet" data-testid="oneyear-cutlines">
        <div className="grid divide-y divide-line sm:grid-cols-3 sm:divide-x sm:divide-y-0">
          {(['tc', 'pc', 'wgp'] as const).map((key) => {
            const c = cutByKey[key]
            const line = oneYear.cutLines[key]
            if (!c) return null
            const tone = key === 'tc' ? 'gold' : key === 'pc' ? 'green' : 'blue'
            return (
              <div key={key} className="px-3.5 py-3">
                <div className="flex items-center gap-1.5">
                  <Pill tone={tone}>前 {c.rank}</Pill>
                  <span className="text-[13px] font-bold text-ink">{c.nameZh}</span>
                  <span className="num ml-auto text-[10.5px] text-muted">{line?.lineTotal != null ? fmtMoney(line.lineTotal) : ''}</span>
                </div>
                {line && (
                  <div className="mt-1.5 space-y-0.5 text-[11.5px]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="min-w-0 truncate text-ink2">
                        <span className="mr-1 text-accent">线内</span>#{line.inside?.rank} {line.inside?.nameZh || line.inside?.nameEn}
                      </span>
                      <span className="num shrink-0 font-semibold text-ink">{fmtMoney(line.inside?.total ?? null)}</span>
                    </div>
                    <div className="flex items-center justify-between gap-2 text-muted">
                      <span className="min-w-0 truncate">
                        <span className="mr-1">线外</span>#{line.outside?.rank} {line.outside?.nameZh || line.outside?.nameEn}
                      </span>
                      <span className="num shrink-0">{fmtMoney(line.outside?.total ?? null)}</span>
                    </div>
                    <div className="flex items-center justify-between gap-2 pt-1 text-[11px]">
                      <span className="text-muted">边缘差额</span>
                      <span className="num font-bold text-gold">{line.gap != null ? fmtMoney(line.gap) : '—'}</span>
                    </div>
                  </div>
                )}
                <div className="mt-1 truncate text-[10px] text-muted">
                  {c.city ? `${c.city} · ` : ''}{c.datesLabel ?? '赛期待定'}
                </div>
              </div>
            )
          })}
        </div>
        <p className="border-t border-line px-3.5 py-2 text-[10.5px] leading-relaxed text-muted">
          世界大奖赛前 32 为官方资格线；球员锦标赛（前 16）与巡回锦标赛（前 12）按当前单赛季位次估算参考。
        </p>
      </section>

      {sorted.length === 0 ? (
        <div className="rank-list">
          <EmptyState
            title="当前筛选下没有匹配的球员"
            hint="试试切换筛选条件或清空搜索关键词。"
            action={
              <button type="button" onClick={onResetFilters} className="mt-2 rounded-none border border-line px-4 py-1.5 text-[12.5px] font-semibold text-ink2 hover:border-line2 hover:text-ink">
                重置筛选与搜索
              </button>
            }
          />
        </div>
      ) : (
        <div className="sheet" data-testid="oneyear-list">
          <ol>
            {rendered.map((item) => {
              if (item.type === 'divider') {
                const { title, line, tone } = dividerLabel(item.threshold)
                return (
                  <li key={item.key} className="flex items-center gap-2 border-b border-line bg-panel2/40 px-3 py-2">
                    <span className="h-px flex-1 bg-line" />
                    <Pill tone={tone}>
                      {title} · {fmtMoney(line?.lineTotal ?? null)} · 差额 {fmtMoney(line?.gap ?? null)}
                    </Pill>
                    <span className="h-px flex-1 bg-line" />
                  </li>
                )
              }
              const p = item.p
              const zone = zoneOf(p.rank)
              const width = Math.max(1.5, (p.total / maxTotal) * 100)
              const dm = rankDeltaMeta(p.change)
              const edge = edgeRanks.has(p.rank)
              return (
                <li key={p.id} className="border-b border-line last:border-b-0">
                  <button
                    type="button"
                    onClick={() => onOpenPlayer(p.id)}
                    className="row-hover flex w-full items-center gap-2.5 px-3 py-2 text-left sm:px-4"
                    title={`${playerName(p)} · 单赛季第 ${p.rank} 名 · ${fmtMoney(p.total)}（点击查看逐站积分明细）`}
                  >
                    <span className={cx('num w-7 shrink-0 text-right font-display text-[16px] font-extrabold', p.rank <= 3 ? 'text-brandtext' : 'text-ink')}>
                      {p.rank}
                    </span>
                    <Flag code={p.flag} />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center justify-between gap-2">
                        <span className="min-w-0 truncate text-[13px] font-semibold text-ink">
                          {playerName(p)}
                          {edge && <span className="ml-1.5 text-[10px] font-semibold text-gold">边缘</span>}
                        </span>
                        <span className="num shrink-0 text-[13px] font-bold text-ink">{fmtMoney(p.total)}</span>
                      </span>
                      <span className="mt-1 flex items-center gap-2">
                        <span className="relative h-1.5 min-w-0 flex-1 overflow-hidden rounded-none bg-panel2">
                          <span className={cx('absolute inset-y-0 left-0 rounded-none', ZONE_STYLE[zone], p.rank > 32 && 'opacity-60')} style={{ width: `${width}%` }} />
                        </span>
                        <span className={cx('num w-9 shrink-0 text-right text-[10px] font-semibold', dm.cls)}>
                          {p.stillIn ? '本站中' : dm.text}
                        </span>
                      </span>
                    </span>
                  </button>
                </li>
              )
            })}
          </ol>
        </div>
      )}

      <p className="px-1 pt-1 text-[10.5px] text-muted">
        <SourceCredit prefix="单赛季积分榜 ·" />
      </p>
    </div>
  )
}
