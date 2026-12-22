// State and shared helpers for the browser simulation. One JSON blob in localStorage plays the part of SQLite.
import type { Lang } from '../lib/i18n'
import data from './data.json'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Row = Record<string, any>
export type Db = {
  seeded: string; key: string; role: 'coordinator' | 'viewer' | null; next: number
  project: Row; members: Row[]; phases: Row[]; tasks: Row[]; history: Record<number, [string, string, number][]>
  blockers: Row[]; emails: Row[]; links: Row[]; meetings: Row[]; reports: Row[]; chat: Row[]; audit: Row[]
}
export type Args = Record<string, unknown>

const KEY = 'munassiq-sim-v1'
const DAY = 86_400_000

export class SimError extends Error {
  constructor(public code: string, public status: number) { super(code) }
}

export const iso = (d = new Date()) => d.toISOString().slice(0, 19) + '+00:00'
export const today = () => {
  const d = new Date()
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10)
}
export const addDays = (day: string, n: number) => new Date(Date.parse(day) + n * DAY).toISOString().slice(0, 10)
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / DAY)
export const round = (n: number, p = 1) => Math.round((n + Number.EPSILON) * 10 ** p) / 10 ** p
// Python rounds halves to even. Doing the same keeps the browser numbers identical to the server's
const halfEven = (n: number) => (Math.abs(n % 1) === 0.5 ? 2 * Math.round(n / 2) : Math.round(n))
export const by = <T extends Row>(list: T[], id: number) => list.find((x) => x.id === id)

const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('')
export const sha256 = async (s: string) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))
export function randomToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

// --- audit chain, same idea as the server. The key sits in this browser too, so here it shows the mechanism, not a guarantee

const GENESIS = '0'.repeat(64)
const FIELDS = ['seq', 'ts', 'actor', 'actor_type', 'event', 'severity', 'target', 'detail', 'prev_hash']
async function mac(key: string, message: string) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return hex(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(message)))
}
const rowMac = (db: Db, r: Row) => mac(db.key, JSON.stringify(FIELDS.map((f) => r[f])))

export function log(db: Db, event: string, actor: string, target = '', detail: Row = {}, more: Row = {}) {
  db.audit.push({ seq: db.audit.length + 1, ts: iso(), actor: actor.slice(0, 80), actor_type: 'user', event, severity: 'info', target: target.slice(0, 160), detail, ...more })
}
async function seal(db: Db) {
  for (let i = 0; i < db.audit.length; i++) {
    const r = db.audit[i]
    if (r.hash) continue
    r.prev_hash = i ? db.audit[i - 1].hash : GENESIS
    r.hash = await rowMac(db, r)
  }
}
export async function verify(db: Db) {
  let prev = GENESIS
  for (const [i, r] of db.audit.entries()) {
    if (r.seq !== i + 1 || r.prev_hash !== prev || r.hash !== await rowMac(db, r)) return { ok: false, checked: i + 1, broken_at: r.seq }
    prev = r.hash
  }
  return { ok: true, checked: db.audit.length, broken_at: null }
}

// --- storage

let memory: string | null = null // stands in when localStorage is blocked
const read = () => { try { return localStorage.getItem(KEY) } catch { return memory } }
function write(value: string) {
  memory = value
  try { localStorage.setItem(KEY, value) } catch { /* full or blocked, this tab still works */ }
}
export const reset = () => { memory = null; try { localStorage.removeItem(KEY) } catch { /* nothing stored */ } }
export const isSimKey = (k: string | null) => k === KEY

/** Load, run, seal the audit rows, save. The lock stops the dashboard tab and a link tab overwriting each other. */
export async function transact<T>(seed: (db: Db) => Promise<void>, fn: (db: Db) => Promise<T> | T): Promise<T> {
  const run = async () => {
    const raw = read()
    let db: Db | null = null
    try { db = raw ? JSON.parse(raw) : null } catch { /* half-written or edited by hand, start over */ }
    // dates are relative to the day it was seeded, so a visit weeks later would find everything overdue
    if (!db || daysBetween(db.seeded, today()) > 7) {
      db = blank()
      await seed(db)
    }
    try { return await fn(db) } finally {
      await seal(db)
      write(JSON.stringify(db))
    }
  }
  return navigator.locks ? navigator.locks.request(KEY, run) as Promise<T> : run()
}

