import { Ban, Check, FileText, SendHorizontal, ShieldAlert } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Card, icon } from '../components/ui'
import { api, download, type ChatMsg } from '../lib/api'
import { useApp, useLoad } from '../lib/app'
import { toolText } from '../lib/i18n'

const PROMPTS = {
  ar: ['وش وضع المشروع؟', 'اكتب لي تقرير وورد عن أداء الفريق', 'أرسل رابط المهمة لعمر'],
  en: ['What is the project status?', 'Generate a Word status report', "Send Omar his task link"],
}

export function Agent() {
  return <Card className="mx-auto h-[calc(100dvh-10.5rem)] min-h-[26rem] max-lg:h-[calc(100dvh-17rem)] max-sm:h-[calc(100dvh-20rem)] max-w-4xl"><ChatPanel /></Card>
}

export function ChatPanel() {
  const { t, lang, role, fail, refresh } = useApp()
  const { data } = useLoad<ChatMsg[]>('/chat')
  const [text, setText] = useState('')
  const [pending, setPending] = useState<string | null>(null)
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }) }, [data, pending])
  useEffect(() => { setPending(null) }, [data])

  async function send(message: string) {
    message = message.trim()
    if (!message || pending) return
    setPending(message)
    setText('')
    try {
      await api('/chat', { message, lang })
      refresh()
    } catch (e) { setPending(null); setText(message); fail(e) }
  }

  return (
    <div className="flex min-h-0 grow flex-col">
      <div aria-live="polite" className="flex min-h-0 grow flex-col gap-4 overflow-y-auto p-5">
        {data && !data.length && !pending && <p className="max-w-[48ch] text-soft">{t('chatEmpty')}</p>}
        {data?.map((m) => <Message key={m.id} m={m} />)}
        {pending && <><Bubble>{pending}</Bubble><p className="text-soft">{t('thinking')}</p></>}
        <div ref={end} />
      </div>
      <div className="grid gap-3 border-t border-line p-4">
        <div className="flex gap-2 overflow-x-auto">
          {PROMPTS[lang].slice(0, role === 'viewer' ? 1 : 3).map((p) => <button key={p} className="btn h-8 font-normal text-soft" onClick={() => send(p)}>{p}</button>)}
        </div>
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); send(text) }}>
          <input className="field" dir={text ? 'auto' : undefined} value={text} maxLength={2000} onChange={(e) => setText(e.target.value)} placeholder={t('chatPlaceholder')} aria-label={t('chatPlaceholder')} />
          <button className="btn btn-primary px-3" disabled={!text.trim() || !!pending} aria-label={t('send')}><SendHorizontal {...icon} className="flip" /></button>
        </form>
      </div>
    </div>
  )
}

function Bubble({ children }: { children: string }) {
  return <p dir="auto" className="max-w-[80%] self-end rounded-xl bg-sunken px-4 py-2.5 whitespace-pre-line">{children}</p>
}

function Message({ m }: { m: ChatMsg }) {
  const { t, pick, lang, fail } = useApp()
  if (m.role === 'user') return <Bubble>{m.text_ar}</Bubble>
  if (m.blocked) return (
    <div className="flex max-w-[90%] gap-3 rounded-xl bg-bad-bg px-4 py-3 text-bad-ink"><ShieldAlert {...icon} size={18} className="mt-1 shrink-0" /><p>{pick(m, 'text')}</p></div>
  )
  return (
    <div className="grid max-w-[92%] gap-2.5">
      {m.trace.map((s, i) => (
        <details key={i} className="text-[13px] text-soft">
          <summary className="inline-flex items-center gap-2">
            {s.status === 'ok' ? <Check {...icon} size={14} className="text-good" /> : <Ban {...icon} size={14} className="text-bad" />}{toolText(lang, s.tool)}
          </summary>
          <pre dir="ltr" className="mt-1.5 overflow-x-auto rounded-lg bg-sunken p-3 text-start font-mono">{s.tool}({JSON.stringify(s.args)})</pre>
        </details>
      ))}
      <p className="whitespace-pre-line">{pick(m, 'text')}</p>
      {m.report_id && (
        <button onClick={() => download(m.report_id!, m.report_lang ?? undefined).catch(fail)}
          className="flex items-center gap-3 rounded-lg border border-line px-4 py-3 text-start transition-colors hover:bg-sunken">
          <FileText {...icon} size={22} className="shrink-0 text-good" />
          <span className="me-4 grow"><span className="block font-medium">{pick(m, 'report')}</span><span className="block text-[13px] text-soft"><bdi>.docx</bdi> {m.report_lang === 'ar' ? 'العربية' : 'English'}</span></span>
          <span className="font-medium">{t('download')}</span>
        </button>
      )}
    </div>
  )
}
