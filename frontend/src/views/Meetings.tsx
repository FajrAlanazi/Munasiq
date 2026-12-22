import { Mic, MicOff, Phone, Plus, ShieldAlert } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Badge, Card, State, icon } from '../components/ui'
import { api, type Meeting, type ScriptLine } from '../lib/api'
import { fmtDay, fmtTime, useApp, useLoad } from '../lib/app'

type Line = { member_id: number | null; name_ar: string; name_en: string; text_ar: string; text_en: string; mine?: boolean }

export function Meetings() {
  const { t, pick, lang, role } = useApp()
  const { data, error } = useLoad<Meeting[]>('/meetings')
  const [chosen, setChosen] = useState<number | null>(null)
  if (!data) return <State error={error} />
  const meeting = data.find((m) => m.id === chosen) ?? data[0]
  return (
    <div className="grid items-start gap-4 xl:grid-cols-2">
      <div className="grid gap-4">
        {role === 'coordinator' && <><Call onDone={setChosen} /><Paste onDone={setChosen} /></>}
        {meeting && role !== 'coordinator' && <Transcript meeting={meeting} />}
      </div>
      {meeting && (
        <div className="grid gap-4">
          <Card title={t('minutes')} aside={data.length > 1 && (
            <select className="field w-auto max-w-64" aria-label={t('minutes')} value={meeting.id} onChange={(e) => setChosen(Number(e.target.value))}>
              {data.map((m) => <option key={m.id} value={m.id}>{pick(m, 'title')} ({fmtTime(lang, m.created_at)})</option>)}
            </select>)}>
            <Minutes meeting={meeting} />
          </Card>
          {role === 'coordinator' && <Transcript meeting={meeting} />}
        </div>)}
    </div>
  )
}

