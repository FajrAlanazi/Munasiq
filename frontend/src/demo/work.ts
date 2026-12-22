// Tasks, mail, links and meetings: the parts that change state
import { addDays, by, clean, dayText, fold, iso, log, randomToken, screen, script, sha256, SimError, stripAddresses, today, type Db, type Row } from './core'
import { record, withOwner } from './kpi'

const TTL_HOURS = 72
const p = (ar: string, en: string) => ({ type: 'p', ar, en })
type Pair = [string, string]

export function mail(db: Db, member_id: number, kind: string, subject: Pair, blocks: Row[], task_id: number | null = null, direction: 'in' | 'out' = 'out', actor = 'munassiq', ts = iso()) {
  const e = { id: db.next++, direction, member_id, kind, subject_ar: subject[0], subject_en: subject[1], blocks, delivery: direction === 'in' ? 'received' : 'simulated', task_id, created_at: ts }
  db.emails.push(e)
  if (direction === 'out') log(db, 'email.sent', actor, by(db.members, member_id)!.name_en, { kind, delivery: 'simulated' }, { actor_type: 'agent', ts })
  return e.id
}

export function listMail(db: Db) {
  return db.emails.map((e) => {
    const m = by(db.members, e.member_id)!, l = db.links.find((x) => x.email_id === e.id)
    return {
      ...e, name_ar: m.name_ar, name_en: m.name_en, role_ar: m.role_ar, role_en: m.role_en, address: m.email, task_code: e.task_id ? by(db.tasks, e.task_id)?.code : null,
      hash_prefix: l?.hash.slice(0, 12) ?? null, expires_at: l?.expires_at ?? null,
      link_state: !l ? null : l.used_at ? 'used' : l.revoked_at ? 'revoked' : Date.parse(l.expires_at) <= Date.now() ? 'expired' : 'active',
    } as Row
  }).sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id - a.id).slice(0, 100)
}

// --- magic links

export function checkRecipient(db: Db, member_id: number, task_id: number) {
  if (!by(db.members, member_id)) throw new SimError('recipient_not_member', 422)
  const t = by(db.tasks, task_id)
  if (!t) throw new SimError('unknown_task', 422)
  if (t.assignee_id !== member_id) throw new SimError('not_task_owner', 422)
  if (t.status === 'done') throw new SimError('task_already_done', 422)
  return t
}

export async function issue(db: Db, member_id: number, task_id: number, email_id: number | null) {
  checkRecipient(db, member_id, task_id)
  const raw = randomToken(), hash = await sha256(raw)
  for (const l of db.links) if (l.member_id === member_id && l.task_id === task_id && !l.used_at) l.revoked_at ??= iso()
  db.links.push({ id: db.next++, hash, member_id, task_id, email_id, expires_at: iso(new Date(Date.now() + TTL_HOURS * 3_600_000)), used_at: null, revoked_at: null, opened_at: null })
  return { raw, hash }
}

export async function sendLink(db: Db, member_id: number, task_id: number, kind = 'nudge', note = '', actor = 'munassiq') {
  const t = checkRecipient(db, member_id, task_id), m = by(db.members, member_id)!
  const ar = m.name_ar.split(' ')[0], en = m.name_en.split(' ')[0]
  const follow = kind === 'blocker_followup'
  const subject: Pair = follow ? [`متابعة العائق في ${t.code}`, `Following up on the blocker in ${t.code}`] : [`تحديث مطلوب: ${t.code}`, `Update needed: ${t.code}`]
  const blocks: Row[] = [follow
    ? p(`مرحبًا ${ar}، هل زال العائق عن «${t.title_ar}»؟ إن اكتملت المهمة فحدّثها من الرابط، وإن بقي العائق فأضف ما تحتاجه.`, `Hi ${en}, has the blocker on “${t.title_en}” cleared? If the task is finished, update it from the link. If not, tell us what you need.`)
    : p(`مرحبًا ${ar}، نحتاج تحديثًا على «${t.title_ar}». موعد التسليم ${dayText(t.due_date, 'ar')} والإنجاز المسجّل ${t.progress}٪.`, `Hi ${en}, we need an update on “${t.title_en}”. It is due ${dayText(t.due_date, 'en')} and is recorded at ${t.progress}%.`)]
  const extra = stripAddresses(clean(note, 300))
  if (extra) blocks.push(p(extra, extra))
  blocks.push({ type: 'link' }, p(`الرابط خاص بك وبهذه المهمة فقط، وينتهي بعد ${TTL_HOURS} ساعة.`, `The link is only for you and this task. It expires in ${TTL_HOURS} hours.`))
  const id = mail(db, member_id, kind, subject, blocks, task_id, 'out', actor)
  const { hash } = await issue(db, member_id, task_id, id)
  log(db, 'link.issued', actor, t.code, { member: m.name_en, token_hash: hash.slice(0, 12) }, { actor_type: 'agent' })
  return id
}

