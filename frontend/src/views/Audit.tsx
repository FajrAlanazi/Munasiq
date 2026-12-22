import { Link2, ShieldAlert } from 'lucide-react'
import { useState } from 'react'
import { Badge, Card, State, icon } from '../components/ui'
import type { AuditEntry } from '../lib/api'
import { fmtTime, useApp, useLoad } from '../lib/app'
import { eventText } from '../lib/i18n'

const FILTERS = {
  filterAll: () => true,
  filterBlocked: (e: AuditEntry) => e.severity !== 'info',
  filterAgent: (e: AuditEntry) => e.event.startsWith('agent.'),
}

export function Audit() {
  const { t, lang } = useApp()
  const { data, error } = useLoad<{ chain: { ok: boolean; checked: number; broken_at: number | null }; entries: AuditEntry[] }>('/audit')
  const [filter, setFilter] = useState<keyof typeof FILTERS>('filterAll')
  if (!data) return <State error={error} />
  const { chain } = data
  return (
    <div className="grid gap-4">
      <div className={`flex flex-wrap items-center gap-3 rounded-xl px-5 py-4 ${chain.ok ? 'bg-good-bg text-good-ink' : 'bg-bad-bg text-bad-ink'}`}>
        {chain.ok ? <Link2 {...icon} size={20} /> : <ShieldAlert {...icon} size={20} />}
        <strong className="font-semibold">{chain.ok ? t('chainOk') : `${t('chainBroken')} ${chain.broken_at}`}</strong>
        <span>{t('chainSub')}</span>
        <span className="ms-auto"><bdi>{chain.checked}</bdi> {t('entries')}</span>
      </div>
      <Card title={t('audit')} aside={
        <div className="flex flex-wrap gap-1">{(Object.keys(FILTERS) as (keyof typeof FILTERS)[]).map((f) => (
          <button key={f} aria-pressed={f === filter} onClick={() => setFilter(f)} className={`btn h-8 ${f === filter ? 'bg-sunken' : 'border-transparent font-normal text-soft'}`}>{t(f)}</button>))}</div>}>
        <div className="overflow-x-auto px-2 pb-2">
          <table className="w-full min-w-[980px] border-collapse">
            <thead><tr>{(['time', 'event', 'actor', 'target', 'details', 'hash'] as const).map((k) => <th key={k} className="th">{t(k)}</th>)}</tr></thead>
            <tbody>{data.entries.filter(FILTERS[filter]).map((e) => (
              <tr key={e.seq}>
                <td className="td whitespace-nowrap text-soft">{fmtTime(lang, e.ts)}</td>
                <td className="td"><Badge tone={e.severity === 'critical' ? 'bad' : e.severity === 'warning' ? 'warn' : 'plain'}>{eventText(lang, e.event)}</Badge></td>
                <td className="td whitespace-nowrap"><bdi>{e.actor}</bdi></td>
                <td className="td"><bdi>{e.target}</bdi></td>
                <td className="td max-w-md"><bdi dir="ltr" className="block truncate font-mono text-[13px] text-soft" title={JSON.stringify(e.detail)}>{Object.keys(e.detail).length ? JSON.stringify(e.detail) : ''}</bdi></td>
                <td className="td"><bdi dir="ltr" className="font-mono text-[13px] text-soft" title={e.hash}>{e.hash.slice(0, 10)}</bdi></td>
              </tr>))}</tbody>
          </table>
        </div>
      </Card>
    </div>
  )
}
