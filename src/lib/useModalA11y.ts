import { useEffect, type RefObject } from 'react'

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',')

function getFocusable(container: HTMLElement): HTMLElement[] {
  return [...container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)].filter(
    (el) => !el.hasAttribute('disabled') && el.offsetParent !== null,
  )
}

/**
 * 轻量弹窗/抽屉无障碍管理：
 * - 打开时将焦点移至指定按钮（如关闭按钮）或容器本身，避免自动聚焦文本框弹出手机键盘；
 * - Esc 关闭；Tab / Shift+Tab 在弹窗内循环（focus trap）；
 * - 关闭时恢复 body 滚动并将焦点归还触发元素。
 */
export function useModalA11y(
  containerRef: RefObject<HTMLElement | null>,
  onClose: () => void,
  initialFocusRef?: RefObject<HTMLElement | null>,
) {
  useEffect(() => {
    const prevActive = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'

    const focusTimer = window.setTimeout(() => {
      const target = initialFocusRef?.current ?? containerRef.current
      target?.focus({ preventScroll: true })
    }, 0)

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
        return
      }
      if (e.key !== 'Tab' || !containerRef.current) return
      const items = getFocusable(containerRef.current)
      if (items.length === 0) {
        e.preventDefault()
        containerRef.current.focus({ preventScroll: true })
        return
      }
      const first = items[0]
      const last = items[items.length - 1]
      const active = document.activeElement
      const inside = active instanceof Node && containerRef.current.contains(active)
      if (e.shiftKey) {
        if (!inside || active === first || active === containerRef.current) {
          e.preventDefault()
          last.focus()
        }
      } else if (!inside || active === last) {
        e.preventDefault()
        first.focus()
      }
    }

    document.addEventListener('keydown', onKey)
    return () => {
      window.clearTimeout(focusTimer)
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = prevOverflow
      if (prevActive && document.body.contains(prevActive)) {
        prevActive.focus({ preventScroll: true })
      }
    }
  }, [containerRef, onClose, initialFocusRef])
}