export async function demoLink(db: Db, email_id: number) {
  const old = db.links.find((l) => l.email_id === email_id)
  if (!old) throw new SimError('not_found', 404)
  const { raw } = await issue(db, old.member_id, old.task_id, email_id)
  old.email_id = null
  log(db, 'link.demo_opened', db.role!, `email ${email_id}`)
  return { path: `/action/${raw}` }
}

async function resolve(db: Db, raw: string) {
  const hash = await sha256(raw), link = db.links.find((l) => l.hash === hash)
  const fail = (reason: string, status = 410) => {
    log(db, 'link.rejected', 'browser', 'action', { reason }, { actor_type: 'network', severity: 'warning' })
    throw new SimError(`link_${reason}`, status)
  }
  if (!link) return fail('invalid', 404)
  const task = by(db.tasks, link.task_id)!
  if (link.used_at || (task.status === 'done' && !link.revoked_at)) return fail('used')
  if (link.revoked_at || task.assignee_id !== link.member_id) return fail('revoked')
  if (Date.parse(link.expires_at) <= Date.now()) return fail('expired')
  return { link, task, member: by(db.members, link.member_id)! }
}

export async function openLink(db: Db, raw: string) {
  const { link, task, member } = await resolve(db, raw)
  if (!link.opened_at) {
    link.opened_at = iso()
    log(db, 'link.opened', member.name_en, task.code, {}, { actor_type: 'member' })
  }
  const phase = by(db.phases, task.workstream_id)!
  return { member, task: { ...task, phase_ar: phase.name_ar, phase_en: phase.name_en }, waiting: db.tasks.filter((t) => t.depends_on === task.id && t.status !== 'done').map((t) => withOwner(db, { ...t, owner_id: t.assignee_id })), expires_at: link.expires_at }
}

export async function actOnLink(db: Db, raw: string, action: string, note: string) {
  const { link, task, member } = await resolve(db, raw)
  const verdict = screen(note, 500)
  if (verdict.bad) {
    log(db, 'guard.injection_blocked', member.name_en, 'blocker note', { findings: verdict.findings }, { actor_type: 'member', severity: 'warning' })
    throw new SimError('link_note_rejected', 422)
  }
  if (action === 'complete') {
    link.used_at = iso()
    for (const l of db.links) if (l.task_id === task.id && !l.used_at) l.revoked_at ??= iso()
    complete(db, task, member)
  } else if (action === 'block') block(db, task, member)
  else if (task.status !== 'blocked') throw new SimError('not_blocked', 409)
  else if (verdict.text) {
    task.blocker_ar = task.blocker_en = verdict.text
    mail(db, member.id, 'blocker_note', [`تفاصيل العائق في ${task.code}`, `Blocker details for ${task.code}`], [p(verdict.text, verdict.text)], task.id, 'in')
  }
  log(db, 'link.action', member.name_en, `link ${link.id}`, { action }, { actor_type: 'member' })
  return { action }
}

// --- tasks

function changed(db: Db, t: Row, to: string, actor: string, actor_type: string) {
  log(db, 'task.status_changed', actor, t.code, { from: t.status, to }, { actor_type })
  t.status = to
  record(db, t.id, to, t.progress)
}
const closeBlockers = (db: Db, t: Row) => {
  for (const b of db.blockers) if (b.task_id === t.id) b.resolved_at ??= iso()
  t.blocker_ar = t.blocker_en = t.blocked_at = null
}

function complete(db: Db, t: Row, m: Row) {
  t.progress = 100
  t.completed_at = `${today()}T${iso().slice(11)}`
  closeBlockers(db, t)
  changed(db, t, 'done', m.name_en, 'member')
  mail(db, m.id, 'task_done', [`اكتملت ${t.code}: ${t.title_ar}`, `${t.code} completed: ${t.title_en}`], [p(`أكد ${m.name_ar} اكتمال المهمة.`, `${m.name_en} confirmed the task is complete.`)], t.id, 'in')
  for (const d of db.tasks) if (d.depends_on === t.id && d.status !== 'done') {
    mail(db, d.assignee_id, 'dependency_cleared', [`يمكنك البدء في ${d.code}`, `You can start ${d.code}`],
      [p(`اكتملت ${t.code} التي كانت «${d.title_ar}» تنتظرها.`, `${t.code} is complete, so “${d.title_en}” is no longer waiting on it.`)], d.id)
  }
}

