import { useState } from 'react'
import type { Load, Status, TrendPoint } from '../lib/api'
import { fmtDay, useApp } from '../lib/app'

export function Spark({ values, tone }: { values: (number | null)[]; tone: string }) {
  const real = values.filter((v): v is number => v !== null)
  if (real.length < 2) return null
  const lo = Math.min(...real), span = Math.max(...real) - lo || 1
  const pts = values.flatMap((v, i) => (v === null ? [] : [[4 + (i / (values.length - 1)) * 88, 28 - ((v - lo) / span) * 22]]))
  const [x, y] = pts[pts.length - 1]
  return (
    <svg viewBox="0 0 96 32" width={96} height={32} aria-hidden="true">
      <polyline points={pts.map((p) => p.join()).join(' ')} fill="none" stroke="var(--plan)" strokeWidth={1.75} strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={x} cy={y} r={3.5} fill={tone} stroke="var(--card)" strokeWidth={1.5} />
    </svg>
  )
}

const W = 640, L = 46, R = 12, TOP = 10, H = 190, STRIP = 222, SH = 34

// svg text follows the ltr chart, so Arabic dates need their own direction or day and month swap
const isolate = (s: string) => `\u2068${s}\u2069`

export function Trend({ data }: { data: TrendPoint[] }) {
  const { t, lang } = useApp()
  const [hover, setHover] = useState<number | null>(null)
  const x = (i: number) => L + (i / Math.max(data.length - 1, 1)) * (W - L - R)
  const y = (v: number) => TOP + (1 - v / 100) * (H - TOP)
  const maxB = Math.max(2, ...data.map((d) => d.blocked))
  const line = (k: 'planned' | 'completion') => data.map((d, i) => `${x(i).toFixed(1)},${y(d[k]).toFixed(1)}`).join(' ')
  const ticks = [0, 1, 2, 3, 4].map((n) => Math.round((n / 4) * (data.length - 1))).filter((n, i, a) => a.indexOf(n) === i)
  const point = hover === null ? null : data[hover]
  const barW = Math.max(3, Math.min(14, (W - L - R) / data.length - 2))

  return (
    <div className="flex grow flex-col px-5 pb-4">
      <div className="mb-2 flex min-h-6 flex-wrap items-center gap-x-5 gap-y-1 text-[13px] text-soft">
        <Swatch color="var(--good)" label={t('actual')} value={point && `${point.completion}%`} />
        <Swatch color="var(--plan)" label={t('planned')} value={point && `${point.planned}%`} dashed />
        <Swatch color="var(--bad)" label={t('openBlockers')} value={point && String(point.blocked)} />
        {point && <span className="ms-auto text-ink">{fmtDay(lang, point.day)}</span>}
      </div>
      {/* time runs left to right in both languages, like every other plan the team reads */}
      <svg viewBox={`0 0 ${W} 280`} className="w-full" role="img" aria-label={t('trend')} direction="ltr"
        onPointerLeave={() => setHover(null)}
        onPointerMove={(e) => {
          const box = e.currentTarget.getBoundingClientRect()
          const px = ((e.clientX - box.left) / box.width) * W
          setHover(Math.max(0, Math.min(data.length - 1, Math.round(((px - L) / (W - L - R)) * (data.length - 1)))))
        }}>
        {[0, 25, 50, 75, 100].map((v) => (
          <g key={v}>
            <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke="var(--line)" />
            <text x={L - 8} y={y(v) + 4} textAnchor="end" fontSize={12} fill="var(--muted)">{v}%</text>
          </g>
        ))}
        <polyline points={line('planned')} fill="none" stroke="var(--plan)" strokeWidth={2} strokeDasharray="5 4" />
        <polyline points={line('completion')} fill="none" stroke="var(--good)" strokeWidth={2.5} strokeLinejoin="round" />
        <line x1={L} x2={W - R} y1={STRIP + SH} y2={STRIP + SH} stroke="var(--line)" />
        <text x={L - 8} y={STRIP + 5} textAnchor="end" fontSize={12} fill="var(--muted)">{maxB}</text>
        <text x={L - 8} y={STRIP + SH + 4} textAnchor="end" fontSize={12} fill="var(--muted)">0</text>
        {data.map((d, i) => d.blocked > 0 && (
          <rect key={d.day} x={Math.min(x(i) - barW / 2, W - R - barW)} width={barW} y={STRIP + SH - (d.blocked / maxB) * SH} height={(d.blocked / maxB) * SH} rx={1.5} fill="var(--bad)" />
        ))}
        {ticks.map((i) => (
          <text key={i} x={x(i)} y={276} fontSize={12} fill="var(--muted)" textAnchor={i === 0 ? 'start' : i === data.length - 1 ? 'end' : 'middle'}>{isolate(fmtDay(lang, data[i].day))}</text>
        ))}
        {hover !== null && point && (
          <g>
            <line x1={x(hover)} x2={x(hover)} y1={TOP} y2={STRIP + SH} stroke="var(--muted)" />
            <circle cx={x(hover)} cy={y(point.planned)} r={4} fill="var(--plan)" stroke="var(--card)" strokeWidth={2} />
            <circle cx={x(hover)} cy={y(point.completion)} r={4.5} fill="var(--good)" stroke="var(--card)" strokeWidth={2} />
          </g>
        )}
      </svg>
    </div>
  )
}

