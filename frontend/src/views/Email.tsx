import { ArrowLeft, ExternalLink, FileDown, KeyRound, Send } from 'lucide-react'
import { useState } from 'react'
import { Badge, Card, State, icon, type Tone } from '../components/ui'
import { api, download, toUrl, type Directory, type Email, type Report } from '../lib/api'
import { fmtTime, useApp, useLoad } from '../lib/app'
import { has, type Key } from '../lib/i18n'

const linkTone: Record<string, Tone> = { active: 'good', used: 'plain', expired: 'warn', revoked: 'plain' }

export function EmailCenter() {
  const { t, pick, lang } = useApp()
  const { data, error } = useLoad<Email[]>('/emails')
  const [box, setBox] = useState<'out' | 'in' | 'reports'>('out')
  const [openId, setOpenId] = useState<number | null>(null)
  if (!data) return <State error={error} />
  const list = data.filter((e) => e.direction === box)
  const mail = list.find((e) => e.id === openId) ?? list.find((e) => e.link_state === 'active') ?? list[0]
  const kind = (k: string) => (has(`k_${k}`) ? t(`k_${k}` as Key) : k)
  const tabs = [['out', 'outbox', data.filter((e) => e.direction === 'out').length], ['in', 'inbox', data.filter((e) => e.direction === 'in').length], ['reports', 'reports', null]] as const

  return (
    <div className="grid items-start gap-4 2xl:grid-cols-[minmax(0,1fr)_340px]">
      <Card className="overflow-hidden">
        <div role="tablist" className="flex gap-1 overflow-x-auto border-b border-line px-3 pt-2">
          {tabs.map(([id, key, n]) => (
            <button key={id} role="tab" aria-selected={box === id} onClick={() => { setBox(id); setOpenId(null) }}
              className={`-mb-px border-b-2 px-3 py-2.5 ${box === id ? 'border-good font-medium text-ink' : 'border-transparent text-soft hover:text-ink'}`}>
              {t(key)}{n !== null && <span className="ms-2 text-muted">{n}</span>}
            </button>
          ))}
        </div>
        {box === 'reports' ? <Reports /> : !mail ? <p className="p-6 text-soft">{t('emptyMail')}</p> : (
          <div className="grid md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
            <ul className={`max-h-[70vh] overflow-y-auto border-line md:border-e ${openId ? 'max-md:hidden' : ''}`}>
              {list.map((e) => (
                <li key={e.id} className="border-b border-line last:border-0">
                  <button onClick={() => setOpenId(e.id)} aria-current={e.id === mail.id} className={`grid w-full gap-1 px-4 py-3 text-start ${e.id === mail.id ? 'md:bg-sunken' : 'hover:bg-sunken'}`}>
                    <span className="flex justify-between gap-3"><span className="truncate font-medium">{pick(e, 'name')}</span><span className="shrink-0 text-[13px] text-muted">{fmtTime(lang, e.created_at)}</span></span>
                    <span className="truncate">{pick(e, 'subject')}</span>
                    <span className="text-[13px] text-soft">{kind(e.kind)}</span>
                  </button>
                </li>
              ))}
            </ul>
            {/* a phone shows the list or the message, not both */}
            <div className={`min-w-0 ${openId ? '' : 'max-md:hidden'}`}>
              <button className="btn mx-5 mt-4 md:hidden" onClick={() => setOpenId(null)}><ArrowLeft {...icon} className="flip" />{t('back')}</button>
              <Reader key={mail.id} mail={mail} label={kind(mail.kind)} />
            </div>
          </div>
        )}
      </Card>
      <Compose onSent={() => { setBox('out'); setOpenId(null) }} />
    </div>
  )
}

