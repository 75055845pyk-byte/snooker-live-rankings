import { useEffect, useState } from 'react'

export interface ToastItem {
  id: number
  text: string
  tone: 'info' | 'warn' | 'ok'
}

type Listener = (items: ToastItem[]) => void
let items: ToastItem[] = []
const listeners = new Set<Listener>()
let seq = 0

export function showToast(text: string, tone: ToastItem['tone'] = 'info', ms = 4200): void {
  const item: ToastItem = { id: ++seq, text, tone }
  items = [...items.slice(-2), item]
  listeners.forEach((l) => l(items))
  window.setTimeout(() => {
    items = items.filter((t) => t.id !== item.id)
    listeners.forEach((l) => l(items))
  }, ms)
}

export function Toaster() {
  const [list, setList] = useState<ToastItem[]>(items)
  useEffect(() => {
    const l: Listener = (next) => setList(next)
    listeners.add(l)
    return () => {
      listeners.delete(l)
    }
  }, [])
  if (!list.length) return null
  return (
    <div className="fixed bottom-4 left-1/2 z-[90] flex w-[min(92vw,460px)] -translate-x-1/2 flex-col gap-2">
      {list.map((t) => (
        <div
          key={t.id}
          role="status"
          className={
            'anim-fade rounded-xl border px-3.5 py-2.5 text-[13px] leading-relaxed shadow-xl backdrop-blur ' +
            (t.tone === 'warn'
              ? 'border-warn/50 bg-panel3 text-ink'
              : t.tone === 'ok'
                ? 'border-accent/50 bg-panel3 text-ink'
                : 'border-line2 bg-panel3 text-ink')
          }
        >
          {t.text}
        </div>
      ))}
    </div>
  )
}
