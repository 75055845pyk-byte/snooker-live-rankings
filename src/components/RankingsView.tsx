import { useMemo, useState } from 'react'
import { ArrowDown, ArrowUp, ChevronRight, ChevronsUpDown, Star } from 'lucide-react'
import type { FilterKey, Player, RankingsDoc } from '../types'
import { cx, fmtMoney, fmtSignedMoney, fmtSignedPlain, rankDeltaMeta } from '../lib/format'
import { EmptyState, Flag, MoneyDelta, Pill, RankDelta } from './ui'

type SortKey = 'rank' | 'live' | 'net' | 'defending' | 'floor' | 'jump' | 'name'
type SortDir = 'asc' | 'desc'

const DEFAULT_DIR: Record<SortKey, SortDir> = {
  rank: 'asc',
  live: 'desc',
  net: 'desc',
  defending: 'desc',
  floor: 'desc',
  jump: 'desc',
  name: 'asc',
}

function sortPlayers(list: Player[], key: SortKey, dir: SortDir): Player[] {
  const mul = dir === 'asc' ? 1 : -1
  const byName = (a: Player, b: Player) =>
    (a.nameZh || a.nameEn).localeCompare(b.nameZh || b.nameEn, 'zh-Hans-CN')
  return [...list].sort((a, b) => {
    switch (key) {
      case 'rank':
        return (a.provisionalRank - b.provisionalRank) * mul
      case 'live':
        return (a.liveTotal - b.liveTotal) * mul || a.provisionalRank - b.provisionalRank
      case 'net':
        return (a.liveChange - b.liveChange) * mul || a.provisionalRank - b.provisionalRank
      case 'defending':
        return (a.defendingTotal - b.defendingTotal) * mul || a.provisionalRank - b.provisionalRank
      case 'floor':
        return (a.floorTotal - b.floorTotal) * mul || a.provisionalRank - b.provisionalRank
      case 'jump':
        return (a.floorRankDelta - b.floorRankDelta) * mul || a.provisionalRank - b.provisionalRank
      case 'name':
        return byName(a, b) * mul
    }
  })
}

function SortHead({
  label,
  k,
  sortKey,
  sortDir,
  onSort,
  align = 'right',
  title,
}: {
  label: string
  k: SortKey
  sortKey: SortKey
  sortDir: SortDir
  onSort: (k: SortKey) => void
  align?: 'left' | 'right' | 'center'
  title?: string
}) {
  const active = sortKey === k
  return (
    <th className={cx(align === 'right' ? 'text-right' : align === 'center' ? 'text-center' : 'text-left')} title={title}>
      <button
        type="button"
        onClick={() => onSort(k)}
        className={cx(
          'inline-flex items-center gap-1 rounded-md px-1 py-0.5 font-display text-[13px] font-bold uppercase tracking-[0.08em] transition hover:text-ink',
          active ? 'text-brandtext' : 'text-muted',
        )}
        title={`按「${label}」排序`}
      >
        {label}
        {active ? (
          sortDir === 'desc' ? <ArrowDown className="h-3 w-3" /> : <ArrowUp className="h-3 w-3" />
        ) : (
          <ChevronsUpDown className="h-3 w-3 opacity-50" />
        )}
      </button>
    </th>
  )
}

function defendingTooltip(p: Player, rankings: RankingsDoc): string {
  const lines = rankings.events.map((e, i) => {
    const d = p.defending[i]
    if (!d || d.points <= 0) return null
    return `${e.shortZh}（扣 ${e.deducts?.labelZh ?? '两年前同站'}）：£${d.points.toLocaleString('en-US')}`
  }).filter(Boolean)
  return [`未来合计待扣 ${fmtMoney(p.defendingTotal)}`, ...lines].join('\n')
}

