import { useEffect } from 'react'
import { CheckCircle2, ShieldAlert, X } from 'lucide-react'
import type { MetaDoc, RankingsDoc } from '../types'
import { cx, fmtMoney, fmtUtc, playerName } from '../lib/format'
import { Pill } from './ui'

const CHECK_LABELS: Record<string, string> = {
  player_sets_match: '临时榜 / 赛季末榜球员集合一致',
  official_player_sets_match: '临时榜 / 官方榜球员集合一致',
  remaining_events_mapped_to_prev_season: '剩余排名赛均已映射到两年前同站',
  t35_sorted_by_total: '临时榜按积分降序',
  t42_sorted_by_total: '赛季末榜按积分降序',
  official_total_identity: '临时总分 − 积分变动 = 官方总分',
  official_rank_identity: '官方排名与名次变动自洽',
  live_cutoff_identity: '本站结算口径：积分变动 = 本站所得 − 两年前同站已扣',
}

export function ReconcileModal({
  meta,
  rankings,
  onClose,
}: {
  meta: MetaDoc
  rankings: RankingsDoc
  onClose: () => void
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  const rec = meta.reconciliation
  const byId = new Map(rankings.players.map((p) => [p.id, p]))
  const resets = rec.pointsResetPlayers.map((id) => byId.get(id)).filter(Boolean)

  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center p-2 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label="对账校验明细">
      <div className="anim-fade absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />
      <div className="anim-fade relative flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-line bg-bgsoft shadow-2xl">
        <div className="flex items-center justify-between gap-2 border-b border-line bg-panel/80 px-4 py-3">
          <div className="flex items-center gap-2">
            {rec.ok ? <CheckCircle2 className="h-5 w-5 text-accent" /> : <ShieldAlert className="anim-pulse h-5 w-5 text-danger" />}
            <h2 className="text-[16px] font-extrabold text-ink">自动对账校验明细</h2>
            {rec.ok ? <Pill tone="green">✓ 通过 · £0 误差</Pill> : <Pill tone="red">⚠ 存在差异 {rec.mismatchCount} 人</Pill>}
          </div>
          <button type="button" onClick={onClose} className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-line text-ink2 hover:text-ink" aria-label="关闭">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="scroll-thin flex-1 space-y-4 overflow-y-auto px-4 py-4 text-[12.5px]">
          <div className="rounded-xl border border-line bg-panel px-3.5 py-3">
            <div className="text-[11px] font-semibold tracking-wide text-muted">对账公式（硬性校验，容差 £0）</div>
            <div className="num mt-1 font-bold text-ink">当前实时积分 − 剩余各站待扣合计 + 已锁定但未计入实时表的保底分 ＝ template=42 赛季末基准值</div>
            <div className="mt-1 text-[11.5px] text-muted">
              实时积分取 snooker.org template=35（已按本站结算口径）；赛季末基准取 template=42；待扣分取两年前（season−2）赛季末榜同站积分列。
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2">
            {(['top20', 'top64', 'all'] as const).map((k) => {
              const g = rec.groups[k]
              const bad = g.mismatchCount > 0
              return (
                <div key={k} className={cx('rounded-xl border px-3 py-2.5', bad ? 'border-danger/45 bg-danger/[0.05]' : 'border-accent/30 bg-accent/[0.04]')}>
                  <div className="text-[11px] font-semibold text-muted">{k === 'top20' ? 'Top 20' : k === 'top64' ? 'Top 64' : '全部球员'}</div>
                  <div className={cx('num mt-0.5 text-[15px] font-extrabold', bad ? 'text-danger' : 'text-accent')}>
                    {g.ok}/{g.checked} {bad ? `差异 ${g.mismatchCount}` : '通过'}
                  </div>
                  <div className="num text-[10.5px] text-muted">最大偏差 £{g.maxAbsDiff.toLocaleString('en-US')}</div>
                </div>
              )
            })}
          </div>

          {rec.mismatches.length > 0 && (
            <section>
              <h3 className="mb-1.5 text-[13px] font-extrabold text-danger">差异选手（{rec.mismatches.length}）</h3>
              <ul className="space-y-2">
                {rec.mismatches.map((m) => (
                  <li key={m.playerId} className="rounded-xl border border-danger/45 bg-danger/[0.05] px-3 py-2.5">
                    <div className="font-bold text-ink">
                      #{m.provisionalRank} {m.nameZh || m.name} <span className="text-[11px] font-normal text-muted">({m.name})</span>
                    </div>
                    <div className="num mt-1 text-[11.5px] text-ink2">
                      实时 {fmtMoney(m.liveTotal)} − 待扣 {fmtMoney(m.defendingTotal)} + 锁定 {fmtMoney(m.lockedGuaranteed)} = {fmtMoney(m.expectedFloor)} ≠ 底盘 {fmtMoney(m.floorTotal)}（差异 {m.diff > 0 ? '+' : ''}£{m.diff.toLocaleString('en-US')}）
                    </div>
                    <div className="mt-1 text-[11px] text-muted">
                      涉及站点：{m.defendingSites.length ? m.defendingSites.map((s) => `${s.eventSlug} £${s.points.toLocaleString('en-US')}（${s.kind}）`).join('、') : '无待扣分'}
                      {m.lockedSites?.length ? ` · 锁定：${m.lockedSites.map((s) => `${s.eventSlug} £${s.points.toLocaleString('en-US')}`).join('、')}` : ''}
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section>
            <h3 className="mb-1.5 text-[13px] font-extrabold text-ink">口径自检项</h3>
            <ul className="space-y-1">
              {rec.checks.map((c) => (
                <li key={c.name} className="flex items-start gap-2 rounded-lg border border-line bg-panel/60 px-3 py-1.5">
                  <span className={cx('mt-0.5 text-[12px] font-bold', c.ok ? 'text-accent' : 'text-danger')}>{c.ok ? '✓' : '✗'}</span>
                  <div className="min-w-0">
                    <div className="font-semibold text-ink">{CHECK_LABELS[c.name] || c.name}</div>
                    {!c.ok && c.detail && <div className="break-all text-[11px] text-danger">{c.detail}</div>}
                  </div>
                </li>
              ))}
            </ul>
          </section>

          <section className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-line bg-panel/60 px-3 py-2.5">
              <h3 className="text-[12.5px] font-extrabold text-ink">积分重置球员（{resets.length} 人）</h3>
              <p className="mt-1 text-[11px] leading-relaxed text-muted">
                两年前榜上有积分，但本赛季以新职业资格起步（积分重置）：旧积分已不在滚动总分中，待扣按 £0 处理，对账仍 £0 闭合。
              </p>
              <div className="mt-2 flex flex-wrap gap-1">
                {resets.map((p) => (
                  <span key={p!.id} className="pill border border-line bg-panel2 text-ink2">{playerName(p!)}</span>
                ))}
              </div>
            </div>
            <div className="rounded-xl border border-gold/30 bg-gold/[0.04] px-3 py-2.5">
              <h3 className="text-[12.5px] font-extrabold text-ink">特例覆盖（{rec.overridesApplied.length} 条）</h3>
              {rec.overridesApplied.length === 0 && <p className="mt-1 text-[11px] text-muted">未使用特例覆盖。</p>}
              <ul className="mt-1.5 space-y-1.5">
                {rec.overridesApplied.map((o, i) => (
                  <li key={i} className="text-[11.5px] leading-relaxed">
                    <span className="font-bold text-ink">{o.name || o.playerId}</span>
                    <span className="num text-gold"> · {o.eventSlug} +£{o.points.toLocaleString('en-US')}</span>
                    {o.note && <div className="text-[11px] text-muted">{o.note}</div>}
                  </li>
                ))}
              </ul>
            </div>
          </section>

          <section>
            <h3 className="mb-1.5 text-[13px] font-extrabold text-ink">本次构建的抓取记录（{meta.dataSource.docs.length} 个页面）</h3>
            <div className="scroll-thin overflow-x-auto rounded-xl border border-line bg-panel/60">
              <table className="tbl w-full min-w-[560px] text-[11px]">
                <thead>
                  <tr>
                    <th className="text-left">数据</th>
                    <th className="text-left">snooker.org 生成时间</th>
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
                      <td className="num text-muted" title={d.sha256}>{d.sha256.slice(0, 12)}…</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-1.5 text-[11px] leading-relaxed text-muted">
              构建模式：{meta.dataSource.buildMode === 'live' ? '实时抓取' : '离线夹具'} · 数据源：{meta.dataSource.name} ·
              官方 API 适配器：{meta.apiAdapter ? (meta.apiAdapter.configured ? `已配置（${meta.apiAdapter.status}）` : `未配置（需通过环境变量 ${meta.apiAdapter.headerEnv} 提供 X-Requested-By）`) : '未启用'}。
            </p>
          </section>
        </div>
      </div>
    </div>
  )
}
