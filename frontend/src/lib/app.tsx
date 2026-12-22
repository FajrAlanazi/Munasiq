import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { ApiError, api, currentPath, mode, type Mode, type Role } from './api'
import { errorText, translate, type Key, type Lang } from './i18n'

export type Theme = 'light' | 'dark'
export type Slice = { phase: string; member: string; priority: string; weeks: string }
export const NO_SLICE: Slice = { phase: '', member: '', priority: '', weeks: '' }
type Toast = { text: string; bad?: boolean } | null

function save(key: string, value: string) {
  try { localStorage.setItem(key, value) } catch { /* private mode, the choice just won't stick */ }
}

function useAppState() {
  const root = document.documentElement
  const [lang, setLang] = useState<Lang>(root.lang === 'en' ? 'en' : 'ar')
  const [theme, setTheme] = useState<Theme>(root.dataset.theme === 'dark' ? 'dark' : 'light')
  const [role, setRole] = useState<Role | null | undefined>(undefined)
  const [demo, setDemo] = useState(false)
  const [backend, setBackend] = useState<Mode | null>(null)
  const [slice, setSlice] = useState<Slice>(NO_SLICE)
  const [toast, setToast] = useState<Toast>(null)
  // bumped after anything that changes server data, every view refetches on it
  const [version, setVersion] = useState(0)

  useEffect(() => {
    root.lang = lang
    root.dir = lang === 'ar' ? 'rtl' : 'ltr'
    // the portal opens in the member's language, that shouldn't change the dashboard's
    if (!currentPath().startsWith('/action/')) save('munassiq-lang', lang)
  }, [lang, root])
  useEffect(() => {
    root.dataset.theme = theme
    save('munassiq-theme', theme)
  }, [theme, root])
  useEffect(() => { mode.then(setBackend) }, [])
  useEffect(() => {
    // a task finished from a link in another tab should show up here without a reload
    const other = (e: StorageEvent) => { if (e.key === 'munassiq-sim-v1') setVersion((v) => v + 1) }
    const back = () => { if (document.visibilityState === 'visible') setVersion((v) => v + 1) }
    addEventListener('storage', other)
    document.addEventListener('visibilitychange', back)
    return () => { removeEventListener('storage', other); document.removeEventListener('visibilitychange', back) }
  }, [])
  useEffect(() => {
    if (!toast) return
    const id = setTimeout(() => setToast(null), 6000)
    return () => clearTimeout(id)
  }, [toast])

  const t = useCallback((k: Key) => translate(lang, k), [lang])
  const pick = useCallback((row: object, field: string) => String((row as Record<string, unknown>)[`${field}_${lang}`] ?? ''), [lang])
  const say = useCallback((text: string) => setToast({ text }), [])
  const fail = useCallback((e: unknown) => {
    const code = e instanceof ApiError ? e.code : 'failed'
    if (code === 'sign_in_required') setRole(null)
    setToast({ text: errorText(lang, code), bad: true })
  }, [lang])
  const refresh = useCallback(() => setVersion((v) => v + 1), [])

  return useMemo(() => ({ lang, setLang, theme, setTheme, role, setRole, demo, setDemo, backend, slice, setSlice, toast, setToast, version, refresh, t, pick, say, fail }),
    [lang, theme, role, demo, backend, slice, toast, version, refresh, t, pick, say, fail])
}

const Ctx = createContext<ReturnType<typeof useAppState> | null>(null)
export function AppProvider({ children }: { children: ReactNode }) {
  return <Ctx.Provider value={useAppState()}>{children}</Ctx.Provider>
}
export const useApp = () => useContext(Ctx)!

export function useLoad<T>(path: string) {
  const { version, setRole } = useApp()
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    api<T>(path).then(
      (d) => { if (live) { setData(d); setError(null) } },
      (e: ApiError) => { if (!live) return; if (e.status === 401) setRole(null); else setError(e.code) },
    )
    return () => { live = false }
  }, [path, version, setRole])
  return { data, error }
}

const tag = (lang: Lang) => (lang === 'ar' ? 'ar-SA-u-ca-gregory-nu-latn' : 'en-GB')
export const fmtDay = (lang: Lang, iso: string) =>
  new Intl.DateTimeFormat(tag(lang), { day: 'numeric', month: 'short' }).format(new Date(iso.length === 10 ? `${iso}T12:00` : iso))
export const fmtTime = (lang: Lang, iso: string) =>
  new Intl.DateTimeFormat(tag(lang), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso))

export function fmtLeft(lang: Lang, n: number) {
  const a = Math.abs(n)
  if (n === 0) return lang === 'ar' ? 'اليوم' : 'Today'
  if (lang === 'en') return `${a} ${a === 1 ? 'day' : 'days'} ${n < 0 ? 'late' : 'left'}`
  const days = a === 1 ? 'يوم' : a === 2 ? 'يومان' : a <= 10 ? `${a} أيام` : `${a} يومًا`
  return n < 0 ? `متأخرة ${a === 2 ? 'يومين' : days}` : days
}
