export class ApiError extends Error {
  constructor(public code: string, public status: number) {
    super(code)
  }
}

const BASE = import.meta.env.BASE_URL
export const toUrl = (path: string) => BASE + path.replace(/^\//, '')
export const currentPath = () => '/' + (location.pathname.startsWith(BASE) ? location.pathname.slice(BASE.length) : location.pathname.replace(/^\//, ''))

export type Mode = 'server' | 'browser'
async function probe(): Promise<Mode> {
  if (import.meta.env.VITE_STATIC || location.hostname.endsWith('.github.io')) return 'browser'
  try {
    const res = await fetch('/api/config', { signal: AbortSignal.timeout(4000) })
    // static hosts and dev servers answer unknown paths with HTML, so check what came back
    return res.ok && 'demo' in (await res.json()) ? 'server' : 'browser'
  } catch { return 'browser' }
}
// decided once per page load. If a real server drops later you get an error, not a silent switch to sample data
export const mode: Promise<Mode> = probe()
const engine = () => import('../demo/engine')

export async function api<T>(path: string, body?: unknown): Promise<T> {
  if (await mode === 'browser') return (await engine()).simulate(path, body) as Promise<T>
  let res: Response
  try {
    res = await fetch(`/api${path}`, body === undefined ? {} : {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })
  } catch {
    throw new ApiError('offline', 0)
  }
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new ApiError(typeof data.detail === 'string' ? data.detail : 'failed', res.status)
  return data as T
}

export async function resetSimulation() {
  (await engine()).reset()
}

export async function download(id: number, lang?: string) {
  let blob: Blob, name: string
  if (await mode === 'browser') ({ blob, name } = await (await engine()).reportFile(id, lang))
  else {
    const res = await fetch(`/api/reports/${id}/docx${lang ? `?lang=${lang}` : ''}`)
    if (!res.ok) throw new ApiError('failed', res.status)
    name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? 'report.docx'
    blob = await res.blob()
  }
  const url = URL.createObjectURL(blob)
  Object.assign(document.createElement('a'), { href: url, download: name }).click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export type Bi<K extends string> = { [P in `${K}_ar` | `${K}_en`]: string }
export type Status = 'done' | 'in_progress' | 'todo' | 'blocked'
export type Priority = 'critical' | 'high' | 'medium' | 'low'
export type Role = 'coordinator' | 'viewer'

export type Member = Bi<'name'> & Bi<'role'> & Bi<'scope'> & { id: number; email: string }
export type Phase = Bi<'name'> & { id: number }
export type Task = Bi<'title'> & Bi<'name'> & Bi<'role'> & Bi<'phase'> & {
  id: number; code: string; workstream_id: number; assignee_id: number; priority: Priority; status: Status
  progress: number; due_date: string; risk: 'high' | 'medium' | 'low' | 'none'; reason: string; days_left: number
  blocker_ar: string | null; blocker_en: string | null
}
export type Kpi = { key: 'completion' | 'spi' | 'on_time' | 'resolution'; value: number | null; delta: number | null; spark: (number | null)[] }
export type TrendPoint = { day: string; planned: number; completion: number; blocked: number }
export type Load = Bi<'name'> & Bi<'role'> & { member_id: number; safe: number; at_risk: number; open: number; late: number; blocked: number }
export type Overview = {
  project: Bi<'name'> & Bi<'client'> & { code: string; end_date: string }
  as_of: string; kpis: Kpi[]; trend: TrendPoint[]; workload: Load[]; tasks: Task[]; breakdown: Record<Status, number>
}
export type Directory = { members: Member[]; phases: Phase[]; tasks: Task[] }
export type Block = { type: 'p'; ar: string; en: string } | { type: 'link' } | { type: 'list'; items: { ar: string; en: string }[] }
export type Email = Bi<'name'> & Bi<'role'> & Bi<'subject'> & {
  id: number; direction: 'in' | 'out'; kind: string; address: string; delivery: string; created_at: string
  task_code: string | null; blocks: Block[]; link_state: 'active' | 'used' | 'expired' | 'revoked' | null
  hash_prefix: string | null; expires_at: string | null
}
export type Report = Bi<'title'> & { id: number; kind: string; lang: 'ar' | 'en'; created_at: string }
export type Meeting = Bi<'title'> & {
  id: number; created_at: string; source: string
  lines: (Bi<'text'> & { id: number; speaker: string; name_ar: string | null; name_en: string | null; quarantined: number })[]
  items: (Bi<'text'> & { id: number; kind: 'decision' | 'action'; name_ar: string | null; name_en: string | null; owner_id: number | null; due_date: string | null; task_code: string | null })[]
}
export type ScriptLine = Bi<'name'> & Bi<'text'> & { member_id: number | null }
export type Trace = { tool: string; status: 'ok' | 'denied'; args: Record<string, unknown> }
export type ChatMsg = Bi<'text'> & {
  id: number; role: 'user' | 'assistant'; trace: Trace[]; blocked: number
  report_id: number | null; report_ar: string | null; report_en: string | null; report_lang: 'ar' | 'en' | null
}
export type AuditEntry = {
  seq: number; ts: string; actor: string; actor_type: string; event: string; severity: 'info' | 'warning' | 'critical'
  target: string; detail: Record<string, unknown>; hash: string
}
