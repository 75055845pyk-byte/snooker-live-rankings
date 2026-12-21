import { useMemo } from 'react'
import { Flag as FlagIcon, Target, TrendingUp } from 'lucide-react'
import type { CutLine, OneYearDoc, OneYearPlayer } from '../types'
import { cx, fmtMoney, playerName, rankDeltaMeta } from '../lib/format'
import { EmptyState, Flag, Pill } from './ui'

const ZONE_STYLE: Record<string, string> = {
  tc: 'bg-gold',
  pc: 'bg-accent',
  wgp: 'bg-info',
  out: 'bg-line2',
}

function zoneOf(rank: number): 'tc' | 'pc' | 'wgp' | 'out' {
  if (rank <= 12) return 'tc'
  if (rank <= 16) return 'pc'
  if (rank <= 32) return 'wgp'
  return 'out'
}

function CutoffCard({
  order,
  rank,
  nameZh,
  datesLabel,
  city,
  line,
  tone,
}: {
  order: number
  rank: number
  nameZh: string
  datesLabel: string | null
  city: string | null
  line: CutLine | undefined
  tone: 'gold' | 'green' | 'blue'
}) {
  const toneCls = {
    gold: 'border-gold/40',
    green: 'border-accent/40',
    blue: 'border-info/35',
  }[tone]
  const badgeTone = { gold: 'gold', green: 'green', blue: 'blue' }[tone] as 'gold' | 'green' | 'blue'
  return (
    <div className={cx('card px-3.5 py-3', toneCls)}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Pill tone={badgeTone}>前 {rank}</Pill>
          <span className="text-[13.5px] font-extrabold text-ink">{nameZh}</span>
        </div>
        <span className="num text-[10.5px] text-muted">资格线 #{order}</span>
      </div>
      {line && (
        <>
          <div className="mt-2 flex items-center justify-between gap-2 rounded-lg bg-panel2/70 px-2.5 py-1.5 text-[12px]">
            <span className="flex min-w-0 items-center gap-1.5">
              <span className="pill border border-accent/35 bg-accent/10 text-accent">线内</span>
              <span className="truncate font-bold text-ink">#{line.inside?.rank} {line.inside ? (line.inside.nameZh || line.inside.nameEn) : '—'}</span>
            </span>
            <span className="num shrink-0 font-extrabold text-ink">{fmtMoney(line.inside?.total ?? null)}</span>
          </div>
          <div className="mt-1.5 flex items-center justify-between gap-2 rounded-lg bg-panel2/40 px-2.5 py-1.5 text-[12px]">
            <span className="flex min-w-0 items-center gap-1.5">
              <span className="pill border border-line bg-panel2 text-muted">线外</span>
              <span className="truncate font-semibold text-ink2">#{line.outside?.rank} {line.outside ? (line.outside.nameZh || line.outside.nameEn) : '—'}</span>
            </span>
            <span className="num shrink-0 font-bold text-ink2">{fmtMoney(line.outside?.total ?? null)}</span>
          </div>
          <div className="mt-2 flex items-center justify-between text-[11.5px]">
            <span className="text-muted">边缘差额（线内 − 线外）</span>
            <span className="num font-extrabold text-gold">{line.gap != null ? fmtMoney(line.gap) : '—'}</span>
          </div>
        </>
      )}
      <div className="mt-1.5 truncate text-[10.5px] text-muted">
        {city ? `${city} · ` : ''}{datesLabel ?? '赛期待定'}
      </div>
    </div>
  )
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

  // precompute dividers: for each threshold crossing inside the filtered list
  const rendered: Array<{ type: 'divider'; key: string; threshold: number } | { type: 'player'; p: OneYearPlayer }> = []
  let tIdx = 0
  let seenInside = [false, false, false]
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

  const dividerLabel = (rank: number): { title: string; line: CutLine | undefined } => {
    if (rank === 12) return { title: '巡回锦标赛资格线（前 12）', line: oneYear.cutLines.tc }
    if (rank === 16) return { title: '球员锦标赛资格线（前 16）', line: oneYear.cutLines.pc }
    return { title: '世界大奖赛资格线（前 32）', line: oneYear.cutLines.wgp }
  }

  return (
    <div className="space-y-4">
      <section className="card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
          <div className="flex items-center gap-2">
            <Target className="h-4 w-4 text-brand" />
            <h2 className="font-display text-[20px] font-extrabold uppercase leading-none tracking-wide text-ink">{oneYear.season.label} 单赛季榜</h2>
            <span className="hidden text-[12px] text-muted sm:inline">世界大奖赛资格榜（template=43）· 共 {oneYear.players.length} 人</span>
          </div>
          <span className="text-[11.5px] text-muted">已包含提前锁定的保底（如德国大师赛 2027）</span>
        </div>
        <div className="grid gap-2.5 px-3.5 py-3.5 sm:grid-cols-3 sm:px-4">
          {(['tc', 'pc', 'wgp'] as const).map((key, i) => {
            const c = cutByKey[key]
            const line = oneYear.cutLines[key]
            if (!c) return null
            return (
              <CutoffCard
                key={key}
                order={i + 1}
                rank={c.rank}
                nameZh={c.nameZh}
                datesLabel={c.datesLabel}
                city={c.city}
                line={line}
                tone={key === 'tc' ? 'gold' : key === 'pc' ? 'green' : 'blue'}
              />
            )
          })}
        </div>
        <div className="border-t border-line px-4 py-2.5 text-[11px] leading-relaxed text-muted">
          <TrendingUp className="mr-1 inline h-3 w-3" />
          世界大奖赛前 32 为官方资格线（2027-02-21 起 · 中国香港）；球员锦标赛（前 16）、巡回锦标赛（前 12）为各自赛前截止时的单赛季榜资格线，此处按当前榜单位次估算参考。
        </div>
      </section>

      {sorted.length === 0 ? (
        <div className="card">
          <EmptyState
            title="当前筛选下没有匹配的球员"
            hint="试试切换筛选条件或清空搜索关键词。"
            action={
              <button type="button" onClick={onResetFilters} className="mt-2 rounded-lg bg-brand px-4 py-2 text-[13px] font-bold text-white transition hover:bg-brandhot">
                重置筛选与搜索
              </button>
            }
          />
        </div>
      ) : (
        <div className="card overflow-hidden">
          <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
            <span className="text-[12.5px] font-bold text-ink2">单赛季积分与晋级安全线（条长 = 积分 / 榜首 {fmtMoney(maxTotal)}）</span>
            <span className="hidden items-center gap-2 text-[10.5px] text-muted sm:flex">
              <span className="inline-flex items-center gap-1"><i className="inline-block h-2 w-3 rounded-sm bg-gold" />前 12</span>
              <span className="inline-flex items-center gap-1"><i className="inline-block h-2 w-3 rounded-sm bg-accent" />前 16</span>
              <span className="inline-flex items-center gap-1"><i className="inline-block h-2 w-3 rounded-sm bg-info" />前 32</span>
              <span className="inline-flex items-center gap-1"><i className="inline-block h-2 w-3 rounded-sm bg-line2" />线外</span>
            </span>
          </div>
          <ol className="px-2 py-1.5 sm:px-3">
            {rendered.map((item) => {
              if (item.type === 'divider') {
                const { title, line } = dividerLabel(item.threshold)
                return (
                  <li key={item.key} className="my-1.5 flex items-center gap-2 px-1">
                    <span className="h-px flex-1 bg-gradient-to-r from-transparent via-gold/60 to-gold/60" />
                    <span className="pill border border-gold/40 bg-gold/10 text-[10.5px] text-gold">
                      {title} · 安全线 {fmtMoney(line?.lineTotal ?? null)} · 边缘差额 {fmtMoney(line?.gap ?? null)}
                    </span>
                    <span className="h-px flex-1 bg-gradient-to-l from-transparent via-gold/60 to-gold/60" />
                  </li>
                )
              }
              const p = item.p
              const zone = zoneOf(p.rank)
              const width = Math.max(1.5, (p.total / maxTotal) * 100)
              const dm = rankDeltaMeta(p.change)
              const edge = edgeRanks.has(p.rank)
              return (
                <li key={p.id}>
                  <button
                    type="button"
                    onClick={() => onOpenPlayer(p.id)}
                    className={cx(
                      'row-hover flex w-full items-center gap-2 rounded-lg px-1.5 py-[7px] text-left sm:gap-2.5 sm:px-2',
                      edge && 'bg-gold/[0.045]',
                    )}
                    title={`${playerName(p)} · 单赛季第 ${p.rank} 名 · ${fmtMoney(p.total)}（点击查看逐站积分明细）`}
                  >
                    <span className="num w-7 shrink-0 text-right text-[13px] font-extrabold text-ink sm:w-9 sm:text-[14px]">{p.rank}</span>
                    <span className="flex w-[112px] shrink-0 items-center gap-1.5 sm:w-[176px]">
                      <Flag code={p.flag} />
                      <span className="min-w-0">
                        <span className="block truncate text-[12.5px] font-bold text-ink sm:text-[13px]">{playerName(p)}</span>
                        <span className="hidden truncate text-[10.5px] text-muted sm:block">{p.hasZh ? p.nameEn : p.countryZh}</span>
                      </span>
                    </span>
                    <span className="relative h-2.5 min-w-0 flex-1 overflow-hidden rounded-full bg-panel2">
                      <span
                        className={cx('absolute inset-y-0 left-0 rounded-full transition-all', ZONE_STYLE[zone], p.rank > 32 && 'opacity-70')}
                        style={{ width: `${width}%` }}
                      />
                    </span>
                    <span className="num w-[76px] shrink-0 text-right text-[12.5px] font-extrabold text-ink sm:w-24 sm:text-[13.5px]">{fmtMoney(p.total)}</span>
                    <span className="hidden w-12 shrink-0 text-right text-[10.5px] text-muted sm:block">
                      {p.rank <= 32 ? (p.rank <= 12 ? '前12' : p.rank <= 16 ? '前16' : '前32') : '线外'}
                    </span>
                    <span className="hidden w-10 shrink-0 text-right sm:block">
                      <span className={cx('num text-[10.5px] font-bold', dm.cls)}>{p.stillIn ? '本站中' : dm.text}</span>
                    </span>
                    {edge && <span className="hidden shrink-0 sm:inline"><Pill tone="gold">边缘</Pill></span>}
                  </button>
                </li>
              )
            })}
          </ol>
          <div className="border-t border-line px-4 py-2.5 text-[11px] leading-relaxed text-muted">
            <FlagIcon className="mr-1 hidden h-3 w-3" />
            条长以榜首单赛季积分为基准；「边缘」标记对应三条资格线的线内末位与线外首位（#12/#13、#16/#17、#32/#33）。
          </div>
        </div>
      )}
    </div>
  )
}
