import { AlertTriangle, CheckCircle2, CircleDashed, OctagonAlert, PlayCircle, X } from 'lucide-react'
import { useEffect, useRef, type ReactNode } from 'react'
import { toUrl, type Status, type Task } from '../lib/api'
import { useApp } from '../lib/app'
import { errorText } from '../lib/i18n'

export const icon = { size: 16, strokeWidth: 1.75, 'aria-hidden': true } as const
const tones = {
  good: 'bg-good-bg text-good-ink', warn: 'bg-warn-bg text-warn-ink', bad: 'bg-bad-bg text-bad-ink', plain: 'bg-sunken text-soft',
}
export type Tone = keyof typeof tones

export function Badge({ tone = 'plain', children }: { tone?: Tone; children: ReactNode }) {
  return <span className={`inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-[13px] font-medium xl:whitespace-nowrap ${tones[tone]}`}>{children}</span>
}

const statusLook = {
  done: ['good', CheckCircle2], in_progress: ['plain', PlayCircle], todo: ['plain', CircleDashed], blocked: ['bad', OctagonAlert],
} as const
export function StatusBadge({ status }: { status: Status }) {
  const { t } = useApp()
  const [tone, Icon] = statusLook[status]
  return <Badge tone={tone}><Icon {...icon} size={14} />{t(status)}</Badge>
}

export function RiskBadge({ task }: { task: Task }) {
  const { t } = useApp()
  if (task.risk === 'none') return <span className="text-muted">-</span>
  if (task.risk === 'low') return <Badge tone="good">{t('riskLow')}</Badge>
  return (
    <Badge tone={task.risk === 'high' ? 'bad' : 'warn'}>
      <AlertTriangle {...icon} size={14} />{t(task.risk === 'high' ? 'riskHigh' : 'riskMedium')}
    </Badge>
  )
}

export function Card({ title, sub, aside, children, className = '' }: { title?: string; sub?: string; aside?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`card flex min-w-0 flex-col ${className}`}>
      {title && (
        <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-5 pt-4 pb-3">
          <div>
            <h2 className="text-[15px] font-semibold">{title}</h2>
            {sub && <p className="text-[13px] text-soft">{sub}</p>}
          </div>
          {aside}
        </header>
      )}
      {children}
    </section>
  )
}

export function State({ error }: { error: string | null }) {
  const { lang, t, refresh } = useApp()
  if (!error) return <div role="status" aria-label={t('loading')} className="grid gap-4">{[96, 280, 200].map((h) => <div key={h} className="card bg-sunken" style={{ height: h }} />)}</div>
  return (
    <div role="alert" className="card flex flex-col items-start gap-3 p-6">
      <p>{errorText(lang, error)}</p>
      <button className="btn" onClick={refresh}>{t('retry')}</button>
    </div>
  )
}

export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const { t } = useApp()
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { ref.current?.showModal() }, [])
  return (
    <dialog ref={ref} onClose={onClose} onClick={(e) => e.target === ref.current && ref.current?.close()}
      className="card m-auto w-[min(520px,calc(100vw-32px))] text-ink backdrop:bg-black/50">
      <header className="flex items-center justify-between border-b border-line px-5 py-3">
        <h2 className="text-[16px] font-semibold">{title}</h2>
        <button className="btn border-transparent px-2" aria-label={t('close')} onClick={() => ref.current?.close()}><X {...icon} /></button>
      </header>
      {children}
    </dialog>
  )
}

export function Footer() {
  const { t } = useApp()
  return <footer className="border-t border-line px-4 py-3 text-center text-[13px] text-soft sm:px-6">{t('copyright')}</footer>
}

export function Mark({ size = 28 }: { size?: number }) {
  return <img src={toUrl('/favicon.svg')} width={size} height={size} alt="" />
}