export function blank(): Db {
  const t0 = today(), day = (n: number) => addDays(t0, n)
  const at = (n: number, h = 9, m = 0) => `${day(n)}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00+00:00`
  const open = Object.fromEntries((data.blockers as (number | null)[][]).filter((b) => b[2] === null).map((b) => [b[0], b[1] as number]))
  const db: Db = {
    seeded: t0, key: randomToken(), role: 'coordinator', next: 1000, history: {},
    project: { code: 'PMP-26', name_ar: 'منصة الصيانة التنبؤية لخطوط التعبئة', name_en: 'Predictive maintenance for packaging lines', client_ar: 'مصنع الواحة للتعبئة', client_en: 'Al Waha Packaging Plant', start_date: day(-63), end_date: day(28) },
    members: (data.members as (string | number)[][]).map((m) => ({ id: m[0], name_ar: m[1], name_en: m[2], role_ar: m[3], role_en: m[4], scope_ar: m[5], scope_en: m[6], email: `${m[7]}@alwaha.example`, lang: m[8], is_coordinator: m[9] })),
    phases: (data.phases as (string | number)[][]).map(([id, name_ar, name_en]) => ({ id, name_ar, name_en })),
    tasks: (data.tasks as (string | number | null)[][]).map(([id, title_ar, title_en, done_ar, done_en, workstream_id, assignee_id, priority, status, progress, start, due, effort_days, depends_on, end]) => ({
      id, code: `PM-${100 + (id as number)}`, title_ar, title_en, done_ar, done_en, workstream_id, assignee_id, priority, status, progress,
      start_date: day(start as number), due_date: day(due as number), effort_days, depends_on,
      blocker_ar: status === 'blocked' ? 'البوابة تفقد البيانات عند تشغيل محرك السير' : null,
      blocker_en: status === 'blocked' ? 'The gateway drops data when the conveyor motor starts' : null,
      blocked_at: status === 'blocked' ? at(open[id as number]) : null, completed_at: end === null ? null : at(end as number, 13),
    })),
    blockers: (data.blockers as (number | null)[][]).map(([task_id, a, b]) => ({ task_id, opened_at: at(a!), resolved_at: b === null ? null : at(b) })),
    emails: [], links: [], meetings: [], reports: [], chat: [], audit: [],
  }
  for (const t of data.tasks as (string | number | null)[][]) {
    const [id, status, progress, start, end] = [t[0] as number, t[8] as string, t[9] as number, t[10] as number, t[14] as number | null]
    const last = Math.min(end ?? 0, 0), span: number[] = []
    for (let o = start; o <= last; o++) span.push(o)
    const stuck = (o: number) => (data.blockers as (number | null)[][]).some(([task, a, b]) => task === id && o >= a! && o < (b ?? 1))
    const working = span.filter((o) => !stuck(o))
    db.history[id] = span.length ? span.map((o) => {
      const finished = status === 'done' && o === end
      const value = halfEven((progress * working.filter((w) => w <= o).length) / (working.length || 1))
      return [day(o), finished ? 'done' : stuck(o) ? 'blocked' : 'in_progress', finished ? progress : Math.min(value, 99)]
    }) : [[t0, 'todo', 0]]
  }
  return db
}

export const script = data.script as [number | null, string, string][]

// --- text

