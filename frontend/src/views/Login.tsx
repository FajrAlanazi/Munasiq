import { useState } from 'react'
import { ModePill, Toggles } from '../App'
import { Footer, Mark } from '../components/ui'
import { api, type Role } from '../lib/api'
import { useApp } from '../lib/app'

export function Login() {
  const { t, demo, backend, setRole, fail, refresh } = useApp()
  const [key, setKey] = useState('')
  const enter = (body: object) => api<{ role: Role }>('/login', body).then((r) => { setRole(r.role); refresh() }, fail)
  return (
    <div className="flex min-h-screen flex-col">
    <main className="mx-auto flex w-full max-w-md grow flex-col justify-center gap-6 p-6">
      <div className="flex items-center gap-3"><Mark size={40} /><h1 className="text-[26px] font-semibold">{t('brand')}</h1></div>
      <p className="text-[16px] text-soft">{t('loginLead')}</p>
      <div className="card grid gap-3 p-5">
        {demo && <>
          <button className="btn btn-primary h-11" onClick={() => enter({ demo_role: 'coordinator' })}>{t('demoCoordinator')}</button>
          <button className="btn h-11" onClick={() => enter({ demo_role: 'viewer' })}>{t('demoViewer')}</button>
          {backend === 'server' && <p className="mt-2 text-soft">{t('orKey')}</p>}
        </>}
        {backend === 'server' && <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); enter({ key }) }}>
          <input className="field" type="password" dir="ltr" autoComplete="current-password" required value={key} onChange={(e) => setKey(e.target.value)} placeholder={t('accessKey')} aria-label={t('accessKey')} />
          <button className="btn">{t('signIn')}</button>
        </form>}
      </div>
      <div className="flex flex-wrap items-center gap-2"><Toggles /><ModePill /></div>
    </main>
    <Footer />
    </div>
  )
}