function Swatch({ color, label, value, dashed }: { color: string; label: string; value?: string | null; dashed?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2">
      <svg width={16} height={4} aria-hidden="true"><line x1={0} x2={16} y1={2} y2={2} stroke={color} strokeWidth={3} strokeDasharray={dashed ? '5 3' : undefined} /></svg>
      {label}{value && <bdi className="font-semibold text-ink">{value}</bdi>}
    </span>
  )
}

export function Workload({ data }: { data: Load[] }) {
  const { t, pick } = useApp()
  const max = Math.max(1, ...data.map((d) => d.safe + d.at_risk))
  return (
    <div className="flex grow flex-col px-5 pb-5">
      <div className="mb-3 flex gap-5 text-[13px] text-soft">
        <Swatch color="var(--warn)" label={t('atRisk')} /><Swatch color="var(--mid)" label={t('onPlan')} />
      </div>
      <ul className="flex grow flex-col justify-between gap-2.5">
        {data.map((d) => {
          const total = Math.round((d.safe + d.at_risk) * 10) / 10
          const tip = `${pick(d, 'name')}: ${t('atRisk')} ${d.at_risk}, ${t('onPlan')} ${d.safe}`
          return (
            <li key={d.member_id} title={tip} className="grid grid-cols-[minmax(0,9.5rem)_1fr_2.5rem] items-center gap-3">
              <div className="min-w-0 leading-tight">
                <div className="truncate font-medium">{pick(d, 'name')}</div>
                <div className="truncate text-[13px] text-soft">{pick(d, 'role')}</div>
              </div>
              <div className="flex h-4 gap-0.5">
                {d.at_risk > 0 && <div className="rounded-e-sm bg-warn" style={{ width: `${(d.at_risk / max) * 100}%` }} />}
                {d.safe > 0 && <div className="rounded-e-sm" style={{ width: `${(d.safe / max) * 100}%`, background: 'var(--mid)' }} />}
              </div>
              <span className="text-end font-medium">{total}</span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

const parts: [Status, string][] = [['done', 'var(--good)'], ['in_progress', 'var(--mid)'], ['todo', 'var(--idle)'], ['blocked', 'var(--bad)']]

export function Donut({ data }: { data: Record<Status, number> }) {
  const { t } = useApp()
  const total = parts.reduce((s, [k]) => s + data[k], 0)
  const r = 56, c = 2 * Math.PI * r
  let used = 0
  return (
    <div className="flex grow flex-wrap items-center justify-center gap-x-8 gap-y-4 px-5 pb-5">
      <svg viewBox="0 0 150 150" width={168} height={168} role="img" aria-label={t('breakdown')}>
        <g transform="rotate(-90 75 75)">
          {parts.map(([k, color]) => {
            const len = total ? (data[k] / total) * c : 0
            const seg = <circle key={k} cx={75} cy={75} r={r} fill="none" stroke={color} strokeWidth={18} strokeDasharray={`${Math.max(len - 2, 0)} ${c}`} strokeDashoffset={-used}><title>{`${t(k)}: ${data[k]}`}</title></circle>
            used += len
            return len ? seg : null
          })}
        </g>
        <text x={75} y={76} textAnchor="middle" fontSize={28} fontWeight={600} fill="var(--ink)">{total}</text>
        <text x={75} y={96} textAnchor="middle" fontSize={13} fill="var(--soft)">{t('tasksWord')}</text>
      </svg>
      <ul className="grid min-w-36 gap-2">
        {parts.map(([k, color]) => (
          <li key={k} className="flex items-center gap-2.5">
            <span className="size-2.5 rounded-sm" style={{ background: color }} />
            <span className="text-soft">{t(k)}</span>
            <span className="ms-auto ps-4 font-semibold">{data[k]}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}