export function block(db: Db, t: Row, m: Row) {
  if (t.status === 'blocked') throw new SimError('already_blocked', 409)
  t.blocked_at = iso()
  db.blockers.push({ task_id: t.id, opened_at: iso(), resolved_at: null })
  changed(db, t, 'blocked', m.name_en, 'member')
  announceBlocker(db, t, m)
}
export function announceBlocker(db: Db, t: Row, m: Row, ts = iso()) {
  const subject: Pair = [`عائق في ${t.code}: ${t.title_ar}`, `Blocker in ${t.code}: ${t.title_en}`]
  const waiting = db.tasks.filter((d) => d.depends_on === t.id && d.status !== 'done').length
  mail(db, m.id, 'blocker_raised', subject, [p(`أبلغ ${m.name_ar} عن عائق يوقف المهمة.`, `${m.name_en} reported a blocker that stops the task.`)], t.id, 'in', 'munassiq', ts)
  for (const c of db.members) if (c.is_coordinator) {
    mail(db, c.id, 'blocker_alert', subject, [p(`أبلغ ${m.name_ar} عن عائق في «${t.title_ar}». عدد المهام التي تنتظرها: ${waiting}.`, `${m.name_en} reported a blocker on “${t.title_en}”. Tasks waiting on it: ${waiting}.`)], t.id, 'out', 'munassiq', ts)
  }
}

export function unblock(db: Db, id: number) {
  const t = by(db.tasks, id)
  if (t?.status !== 'blocked') throw new SimError('not_blocked', 409)
  closeBlockers(db, t)
  changed(db, t, 'in_progress', db.role!, 'user')
  mail(db, t.assignee_id, 'blocker_cleared', [`زال العائق عن ${t.code}`, `Blocker cleared on ${t.code}`],
    [p(`أُزيل العائق عن «${t.title_ar}» ويمكنك المتابعة.`, `The blocker on “${t.title_en}” is cleared, you can carry on.`)], t.id)
  return { ok: true }
}

// --- meetings