function Minutes({ meeting }: { meeting: Meeting }) {
  const { t, pick, lang, role, fail, say, refresh } = useApp()
  const of = (k: string) => meeting.items.filter((i) => i.kind === k)
  return (
    <div className="grid gap-5 px-5 pb-5">
      <p className="text-[13px] text-soft">{pick(meeting, 'title')} ({fmtTime(lang, meeting.created_at)}). {t('minutesSent')}</p>
      <div className="grid gap-2"><h3 className="font-semibold">{t('decisions')}</h3>
        {of('decision').length ? <ul className="grid list-disc gap-1.5 ps-5">{of('decision').map((i) => <li key={i.id}>{pick(i, 'text')}</li>)}</ul> : <p className="text-soft">{t('noneFound')}</p>}</div>
      <div className="grid gap-2"><h3 className="font-semibold">{t('actions')}</h3>
        {!of('action').length && <p className="text-soft">{t('noneFound')}</p>}
        <ul className="divide-y divide-line rounded-lg border border-line empty:hidden">{of('action').map((i) => (
          <li key={i.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
            <div className="min-w-48 flex-1"><p>{pick(i, 'text')}</p>
              <p className="text-[13px] text-soft">{pick(i, 'name')}{i.due_date && ` (${fmtDay(lang, i.due_date)})`}</p></div>
            {i.task_code ? <Badge tone="good">{i.task_code}</Badge> : role === 'coordinator' && i.owner_id && (
              <button className="btn" onClick={() => api<{ code: string }>(`/meetings/items/${i.id}/plan`, {}).then((r) => { say(`${t('addToPlan')}: ${r.code}`); refresh() }, fail)}><Plus {...icon} />{t('addToPlan')}</button>)}
          </li>))}</ul></div>
    </div>
  )
}

function Transcript({ meeting }: { meeting: Meeting }) {
  const { t, pick } = useApp()
  return (
    <Card title={t('transcript')}>
      <ul className="grid max-h-96 gap-3 overflow-y-auto px-5 pb-5">{meeting.lines.map((l) => (
        <li key={l.id} className={l.quarantined ? 'rounded-lg bg-bad-bg px-3 py-2 text-bad-ink' : ''}>
          <span className="text-[13px] font-medium"><bdi>{pick(l, 'name') || l.speaker}</bdi></span><p dir="auto">{pick(l, 'text')}</p>
          {!!l.quarantined && <p className="mt-1 flex items-center gap-1.5 text-[13px] font-medium"><ShieldAlert {...icon} size={14} />{t('quarantined')}</p>}
        </li>))}</ul>
    </Card>
  )
}

function Call({ onDone }: { onDone: (id: number) => void }) {
  const { t, pick, lang, fail, refresh } = useApp()
  const { data: script } = useLoad<ScriptLine[]>('/meetings/script')
  const [live, setLive] = useState(false)
  const [played, setPlayed] = useState(0)
  const [lines, setLines] = useState<Line[]>([])
  const [mic, setMic] = useState(false)
  const [busy, setBusy] = useState(false)
  const box = useRef<HTMLUListElement>(null)
  const speech = useRef<SpeechLike | null>(null)

  useEffect(() => {
    if (!live || !script || played >= script.length) return
    const id = setTimeout(() => { setLines((l) => [...l, script[played]]); setPlayed(played + 1) }, played ? 1700 : 500)
    return () => clearTimeout(id)
  }, [live, played, script])
  useEffect(() => { box.current?.scrollTo({ top: box.current.scrollHeight }) }, [lines])
  useEffect(() => () => speech.current?.stop(), [])

  function toggleMic() {
    if (mic) return speech.current?.stop()
    const w = window as unknown as Record<string, (new () => SpeechLike) | undefined>
    const Speech = w.SpeechRecognition ?? w.webkitSpeechRecognition
    if (!Speech) return alertMic('micMissing')
    const s = new Speech()
    s.lang = lang === 'ar' ? 'ar-SA' : 'en-US'
    s.continuous = true
    s.onresult = (e) => {
      const said = e.results[e.results.length - 1][0].transcript.trim()
      if (said) setLines((l) => [...l, { member_id: 1, name_ar: 'نورة القحطاني', name_en: 'Noura Alqahtani', text_ar: said, text_en: said, mine: true }])
    }
    s.onerror = (e) => { if (e.error === 'not-allowed') alertMic('micDenied') }
    s.onend = () => setMic(false)
    speech.current = s
    s.start()
    setMic(true)
  }
  const { setToast } = useApp()
  const alertMic = (k: 'micMissing' | 'micDenied') => setToast({ text: t(k), bad: true })

  async function finish() {
    speech.current?.stop()
    setBusy(true)
    try {
      const m = await api<Meeting>('/meetings/call', { script_lines: played, extra: lines.filter((l) => l.mine).map((l) => ({ speaker: l.name_en, text: l.text_en })) })
      setLive(false); setPlayed(0); setLines([])
      onDone(m.id)
      refresh()
    } catch (e) { fail(e) } finally { setBusy(false) }
  }

  const people = (script ?? []).filter((l, i, a) => a.findIndex((x) => x.member_id === l.member_id) === i)
  const speaking = lines[lines.length - 1]
  return (
    <Card title={pick({ x_ar: 'متابعة تجربة خط 3', x_en: 'Line 3 pilot check-in' }, 'x')} aside={live && <Badge tone="bad"><span className="size-2 rounded-full bg-bad" />{t('live')}</Badge>}>
      <div className="grid gap-4 px-5 pb-5">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">{people.map((p) => {
          const on = live && speaking?.member_id === p.member_id
          return (
            <div key={p.name_en} className={`grid h-24 place-content-center justify-items-center gap-1.5 rounded-lg border-2 bg-sunken px-2 text-center ${on ? 'border-good' : 'border-transparent'}`}>
              <span className="grid size-10 place-items-center rounded-full bg-card font-semibold">{pick(p, 'name')[0]}</span>
              <span className="max-w-full truncate text-[13px]">{pick(p, 'name')}</span>
            </div>)
        })}</div>
        {!live ? <><p className="max-w-[60ch] text-soft">{t('callIdle')}</p>
          <button className="btn btn-primary justify-self-start" disabled={!script} onClick={() => setLive(true)}><Phone {...icon} />{t('startCall')}</button></> : <>
          <ul ref={box} aria-live="polite" className="grid h-56 content-start gap-3 overflow-y-auto rounded-lg border border-line p-4">{lines.map((l, i) => (
            <li key={i}><span className="text-[13px] font-medium text-soft">{l.mine ? t('you') : pick(l, 'name')}</span><p dir="auto">{pick(l, 'text')}</p></li>))}</ul>
          <div className="flex flex-wrap gap-2">
            <button className="btn btn-primary" disabled={busy || !lines.length} onClick={finish}>{t('endCall')}</button>
            <button className="btn" aria-pressed={mic} onClick={toggleMic}>{mic ? <MicOff {...icon} /> : <Mic {...icon} />}{t(mic ? 'micOff' : 'micOn')}</button>
          </div></>}
      </div>
    </Card>
  )
}

type SpeechLike = {
  lang: string; continuous: boolean; start(): void; stop(): void
  onresult: (e: { results: { [i: number]: { transcript: string } }[] }) => void
  onerror: (e: { error: string }) => void; onend: () => void
}

function Paste({ onDone }: { onDone: (id: number) => void }) {
  const { t, fail, refresh } = useApp()
  const [title, setTitle] = useState('')
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  async function submit(e: React.FormEvent) {
    e.preventDefault()
    const lines = text.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
      const m = /^([^:]{1,60}):\s*(.+)$/.exec(l)
      return m ? { speaker: m[1].trim(), text: m[2] } : { speaker: '?', text: l }
    })
    setBusy(true)
    try {
      const m = await api<Meeting>('/meetings/transcript', { title, lines })
      setTitle(''); setText('')
      onDone(m.id)
      refresh()
    } catch (err) { fail(err) } finally { setBusy(false) }
  }
  return (
    <Card title={t('pasteTranscript')}>
      <form onSubmit={submit} className="grid gap-3 px-5 pb-5">
        <input className="field" dir={title ? 'auto' : undefined} maxLength={160} value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t('meetingTitle')} aria-label={t('meetingTitle')} />
        <textarea className="field" dir={text ? 'auto' : undefined} rows={4} required value={text} onChange={(e) => setText(e.target.value)} placeholder={t('pasteHint')} aria-label={t('transcript')} />
        <button className="btn justify-self-start" disabled={busy}>{t('extract')}</button>
      </form>
    </Card>
  )
}
