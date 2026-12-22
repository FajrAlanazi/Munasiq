import { addDays, by, daysAr, daysBetween, daysEn, round, tasksAr, tasksEn, today, type Db, type Row } from './core'

export type Slice = { phase?: number | null; member?: number | null; priority?: string | null; weeks?: number | null }

function plannedShare(t: Row, day: string) {
  if (day >= t.due_date) return 1
  if (day < t.start_date) return 0
  return daysBetween(t.start_date, day) / Math.max(daysBetween(t.start_date, t.due_date), 1)
}

function assess(t: Row, dep?: Row): [string, string, number] {
  const now = today(), left = daysBetween(now, t.due_date)
  if (t.status === 'done') return ['none', 'done', left]
  if (left < 0) return ['high', 'overdue', left]
  if (t.status === 'blocked') return ['high', 'blocked', left]
  if (dep?.status === 'blocked' && left <= 10) return ['high', 'dependency_blocked', left]
  if (plannedShare(t, now) * 100 - t.progress > 20) return ['medium', 'behind_plan', left]
  if (left <= 3 && t.progress < 70) return ['medium', 'due_soon', left]
  return ['low', 'on_track', left]
}

export function loadTasks(db: Db, f: Slice = {}): Row[] {
  const from = f.weeks ? addDays(today(), -7 * f.weeks) : null
  return db.tasks.filter((t) => (!f.phase || t.workstream_id === f.phase) && (!f.member || t.assignee_id === f.member) && (!f.priority || t.priority === f.priority)
    && (!from || (t.start_date <= today() && (!t.completed_at || t.completed_at.slice(0, 10) >= from)))).map((t): Row => {
    const m = by(db.members, t.assignee_id)!, w = by(db.phases, t.workstream_id)!, dep = t.depends_on ? by(db.tasks, t.depends_on) : undefined
    const [risk, reason, days_left] = assess(t, dep)
    return { ...t, name_ar: m.name_ar, name_en: m.name_en, role_ar: m.role_ar, role_en: m.role_en, phase_ar: w.name_ar, phase_en: w.name_en, dep_code: dep?.code, risk, reason, days_left }
  }).sort((a, b) => a.due_date.localeCompare(b.due_date) || a.id - b.id)
}

export function record(db: Db, id: number, status: string, progress: number) {
  const list = (db.history[id] ??= []), day = today()
  if (list.at(-1)?.[0] === day) list.pop()
  list.push([day, status, progress])
}

function metrics(db: Db, tasks: Row[], day: string) {
  const total = tasks.reduce((s, t) => s + t.effort_days, 0) || 1
  let earned = 0, planned = 0, blocked = 0, due = 0, onTime = 0
  for (const t of tasks) {
    const [, status, progress] = db.history[t.id]?.findLast((p) => p[0] <= day) ?? [day, 'todo', 0]
    earned += (t.effort_days * progress) / 100
    planned += t.effort_days * plannedShare(t, day)
    if (status === 'blocked') blocked++
    const end = t.completed_at?.slice(0, 10)
    if (t.due_date < day || (end && end <= day)) { due++; if (end && end <= day && end <= t.due_date) onTime++ }
  }
  const ids = new Set(tasks.map((t) => t.id))
  const spans = db.blockers.filter((b) => b.resolved_at && ids.has(b.task_id) && b.resolved_at.slice(0, 10) <= day).map((b) => daysBetween(b.opened_at.slice(0, 10), b.resolved_at.slice(0, 10)))
  return {
    completion: round((earned / total) * 100), planned: round((planned / total) * 100), spi: planned ? round(earned / planned, 2) : null,
    on_time: due ? round((onTime / due) * 100) : null, resolution: spans.length ? round(spans.reduce((a, b) => a + b, 0) / spans.length) : null, blocked,
  }
}

