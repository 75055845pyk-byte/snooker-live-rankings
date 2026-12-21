import { ArrowRight, HelpCircle } from 'lucide-react'
import type { CurrentEvent, Player } from '../types'
import { fmtBeijingShort, fmtMoney, playerName } from '../lib/format'
import { TrianglePattern } from './Brand'

function winsNeeded(bestOf: number | null): number | null {
  if (!bestOf) return null
  return Math.ceil(bestOf / 2)
}

export function CurrentEventBanner({
  currentEvent,
  playersById,
  onSimulate,
}: {
  currentEvent: CurrentEvent | null
  playersById: Map<number, Player>
  onSimulate: () => void
}) {
  if (!currentEvent) return null
  const live = currentEvent.inProgress
  const pending = currentEvent.pendingMatches
  const stillIn = currentEvent.stillInPlayerIds.map((id) => playersById.get(id)).filter(Boolean) as Player[]
  const note = live
    ? stillIn.length > 0
      ? `仍在签表：${stillIn.map((p) => playerName(p)).join('、')}`
      : currentEvent.statusNote
    : (
      <>
        {currentEvent.statusNote}
        {stillIn.length > 0 ? ` · 本站签表 ${stillIn.length} 人` : ''}
        {currentEvent.deductedFrom ? <span className="text-muted">（已扣 {currentEvent.deductedFrom.labelZh}）</span> : null}
      </>
    )

  return (
    <section
      className="relative overflow-hidden rounded-xl border border-brand/40 px-3.5 py-2.5 sm:px-5 sm:py-4"
      style={{
        background:
          'linear-gradient(112deg, color-mix(in srgb, var(--c-brand) 26%, var(--c-panel)) 0%, var(--c-panel) 52%, color-mix(in srgb, var(--c-gold) 10%, var(--c-panel)) 100%)',
      }}
      aria-label="当前活跃站"
    >
      <TrianglePattern className="pointer-events-none absolute -right-10 top-0 h-full w-[380px] text-white opacity-[0.08]" />
      <div className="relative flex items-center gap-2 sm:gap-3 lg:justify-between">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className="relative flex h-2.5 w-2.5 shrink-0">
              {live && <span className="anim-pulse absolute inline-flex h-full w-full rounded-full bg-brandhot opacity-70" />}
              <span className={`relative inline-flex h-2.5 w-2.5 rounded-full ${live ? 'bg-brandhot' : 'bg-gold'}`} />
            </span>
            <span className="font-display text-[17px] font-extrabold uppercase leading-none tracking-wide text-ink sm:text-[19px]">
              {live ? '进行中' : '下一站'} · {currentEvent.nameZh}
            </span>
            <span className="hidden text-[12px] text-ink2 sm:inline">
              {currentEvent.datesLabel} · {currentEvent.venue} · {currentEvent.city}, {currentEvent.countryZh}
            </span>
            <span className="num text-[11px] text-ink2/90 sm:hidden">{currentEvent.datesLabel}</span>
          </div>

          {pending.length > 0 ? (
            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm sm:mt-2.5">
              {pending.map((m, i) => (
                <div key={i} className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="pill border border-brand/45 bg-brand/15 text-brandtext">
                    {m.roundZh}
                    {m.inProgress ? ' · 进行中' : ''}
                    {m.bestOf ? ` · ${m.bestOf} 局 ${winsNeeded(m.bestOf)} 胜` : ''}
                  </span>
                  <span className="font-display text-[17px] font-extrabold tracking-wide text-ink">
                    {playerName(m.player1)}
                    {m.inProgress && m.score1 != null && m.score2 != null ? (
                      <span className="num mx-2 inline-flex items-center gap-1 rounded-md bg-ink/10 px-1.5 py-0.5 text-[16px] text-ink">
                        {m.score1}<span className="text-[11px] text-muted">:</span>{m.score2}
                      </span>
                    ) : (
                      <span className="mx-1.5 font-sans text-[12px] font-medium text-muted">vs</span>
                    )}
                    {playerName(m.player2)}
                  </span>
                  {m.scheduledBeijing && (
                    <span className="num text-[12.5px] text-ink2">北京时间 {fmtBeijingShort(m.scheduledBeijing)}</span>
                  )}
                  <span
                    className="pill border border-gold/45 bg-gold/10 text-gold"
                    title={`冠军 ${fmtMoney(m.winnerPrize)} − 已计入保底 ${fmtMoney(m.currentPoints.player1)} = 夺冠差额 +${fmtMoney(m.winDelta.player1)}（不重复累加）`}
                  >
                    夺冠差额 +{fmtMoney(m.winDelta.player1)}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <>
              {/* desktop: full note */}
              <div className="mt-1.5 hidden text-[13px] leading-relaxed text-ink2 md:block">{note}</div>
              {/* mobile: fold the long note into a small tappable strip to save first-screen space */}
              <details className="mt-1 md:hidden" data-testid="banner-note-mobile">
                <summary className="inline-flex cursor-pointer list-none items-center gap-1 text-[11.5px] text-ink2">
                  <HelpCircle className="h-3.5 w-3.5 shrink-0 text-gold" />
                  口径说明 · {live ? `进行中${stillIn.length ? ` · 签表 ${stillIn.length} 人` : ''}` : `已按本站结算${stillIn.length ? ` · 签表 ${stillIn.length} 人` : ''}`}
                </summary>
                <div className="mt-1 text-[11.5px] leading-relaxed text-ink2">{note}</div>
              </details>
            </>
          )}
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {pending.length > 0 ? (
            <button
              type="button"
              onClick={onSimulate}
              className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-4 py-2 text-[13px] font-bold text-white shadow-[0_6px_18px_rgba(211,0,56,0.35)] transition hover:bg-brandhot"
            >
              模拟{pending[0].roundZh}结果
              <ArrowRight className="h-4 w-4" />
            </button>
          ) : !live ? (
            <button
              type="button"
              onClick={onSimulate}
              className="inline-flex items-center gap-1 rounded-lg border border-gold/50 bg-gold/10 px-2.5 py-1.5 text-[12px] font-bold text-gold transition hover:bg-gold/20 sm:gap-1.5 sm:px-4 sm:py-2 sm:text-[13px]"
            >
              模拟本站成绩
              <ArrowRight className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
            </button>
          ) : null}
        </div>
      </div>
    </section>
  )
}
