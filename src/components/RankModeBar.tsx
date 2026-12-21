import { HelpCircle, RotateCcw } from 'lucide-react'
import type { CurrentEvent, MetaDoc, RankMode, RankingsDoc } from '../types'
import { cx } from '../lib/format'

const MODE_HELP =
  '两者区别：同一份官网数据、两种时点。\n' +
  '· 当前正式 = snooker.org 官方世界排名（template=31），下一站尚未结算：不提前扣两年前同站分、也不加本站保底。\n' +
  '· 下站临时 = 官网临时世界排名（template=35），已按“下一站结算后”口径预扣两年前同站分并计入本站资格赛保底/已得，所以德国赛开打前一个月就已扣分/加分。\n' +
  '两者恒等：当前正式 − 下一站待扣 + 下一站已计 = 下站临时（容差 £0）；矩阵终点都是 template=42 赛季末底盘。'

export function RankModeBar({
  mode,
  autoMode,
  pref,
  currentEvent,
  rankings,
  meta,
  onSelect,
  onFollow,
}: {
  mode: RankMode
  autoMode: RankMode
  pref: RankMode | null
  currentEvent: CurrentEvent | null
  rankings: RankingsDoc
  meta: MetaDoc
  onSelect: (m: RankMode) => void
  onFollow: () => void
}) {
  const rec = meta.reconciliation
  const ceName = currentEvent?.nameZh || '下一站'
  const autoLabel = autoMode === 'temporary' ? '下站临时' : '当前正式'
  const officialNote = rankings.officialNote || '官方世界排名'
  const desc =
    mode === 'official'
      ? `当前正式（template=31 · ${officialNote}）：${ceName} 尚未开打，未扣两年前同站分、未加本站保底；矩阵首列即「下一待扣」。`
      : `下站临时（template=35）：已按 ${ceName} 预结算（扣两年前同站分 + 计入本站已得/保底）；£0 对账 ${rec.groups.all.ok}/${rec.groups.all.checked}。`

  return (
    <div className="card flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2 sm:px-4" data-testid="rank-mode-bar">
      <div className="segmented mode-seg" role="tablist" aria-label="排名口径切换">
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'official'}
          data-active={mode === 'official'}
          data-testid="mode-official"
          onClick={() => onSelect('official')}
        >
          当前正式
          <span className="text-[10px] font-semibold opacity-70">T31</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'temporary'}
          data-active={mode === 'temporary'}
          data-testid="mode-temporary"
          onClick={() => onSelect('temporary')}
        >
          下站临时
          <span className="text-[10px] font-semibold opacity-70">T35</span>
        </button>
      </div>
      <span
        className="inline-flex h-5 w-5 shrink-0 cursor-help items-center justify-center rounded-full border border-line bg-panel2 text-muted"
        title={MODE_HELP}
        aria-label={MODE_HELP}
        data-testid="mode-help"
      >
        <HelpCircle className="h-3.5 w-3.5" />
      </span>
      <p className="min-w-0 flex-1 basis-[260px] text-[11.5px] leading-snug text-ink2" data-testid="mode-desc">
        {desc}
      </p>
      {pref && (
        <button
          type="button"
          onClick={onFollow}
          data-testid="mode-follow"
          className={cx(
            'inline-flex shrink-0 items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-bold transition',
            pref !== autoMode
              ? 'border-brand/60 bg-brand/10 text-brandtext hover:bg-brand/15'
              : 'border-line bg-panel2 text-muted hover:text-ink',
          )}
          title={`清除手动选择，跟随当前窗口自动切换（${currentEvent?.inProgress ? '排名赛进行中 → 下站临时' : '无排名赛进行中 → 当前正式'}）`}
        >
          <RotateCcw className="h-3 w-3" />
          跟随当前窗口（自动：{autoLabel}）
        </button>
      )}
    </div>
  )
}