export function overview(db: Db, f: Slice = {}): Row {
  const tasks = loadTasks(db, f), t0 = today()
  const now = metrics(db, tasks, t0), before = metrics(db, tasks, addDays(t0, -7))
  const weeks = [7, 6, 5, 4, 3, 2, 1, 0].map((w) => metrics(db, tasks, addDays(t0, -7 * w)))
  const windowStart = f.weeks ? addDays(t0, -7 * f.weeks) : db.project.start_date
  const start = windowStart > db.project.start_date ? windowStart : db.project.start_date
  const load = new Map<number, Row>()
  for (const t of tasks) {
    if (!load.has(t.assignee_id)) load.set(t.assignee_id, { member_id: t.assignee_id, name_ar: t.name_ar, name_en: t.name_en, role_ar: t.role_ar, role_en: t.role_en, safe: 0, at_risk: 0, open: 0, late: 0, blocked: 0 })
    if (t.status === 'done') continue
    const m = load.get(t.assignee_id)!
    m[t.risk === 'low' ? 'safe' : 'at_risk'] += (t.effort_days * (100 - t.progress)) / 100
    m.open++
    if (t.reason === 'overdue') m.late++
    if (t.status === 'blocked') m.blocked++
  }
  return {
    project: db.project, as_of: t0, planned: now.planned, blocked: now.blocked,
    overdue: tasks.filter((t) => t.reason === 'overdue').length, at_risk: tasks.filter((t) => t.risk === 'high' || t.risk === 'medium').length,
    kpis: (['completion', 'spi', 'on_time', 'resolution'] as const).map((key) => ({
      key, value: now[key], previous: before[key], delta: now[key] === null || before[key] === null ? null : round(now[key]! - before[key]!, 2), spark: weeks.map((w) => w[key]),
    })),
    trend: Array.from({ length: daysBetween(start, t0) + 1 }, (_, i) => {
      const day = addDays(start, i), m = metrics(db, tasks, day)
      return { day, planned: m.planned, completion: m.completion, blocked: m.blocked }
    }),
    workload: [...load.values()].map((m) => ({ ...m, safe: round(m.safe), at_risk: round(m.at_risk) })).sort((a: Row, b: Row) => b.at_risk - a.at_risk || b.safe - a.safe),
    tasks, breakdown: Object.fromEntries(['done', 'in_progress', 'todo', 'blocked'].map((s) => [s, tasks.filter((t) => t.status === s).length])),
  }
}

// --- report content

const RANK: Row = { critical: 0, high: 1, medium: 2, low: 3 }
export const risksOf = (tasks: Row[]) => tasks.filter((t) => t.risk === 'high' || t.risk === 'medium')
  .sort((a, b) => Number(a.risk !== 'high') - Number(b.risk !== 'high') || RANK[a.priority] - RANK[b.priority] || a.days_left - b.days_left)

export function reasonText(t: Row): [string, string] {
  const n = Math.abs(t.days_left)
  return ({
    overdue: [`متأخرة ${daysAr(n)}`, `${daysEn(n)} late`], blocked: ['متوقفة بسبب عائق', 'Stopped by a blocker'],
    dependency_blocked: [`تنتظر ${t.dep_code} المتوقفة`, `Waiting on ${t.dep_code}, which is blocked`], behind_plan: ['الإنجاز أقل من المخطط', 'Progress is behind plan'],
    due_soon: n ? [`موعدها خلال ${daysAr(n)}`, `Due in ${daysEn(n)}`] : ['موعدها اليوم', 'Due today'], on_track: ['ضمن الخطة', 'On track'], done: ['مكتملة', 'Done'],
  } as Record<string, [string, string]>)[t.reason]
}
function fixText(t: Row): [string, string] {
  return ({
    overdue: [`الاتفاق مع ${t.name_ar} على موعد جديد أو تقليص النطاق.`, `Agree a new date with ${t.name_en}, or cut the scope.`],
    blocked: [`تحديد مسؤول عن إزالة العائق والمتابعة مع ${t.name_ar} يوميًا.`, `Name an owner for the blocker and check in with ${t.name_en} daily.`],
    dependency_blocked: [`حل عائق ${t.dep_code} أولًا، أو فصل ما يمكن إنجازه دونه.`, `Clear ${t.dep_code} first, or split out what can go ahead without it.`],
    behind_plan: [`مراجعة المتبقي مع ${t.name_ar} ونقل جزء منه إن لزم.`, `Review what is left with ${t.name_en} and move some of it if needed.`],
    due_soon: [`تأكيد جاهزية التسليم مع ${t.name_ar}.`, `Confirm with ${t.name_en} that it will be ready.`],
  } as Record<string, [string, string]>)[t.reason]
}

