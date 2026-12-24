import { useMemo } from 'react'
import { Star } from 'lucide-react'
import type { FilterKey, OneYearDoc, OneYearPlayer, Player, RankingsDoc, RankMode } from '../types'
import { cx, fmtCompact, fmtMoney, fmtSignedMoney, playerName } from '../lib/format'
import { modeDefendingTotal } from '../lib/simulate'
import { NextStopStrip } from './CurrentEventBanner'
import { OneYearView } from './OneYearView'
import { EmptyState, Flag, SourceCredit, TelemetryBar } from './ui'

type Sub = 'world' | 'oneyear'

function displayRank(p: Player, mode: RankMode): number {
  return mode === 'official' ? (p.officialRank ?? p.provisionalRank) : p.provisionalRank
}
function displayTotal(p: Player, mode: RankMode): number {
  return mode === 'official' ? (p.officialTotal ?? p.liveTotal) : p.liveTotal
}
function displayChange(p: Player, mode: RankMode): number {
  return mode === 'official' ? (p.officialChange ?? 0) : p.liveChange
}
function displayRankChange(p: Player, mode: RankMode): number {
  return mode === 'official' ? (p.officialRankChange ?? 0) : p.rankChange
}

function deltaCls(n: number): string {
  return n > 0 ? 'text-accent' : n < 0 ? 'text-danger' : 'text-muted'
}

function WorldList({
  rankings,
  players,
  mode,
  filter,
  query,
  watchlist,
  onOpenPlayer,
  onResetFilters,
}: {
  rankings: RankingsDoc
  players: Player[]
  mode: RankMode
  filter: FilterKey
  query: string
  watchlist: number[]
  onOpenPlayer: (id: number) => void
  onResetFilters: () => void
}) {
  const sorted = useMemo(
    () => [...players].sort((a, b) => displayRank(a, mode) - displayRank(b, mode)),
    [players, mode],
  )
  const ce = rankings.currentEvent
  const stillInLabel = ce?.roundZh === '决赛' ? '决赛中' : '本站中'
  const off = mode === 'official'

  if (sorted.length === 0) {
    const watchEmpty = filter === 'watch' && watchlist.length === 0 && !query
    const searchEmpty = !!query.trim()
    return (
      <div className="rank-list">
        <EmptyState
          title={watchEmpty ? '还没有关注的球员' : searchEmpty ? `没有找到「${query.trim()}」` : '当前筛选下没有匹配的球员'}
          hint={
            watchEmpty
              ? '点击任意球员行打开详情抽屉，点「关注」即可在这里集中查看（保存在本机浏览器）。'
              : searchEmpty
                ? '试试中文名、英文名、拼音或首字母；搜索会覆盖全部 128 名球员。'
                : '试试切换筛选条件或清空搜索关键词。'
          }
          action={
            watchEmpty ? undefined : (
              <button
                type="button"
                onClick={onResetFilters}
                className="mt-2 rounded-none border border-line px-4 py-1.5 text-[12.5px] font-semibold text-ink2 transition hover:border-line2 hover:text-ink"
              >
                重置筛选与搜索
              </button>
            )
          }
        />
      </div>
    )
  }

  return (
    <div className="rank-list" data-testid="rankings-list" data-mode={mode}>
      {sorted.map((p) => {
        const watched = watchlist.includes(p.id)
        const rankVal = displayRank(p, mode)
        const rankChg = displayRankChange(p, mode)
        const totalVal = displayTotal(p, mode)
        const chgVal = displayChange(p, mode)
        const defTotal = modeDefendingTotal(p, mode)
        const transition = off && (p.activeDefending > 0 || p.activeLocked > 0)
        const title = [
          `${playerName(p)} · ${off ? '正式' : '预览'}第 ${rankVal} 位`,
          `积分 ${fmtMoney(totalVal)}（${fmtSignedMoney(chgVal)}）`,
          transition ? `开打后→ ${fmtMoney(p.liveTotal)}` : '',
          `未来待扣 ${fmtMoney(defTotal)}`,
          `赛季末底盘 ${fmtMoney(p.floorTotal)}（模拟 #${p.floorRank}）`,
        ].filter(Boolean).join(' · ')

        return (
          <button
            key={p.id}
            type="button"
            className="rank-row"
            data-testid={`rank-row-${p.id}`}
            data-player-id={p.id}
            onClick={() => onOpenPlayer(p.id)}
            title={title}
            aria-label={`查看 ${playerName(p)} 详情`}
          >
            <span className={cx('rank-pos', rankVal <= 3 && 'is-top')}>
              <span className="rank-num">{rankVal}</span>
              <span className={cx('rank-delta', deltaCls(rankChg))}>
                {rankChg > 0 ? `▲${rankChg}` : rankChg < 0 ? `▼${-rankChg}` : '–'}
              </span>
            </span>

            <span className="rank-player">
              <Flag code={p.flag} />
              <span className="rank-name">
                <span className="rank-name-zh">
                  <span>{playerName(p)}</span>
                  {watched && <Star className="h-3 w-3 shrink-0 fill-gold text-gold" aria-label="已关注" />}
                  {ce?.inProgress && p.currentEvent.stillIn && (
                    <span className="pill border border-accent/35 bg-accent/10 text-accent">
                      <i className="live-dot is-live !h-1.5 !w-1.5" aria-hidden="true" />
                      {stillInLabel}
                    </span>
                  )}
                  {p.pointsReset && (
                    <span className="pill hidden border border-line bg-panel2 text-muted sm:inline-flex">重置</span>
                  )}
                </span>
                <span className="rank-name-en">
                  {p.nameEn}
                  {!p.hasZh ? ` · ${p.countryZh}` : ''}
                </span>
              </span>
            </span>

            <span className="rank-right">
              <span className="rank-total block">{fmtMoney(totalVal)}</span>
              <span className="rank-sub block">
                <span className={deltaCls(chgVal)}>{fmtSignedMoney(chgVal)}</span>
                {defTotal > 0 && <span> · 待扣 {fmtCompact(defTotal)}</span>}
                {defTotal <= 0 && transition && <span> · 开打后 {fmtMoney(p.liveTotal)}</span>}
                <span className="rank-floor-extra"> · 底盘 {fmtMoney(p.floorTotal)}</span>
              </span>
              <TelemetryBar floor={p.floorTotal} defending={defTotal} compact className="ml-auto mt-1 w-[92px] sm:w-[132px]" />
            </span>
          </button>
        )
      })}
    </div>
  )
}

