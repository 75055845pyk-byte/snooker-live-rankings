import { useCallback, useEffect, useState } from 'react'

export function loadStored<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    if (raw == null) return fallback
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

export function saveStored(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    /* storage may be unavailable (private mode) — ignore */
  }
}

export function useStoredState<T>(key: string, fallback: T): [T, (next: T | ((prev: T) => T)) => void] {
  const [state, setState] = useState<T>(() => loadStored<T>(key, fallback))
  useEffect(() => {
    saveStored(key, state)
  }, [key, state])
  const set = useCallback((next: T | ((prev: T) => T)) => setState(next), [])
  return [state, set]
}

export function useTheme(): ['dark' | 'light', () => void] {
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    const saved = loadStored<string>('snooker-tracker:theme', '')
    if (saved === 'light' || saved === 'dark') return saved
    const attr = typeof document !== 'undefined' ? document.documentElement.getAttribute('data-theme') : null
    return attr === 'dark' ? 'dark' : 'light'
  })
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme)
    try {
      localStorage.setItem('snooker-tracker:theme', theme)
    } catch {
      /* ignore */
    }
    const meta = document.querySelector('meta[name="theme-color"]')
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#0F1311' : '#F5F1E8')
  }, [theme])
  return [theme, () => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))]
}