const SECTIONS: Record<string, string[]> = { weekly: ['kpis', 'risks', 'tasks', 'meeting'], risks: ['risks', 'kpis'], workload: ['workload', 'tasks'] }
const TITLES: Record<string, [string, string]> = {
  weekly: ['التقرير التنفيذي الأسبوعي', 'Weekly executive summary'], risks: ['تقرير المخاطر والاختناقات', 'Risk and bottleneck audit'],
  workload: ['تقرير عبء عمل الفريق', 'Team workload report'], custom: ['تقرير مخصص', 'Custom report'],
}

export function buildReport(db: Db, kind: string, sections: string[] | undefined, f: Slice): Row {
  const d = overview(db, f), member = f.member ? by(db.members, f.member) : null, phase = f.phase ? by(db.phases, f.phase) : null
  const [ar, en] = TITLES[kind], meeting = db.meetings.at(-1)
  const slim = (t: Row) => {
    const [reason_ar, reason_en] = reasonText(t), fix = t.risk === 'high' || t.risk === 'medium' ? fixText(t) : null
    return { code: t.code, title_ar: t.title_ar, title_en: t.title_en, name_ar: t.name_ar, name_en: t.name_en, status: t.status, progress: t.progress, due_date: t.due_date, risk: t.risk, reason_ar, reason_en, fix_ar: fix?.[0], fix_en: fix?.[1] }
  }
  return {
    title_ar: member ? `${ar}: ${member.name_ar}` : ar, title_en: member ? `${en}: ${member.name_en}` : en,
    sections: sections?.length ? sections : SECTIONS[kind] ?? SECTIONS.weekly, project: d.project, as_of: d.as_of, lead: db.members.find((m) => m.is_coordinator),
    scope: { phase_ar: phase?.name_ar, phase_en: phase?.name_en, priority: f.priority, weeks: f.weeks },
    kpis: d.kpis, planned: d.planned, overdue: d.overdue, blocked: d.blocked, risks: risksOf(d.tasks).map(slim),
    tasks: d.tasks.filter((t: Row) => t.status !== 'done').map(slim), workload: d.workload,
    meeting: meeting && { title_ar: meeting.title_ar, title_en: meeting.title_en, processed_at: meeting.created_at, items: meeting.items.map((i: Row) => withOwner(db, i)) },
  }
}
export const withOwner = (db: Db, i: Row): Row => {
  const m = i.owner_id ? by(db.members, i.owner_id) : null
  return { ...i, name_ar: m?.name_ar ?? null, name_en: m?.name_en ?? null }
}

export function headline(r: Row): [string, string] {
  const done = r.kpis[0].value, spi = r.kpis[1].value
  return [
    `الإنجاز ${done}٪ مقابل ${r.planned}٪ مخطط، ومؤشر أداء الجدول ${spi ?? 'غير متاح'}. المتأخر: ${tasksAr(r.overdue)}. المتوقف: ${tasksAr(r.blocked)}.`,
    `Completion is ${done}% against ${r.planned}% planned, with a schedule performance index of ${spi ?? 'n/a'}. Late: ${tasksEn(r.overdue)}. Blocked: ${tasksEn(r.blocked)}.`,
  ]
}