export function RankingsView({
  rankings,
  players,
  oneYear,
  oneYearPlayers,
  filter,
  onFilter,
  query,
  onClearQuery,
  watchlist,
  mode,
  modePref,
  onSelectMode,
  onFollowAuto,
  sub,
  onSub,
  onOpenPlayer,
  onResetFilters,
  onOpenWhatIf,
}: {
  rankings: RankingsDoc
  players: Player[]
  oneYear: OneYearDoc
  oneYearPlayers: OneYearPlayer[]
  filter: FilterKey
  onFilter: (f: FilterKey) => void
  query: string
  onClearQuery: () => void
  watchlist: number[]
  mode: RankMode
  modePref: RankMode | null
  onSelectMode: (m: RankMode) => void
  onFollowAuto: () => void
  sub: Sub
  onSub: (s: Sub) => void
  onOpenPlayer: (id: number) => void
  onResetFilters: () => void
  onOpenWhatIf: () => void
}) {
  const off = mode === 'official'
  const q = query.trim()

  return (
    <div className="space-y-2.5" data-testid="rankings-view">
      {/* 控制条：世界 / 单赛季 · 正式 / 预览 · 筛选 */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="segmented" role="tablist" aria-label="榜单类型">
          <button type="button" role="tab" aria-selected={sub === 'world'} data-active={sub === 'world'} data-testid="sub-world" onClick={() => onSub('world')}>
            世界
          </button>
          <button type="button" role="tab" aria-selected={sub === 'oneyear'} data-active={sub === 'oneyear'} data-testid="sub-oneyear" onClick={() => onSub('oneyear')}>
            单赛季
          </button>
        </div>

        {sub === 'world' && (
          <>
            <div className="segmented" role="group" aria-label="排名口径" data-testid="mode-capsule">
              <button
                type="button"
                data-active={mode === 'official'}
                data-testid="mode-official"
                onClick={() => onSelectMode('official')}
                title="正式：官方最新世界排名（下一站尚未开打不提前扣/加）"
              >
                正式
              </button>
              <button
                type="button"
                data-active={mode === 'temporary'}
                data-testid="mode-preview"
                onClick={() => onSelectMode('temporary')}
                title="预览：已按下一站打完后的口径预估（提前扣两年前同站分并计入本站保底）"
              >
                预览
              </button>
            </div>
            {modePref && (
              <button
                type="button"
                onClick={onFollowAuto}
                data-testid="mode-follow"
                className="px-1.5 py-1 text-[11.5px] font-semibold text-muted transition hover:text-brandtext"
                title="清除手动选择，跟随当前窗口自动切换"
              >
                跟随自动
              </button>
            )}
            <span className="hidden text-[11px] text-muted xl:inline">
              {off ? '官网最新榜：下一站尚未开打' : '已按下一站完赛口径预估'}
            </span>
          </>
        )}

        <div className="flex flex-wrap items-center gap-1.5 sm:ml-auto">
          <div className="segmented" role="tablist" aria-label="选手筛选">
            <button type="button" role="tab" aria-selected={filter === 'top16'} data-active={filter === 'top16'} data-testid="filter-top16" onClick={() => onFilter('top16')}>
              Top 16
            </button>
            <button type="button" role="tab" aria-selected={filter === 'china'} data-active={filter === 'china'} data-testid="filter-china" onClick={() => onFilter('china')}>
              中国
            </button>
            <button type="button" role="tab" aria-selected={filter === 'all'} data-active={filter === 'all'} data-testid="filter-all" onClick={() => onFilter('all')}>
              全部
            </button>
          </div>
          <button
            type="button"
            className="chip hit-expand"
            data-active={filter === 'watch'}
            data-testid="filter-watch"
            onClick={() => onFilter('watch')}
            title="我的关注"
            aria-label="我的关注"
          >
            <Star className={cx('h-3 w-3', filter === 'watch' && 'fill-current')} />
            {watchlist.length > 0 && <span className="num text-[10px]">{watchlist.length}</span>}
          </button>
        </div>
      </div>

      {q && (
        <div className="flex items-center gap-2 px-1 text-[11.5px] text-muted">
          <span>
            搜索「<span className="font-semibold text-ink">{q}</span>」：{sub === 'world' ? players.length : oneYearPlayers.length} 人
          </span>
          <button type="button" onClick={onClearQuery} className="border border-line px-2 py-0.5 text-[10.5px] font-semibold text-ink2 hover:border-line2 hover:text-ink">
            清除
          </button>
        </div>
      )}

      {sub === 'world' && <NextStopStrip currentEvent={rankings.currentEvent} onSimulate={onOpenWhatIf} />}

      {sub === 'world' ? (
        <WorldList
          rankings={rankings}
          players={players}
          mode={mode}
          filter={filter}
          query={query}
          watchlist={watchlist}
          onOpenPlayer={onOpenPlayer}
          onResetFilters={onResetFilters}
        />
      ) : (
        <OneYearView
          oneYear={oneYear}
          players={oneYearPlayers}
          onOpenPlayer={onOpenPlayer}
          onResetFilters={onResetFilters}
        />
      )}

      <p className="px-1 pt-1 text-[10.5px] text-muted">
        <SourceCredit prefix="积分与榜单为 snooker.org 数据整理，排名以 WST 官方公布为准 ·" />
      </p>
    </div>
  )
}