export function RankingsView({
  rankings,
  players,
  filter,
  query,
  watchlist,
  onOpenPlayer,
  onResetFilters,
}: {
  rankings: RankingsDoc
  players: Player[]
  filter: FilterKey
  query: string
  watchlist: number[]
  onOpenPlayer: (id: number) => void
  onResetFilters: () => void
}) {
  const [sortKey, setSortKey] = useState<SortKey>('rank')
  const [sortDir, setSortDir] = useState<SortDir>('asc')

  const onSort = (k: SortKey) => {
    if (k === sortKey) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))
    else {
      setSortKey(k)
      setSortDir(DEFAULT_DIR[k])
    }
  }

  const sorted = useMemo(() => sortPlayers(players, sortKey, sortDir), [players, sortKey, sortDir])
  const ce = rankings.currentEvent
  const stillInLabel = ce?.roundZh === '决赛' ? '决赛中' : '本站未完'
  const prev2Label = `${rankings.season.code - 2}/${String(rankings.season.code - 1).slice(2)}`

  if (players.length === 0) {
    const watchEmpty = filter === 'watch' && watchlist.length === 0 && !query
    return (
      <div className="card">
        <EmptyState
          title={watchEmpty ? '还没有关注的球员' : '当前筛选下没有匹配的球员'}
          hint={
            watchEmpty
              ? '点击任意球员行打开详情抽屉，点「加入关注」即可在这里集中查看（保存在本机浏览器）。'
              : '试试切换筛选条件或清空搜索关键词。'
          }
          action={
            !watchEmpty ? (
              <button type="button" onClick={onResetFilters} className="mt-2 rounded-lg bg-brand px-4 py-2 text-[13px] font-bold text-white transition hover:bg-brandhot">
                重置筛选与搜索
              </button>
            ) : undefined
          }
        />
      </div>
    )
  }

  return (
    <div className="space-y-3">
      {/* ---------------- desktop table ---------------- */}
      <div className="card hidden overflow-hidden md:block">
        <div className="scroll-thin sticky-table">
          <table className="tbl w-full min-w-[980px] border-collapse text-[13px]">
            <thead>
              <tr>
                <th className="sticky-col left-0 w-[78px] min-w-[78px] max-w-[78px] text-center">
                  <button type="button" onClick={() => onSort('rank')} className={cx('inline-flex items-center gap-0.5 rounded-md px-1 py-0.5 font-display text-[13px] font-bold uppercase tracking-[0.08em] hover:text-ink', sortKey === 'rank' ? 'text-brandtext' : 'text-muted')} title="按临时排名排序（点击表头切换升/降序）">
                    排名
                    {sortKey === 'rank' ? sortDir === 'desc' ? <ArrowDown className="h-3 w-3" /> : <ArrowUp className="h-3 w-3" /> : <ChevronsUpDown className="h-3 w-3 opacity-50" />}
                  </button>
                </th>
                <th className="sticky-col left-[78px] min-w-[210px] text-left font-display text-[13px] font-bold uppercase tracking-[0.08em]">选手</th>
                <SortHead label="实时积分" k="live" sortKey={sortKey} sortDir={sortDir} onSort={onSort} title="当前临时总分（template=35，含 T35 活跃站已计入的所得/资格赛保底）" />
                <SortHead label="本站净变动" k="net" sortKey={sortKey} sortDir={sortDir} onSort={onSort} title={`T35 活跃站（${ce?.nameZh ?? '当前站'}）已计入 − 两年前同站已扣的净变动`} />
                <SortHead label="未来待扣" k="defending" sortKey={sortKey} sortDir={sortDir} onSort={onSort} title={`后续 ${rankings.events.length} 站两年前同站积分合计（不含已结算的 T35 活跃站）；点击按扣分最多排序`} />
                <SortHead label="扣完后保底基准" k="floor" sortKey={sortKey} sortDir={sortDir} onSort={onSort} title="实时积分 − 未来待扣 + 已锁定保底 = 赛季末底盘（template=42）" />
                <SortHead label="扣完后模拟位次" k="jump" sortKey={sortKey} sortDir={sortDir} onSort={onSort} title="扣完剩余待扣分后的预计位次与升降幅度；点击按升幅最大排序" />
                <th className="w-8" />
              </tr>
            </thead>
            <tbody>
              {sorted.map((p) => {
                const watched = watchlist.includes(p.id)
                const m = rankDeltaMeta(p.floorRankDelta)
                return (
                  <tr
                    key={p.id}
                    className="row-hover"
                    tabIndex={0}
                    onClick={() => onOpenPlayer(p.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        onOpenPlayer(p.id)
                      }
                    }}
                    aria-label={`查看 ${p.nameZh || p.nameEn} 详情`}
                  >
                    <td className="sticky-col left-0 w-[78px] min-w-[78px] max-w-[78px] text-center" title={`临时第 ${p.provisionalRank} 位 · 官方第 ${p.officialRank} 位（${fmtSignedPlain(p.officialRank - p.provisionalRank)}）`}>
                      <div className="flex flex-col items-center gap-1">
                        <span className={cx('rank-badge', p.provisionalRank === 1 && 'rank-badge--top', p.provisionalRank >= 100 && '!text-[1.02rem]')}>{p.provisionalRank}</span>
                        <RankDelta delta={p.rankChange} />
                      </div>
                    </td>
                    <td className="sticky-col left-[78px] min-w-[210px]">
                      <div className="flex items-center gap-2">
                        <Flag code={p.flag} />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate font-bold text-ink">{p.nameZh || p.nameEn}</span>
                            {watched && <Star className="h-3 w-3 shrink-0 fill-gold text-gold" aria-label="已关注" />}
                            {p.isCareerHigh && <span title={`潜在生涯最高排名（当前最高第 ${p.highestCareer ?? '?'} 位）`}>
                              <Star className="h-3 w-3 shrink-0 text-accent" />
                            </span>}
                            {ce?.inProgress && p.currentEvent.stillIn && <Pill tone="green" className="anim-pulse">{stillInLabel}</Pill>}
                            {p.pointsReset && <Pill tone="neutral" title={`新赛季以新职业资格起步：两年前（${prev2Label}）积分不再计入滚动总分，因此没有待扣分`}>积分重置</Pill>}
                            {p.lockedGuaranteed > 0 && (
                              <Pill tone="gold" title={`已提前锁定资格赛保底 ${fmtMoney(p.lockedGuaranteed)}：已计入赛季末底盘，未计入实时总分`}>
                                锁定 {fmtMoney(p.lockedGuaranteed)}
                              </Pill>
                            )}
                          </div>
                          <div className="truncate text-[11.5px] text-muted">{p.hasZh ? p.nameEn : `${p.countryZh} · ${p.nameEn}`}</div>
                        </div>
                      </div>
                    </td>
                    <td className="num text-right text-[15px] font-extrabold text-ink">{fmtMoney(p.liveTotal)}</td>
                    <td
                      className="text-right"
                      title={
                        p.currentEvent.netChange === p.liveChange
                          ? `本站（${ce?.nameZh ?? '进行中赛事'}）计入 +${fmtMoney(p.currentEvent.points ?? 0)} − 两年前同站已扣 ${fmtMoney(p.currentEvent.deductedPrev)} = ${fmtSignedMoney(p.currentEvent.netChange)}`
                          : undefined
                      }
                    >
                      <MoneyDelta value={p.liveChange} />
                    </td>
                    <td className="text-right" title={defendingTooltip(p, rankings)}>
                      {p.defendingTotal > 0 ? (
                        <span className="num font-bold text-warn">{fmtMoney(p.defendingTotal)}</span>
                      ) : (
                        <span className="num text-muted/70">—</span>
                      )}
                    </td>
                    <td
                      className="text-right"
                      title={`实时 ${fmtMoney(p.liveTotal)} − 待扣 ${fmtMoney(p.defendingTotal)} + 已锁定保底 ${fmtMoney(p.lockedGuaranteed)} = ${fmtMoney(p.floorTotal)}（snooker.org template=42 赛季末底盘；裸扣分基准 ${fmtMoney(p.baseTotal)}）`}
                    >
                      <span className="num text-[14px] font-extrabold text-ink">{fmtMoney(p.floorTotal)}</span>
                      {p.lockedGuaranteed > 0 && (
                        <div className="text-[10.5px] font-semibold text-gold">含锁定 {fmtMoney(p.lockedGuaranteed)}</div>
                      )}
                    </td>
                    <td className="text-right" title={`扣完剩余待扣分后预计第 ${p.floorRank} 位（当前临时第 ${p.provisionalRank} 位，${m.dir === 'up' ? `上升 ${m.text.replace('▲', '')} 位` : m.dir === 'down' ? `下降 ${m.text.replace('▼', '')} 位` : '位次不变'}）`}>
                      <div className="inline-flex items-baseline justify-end gap-1.5">
                        <span className="num text-[15px] font-extrabold text-ink">#{p.floorRank}</span>
                        <span className={cx('num text-[11px] font-bold', m.cls)}>{m.text}</span>
                      </div>
                    </td>
                    <td className="text-center text-muted">
                      <ChevronRight className="h-4 w-4" />
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* ---------------- mobile cards ---------------- */}
      <ul className="space-y-2 md:hidden">
        {sorted.map((p) => {
          const watched = watchlist.includes(p.id)
          return (
            <li key={p.id}>
              <button
                type="button"
                onClick={() => onOpenPlayer(p.id)}
                className="card block w-full px-3.5 py-3 text-left transition active:scale-[0.995]"
              >
                <div className="flex items-start gap-2.5">
                  <div className="flex w-10 shrink-0 flex-col items-center pt-0.5">
                    <span className={cx('rank-badge rank-badge--sm', p.provisionalRank === 1 && 'rank-badge--top', p.provisionalRank >= 100 && '!text-[0.88rem]')}>{p.provisionalRank}</span>
                    <RankDelta delta={p.rankChange} className="mt-1" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
                      <Flag code={p.flag} />
                      <span className="truncate text-[15px] font-bold text-ink">{p.nameZh || p.nameEn}</span>
                      {watched && <Star className="h-3 w-3 fill-gold text-gold" />}
                      {ce?.inProgress && p.currentEvent.stillIn && <Pill tone="green" className="anim-pulse">{stillInLabel}</Pill>}
                      {p.lockedGuaranteed > 0 && <Pill tone="gold">锁定 {fmtMoney(p.lockedGuaranteed)}</Pill>}
                    </div>
                    <div className="mt-0.5 truncate text-[11.5px] text-muted">{p.hasZh ? p.nameEn : `${p.countryZh} · ${p.nameEn}`}</div>
                  </div>
                  <div className="shrink-0 text-right">
                    <div className="num text-[16px] font-extrabold leading-tight text-ink">{fmtMoney(p.liveTotal)}</div>
                    <div className="mt-1 flex items-center justify-end gap-1 text-[11px] text-muted">
                      模拟 <span className="num font-bold text-ink2">#{p.floorRank}</span>
                      <RankDelta delta={p.floorRankDelta} />
                    </div>
                  </div>
                </div>
                <div className="mt-2.5 grid grid-cols-3 gap-1.5 rounded-xl bg-panel2/70 px-2.5 py-2 text-[11px]">
                  <div>
                    <div className="text-muted">本站净变动</div>
                    <MoneyDelta value={p.liveChange} className="text-[12.5px]" />
                  </div>
                  <div>
                    <div className="text-muted">未来待扣</div>
                    {p.defendingTotal > 0 ? (
                      <span className="num text-[12.5px] font-bold text-warn">{fmtMoney(p.defendingTotal)}</span>
                    ) : (
                      <span className="num text-[12.5px] text-muted/70">—</span>
                    )}
                  </div>
                  <div>
                    <div className="text-muted">扣完后保底</div>
                    <span className="num text-[12.5px] font-bold text-ink">{fmtMoney(p.floorTotal)}</span>
                  </div>
                </div>
              </button>
            </li>
          )
        })}
      </ul>

      <p className="px-1 text-[11.5px] leading-relaxed text-muted">
        <span className="font-bold text-ink2">读表：</span>名次徽章 = 临时排名（第 1 名绯红/深墨高亮），下方箭头 = 较官方排名升降；点击任意行查看两年积分构成与逐站待扣明细；桌面端点击表头可按「实时积分 / 待扣最多 / 扣完后基准 / 模拟升幅」等排序。
        「本站净变动」= T35 活跃站（进行中或下一站）已计入 − 两年前同站已扣。
        <span className="text-warn"> 0*</span> = 种子/高排位选手首轮出局只拿奖金不计排名积分，因此后续不扣除；
        「扣完后保底基准」= 实时 − 未来待扣 + 已锁定保底（与 snooker.org template=42 赛季末底盘一致）。
      </p>
    </div>
  )
}
