import { useEffect } from 'react'
import { CheckCircle2, RefreshCw, ShieldAlert, X } from 'lucide-react'
import type { MetaDoc, RankingsDoc } from '../types'
import { cx, fmtBeijing, fmtMonthDayZh, fmtUtc, playerName } from '../lib/format'

const CHECK_LABELS: Record<string, string> = {
  player_sets_match: '预览榜 / 赛季末榜球员集合一致',
  official_player_sets_match: '预览榜 / 正式榜球员集合一致',
  remaining_events_mapped_to_prev_season: '剩余排名赛均已映射到两年前同站',
  t35_sorted_by_total: '预览榜按积分降序',
  t42_sorted_by_total: '赛季末榜按积分降序',
  official_total_identity: '预览总分 − 积分变动 = 正式总分',
  official_rank_identity: '官方排名与名次变动自洽',
  official_window_identity: '正式 / 预览双口径恒等（£0）',
  live_cutoff_identity: '本站结算口径：积分变动 = 本站所得 − 两年前同站已扣',
}

export function DataStatusModal({
  meta,
  rankings,
  onClose,
  onRefresh,
  refreshing,
}: {
  meta: MetaDoc
  rankings: RankingsDoc
  onClose: () => void
  onRefresh: () => void
  refreshing: boolean
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = prev
    }
  }, [onClose])

  const rec = meta.reconciliation
  const snap = rankings.snapshot
  const updated = snap.officialListUpdatedAfter
  const byId = new Map(rankings.players.map((p) => [p.id, p]))
  const resets = rec.pointsResetPlayers.map((id) => byId.get(id)).filter(Boolean)
  const officialCheck = rec.checks.find((c) => c.name === 'official_window_identity')
  const resetCount = rec.pointsResetPlayers.length
  const overrideCount = rec.overridesApplied.length

  return (
    <div
      className="fixed inset-0 z-[70] flex items-end justify-center sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="数据状态"
      data-testid="status-modal"
    >
      <div className="anim-fade absolute inset-0 bg-black/45 backdrop-blur-[2px]" onClick={onClose} />
      <div className="anim-sheet relative flex max-h-[90vh] w-full max-w-[620px] flex-col overflow-hidden rounded-t-2xl border border-line bg-bgsoft sm:max-h-[88vh] sm:rounded-2xl">
        <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-3">
          <div className="flex items-center gap-2">
            {rec.ok ? (
              <span className="status-pill !cursor-default" data-state="ok"><span className="dot" />已校</span>
            ) : (
              <span className="status-pill !cursor-default" data-state="warn"><span className="dot" />待核</span>
            )}
            <h2 className="text-[15px] font-bold text-ink">数据状态</h2>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onRefresh}
              disabled={refreshing}
              data-testid="refresh-data"
              className="inline-flex h-8 items-center gap-1.5 rounded-full border border-line px-3 text-[12px] font-semibold text-ink2 transition hover:border-line2 hover:text-ink disabled:opacity-55"
            >
              <RefreshCw className={cx('h-3.5 w-3.5', refreshing && 'animate-spin')} />
              {refreshing ? '刷新中…' : '刷新数据'}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="inline-flex h-8 w-8 items-center justify-center rounded-full text-muted transition hover:bg-panel2 hover:text-ink"
              aria-label="关闭"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="scroll-thin flex-1 space-y-4 overflow-y-auto px-4 py-4 text-[12.5px]">
          {/* 更新时间 */}
          <section className="grid grid-cols-2 gap-2">
            <div className="rounded-xl border border-line bg-panel px-3 py-2.5">
              <div className="text-[10.5px] font-semibold tracking-wide text-muted">数据快照</div>
              <div className="num mt-0.5 text-[13px] font-bold text-ink">{fmtBeijing(snap.generatedAtBeijing)}</div>
              <div className="num text-[10.5px] text-muted">北京时间 · {fmtUtc(snap.generatedAtUtc)}</div>
            </div>
            <div className="rounded-xl border border-line bg-panel px-3 py-2.5">
              <div className="text-[10.5px] font-semibold tracking-wide text-muted">官方榜最近更新</div>
              <div className="mt-0.5 text-[13px] font-bold text-ink">
                {updated ? `${updated.nameZh || updated.nameEn}结束后` : '—'}
              </div>
              <div className="num text-[10.5px] text-muted">
                {rankings.officialUpdatedAt ? fmtBeijing(rankings.officialUpdatedAt) : snap.prevSnapshot?.generatedAtBeijing ? `上期快照 ${fmtMonthDayZh(snap.prevSnapshot.generatedAtBeijing)}` : '—'}
              </div>
            </div>
          </section>

          {/* 白话口径 */}
          <section className="rounded-xl border border-line bg-panel px-3.5 py-3 leading-relaxed text-ink2">
            <h3 className="mb-1.5 text-[12.5px] font-bold text-ink">两种口径，一句话看懂</h3>
            <p><span className="font-semibold text-ink">正式</span>＝官网最新世界排名：下一站开打前，不提前扣两年前同站分，也不加本站保底。</p>
            <p className="mt-1"><span className="font-semibold text-ink">预览</span>＝把下一站按「打完之后」先算好：提前扣掉两年前同站分，并计入本站资格赛保底 / 已得，所以德国大师赛开打前一个月就能看到变化。</p>
            <p className="mt-1.5 text-[11.5px] text-muted">
              两者差额固定：正式 − 下一站待扣 + 下一站已计 ＝ 预览；预览 − 后续待扣 + 后续保底 ＝ 赛季末底盘（容差 £0）。日常看榜不需要记这些，点开数据状态时才需要。
            </p>
          </section>

          {/* 对账详情 */}
          <section>
            <div className="mb-1.5 flex items-center gap-2">
              {rec.ok ? <CheckCircle2 className="h-4 w-4 text-accent" /> : <ShieldAlert className="h-4 w-4 text-warn" />}
              <h3 className="text-[12.5px] font-bold text-ink">
                £0 对账{rec.ok ? '通过' : '存在差异'}
              </h3>
              {officialCheck && (
                <span className={cx('pill border', officialCheck.ok ? 'border-accent/35 bg-accent/10 text-accent' : 'border-danger/40 bg-danger/10 text-danger')}>
                  双口径恒等 {officialCheck.ok ? '✓' : '✗'}
                </span>
              )}
            </div>
            <div className="grid grid-cols-3 gap-2" data-testid="status-groups">
              {(['top20', 'top64', 'all'] as const).map((k) => {
                const g = rec.groups[k]
                const bad = g.mismatchCount > 0
                return (
                  <div key={k} className={cx('rounded-xl border px-2.5 py-2', bad ? 'border-danger/40 bg-danger/[0.05]' : 'border-line bg-panel')}>
                    <div className="text-[10.5px] font-semibold text-muted">{k === 'top20' ? 'Top 20' : k === 'top64' ? 'Top 64' : '全部球员'}</div>
                    <div className={cx('num mt-0.5 text-[14px] font-bold', bad ? 'text-danger' : 'text-ink')}>
                      {g.ok}/{g.checked}
                    </div>
                    <div className="num text-[10px] text-muted">最大偏差 £{g.maxAbsDiff.toLocaleString('en-US')}</div>
                  </div>
                )
              })}
            </div>
            <div className="mt-2 rounded-xl border border-line bg-panel px-3 py-2 text-[11.5px] leading-relaxed text-ink2">
              对账公式：实时 − 后续待扣 + 已锁定保底 ＝ 赛季末底盘，逐人校验、容差 £0。
              <span className="text-muted"> 含积分重置 {resetCount} 人、特例覆盖 {overrideCount} 条；完整自检项见下方。</span>
            </div>

            {rec.mismatches.length > 0 && (
              <ul className="mt-2 space-y-1.5">
                {rec.mismatches.map((m) => (
                  <li key={m.playerId} className="rounded-lg border border-danger/40 bg-danger/[0.05] px-3 py-2">
                    <div className="font-bold text-ink">#{m.provisionalRank} {m.nameZh || m.name}</div>
                    <div className="num mt-0.5 text-[11px] text-ink2">
                      差异 {m.diff > 0 ? '+' : ''}£{m.diff.toLocaleString('en-US')} · 涉及站点：{m.defendingSites.length ? m.defendingSites.map((s) => s.eventSlug).join('、') : '无'}
                    </div>
                  </li>
                ))}
              </ul>
            )}

            <details className="mt-2 rounded-xl border border-line bg-panel px-3 py-2">
              <summary className="flex cursor-pointer list-none items-center justify-between text-[11.5px] font-semibold text-ink2">
                <span>全部自检项（{rec.checks.length}）</span>
                <span className="text-muted">展开</span>
              </summary>
              <ul className="mt-1.5 space-y-1">
                {rec.checks.map((c) => (
                  <li key={c.name} className="flex items-start gap-2 text-[11px]">
                    <span className={cx('mt-px font-bold', c.ok ? 'text-accent' : 'text-danger')}>{c.ok ? '✓' : '✗'}</span>
                    <span className="min-w-0 text-ink2">
                      {CHECK_LABELS[c.name] || c.name}
                      {!c.ok && c.detail && <span className="block break-all text-danger">{c.detail}</span>}
                    </span>
                  </li>
                ))}
              </ul>
              {resets.length > 0 && (
                <p className="mt-2 text-[10.5px] leading-relaxed text-muted">
                  积分重置（{resets.length} 人，旧积分不再计入滚动总分，待扣按 £0 处理）：{resets.slice(0, 14).map((p) => playerName(p!)).join('、')}{resets.length > 14 ? '…' : ''}
                </p>
              )}
              {rec.overridesApplied.length > 0 && (
                <p className="mt-1 text-[10.5px] leading-relaxed text-muted">
                  特例覆盖：{rec.overridesApplied.map((o) => `${o.name || o.playerId} ${o.eventSlug} +£${o.points.toLocaleString('en-US')}`).join('；')}
                </p>
              )}
            </details>
          </section>

          {/* 工程细节（渐进披露） */}
          <details className="rounded-xl border border-line bg-panel px-3 py-2">
            <summary className="flex cursor-pointer list-none items-center justify-between text-[11.5px] font-semibold text-ink2">
              <span>数据来源与抓取记录（{meta.dataSource.docs.length} 个页面）</span>
              <span className="text-muted">展开</span>
            </summary>
            <div className="mt-2 space-y-2 text-[11px] text-muted">
              <p className="leading-relaxed">
                数据来源：{meta.dataSource.name}（{meta.dataSource.buildMode === 'live' ? '实时抓取' : '离线夹具'}，低频 ≥{meta.dataSource.lowFrequency?.minIntervalSeconds ?? 2}s，非商业个人项目）。
                实时榜 template=35；赛季末底盘 template=42；单赛季榜 template=43；官方榜 template=31。完整榜单仅供展示，排名以 WST 官方公布为准。
              </p>
              <div className="scroll-thin overflow-x-auto rounded-lg border border-line">
                <table className="tbl w-full min-w-[500px] text-[10.5px]">
                  <thead>
                    <tr>
                      <th className="text-left">数据</th>
                      <th className="text-left">生成时间</th>
                      <th className="text-right">大小</th>
                      <th className="text-left">SHA-256</th>
                    </tr>
                  </thead>
                  <tbody>
                    {meta.dataSource.docs.map((d) => (
                      <tr key={d.key}>
                        <td className="font-semibold text-ink2" title={d.url}>{d.key}</td>
                        <td className="num text-muted">{fmtUtc(d.generatedAtUtc)}</td>
                        <td className="num text-right text-muted">{(d.bytes / 1024).toFixed(0)} KB</td>
                        <td className="num text-muted" title={d.sha256}>{d.sha256.slice(0, 10)}…</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </details>

          <p className="text-center text-[10.5px] text-muted">
            Data source: snooker.org · 刷新会绕过缓存重新读取 data/*.json
          </p>
        </div>
      </div>
    </div>
  )
}
