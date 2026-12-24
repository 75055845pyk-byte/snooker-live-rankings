import type { ReactNode } from 'react'
import { cx, fmtSignedMoney, fmtSignedPlain } from '../lib/format'
import { flagUrl } from '../lib/flags'

export function Flag({ code, size = 'md', className }: { code: string; size?: 'sm' | 'md' | 'lg'; className?: string }) {
  const dims = size === 'sm' ? 'h-3 w-4' : size === 'lg' ? 'h-[1.05rem] w-[1.4rem]' : 'h-[0.9rem] w-[1.2rem]'
  const url = flagUrl(code)
  if (!url) {
    return <span className={cx('inline-block shrink-0 rounded-[2px] border border-line2 bg-panel3', dims, className)} aria-hidden="true" />
  }
  return (
    <span
      className={cx('inline-block shrink-0 rounded-[2px] bg-cover bg-center ring-1 ring-black/10', dims, className)}
      style={{ backgroundImage: `url("${url}")` }}
      aria-hidden="true"
    />
  )
}

export function RankDelta({ delta, className, hideZero = false }: { delta: number; className?: string; hideZero?: boolean }) {
  if (delta > 0) {
    return (
      <span className={cx('num inline-flex items-center gap-0.5 text-[11px] font-bold text-accent', className)} title={`上升 ${delta} 位`}>
        ▲{delta}
      </span>
    )
  }
  if (delta < 0) {
    return (
      <span className={cx('num inline-flex items-center gap-0.5 text-[11px] font-bold text-danger', className)} title={`下降 ${-delta} 位`}>
        ▼{-delta}
      </span>
    )
  }
  if (hideZero) return null
  return <span className={cx('num text-[11px] text-muted/70', className)}>–</span>
}

export function MoneyDelta({ value, className, signed = true }: { value: number; className?: string; signed?: boolean }) {
  const color = value > 0 ? 'text-accent' : value < 0 ? 'text-danger' : 'text-muted'
  return (
    <span className={cx('num font-semibold', color, className)}>
      {signed ? fmtSignedMoney(value) : fmtSignedPlain(value)}
    </span>
  )
}

/** CSS tooltip (hover + keyboard focus). For scrollable tables prefer native `title`. */
export function Tip({ content, children, className }: { content: ReactNode; children: ReactNode; className?: string }) {
  return (
    <span className={cx('tip inline-flex', className)} tabIndex={0}>
      {children}
      <span className="tip-body">{content}</span>
    </span>
  )
}

export function Pill({
  children,
  tone = 'neutral',
  className,
  title,
}: {
  children: ReactNode
  tone?: 'neutral' | 'green' | 'gold' | 'red' | 'amber' | 'blue' | 'violet' | 'brand'
  className?: string
  title?: string
}) {
  const tones: Record<string, string> = {
    neutral: 'bg-panel2 text-ink2 border border-line',
    green: 'bg-accent/12 text-accent border border-accent/35',
    gold: 'bg-gold/12 text-gold border border-gold/40',
    red: 'bg-danger/12 text-danger border border-danger/40',
    brand: 'bg-brand/12 text-brandtext border border-brand/40',
    amber: 'bg-warn/12 text-warn border border-warn/40',
    blue: 'bg-info/12 text-info border border-info/35',
    violet: 'bg-violet/12 text-violet border border-violet/40',
  }
  return (
    <span className={cx('pill', tones[tone], className)} title={title}>
      {children}
    </span>
  )
}

export function IconBtn({
  children,
  onClick,
  title,
  className,
  ariaLabel,
}: {
  children: ReactNode
  onClick?: () => void
  title?: string
  className?: string
  ariaLabel?: string
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-label={ariaLabel || title}
      className={cx(
        'inline-flex h-8 w-8 items-center justify-center rounded-none border border-line bg-panel text-ink2 transition hover:border-line2 hover:text-ink',
        className,
      )}
    >
      {children}
    </button>
  )
}

export function EmptyState({ title, hint, action }: { title: string; hint?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-14 text-center">
      <div className="text-base font-semibold text-ink">{title}</div>
      {hint && <div className="max-w-md text-sm text-muted">{hint}</div>}
      {action}
    </div>
  )
}

export function TelemetryBar({
  floor,
  defending,
  compact = false,
  className,
  label,
}: {
  floor: number
  defending: number
  compact?: boolean
  className?: string
  label?: string
}) {
  const safeFloor = Math.max(0, floor)
  const safeDef = Math.max(0, defending)
  const total = Math.max(1, safeFloor + safeDef)
  const floorPct = Math.round((safeFloor / total) * 1000) / 10
  const defPct = Math.max(0, Math.round((100 - floorPct) * 10) / 10)
  return (
    <div
      className={cx('telemetry-track', compact && 'telemetry-track--sm', className)}
      title={label || `安全底盘 ${floorPct.toFixed(0)}% · 待扣 ${defPct.toFixed(0)}%`}
      aria-hidden="true"
    >
      {floorPct > 0 && <span className="telemetry-floor" style={{ width: `${floorPct}%` }} />}
      {defPct > 0 && <span className="telemetry-defending" style={{ width: `${defPct}%` }} />}
    </div>
  )
}

export const KIND_LABEL: Record<string, string> = {
  points: '两年前同站积分',
  zero: '参赛但 0 分',
  prize_only: '0* 种子首轮只拿奖金不计分',
  blank: '未参赛 / 无积分',
  carryover: '遗留积分（特例覆盖）',
  reset: '积分重置（旧积分不再计入）',
}

/** Required per-view source credit: "Data source: snooker.org" linking to snooker.org. */
export function SourceCredit({ className, prefix }: { className?: string; prefix?: ReactNode }) {
  return (
    <span className={cx('inline-flex flex-wrap items-center gap-x-1', className)} data-testid="source-credit">
      {prefix}
      <span>
        Data source:{' '}
        <a
          href="https://www.snooker.org/"
          target="_blank"
          rel="noopener noreferrer"
          className="font-semibold underline decoration-dotted underline-offset-2 transition hover:text-ink"
        >
          snooker.org
        </a>
      </span>
    </span>
  )
}
