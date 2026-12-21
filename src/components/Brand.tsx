import { cx } from '../lib/format'

/** 原创标记：台呢墨绿底 + 象牙白球架三角 + 三颗小球（金 / 象牙 / 珊瑚）。 */
export function BrandMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 64 64"
      className={cx('h-8 w-8 shrink-0', className)}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="bm-felt" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#176246" />
          <stop offset="1" stopColor="#0f4c35" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="15" fill="url(#bm-felt)" />
      <path d="M32 12 L51 46.5 L13 46.5 Z" fill="none" stroke="#F6F4EE" strokeWidth="4" strokeLinejoin="round" />
      <circle cx="32" cy="28" r="4.4" fill="#F6F4EE" />
      <circle cx="25.6" cy="38.6" r="4.1" fill="#DFB15B" />
      <circle cx="38.4" cy="38.6" r="4.1" fill="#D86358" />
    </svg>
  )
}

/** Decorative rack triangle outlines — faint geometry accent. */
export function TrianglePattern({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 440 120" preserveAspectRatio="xMaxYMid slice" aria-hidden="true">
      <g fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round">
        <path d="M120 18 L162 92 L78 92 Z" />
        <path d="M120 40 L143 80 L97 80 Z" />
        <path d="M248 4 L322 120 L174 120 Z" transform="translate(0 -6) scale(0.96)" />
        <path d="M248 42 L287 96 L209 96 Z" />
        <path d="M366 22 L404 90 L328 90 Z" />
        <path d="M366 46 L386 82 L346 82 Z" />
      </g>
    </svg>
  )
}

export function RackBullet({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 20 18" className={cx('h-3.5 w-3.5 shrink-0', className)} aria-hidden="true">
      <path d="M10 2 L18 15.5 H2 Z" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinejoin="round" />
      <circle cx="10" cy="11.2" r="1.9" fill="currentColor" />
    </svg>
  )
}