const WEEKDAYS: Record<string, number> = { sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6, الاحد: 0, الاثنين: 1, الثلاثاء: 2, الاربعاء: 3, الخميس: 4, الجمعه: 5, السبت: 6 }
const DECISION = /\b(we (have )?(decided|agreed)|approved|decision)\b|(قررنا|تقرر|اتفقنا|تم الاعتماد|اعتمدنا|معتمد)/
const ACTION = /\b(i will|i'll|i’ll|action item|needs? to|will (send|add|fix|prepare|finish|review|update))\b|(^|\s)(سوف |ساقوم|مطلوب من|سا(?!ع|بق|ري|ل|حه|دس|خن|هم)[\u0621-\u064a]{3,})/

export function parseDue(s: string): string | null {
  const text = fold(s), exact = /\b20\d\d-\d\d-\d\d\b/.exec(text)
  if (exact) return Number.isNaN(Date.parse(exact[0])) ? null : exact[0]
  if (/\btomorrow\b|(^|\s)غدا/.test(text)) return addDays(today(), 1)
  const now = new Date(today()).getUTCDay()
  for (const [name, wd] of Object.entries(WEEKDAYS)) {
    if (new RegExp(`(^|[^a-z\\u0621-\\u064a])${name}([^a-z\\u0621-\\u064a]|$)`).test(text)) return addDays(today(), (wd - now + 7) % 7 || 7)
  }
  return null
}

export function mentioned(db: Db, text: string) {
  const words = fold(text).split(/[^a-z\u0621-\u064a]+/)
  return db.members.filter((m) => { const ar = fold(m.name_ar).split(' ')[0]; return words.some((w) => w === m.name_en.split(' ')[0].toLowerCase() || w === ar || (/^[لوب]/.test(w) && w.slice(1) === ar)) })
}

export type LineIn = { member_id?: number | null; speaker: string; text_ar: string; text_en: string }

export function ingest(db: Db, title: Pair, source: string, lines: LineIn[], actor: string) {
  const id = db.next++
  const safeTitle = title.map((t, i) => { const v = screen(t, 160); return v.text && !v.bad ? v.text : ['اجتماع', 'Meeting'][i] })
  const stored = lines.map((l) => {
    const ar = screen(l.text_ar, 1000), en = screen(l.text_en, 1000), who = screen(l.speaker, 80)
    const findings = [...new Set([...ar.findings, ...en.findings, ...who.findings])].sort()
    const m = l.member_id ? by(db.members, l.member_id) : db.members.find((x) => [fold(x.name_ar), fold(x.name_en)].includes(fold(who.text)))
    if (findings.length) log(db, 'guard.transcript_quarantined', who.text || 'unknown', `meeting ${id}`, { findings, excerpt: en.text.slice(0, 120) }, { actor_type: 'external', severity: 'critical' })
    return { id: db.next++, member_id: m?.id ?? null, speaker: who.text || '?', name_ar: m?.name_ar ?? null, name_en: m?.name_en ?? null, text_ar: ar.text, text_en: en.text, quarantined: findings.length ? 1 : 0 }
  })
  const meeting: Row = { id, title_ar: safeTitle[0], title_en: safeTitle[1], source, created_at: iso(), lines: stored, items: [] }
  db.meetings.push(meeting)
  log(db, 'meeting.received', actor, `meeting ${id}`, { source, lines: lines.length })
  return meeting
}

export function extractMinutes(db: Db, meeting: Row) {
  const items: Row[] = meeting.items.filter((i: Row) => i.task_code)
  for (const l of meeting.lines) {
    const text = fold(`${l.text_en}\n${l.text_ar}`)
    if (l.quarantined || l.text_en.length < 3) continue
    const decision = DECISION.test(text)
    if (!decision && !ACTION.test(text)) continue
    const firstPerson = /\b(i will|i'll|i’ll)\b|(^|\s)(سوف ا|سا[\u0621-\u064a])/.test(text)
    items.push({ id: db.next++, kind: decision ? 'decision' : 'action', text_ar: l.text_ar, text_en: l.text_en, task_code: null,
      owner_id: decision ? null : firstPerson ? l.member_id : mentioned(db, `${l.text_en} ${l.text_ar}`)[0]?.id ?? l.member_id,
      due_date: decision ? null : parseDue(l.text_en) ?? parseDue(l.text_ar) })
  }
  meeting.items = items.sort((a, b) => b.kind.localeCompare(a.kind))
  const bullets = (kind: string) => ({ type: 'list', items: items.filter((i) => i.kind === kind).map((i) => {
    const o = withOwner(db, i), due = (lang: 'ar' | 'en') => (i.due_date ? ` (${dayText(i.due_date, lang)})` : '')
    return { ar: `${o.name_ar ? `${o.name_ar}: ` : ''}${i.text_ar}${due('ar')}`, en: `${o.name_en ? `${o.name_en}: ` : ''}${i.text_en}${due('en')}` }
  }) })
  const attended = [...new Set(meeting.lines.map((l: Row) => l.member_id).filter(Boolean))] as number[]
  for (const id of attended) mail(db, id, 'minutes', [`محضر: ${meeting.title_ar}`, `Minutes: ${meeting.title_en}`], [p('القرارات', 'Decisions'), bullets('decision'), p('بنود العمل', 'Action items'), bullets('action')])
  return { decisions: items.filter((i) => i.kind === 'decision').length, actions: items.filter((i) => i.kind === 'action').length, emailed: attended.length }
}

export function addToPlan(db: Db, itemId: number) {
  const item = db.meetings.flatMap((m) => m.items as Row[]).find((i) => i.id === itemId)
  if (!item || item.task_code || !item.owner_id) throw new SimError('item_not_available', 409)
  const id = Math.max(...db.tasks.map((t) => t.id)) + 1, code = `PM-${100 + id}`
  const due = item.due_date ?? addDays(today(), 7)
  db.tasks.push({ id, code, title_ar: item.text_ar.slice(0, 200), title_en: item.text_en.slice(0, 200), done_ar: '', done_en: '', priority: 'medium', status: 'todo', progress: 0, effort_days: 2, depends_on: null,
    workstream_id: db.tasks.findLast((t) => t.assignee_id === item.owner_id)?.workstream_id ?? 1, assignee_id: item.owner_id, start_date: today(), due_date: due < today() ? today() : due,
    blocker_ar: null, blocker_en: null, blocked_at: null, completed_at: null })
  record(db, id, 'todo', 0)
  item.task_code = code
  log(db, 'task.created', db.role!, code)
  return { code }
}

export const callLines = (db: Db, n: number): LineIn[] => script.slice(0, n).map(([member_id, text_ar, text_en]) => ({ member_id, speaker: member_id ? by(db.members, member_id)!.name_en : 'External guest', text_ar, text_en }))
