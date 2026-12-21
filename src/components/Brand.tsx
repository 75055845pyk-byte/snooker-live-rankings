import { cx } from '../lib/format'

/** 锋利直角 147 台呢印章标记，用于瑞士秩序册报头与页脚。 */
export function BrandMark({ className }: { className?: string }) {
  return (
    <span
      className={cx(
        'inline-flex h-8 w-8 shrink-0 items-center justify-center bg-[#0C4630] font-display text-[15px] font-extrabold leading-none tracking-[-0.02em] text-[#F2EDE2]',
        className,
      )}
      aria-hidden="true"
    >
      147
    </span>
  )
}

/** 15 颗红球三角排阵 SVG（用于三大赛实体球票与通告装饰）。 */
export function RackTrianglesSvg({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 58" className={cx('shrink-0', className)} aria-hidden="true">
      <circle cx="32" cy="8" r="4.6" fill="currentColor" />
      <circle cx="25" cy="20" r="4.6" fill="currentColor" />
      <circle cx="39" cy="20" r="4.6" fill="currentColor" />
      <circle cx="18" cy="32" r="4.6" fill="currentColor" />
      <circle cx="32" cy="32" r="4.6" fill="currentColor" />
      <circle cx="46" cy="32" r="4.6" fill="currentColor" />
      <circle cx="11" cy="44" r="4.6" fill="currentColor" />
      <circle cx="25" cy="44" r="4.6" fill="currentColor" />
      <circle cx="39" cy="44" r="4.6" fill="currentColor" />
      <circle cx="53" cy="44" r="4.6" fill="currentColor" />
    </svg>
  )
}

/** 演播室精密斯诺克球桌几何线框水印（开球线 / D 区 / 袋口弧线 / 置球点）。 */
export function SnookerTableWatermark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 680 340"
      preserveAspectRatio="xMidYMid slice"
      fill="none"
      className={cx('pointer-events-none select-none', className)}
      aria-hidden="true"
    >
      <rect x="24" y="20" width="632" height="300" stroke="currentColor" strokeOpacity="0.28" strokeWidth="1" />
      <rect x="34" y="30" width="612" height="280" stroke="currentColor" strokeOpacity="0.16" strokeWidth="1" />
      {/* 开球线与 D 区 */}
      <line x1="176" y1="30" x2="176" y2="310" stroke="currentColor" strokeOpacity="0.3" strokeWidth="1" />
      <path d="M176 112 A58 58 0 0 0 176 228" stroke="currentColor" strokeOpacity="0.34" strokeWidth="1" />
      {/* 六袋口 */}
      <circle cx="34" cy="30" r="14" stroke="#DFB15B" strokeOpacity="0.28" strokeWidth="1" />
      <circle cx="340" cy="30" r="12" stroke="#DFB15B" strokeOpacity="0.24" strokeWidth="1" />
      <circle cx="646" cy="30" r="14" stroke="#DFB15B" strokeOpacity="0.28" strokeWidth="1" />
      <circle cx="34" cy="310" r="14" stroke="#DFB15B" strokeOpacity="0.28" strokeWidth="1" />
      <circle cx="340" cy="310" r="12" stroke="#DFB15B" strokeOpacity="0.24" strokeWidth="1" />
      <circle cx="646" cy="310" r="14" stroke="#DFB15B" strokeOpacity="0.28" strokeWidth="1" />
      {/* 置球点：绿/棕/黄/蓝/粉/黑 */}
      <circle cx="176" cy="112" r="2.8" fill="#2CC285" fillOpacity="0.45" />
      <circle cx="176" cy="170" r="2.8" fill="#C8A252" fillOpacity="0.45" />
      <circle cx="176" cy="228" r="2.8" fill="#DFB15B" fillOpacity="0.5" />
      <circle cx="340" cy="170" r="3.2" fill="#5EA2E0" fillOpacity="0.5" />
      <circle cx="496" cy="170" r="3.2" fill="#EB8FA9" fillOpacity="0.45" />
      <circle cx="596" cy="170" r="3.2" fill="currentColor" fillOpacity="0.35" />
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