function Reader({ mail, label }: { mail: Email; label: string }) {
  const { t, pick, lang, demo, fail, refresh } = useApp()
  async function open() {
    try {
      const { path } = await api<{ path: string }>(`/emails/${mail.id}/demo-link`, {})
      window.open(toUrl(path), '_blank', 'noopener')
      refresh()
    } catch (e) { fail(e) }
  }
  return (
    <article className="min-w-0 p-5">
      <h2 className="text-[17px] font-semibold">{pick(mail, 'subject')}</h2>
      <div className="mt-1 mb-4 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-soft">
        <span>{pick(mail, 'name')} ({pick(mail, 'role')})</span><bdi dir="ltr">{mail.address}</bdi>
      </div>
      <div className="mb-5 flex flex-wrap gap-2">
        <Badge>{label}</Badge>
        <Badge tone={mail.delivery === 'failed' ? 'bad' : 'plain'}>{t(`d_${mail.delivery}` as Key)}</Badge>
        {mail.link_state && <Badge tone={linkTone[mail.link_state]}>{t(`link_${mail.link_state}`)}</Badge>}
      </div>
      <div className="grid max-w-[68ch] gap-3">
        {mail.blocks.map((b, i) => b.type === 'p' ? <p key={i}>{b[lang]}</p>
          : b.type === 'list' ? <ul key={i} className="grid list-disc gap-1.5 ps-5">{b.items.map((x, n) => <li key={n}>{x[lang]}</li>)}</ul>
          : (
            <div key={i} className="grid gap-3 rounded-lg border border-line bg-sunken p-4">
              <span className="btn btn-primary pointer-events-none justify-self-start">{t('openTask')}</span>
              <bdi dir="ltr" className="font-mono text-[13px] break-all text-soft">{location.origin}{toUrl('/action/')}{'•'.repeat(16)}</bdi>
              <span className="flex flex-wrap items-center gap-2 text-[13px] text-soft"><KeyRound {...icon} size={14} />{t('tokenStored')}<bdi dir="ltr" className="font-mono">sha256:{mail.hash_prefix}</bdi></span>
              {demo && mail.link_state !== 'used' && <button className="btn justify-self-start" onClick={open}><ExternalLink {...icon} className="flip" />{t('openAsRecipient')}</button>}
            </div>
          ))}
      </div>
    </article>
  )
}

function Reports() {
  const { t, pick, lang, fail } = useApp()
  const { data } = useLoad<Report[]>('/reports')
  if (!data?.length) return <p className="p-6 text-soft">{t('noReports')}</p>
  return (
    <ul>{data.map((r) => (
      <li key={r.id} className="flex flex-wrap items-center gap-3 border-b border-line px-5 py-3 last:border-0">
        <div className="me-auto"><div className="font-medium">{pick(r, 'title')}</div><div className="text-[13px] text-soft">{fmtTime(lang, r.created_at)}</div></div>
        {(['ar', 'en'] as const).map((l) => <button key={l} className="btn" onClick={() => download(r.id, l).catch(fail)}><FileDown {...icon} />{l === 'ar' ? 'العربية' : 'English'}</button>)}
      </li>))}
    </ul>
  )
}

function Compose({ onSent }: { onSent: () => void }) {
  const { t, pick, fail, say, refresh } = useApp()
  const { data } = useLoad<Directory>('/directory')
  const [to, setTo] = useState('2')
  const [kind, setKind] = useState<'nudge' | 'blocker_followup' | 'message'>('nudge')
  const [task, setTask] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const theirs = (data?.tasks ?? []).filter((x) => String(x.assignee_id) === to && x.status !== 'done')
  const taskId = theirs.some((x) => String(x.id) === task) ? task : String(theirs[0]?.id ?? '')

  async function send(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    try {
      await api('/emails', { member_id: Number(to), kind, task_id: kind === 'message' ? null : Number(taskId) || null, note })
      const m = data?.members.find((x) => String(x.id) === to)
      say(`${t('sent')}: ${m ? pick(m, 'name') : ''}`)
      setNote('')
      refresh()
      onSent()
    } catch (err) { fail(err) } finally { setBusy(false) }
  }

  return (
    <Card title={t('compose')}>
      <form onSubmit={send} className="grid gap-4 px-5 pb-5 md:grid-cols-2 2xl:grid-cols-1">
        <label className="grid gap-1.5"><span className="font-medium">{t('to')}</span>
          <select className="field" value={to} onChange={(e) => setTo(e.target.value)}>{data?.members.map((m) => <option key={m.id} value={m.id}>{pick(m, 'name')} ({pick(m, 'role')})</option>)}</select></label>
        <label className="grid gap-1.5"><span className="font-medium">{t('kind')}</span>
          <select className="field" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
            {(['nudge', 'blocker_followup', 'message'] as const).map((k) => <option key={k} value={k}>{t(`k_${k}`)}</option>)}</select></label>
        {kind !== 'message' && <label className="col-span-full grid gap-1.5"><span className="font-medium">{t('task')}</span>
          <select className="field" value={taskId} disabled={!theirs.length} onChange={(e) => setTask(e.target.value)}>
            {theirs.length ? theirs.map((x) => <option key={x.id} value={x.id}>{x.code} {pick(x, 'title')}</option>) : <option value="">{t('noOpen')}</option>}</select></label>}
        <label className="col-span-full grid gap-1.5"><span className="font-medium">{t('note')}</span>
          <textarea className="field" dir={note ? 'auto' : undefined} rows={4} maxLength={300} required={kind === 'message'} value={note} onChange={(e) => setNote(e.target.value)} />
          <span className="text-[13px] text-soft">{t(kind === 'message' ? 'messageHint' : 'noteHint')}</span></label>
        <button className="btn btn-primary col-span-full" disabled={busy || (kind !== 'message' && !taskId)}><Send {...icon} className="flip" />{t('sendEmail')}</button>
      </form>
    </Card>
  )
}
