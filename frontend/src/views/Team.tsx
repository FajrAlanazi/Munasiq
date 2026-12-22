import { Send } from 'lucide-react'
import { useRef, useState } from 'react'
import { Card, RiskBadge, State, StatusBadge, icon } from '../components/ui'
import { api, type Directory, type Task } from '../lib/api'
import { fmtDay, useApp, useLoad } from '../lib/app'

const chip = (x: Task) => x.status === 'done' ? 'border border-line bg-card text-soft' : x.risk === 'high' ? 'bg-bad-bg text-bad-ink' : x.risk === 'medium' ? 'bg-warn-bg text-warn-ink' : 'bg-good-bg text-good-ink'

export function Team() {
  const { t, pick, lang, role, say, fail, refresh } = useApp()
  const { data, error } = useLoad<Directory>('/directory')
  const [chosen, setChosen] = useState(6)
  const [busy, setBusy] = useState(0)
  const card = useRef<HTMLDivElement>(null)
  if (!data) return <State error={error} />
  const person = data.members.find((m) => m.id === chosen) ?? data.members[0]
  const open = data.tasks.filter((x) => x.assignee_id === person.id && x.status !== 'done')

  function choose(id: number) {
    setChosen(id)
    // the card sits under the list on smaller screens, so bring it up
    if (innerWidth < 1536) requestAnimationFrame(() => card.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }))
  }
  const chips = (list: Task[]) => list.map((x) => (
    <span key={x.id} title={`${pick(x, 'title')}: ${t(x.status)}`} className={`rounded-md px-2 py-0.5 text-[13px] font-medium ${chip(x)}`}><bdi>{x.code}</bdi></span>
  ))

  async function send(x: Task) {
    setBusy(x.id)
    try {
      await api('/emails', { member_id: x.assignee_id, task_id: x.id, kind: x.status === 'blocked' ? 'blocker_followup' : 'nudge' })
      say(`${t('sent')}: ${x.code}، ${pick(x, 'name')}`.replace('،', lang === 'ar' ? '،' : ','))
      refresh()
    } catch (e) { fail(e) } finally { setBusy(0) }
  }

  return (
    <div className="grid items-start gap-4 2xl:grid-cols-[minmax(0,1fr)_400px]">
      <Card title={t('team')} sub={t('matrixHint')}>
        <div className="px-2 pb-3">
          <ul className="md:hidden">{data.members.map((m) => (
            <li key={m.id} className="border-t border-line">
              <button className={`grid w-full gap-2 rounded-lg px-3 py-3 text-start ${m.id === person.id ? 'bg-sunken' : ''}`} aria-pressed={m.id === person.id} onClick={() => choose(m.id)}>
                <span><span className="block font-medium">{pick(m, 'name')}</span><span className="block text-[13px] text-soft">{pick(m, 'role')}</span></span>
                <span className="flex flex-wrap gap-1.5">{chips(data.tasks.filter((x) => x.assignee_id === m.id))}</span>
              </button>
            </li>))}</ul>
          <table className="w-full border-collapse max-md:hidden">
            <thead><tr><th className="th">{t('member')}</th>{data.phases.map((p) => <th key={p.id} className="th">{pick(p, 'name')}</th>)}</tr></thead>
            <tbody>{data.members.map((m) => (
              <tr key={m.id} className={m.id === person.id ? 'bg-sunken' : ''}>
                <td className="td">
                  <button className="text-start" aria-pressed={m.id === person.id} onClick={() => choose(m.id)}>
                    <span className="block font-medium">{pick(m, 'name')}</span><span className="block text-[13px] text-soft">{pick(m, 'role')}</span>
                  </button>
                </td>
                {data.phases.map((p) => (
                  <td key={p.id} className="td">
                    <div className="flex flex-wrap gap-1.5">
                      {chips(data.tasks.filter((x) => x.assignee_id === m.id && x.workstream_id === p.id))}
                    </div>
                  </td>
                ))}
              </tr>))}</tbody>
          </table>
          <div className="flex flex-wrap gap-x-5 gap-y-1 px-3 pt-3 text-[13px] text-soft">
            {([['bg-good-bg', 'onPlan'], ['bg-warn-bg', 'riskMedium'], ['bg-bad-bg', 'riskHigh'], ['bg-card', 'done']] as const).map(([c, k]) => (
              <span key={k} className="flex items-center gap-2"><span className={`size-3 rounded-sm border border-line ${c}`} />{k.startsWith('risk') ? `${t('risk')}: ${t(k)}` : t(k)}</span>
            ))}
          </div>
        </div>
      </Card>

      <div ref={card} className="min-w-0 scroll-mt-16"><Card>
        <div className="border-b border-line px-5 py-4">
          <h2 className="text-[17px] font-semibold">{pick(person, 'name')}</h2>
          <p className="text-soft">{pick(person, 'role')}</p>
          <p className="mt-2"><span className="text-soft">{t('scope')}: </span>{pick(person, 'scope')}</p>
          <p className="text-soft"><bdi dir="ltr">{person.email}</bdi></p>
        </div>
        <div className="grid gap-3 p-5 md:grid-cols-2 2xl:grid-cols-1">
          <h3 className="col-span-full font-medium">{t('openTasks')}</h3>
          {!open.length && <p className="text-soft">{t('noOpen')}</p>}
          {open.map((x) => (
            <div key={x.id} className="grid content-start gap-2 rounded-lg border border-line p-3">
              <div className="font-medium">{pick(x, 'title')}</div>
              <div className="flex flex-wrap items-center gap-2 text-[13px] text-soft"><StatusBadge status={x.status} /><RiskBadge task={x} /><span>{t('due')} {fmtDay(lang, x.due_date)}</span></div>
              {x.status === 'blocked' && pick(x, 'blocker') && <p className="text-[13px] text-soft">{pick(x, 'blocker')}</p>}
              {role === 'coordinator' && <button className="btn justify-self-start" disabled={busy === x.id} onClick={() => send(x)}><Send {...icon} className="flip" />{t('sendLink')}</button>}
            </div>
          ))}
        </div>
      </Card></div>
    </div>
  )
}
