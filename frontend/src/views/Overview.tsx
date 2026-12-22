import { CalendarCheck2, Gauge, ListChecks, TimerReset, TrendingDown, TrendingUp, X } from 'lucide-react'
import { useState } from 'react'
import { Donut, Spark, Trend, Workload } from '../components/charts'
import { Badge, Card, RiskBadge, State, StatusBadge, icon } from '../components/ui'
import { api, type Directory, type Kpi, type Overview as Data, type Task } from '../lib/api'
import { NO_SLICE, fmtDay, fmtLeft, useApp, useLoad, type Slice } from '../lib/app'

export function Overview() {
  const { slice } = useApp()
  const query = new URLSearchParams(Object.entries(slice).filter(([, v]) => v)).toString()
  const { data, error } = useLoad<Data>(`/overview${query && `?${query}`}`)
  return (
    <div className="grid gap-4">
      <Slicers project={data?.project} />
      {!data ? <State error={error} /> : <>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{data.kpis.map((k) => <KpiCard key={k.key} kpi={k} />)}</div>
        {/* one grid, so a tablet can pair workload with the donut and give the table the full width */}
        <div className="grid gap-4 md:grid-cols-20">
          <TrendCard data={data} className="md:col-span-20 xl:col-span-12" />
          <WorkloadCard data={data} className="md:col-span-11 xl:col-span-8" />
          <BreakdownCard data={data} className="md:col-span-9 xl:order-last xl:col-span-5" />
          <Milestones tasks={data.tasks} className="md:col-span-20 xl:col-span-15" />
        </div>
      </>}
    </div>
  )
}

type CardProps = { data: Data; className: string }
function TrendCard({ data, className }: CardProps) {
  const { t } = useApp()
  return <Card className={className} title={t('trend')}><Trend data={data.trend} /></Card>
}
function WorkloadCard({ data, className }: CardProps) {
  const { t } = useApp()
  return <Card className={className} title={t('workload')} sub={t('workloadSub')}><Workload data={data.workload} /></Card>
}
function BreakdownCard({ data, className }: CardProps) {
  const { t } = useApp()
  return <Card className={className} title={t('breakdown')}><Donut data={data.breakdown} /></Card>
}

