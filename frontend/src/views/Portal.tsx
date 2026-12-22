import { Check, CheckCircle2, OctagonAlert } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Toggles } from '../App'
import { Badge, Footer, Mark, StatusBadge, icon } from '../components/ui'
import { ApiError, api, type Bi, type Priority, type Status } from '../lib/api'
import { fmtDay, fmtTime, useApp } from '../lib/app'
import { errorText, type Lang } from '../lib/i18n'

type CardData = {
  member: Bi<'name'> & Bi<'role'> & Bi<'scope'> & { lang: Lang }
  task: Bi<'title'> & Bi<'done'> & Bi<'phase'> & { code: string; status: Status; progress: number; priority: Priority; due_date: string }
  waiting: (Bi<'title'> & Bi<'name'> & { code: string })[]
  expires_at: string
}

export function Portal({ token }: { token: string }) {
  const { t, pick, lang, setLang, fail } = useApp()
  const [card, setCard] = useState<CardData | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [step, setStep] = useState<'choose' | 'done' | 'blocked' | 'noted'>('choose')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    api<CardData>('/action/open', { token }).then((c) => {
      setCard(c)
      if (c.task.status === 'blocked') setStep('blocked')
      setLang(c.member.lang)
    }, (e: ApiError) => setError(e.code === 'invalid_input' ? 'link_invalid' : e.code))
  }, [token, setLang])

  async function act(action: 'complete' | 'block' | 'note') {
    setBusy(true)
    try {
      await api('/action/submit', { token, action, note: action === 'note' ? note : '' })
      setStep(action === 'complete' ? 'done' : action === 'block' ? 'blocked' : 'noted')
    } catch (e) {
      if (e instanceof ApiError && e.status === 410) setError(e.code)
      else fail(e)
    } finally { setBusy(false) }
  }

  return (
    <div className="flex min-h-screen flex-col">
    <main className="mx-auto flex w-full max-w-xl grow flex-col gap-5 p-5 sm:py-10">
      <header className="flex items-center gap-2"><Mark /><span className="me-auto text-[17px] font-semibold">{t('brand')}</span><Toggles /></header>
      {error ? <p role="alert" className="card p-6 text-[16px]">{errorText(lang, error)}</p> : card && (
        <section className="card overflow-hidden">
          <div className="border-b border-line bg-sunken px-6 py-5">
            <h1 className="text-[20px] font-semibold">{t('hello')} {pick(card.member, 'name').split(' ')[0]}</h1>
            <p className="font-medium">{pick(card.member, 'role')}</p>
            <p className="text-soft">{pick(card.member, 'scope')}</p>
          </div>
          <div className="grid gap-5 p-6">
            <div className="grid gap-2">
              <h2 className="text-[19px] font-semibold">{pick(card.task, 'title')}</h2>
              <div className="flex flex-wrap items-center gap-2 text-soft">
                <StatusBadge status={step === 'done' ? 'done' : step === 'choose' ? card.task.status : 'blocked'} />
                <Badge>{t('priority')}: {t(card.task.priority)}</Badge>
                <span><bdi>{card.task.code}</bdi></span><span>{t('due')} {fmtDay(lang, card.task.due_date)}</span>
              </div>
            </div>
            {pick(card.task, 'done') && <div><h3 className="text-soft">{t('doneWhen')}</h3><p className="text-[16px]">{pick(card.task, 'done')}</p></div>}
            {card.waiting.length > 0 && <div><h3 className="text-soft">{t('waitingOnYou')}</h3>
              <ul>{card.waiting.map((w) => <li key={w.code}>{pick(w, 'title')} ({pick(w, 'name')})</li>)}</ul></div>}

            {step === 'done' ? (
              <div role="status" className="grid gap-1 rounded-lg bg-good-bg p-4 text-good-ink"><strong className="flex items-center gap-2 font-semibold"><CheckCircle2 {...icon} size={18} />{t('doneTitle')}</strong><p>{t('doneBody')}</p></div>
            ) : <>
              {step !== 'choose' && (
                <div className="grid gap-3 rounded-lg bg-bad-bg p-4 text-bad-ink">
                  <div role="status"><strong className="flex items-center gap-2 font-semibold"><OctagonAlert {...icon} size={18} />{t('blockTitle')}</strong><p>{t('blockBody')}</p></div>
                  {step === 'noted' ? <p className="flex items-center gap-2 font-medium"><Check {...icon} />{t('noteSent')}</p> : (
                    <form className="grid gap-2" onSubmit={(e) => { e.preventDefault(); act('note') }}>
                      <textarea className="field" dir={note ? 'auto' : undefined} rows={3} required maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} aria-label={t('blockBody')} />
                      <button className="btn justify-self-start" disabled={busy}>{t('sendNote')}</button>
                    </form>)}
                </div>)}
              <div className="grid gap-3 sm:grid-cols-2">
                <button className="btn h-12 border-transparent bg-[#047857] text-[16px] text-white hover:bg-[#065f46]" disabled={busy} onClick={() => act('complete')}><Check {...icon} size={18} />{t('markDone')}</button>
                {step === 'choose' && <button className="btn h-12 text-[16px]" disabled={busy} onClick={() => act('block')}><OctagonAlert {...icon} size={18} className="text-bad" />{t('flagBlocker')}</button>}
              </div>
            </>}
          </div>
          <footer className="flex flex-wrap justify-between gap-2 border-t border-line px-6 py-3 text-[13px] text-soft"><span>{t('privateLink')}</span><span>{t('linkExpires')} {fmtTime(lang, card.expires_at)}</span></footer>
        </section>
      )}
    </main>
    <Footer />
    </div>
  )
}