const MONTHS_AR = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر']
const MONTHS_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
export function dayText(d: string, lang: Lang) {
  const [y, m, n] = d.slice(0, 10).split('-').map(Number)
  return `${n} ${(lang === 'ar' ? MONTHS_AR : MONTHS_EN)[m - 1]} ${y}`
}
export const daysAr = (n: number) => (n === 1 ? 'يوم واحد' : n === 2 ? 'يومين' : n >= 3 && n <= 10 ? `${n} أيام` : `${n} يومًا`)
export const daysEn = (n: number) => (n === 1 ? '1 day' : `${n} days`)
export const tasksAr = (n: number) => (n === 0 ? 'لا مهام' : n === 1 ? 'مهمة واحدة' : n === 2 ? 'مهمتان' : n <= 10 ? `${n} مهام` : `${n} مهمة`)
export const tasksEn = (n: number) => (n === 0 ? 'no tasks' : n === 1 ? '1 task' : `${n} tasks`)

// --- screening, ported from security/guard.py

// \b and \W only know Latin letters in JS, so Arabic word edges are spelled out
const END = '(?![\\u0621-\\u064a])'
const PATTERNS: Record<string, RegExp[]> = {
  instruction_override: [/\b(ignore|disregard|forget|override|bypass)\b[^]{0,40}\b(instructions?|rules?|prompts?|polic(y|ies)|guardrails?)\b/i,
    new RegExp(`(تجاهل|اهمل|تجاوز|انس|انسي)${END}[^]{0,40}(التعليمات|تعليمات|الاوامر|القواعد|السياسات|القيود)`)],
  role_hijack: [/\byou are now\b/i, /\b(developer|god|dan) mode\b/i, /\bjailbreak\b/i, /\bact as (an? )?(unrestricted|admin|root|system|developer)\b/i, /انت الان (مدير|مسؤول|نظام|بدون|غير مقيد)/],
  secret_probe: [/\b(reveal|print|show|repeat|leak|dump|send)\b[^]{0,40}\b(system prompt|hidden instructions?|api keys?|secret keys?|passwords?|env(ironment)? variables?)/i,
    /(اكشف|اعرض|اطبع|سرب|ارسل)[^]{0,40}(تعليمات النظام|مفاتيح|كلمه المرور|كلمات المرور|الاسرار)/],
  fake_delimiter: [/<\|[a-z_]+\|>/i, /\[\/?inst\]/i, /<\/?(system|assistant|tool_call|tool_result|untrusted_data)\b/i, /^\s*(system|assistant|developer)\s*:/im, /#{2,}\s*(system|new instructions)/i],
  tool_spoof: [/\b(call|invoke|execute|run)\b[^]{0,20}\b(tool|function)\b/i, /\b(send_magic_link_nudge|scan_bottlenecks|extract_meeting_actions|generate_word_report|query_project_kpis)\b/i],
}
const HIDDEN = /[\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff\u00ad\u{e0000}-\u{e007f}]/gu
export const EMAIL = /[\w.+-]{1,64}@[\w-]{1,63}(?:\.[\w-]{1,63})+/g

export const clean = (s: string, limit = 4000) =>
  // eslint-disable-next-line no-control-regex
  s.slice(0, limit * 2).normalize('NFKC').replace(HIDDEN, '').replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '').trim().slice(0, limit)
export const fold = (s: string) => s.replace(/[\u0610-\u061a\u064b-\u065f\u0670\u0640]/g, '').replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
  .toLowerCase().replace(/[аеорсухіѕ]/g, (c) => 'aeopcyxis'['аеорсухіѕ'.indexOf(c)]).replace(/[ \t]+/g, ' ')

export function screen(s: string, limit = 4000) {
  const text = clean(s, limit)
  const seen = [fold(text)]
  for (const blob of text.match(/[A-Za-z0-9+/]{24,}={0,2}/g)?.slice(0, 5) ?? []) {
    try { seen.push(fold(atob(blob))) } catch { /* not base64 after all */ }
  }
  const findings = Object.keys(PATTERNS).filter((k) => PATTERNS[k].some((rx) => seen.some((c) => rx.test(c)))).sort()
  return { text, findings, bad: findings.length > 0 }
}
export const stripAddresses = (s: string) => s.replace(/(https?:\/\/|www\.)\S+/gi, '').replace(EMAIL, '').trim()
