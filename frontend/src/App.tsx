import { FileDown, Languages, LayoutDashboard, LogOut, Mail, MessageSquare, Moon, Radar, RotateCcw, ShieldCheck, Sun, Users, Video, X, type LucideIcon } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ReportDialog } from './components/ReportDialog'
import { Footer, Mark, icon } from './components/ui'
import { api, currentPath, resetSimulation, toUrl, type Role } from './lib/api'
import { useApp } from './lib/app'
import type { Key } from './lib/i18n'
import { Agent, ChatPanel } from './views/Agent'
import { Audit } from './views/Audit'
import { EmailCenter } from './views/Email'
import { Login } from './views/Login'
import { Meetings } from './views/Meetings'
import { Overview } from './views/Overview'
import { Portal } from './views/Portal'
import { Team } from './views/Team'

const NAV: { path: string; key: Key; icon: LucideIcon; view: () => React.JSX.Element; full?: boolean }[] = [
  { path: '/', key: 'overview', icon: LayoutDashboard, view: Overview },
  { path: '/team', key: 'team', icon: Users, view: Team },
  { path: '/meetings', key: 'meetings', icon: Video, view: Meetings },
  { path: '/email', key: 'email', icon: Mail, view: EmailCenter, full: true },
  { path: '/agent', key: 'agent', icon: MessageSquare, view: Agent },
  { path: '/audit', key: 'audit', icon: ShieldCheck, view: Audit, full: true },
]

export function App() {
  const { role, setRole, setDemo, toast, setToast, t } = useApp()
  const [path, setPath] = useState(currentPath)
  const portal = path.startsWith('/action/')

  useEffect(() => {
    const back = () => setPath(currentPath())
    addEventListener('popstate', back)
    return () => removeEventListener('popstate', back)
  }, [])
  useEffect(() => {
    if (portal) return
    api<{ demo: boolean }>('/config').then((c) => setDemo(c.demo), () => {})
    api<{ role: Role }>('/me').then((m) => setRole(m.role), () => setRole(null))
  }, [portal, setDemo, setRole])

  const go = useCallback((to: string) => {
    history.pushState(null, '', toUrl(to))
    setPath(to)
    scrollTo(0, 0)
  }, [])

  return (
    <>
      {portal ? <Portal token={path.slice('/action/'.length)} /> : role === undefined ? null : role === null ? <Login /> : <Shell path={path} go={go} />}
      {toast && (
        <div role={toast.bad ? 'alert' : 'status'} className={`fixed bottom-5 left-1/2 z-50 flex w-max max-w-[calc(100vw-32px)] -translate-x-1/2 items-start gap-3 rounded-lg px-4 py-3 shadow-lg ${toast.bad ? 'bg-bad-bg text-bad-ink' : 'bg-ink text-canvas'}`}>
          <span className="max-w-[60ch] whitespace-pre-line">{toast.text}</span>
          <button aria-label={t('close')} onClick={() => setToast(null)} className="mt-1"><X {...icon} /></button>
        </div>
      )}
    </>
  )
}

export function Toggles() {
  const { lang, setLang, theme, setTheme, t } = useApp()
  const Icon = theme === 'dark' ? Sun : Moon
  return (
    <>
      <button className="btn" onClick={() => setLang(lang === 'ar' ? 'en' : 'ar')} lang={lang === 'ar' ? 'en' : 'ar'}>
        <Languages {...icon} />{lang === 'ar' ? 'English' : 'العربية'}
      </button>
      <button className="btn px-2.5" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')} aria-label={t(theme === 'dark' ? 'toLight' : 'toDark')} title={t(theme === 'dark' ? 'toLight' : 'toDark')}>
        <Icon {...icon} />
      </button>
    </>
  )
}

export function ModePill() {
  const { t, backend } = useApp()
  if (!backend) return null
  return (
    <span className="inline-flex items-center gap-2 rounded-full border border-line px-3 py-0.5 text-[13px] text-soft">
      <span className={`size-2 rounded-full ${backend === 'server' ? 'bg-good' : 'bg-warn'}`} />{t(backend === 'server' ? 'modeServer' : 'modeBrowser')}
    </span>
  )
}

function SessionButtons({ go }: { go: (p: string) => void }) {
  const { t, backend, setRole, say, refresh } = useApp()
  return (
    <>
      {backend === 'browser' && <button className="btn border-transparent px-2" aria-label={t('resetDemo')} title={t('resetDemo')}
        onClick={() => resetSimulation().then(() => { say(t('resetDone')); setRole('coordinator'); refresh() })}><RotateCcw {...icon} /></button>}
      <button className="btn border-transparent px-2" aria-label={t('signOut')} title={t('signOut')}
        onClick={() => api('/logout', {}).finally(() => { setRole(null); go('/') })}><LogOut {...icon} className="flip" /></button>
    </>
  )
}