function Slicers({ project }: { project?: Data['project'] }) {
  const { t, pick, slice, setSlice } = useApp()
  const { data } = useLoad<Directory>('/directory')
  const active = Object.values(slice).some(Boolean)
  const select = (key: keyof Slice, label: string, all: string, options: [string, string][]) => (
    <label className="grid min-w-0 gap-1 text-[13px] text-soft xl:w-44">{label}
      <select className="field text-[14px]" value={slice[key]} onChange={(e) => setSlice({ ...slice, [key]: e.target.value })}>
        <option value="">{all}</option>
        {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    </label>
  )
  return (
    <div className="card grid grid-cols-2 items-end gap-3 px-5 py-4 md:grid-cols-4 xl:flex">
      <div className="col-span-full self-center xl:me-auto">
        <div className="text-[15px] font-semibold">{project && pick(project, 'name')}</div>
        <div className="text-[13px] text-soft">{project && pick(project, 'client')}</div>
      </div>
      {select('phase', t('phase'), t('all'), (data?.phases ?? []).map((p) => [String(p.id), pick(p, 'name')]))}
      {select('member', t('role'), t('all'), (data?.members ?? []).map((m) => [String(m.id), pick(m, 'role')]))}
      {select('priority', t('priority'), t('all'), (['critical', 'high', 'medium', 'low'] as const).map((p) => [p, t(p)]))}
      {select('weeks', t('timeframe'), t('wholeProject'), [['4', t('weeks4')], ['8', t('weeks8')]])}
      {active && <button className="btn px-2.5" onClick={() => setSlice(NO_SLICE)} aria-label={t('clear')} title={t('clear')}><X {...icon} /></button>}
    </div>
  )
}

const look = { completion: ListChecks, spi: Gauge, on_time: CalendarCheck2, resolution: TimerReset }

function KpiCard({ kpi }: { kpi: Kpi }) {
  const { t, lang } = useApp()
  const Icon = look[kpi.key]
  const pct = kpi.key === 'completion' || kpi.key === 'on_time'
  const { value, delta } = kpi
  const better = !delta ? null : kpi.key === 'resolution' ? delta < 0 : delta > 0
  const Arrow = (delta ?? 0) > 0 ? TrendingUp : TrendingDown
  const signed = delta === null ? '' : `${delta > 0 ? '+' : '-'}${Math.abs(delta)}`
  return (
    <section className="card p-5">
      <div className="flex items-center gap-2 text-soft"><Icon {...icon} size={18} /><h2 className="font-medium">{t(kpi.key)}</h2></div>
      <div className="mt-2 flex items-end justify-between gap-3">
        <div className="flex items-baseline gap-1.5">
          <bdi dir="ltr" className="text-[32px] leading-tight font-semibold">{value === null ? '-' : kpi.key === 'spi' ? value.toFixed(2) : value}{value !== null && pct && '%'}</bdi>
          {kpi.key === 'resolution' && value !== null && <span className="text-soft">{t('daysUnit')}</span>}
        </div>
        <Spark values={kpi.spark} tone={better === false ? 'var(--bad)' : 'var(--good)'} />
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2 text-[13px] text-soft">
        {better === null
          ? <Badge>{t('noChange')}</Badge>
          : <Badge tone={better ? 'good' : 'bad'}><Arrow {...icon} size={14} /><bdi dir="ltr">{signed}</bdi>{pct ? t('points') : kpi.key === 'resolution' ? t('daysUnit') : ''}</Badge>}
        <span lang={lang}>{t('vsWeek')}</span>
      </div>
    </section>
  )
}

const slaTone = (task: Task) => (task.status === 'done' ? '' : task.days_left < 0 ? 'bg-bad-bg text-bad-ink' : task.days_left <= 3 ? 'bg-warn-bg text-warn-ink' : 'bg-good-bg text-good-ink')
function Progress({ task, wide }: { task: Task; wide?: boolean }) {
  return (
    <div className="flex items-center gap-2.5">
      <div className={`h-1.5 overflow-hidden rounded-full bg-sunken ${wide ? 'grow' : 'w-20 max-2xl:w-12'}`}><div className={`h-full rounded-full ${task.risk === 'high' ? 'bg-bad' : 'bg-good'}`} style={{ width: `${task.progress}%` }} /></div>
      <bdi dir="ltr">{task.progress}%</bdi>
    </div>
  )
}
const RANK = { high: 0, medium: 1, low: 2, none: 3 }

function Milestones({ tasks, className }: { tasks: Task[]; className: string }) {
  const { t, pick, lang, role, fail, refresh } = useApp()
  const [openOnly, setOpenOnly] = useState(true)
  const [all, setAll] = useState(false)
  const shown = tasks.filter((x) => !openOnly || x.status !== 'done').sort((a, b) => RANK[a.risk] - RANK[b.risk] || a.days_left - b.days_left)
  const reason = (x: Task) => ({ overdue: t('overdue'), blocked: t('blockedReason'), dependency_blocked: t('dependency_blocked'), behind_plan: t('behind_plan'), due_soon: t('due_soon') })[x.reason]
  const rows = all ? shown : shown.slice(0, 6)
  const riskCell = (x: Task) => (
    <>
      <RiskBadge task={x} />
      {x.status === 'blocked' && role === 'coordinator'
        ? <button className="btn h-7 px-2 text-[13px]" onClick={() => api(`/tasks/${x.id}/unblock`, {}).then(refresh, fail)}>{t('unblock')}</button>
        : <span className="text-[13px] text-soft">{reason(x)}</span>}
    </>
  )
  return (
    <Card className={className} title={t('milestones')} aside={
      <label className="flex cursor-pointer items-center gap-2 text-soft"><input type="checkbox" className="size-4 accent-good" checked={openOnly} onChange={(e) => setOpenOnly(e.target.checked)} />{t('openOnly')}</label>}>
      {!shown.length ? <p className="px-5 pb-6 text-soft">{t('noMatch')}</p> : (
        <div className="px-2 pb-2">
          <ul className="md:hidden">{rows.map((x) => (
            <li key={x.id} className="grid gap-2 border-t border-line px-3 py-3.5">
              <div className="flex items-start justify-between gap-3">
                <div><div className="font-medium">{pick(x, 'title')}</div><div className="text-[13px] text-soft"><bdi>{x.code}</bdi>{lang === 'ar' ? '، ' : ', '}{pick(x, 'name')}</div></div>
                {x.status !== 'done' && <span className={`shrink-0 rounded-md px-2 py-0.5 text-[13px] font-medium ${slaTone(x)}`}>{fmtLeft(lang, x.days_left)}</span>}
              </div>
              <Progress task={x} wide />
              <div className="flex flex-wrap items-center gap-2"><StatusBadge status={x.status} />{riskCell(x)}</div>
            </li>))}</ul>
          <table className="w-full border-collapse max-md:hidden">
            <thead><tr>{(['task', 'owner', 'due', 'sla', 'progress', 'status', 'risk'] as const).map((k) => <th key={k} className="th">{t(k)}</th>)}</tr></thead>
            <tbody>{rows.map((x) => (
              <tr key={x.id}>
                <td className="td">
                  <div className="font-medium">{pick(x, 'title')}</div>
                  <div className="text-[13px] text-soft"><bdi>{x.code}</bdi>{lang === 'ar' ? '، ' : ', '}{pick(x, 'phase')}</div>
                </td>
                <td className="td whitespace-nowrap">{pick(x, 'name')}</td>
                <td className="td whitespace-nowrap">{fmtDay(lang, x.due_date)}</td>
                <td className={`td whitespace-nowrap ${slaTone(x)}`}>{x.status === 'done' ? '-' : fmtLeft(lang, x.days_left)}</td>
                <td className="td"><Progress task={x} /></td>
                <td className="td md:max-xl:text-nowrap"><StatusBadge status={x.status} /></td>
                <td className="td"><div className="flex items-center gap-x-2 gap-y-1 max-2xl:flex-wrap">{riskCell(x)}</div></td>
              </tr>))}</tbody>
          </table>
          {shown.length > 6 && <button className="btn m-3" onClick={() => setAll(!all)}>{all ? t('showLess') : `${t('showAll')} (${shown.length})`}</button>}
        </div>)}
    </Card>
  )
}
