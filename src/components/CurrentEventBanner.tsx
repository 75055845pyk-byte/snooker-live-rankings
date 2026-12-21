import { FlaskConical } from 'lucide-react'
import type { CurrentEvent } from '../types'

/** 极简「下一站 / 进行中」单行轻条：不抢首屏，右侧一键打开推演抽屉。 */
export function NextStopStrip({
  currentEvent,
  onSimulate,
}: {
  currentEvent: CurrentEvent | null
  onSimulate: () => void
}) {
  if (!currentEvent) return null
  const live = currentEvent.inProgress
  return (
    <section className="next-strip" aria-label="当前活跃站" data-testid="next-stop-strip">
      <span className={live ? 'live-dot is-live' : 'live-dot is-next'} aria-hidden="true" />
      <span className="shrink-0 text-[11px] font-semibold text-muted">{live ? '进行中' : '下一站'}</span>
      <span className="truncate text-[12.5px] font-bold text-ink">{currentEvent.nameZh}</span>
      <span className="num hidden shrink-0 text-[11.5px] text-muted sm:inline">{currentEvent.datesLabel}</span>
      {live && currentEvent.roundZh && (
        <span className="pill shrink-0 border border-danger/30 bg-danger/10 text-danger">{currentEvent.roundZh}</span>
      )}
      <span className="min-w-0 flex-1" />
      <button
        type="button"
        onClick={onSimulate}
        className="strip-action hit-expand"
        data-testid="next-strip-simulate"
        aria-label={`推演 ${currentEvent.nameZh}`}
      >
        <FlaskConical className="h-3 w-3" />
        推演
      </button>
    </section>
  )
}