function Shell({ path, go }: { path: string; go: (p: string) => void }) {
  const { t, role, say, fail, refresh, lang } = useApp()
  const [drawer, setDrawer] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [scanning, setScanning] = useState(false)
  const items = NAV.filter((n) => !n.full || role === 'coordinator')
  const here = items.find((n) => n.path === path) ?? items[0]
  const View = here.view
  const tabs = useRef<HTMLElement>(null)

  useEffect(() => {
    // keep the current tab in sight when the bar is wider than the phone
    const bar = tabs.current, tab = bar?.querySelector<HTMLElement>('[aria-current]')
    if (bar && tab) bar.scrollLeft = tab.offsetLeft - (bar.clientWidth - tab.offsetWidth) / 2
  }, [here.path, lang])

  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setDrawer(false)
    addEventListener('keydown', esc)
    return () => removeEventListener('keydown', esc)
  }, [])

  async function scan() {
    setScanning(true)
    try {
      const r = await api<{ summary: Record<'ar' | 'en', string> }>('/agent/sweep', {})
      say(r.summary[lang])
      refresh()
    } catch (e) { fail(e) } finally { setScanning(false) }
  }

  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[228px_minmax(0,1fr)]">
      {/* sidebar on a laptop. Below that it becomes a brand row with a scrolling tab bar under it */}
      <aside className="no-print contents lg:sticky lg:top-0 lg:flex lg:h-screen lg:flex-col lg:border-e lg:border-line lg:bg-card">
        <div className="flex items-center gap-2.5 bg-card px-4 pt-3 sm:px-6 lg:h-16 lg:shrink-0 lg:px-5 lg:pt-0">
          <Mark /><span className="me-auto text-[17px] font-semibold">{t('brand')}</span>
          <div className="flex items-center gap-1.5 lg:hidden"><Toggles /><SessionButtons go={go} /></div>
        </div>
        <nav ref={tabs} aria-label={t('menu')} className="z-20 flex gap-1 overflow-x-auto border-b border-line bg-card px-3 [scrollbar-width:none] max-lg:sticky max-lg:top-0 sm:px-5 lg:flex-col lg:gap-0.5 lg:border-0 lg:px-3">
          {items.map((n) => (
            <a key={n.path} href={toUrl(n.path)} aria-current={n === here ? 'page' : undefined}
              onClick={(e) => { if (e.metaKey || e.ctrlKey) return; e.preventDefault(); go(n.path) }}
              className={`flex shrink-0 items-center gap-2 px-3 whitespace-nowrap transition-colors lg:h-9 lg:gap-2.5 lg:rounded-lg ${n === here ? 'font-medium text-ink max-lg:shadow-[inset_0_-2px_var(--good)] lg:bg-sunken' : 'text-soft hover:text-ink lg:hover:bg-sunken'}`}>
              <n.icon {...icon} size={18} className={n === here ? 'text-good' : ''} />{t(n.key)}
            </a>
          ))}
        </nav>
        <div className="mt-auto flex items-center gap-1 px-5 py-4 max-lg:hidden">
          <span className="me-auto text-soft">{t(role!)}</span><SessionButtons go={go} />
        </div>
      </aside>

      <div className="flex min-h-screen min-w-0 flex-col">
        <header className="no-print z-20 flex flex-wrap items-center gap-2 px-4 pt-4 sm:px-6 lg:sticky lg:top-0 lg:min-h-16 lg:border-b lg:border-line lg:bg-canvas lg:py-3">
          <h1 className="text-[19px] font-semibold">{t(here.key)}</h1>
          <div className="me-auto ms-1"><ModePill /></div>
          <div className="flex flex-wrap gap-2 max-sm:grid max-sm:w-full max-sm:grid-cols-2">
            {role === 'coordinator' && <>
              <button data-export className="btn btn-primary max-sm:col-span-2" onClick={() => setExporting(true)}><FileDown {...icon} />{t('exportWord')}</button>
              <button data-scan className={`btn ${here.path === '/agent' ? 'max-sm:col-span-2' : ''}`} onClick={scan} disabled={scanning}><Radar {...icon} />{t(scanning ? 'scanning' : 'scan')}</button>
            </>}
            {here.path !== '/agent' && <button data-chat className="btn" onClick={() => setDrawer(true)}><MessageSquare {...icon} />{t('askAgent')}</button>}
          </div>
          <div className="flex gap-2 max-lg:hidden"><Toggles /></div>
        </header>
        <main className="mx-auto w-full max-w-[1560px] grow p-4 sm:p-6"><View /></main>
        <Footer />
      </div>

      {drawer && here.path !== '/agent' && (
        <div role="dialog" aria-label={t('agent')} className="drawer no-print fixed inset-y-0 end-0 z-40 flex w-[min(440px,100vw)] flex-col border-s border-line bg-card shadow-xl">
          <header className="flex h-16 shrink-0 items-center gap-2 border-b border-line px-5">
            <h2 className="me-auto text-[16px] font-semibold">{t('agent')}</h2>
            <button className="btn" onClick={() => { setDrawer(false); go('/agent') }}>{t('fullView')}</button>
            <button className="btn border-transparent px-2" aria-label={t('close')} onClick={() => setDrawer(false)}><X {...icon} /></button>
          </header>
          <ChatPanel />
        </div>
      )}
      {exporting && <ReportDialog onClose={() => setExporting(false)} />}
    </div>
  )
}
