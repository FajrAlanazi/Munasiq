import { FileDown } from 'lucide-react'
import { useState } from 'react'
import { api, download, type Report } from '../lib/api'
import { useApp } from '../lib/app'
import type { Lang } from '../lib/i18n'
import { Dialog, icon } from './ui'

const KINDS = ['weekly', 'risks', 'workload', 'custom'] as const

export function ReportDialog({ onClose }: { onClose: () => void }) {
  const { t, lang, slice, fail, refresh } = useApp()
  const [kind, setKind] = useState<(typeof KINDS)[number]>('weekly')
  const [out, setOut] = useState<Lang>(lang)
  const [prompt, setPrompt] = useState('')
  const [busy, setBusy] = useState(false)
  const filtered = Object.values(slice).some(Boolean)

  async function create(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    try {
      const n = (v: string) => (v ? Number(v) : null)
      const r = await api<Report>('/reports', { kind, lang: out, prompt, phase: n(slice.phase), member: n(slice.member), priority: slice.priority || null, weeks: n(slice.weeks) })
      await download(r.id)
      refresh()
      onClose()
    } catch (err) { fail(err); setBusy(false) }
  }

  return (
    <Dialog title={t('exportWord')} onClose={onClose}>
      <form onSubmit={create} className="grid gap-4 p-5">
        <fieldset className="grid gap-2">
          {KINDS.map((k) => (
            <label key={k} className={`flex cursor-pointer items-start gap-3 rounded-lg border px-3 py-2.5 ${k === kind ? 'border-good bg-sunken' : 'border-line'}`}>
              <input type="radio" name="kind" checked={k === kind} onChange={() => setKind(k)} className="mt-1.5 accent-good" />
              <span><span className="block font-medium">{t(`r_${k}`)}</span><span className="block text-[13px] text-soft">{t(`rd_${k}`)}</span></span>
            </label>
          ))}
        </fieldset>
        {kind === 'custom' && <textarea className="field" rows={3} required maxLength={500} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder={t('customPrompt')} aria-label={t('rd_custom')} />}
        <label className="grid gap-1.5"><span className="font-medium">{t('reportLang')}</span>
          <select className="field" value={out} onChange={(e) => setOut(e.target.value as Lang)}><option value="ar">العربية</option><option value="en">English</option></select>
        </label>
        {filtered && <p className="text-[13px] text-soft">{t('filtersApply')}</p>}
        <button className="btn btn-primary" disabled={busy}><FileDown {...icon} />{t(busy ? 'creating' : 'createReport')}</button>
      </form>
    </Dialog>
  )
}
