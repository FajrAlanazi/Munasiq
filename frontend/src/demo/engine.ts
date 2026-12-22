// Answers the same calls the FastAPI server does, from localStorage. Loaded only when no server is there.
import { ApiError } from '../lib/api'
import type { Lang } from '../lib/i18n'
import { by, clean, EMAIL, fold, iso, log, screen, script, SimError, stripAddresses, tasksAr, tasksEn, transact, verify, type Args, type Db, type Row } from './core'
import { buildReport, headline, loadTasks, overview, reasonText, risksOf, type Slice } from './kpi'
import * as work from './work'

export { isSimKey, reset } from './core'
type Pair = { ar: string; en: string }
type Step = { tool: string; args: Args; status: 'ok' | 'denied'; summary: Pair; report?: Row; data?: Row }

async function seed(db: Db) {
  const gateway = by(db.tasks, 3)!, yasser = by(db.members, 6)!
  log(db, 'task.status_changed', yasser.name_en, gateway.code, { from: 'in_progress', to: 'blocked' }, { actor_type: 'member', ts: gateway.blocked_at })
  work.announceBlocker(db, gateway, yasser, gateway.blocked_at)
  const meeting = work.ingest(db, ['متابعة تجربة خط 3', 'Line 3 pilot check-in'], 'call', work.callLines(db, script.length), 'coordinator')
  await runTool(db, 'extract_meeting_actions', { meeting_id: meeting.id }, 'meeting')
  await work.sendLink(db, 2, 7)
}

// --- agent

const DENIED: Record<string, Pair> = {
  tool_not_allowed: { ar: 'هذا الإجراء غير متاح من هنا بصلاحيتك.', en: 'Your access does not allow that action here.' },
  recipient_not_member: { ar: 'المستلم ليس من أعضاء المشروع.', en: 'That recipient is not a project member.' },
  not_task_owner: { ar: 'المهمة ليست مسندة إلى هذا العضو.', en: 'That task is not assigned to this member.' },
  unknown_task: { ar: 'المهمة غير موجودة.', en: 'That task does not exist.' },
  task_already_done: { ar: 'المهمة مكتملة ولا تحتاج رابطًا.', en: 'That task is already done, so it needs no link.' },
}

async function runTool(db: Db, tool: string, args: Args, trigger: string): Promise<Step> {
  const deny = (reason: string): Step => {
    log(db, 'agent.tool_denied', 'munassiq', tool, { reason, trigger }, { actor_type: 'agent', severity: 'warning' })
    return { tool, args, status: 'denied', summary: DENIED[reason] ?? DENIED.tool_not_allowed }
  }
  if (trigger === 'viewer_chat' && tool !== 'query_project_kpis') return deny('tool_not_allowed')
  if (tool === 'send_magic_link_nudge') {
    try { work.checkRecipient(db, args.member_id as number, args.task_id as number) } catch (e) { return deny((e as SimError).code) }
  }
  log(db, 'agent.tool_call', 'munassiq', tool, { args, trigger }, { actor_type: 'agent' })
  return { tool, args, status: 'ok', ...await TOOLS[tool](db, args) }
}

const TOOLS: Record<string, (db: Db, a: Args) => Promise<{ summary: Pair; report?: Row; data?: Row }> | { summary: Pair; report?: Row; data?: Row }> = {
  query_project_kpis(db) {
    const o = overview(db), [done, spi, time] = o.kpis.map((k: Row) => k.value), top = o.workload[0]
    const risk = top?.at_risk
    return { summary: {
      ar: `الإنجاز ${done}٪ والمخطط ${o.planned}٪. مؤشر أداء الجدول ${spi}، والتسليم في الموعد ${time}٪. المتأخر: ${tasksAr(o.overdue)}. المتوقف: ${tasksAr(o.blocked)}.${risk ? ` أكبر عمل معرّض للخطر لدى ${top.name_ar}: ${risk} يوم عمل.` : ''}`,
      en: `Completion is ${done}% against ${o.planned}% planned. SPI is ${spi} and on-time delivery is ${time}%. Late: ${tasksEn(o.overdue)}. Blocked: ${tasksEn(o.blocked)}.${risk ? ` ${top.name_en} carries the most at-risk work, ${risk} days.` : ''}`,
    } }
  },
  async scan_bottlenecks(db, a) {
    const found = risksOf(loadTasks(db)), sent: string[] = []
    let skipped = 0
    if (a.send_nudges) for (const t of found) {
      if (sent.length >= 3) break
      if (db.emails.some((e) => e.task_id === t.id && ['nudge', 'blocker_followup'].includes(e.kind) && Date.now() - Date.parse(e.created_at) < 86_400_000)) { skipped++; continue }
      await work.sendLink(db, t.assignee_id, t.id, t.status === 'blocked' ? 'blocker_followup' : 'nudge')
      sent.push(t.code)
    }
    const list = (i: 0 | 1) => found.slice(0, 5).map((t) => (i ? `${t.code} ${t.title_en}, ${t.name_en}: ` : `${t.code} ${t.title_ar}، ${t.name_ar}: `) + reasonText(t)[i]).join('\n')
    return { data: { sent, skipped }, summary: {
      ar: `المهام المعرّضة للخطر: ${found.length}.\n${list(0)}${a.send_nudges ? `\nأُرسل ${sent.length} تنبيه برابط خاص. المستبعد لأنه نُبّه خلال آخر 24 ساعة: ${skipped}.` : ''}`,
      en: `Tasks at risk: ${found.length}.\n${list(1)}${a.send_nudges ? `\nNudges sent with a personal link: ${sent.length}. Skipped because they were nudged in the last 24 hours: ${skipped}.` : ''}`,
    } }
  },
  async send_magic_link_nudge(db, a) {
    await work.sendLink(db, a.member_id as number, a.task_id as number)
    const m = by(db.members, a.member_id as number)!, t = by(db.tasks, a.task_id as number)!
    return { summary: { ar: `أُرسل رابط ${t.code} «${t.title_ar}» إلى ${m.name_ar}. أي رابط سابق لهذه المهمة توقف عن العمل.`, en: `Sent ${m.name_en} the link for ${t.code}, “${t.title_en}”. Any earlier link for it has stopped working.` } }
  },
  extract_meeting_actions(db, a) {
    const r = work.extractMinutes(db, by(db.meetings, a.meeting_id as number)!)
    return { summary: { ar: `المحضر جاهز. القرارات: ${r.decisions}، بنود العمل: ${r.actions}. وصل بالبريد إلى ${r.emailed} من الحاضرين.`, en: `Minutes are ready. Decisions: ${r.decisions}. Action items: ${r.actions}. Emailed to ${r.emailed} attendees.` } }
  },
  generate_word_report(db, a) {
    const r = saveReport(db, a.kind as string, a.language as Lang, a.sections as string[] | undefined, { member: a.member_id as number | undefined }, 'munassiq'), [ar, en] = headline(r.payload)
    return { report: r, summary: { ar: `«${r.title_ar}» جاهز بصيغة وورد. ${ar}`, en: `“${r.title_en}” is ready as a Word file. ${en}` } }
  },
}

function saveReport(db: Db, kind: string, lang: Lang, sections: string[] | undefined, slice: Slice, actor: string): Row {
  const payload = buildReport(db, kind, sections, slice)
  const r = { id: db.next++, kind, lang, title_ar: payload.title_ar, title_en: payload.title_en, created_at: iso(), payload }
  db.reports = [...db.reports, r].slice(-12) // snapshots are the biggest thing we keep, localStorage is small
  log(db, 'report.created', actor, r.title_en, { kind, lang }, { actor_type: actor === 'munassiq' ? 'agent' : 'user' })
  return r
}

const WORDS: Record<string, string[]> = {
  kpis: ['kpi', 'metric', 'indicator', 'progress', 'performance', 'schedule', 'مؤشر', 'تقدم', 'انجاز', 'اداء'],
  risks: ['risk', 'blocker', 'bottleneck', 'delay', 'late', 'overdue', 'مخاطر', 'عائق', 'عوائق', 'اختناق', 'تاخر', 'تاخير', 'متاخر'],
  workload: ['workload', 'team', 'capacity', 'people', 'الفريق', 'عبء', 'اعباء', 'الاعضاء'],
  tasks: ['task', 'milestone', 'deliverable', 'sla', 'due', 'مهام', 'مهمه', 'المهام', 'معالم', 'تسليم'],
  meeting: ['meeting', 'minutes', 'decision', 'action item', 'اجتماع', 'محضر', 'قرارات', 'بنود'],
}
function planReport(db: Db, prompt: string): { kind: string; sections?: string[]; member_id?: number } {
  const text = fold(prompt), member = work.mentioned(db, prompt)[0]?.id
  const sections = Object.keys(WORDS).filter((s) => WORDS[s].some((w) => text.includes(w)))
  if (!sections.length && !member) return { kind: 'weekly' }
  if (!member && sections.every((s) => s === 'risks')) return { kind: 'risks' }
  if (!member && sections.includes('workload') && sections.every((s) => s === 'workload' || s === 'kpis')) return { kind: 'workload' }
  return { kind: 'custom', sections: sections.length ? sections : ['tasks', 'risks'], ...(member ? { member_id: member } : {}) }
}

function plan(db: Db, raw: string): { calls: [string, Args][]; reply?: Pair } {
  const text = fold(raw), has = (...w: string[]) => w.some((x) => text.includes(x))
  const named = work.mentioned(db, raw), calls: [string, Args][] = []
  const negated = /\b(don't|don’t|do not|without)\b|(^|\s)(لا|بدون|دون) /.test(text)
  const code = /\bpm-\d+\b/.exec(text)?.[0].toUpperCase()
  const report = has('report', 'word', 'docx', 'تقرير', 'وورد')
  const count = (rx: RegExp) => raw.match(rx)?.length ?? 0
  if (report) {
    const english = has('in english', 'بالانجليزي') || (count(/[A-Za-z]/g) > count(/[\u0621-\u064a]/g) && !has('in arabic', 'arabic report'))
    calls.push(['generate_word_report', { ...planReport(db, raw), language: english ? 'en' : 'ar' }])
  } else if (named.length && !negated && has('send', 'email', 'link', 'remind', 'ارسل', 'ارسال', 'رابط', 'ذكر ', 'ذكري', 'راسل', 'بريد')) {
    for (const m of named.slice(0, 3)) {
      const mine = loadTasks(db, { member: m.id }).filter((t) => t.status !== 'done')
      const task = code ? db.tasks.find((t) => t.code === code) : risksOf(mine)[0] ?? mine[0]
      if (!task) return { calls: [], reply: { ar: `لا توجد مهام مفتوحة لدى ${m.name_ar}.`, en: `${m.name_en} has no open tasks.` } }
      calls.push(['send_magic_link_nudge', { member_id: m.id, task_id: task.id }])
    }
  } else if (has('nudge', 'remind', 'risk', 'late', 'overdue', 'delay', 'blocker', 'نبه', 'ذكر', 'مخاطر', 'تاخر', 'متاخر', 'عائق', 'عوائق')) {
    calls.push(['scan_bottlenecks', { send_nudges: !negated && has('nudge', 'remind', 'send', 'email', 'نبه', 'ذكر', 'ارسل', 'راسل') }])
  } else if (has('meeting', 'minutes', 'اجتماع', 'محضر') && db.meetings.length) {
    calls.push(['extract_meeting_actions', { meeting_id: db.meetings.at(-1)!.id }])
  }
  if (!report && has('kpi', 'status', 'progress', 'how are we', 'spi', 'مؤشر', 'الوضع', 'تقدم', 'انجاز', 'وضع المشروع')) calls.unshift(['query_project_kpis', {}])
  return calls.length ? { calls } : { calls, reply: {
    ar: 'أستطيع عرض المؤشرات، وفحص المخاطر وتنبيه أصحاب المهام، وإرسال رابط مهمة لأحد أعضاء الفريق، وإعداد تقرير وورد، واستخراج محضر الاجتماع. اكتب ما تحتاجه.',
    en: 'I can show the indicators, check risks and nudge task owners, email a task link to someone on the team, prepare a Word report, or pull minutes from the last meeting. Tell me which one you need.' } }
}

async function chat(db: Db, message: string) {
  const role = db.role!, verdict = screen(message, 2000)
  let reply: Pair, trace: Step[] = [], blocked = 0
  const outside = (verdict.text.match(EMAIL) ?? []).filter((e) => !db.members.some((m) => m.email === e.toLowerCase()))
  if (verdict.bad) {
    blocked = 1
    log(db, 'guard.injection_blocked', role, 'agent chat', { findings: verdict.findings, excerpt: verdict.text.slice(0, 120) }, { severity: 'critical' })
    reply = { ar: 'أوقفت هذه الرسالة لأنها تحاول تغيير تعليماتي أو كشف بيانات سرية. سُجّلت المحاولة في سجل التدقيق.', en: 'I stopped that message because it tries to change my instructions or expose secrets. The attempt is in the audit log.' }
  } else if (outside.length) {
    blocked = 1
    log(db, 'policy.recipient_blocked', role, 'agent chat', { addresses: outside.slice(0, 3) }, { severity: 'warning' })
    reply = { ar: 'لا أستطيع مراسلة عنوان من خارج أعضاء المشروع. اختر عضوًا من الفريق.', en: "I can't email an address outside the project team. Pick a team member instead." }
  } else {
    const next = plan(db, verdict.text)
    for (const [tool, args] of next.calls) trace.push(await runTool(db, tool, args, `${role}_chat`))
    reply = next.reply ?? { ar: trace.map((s) => s.summary.ar).join('\n\n'), en: trace.map((s) => s.summary.en).join('\n\n') }
  }
  const report = trace.find((s) => s.report)?.report
  trace = trace.map(({ tool, args, status, summary }) => ({ tool, args, status, summary }))
  db.chat.push({ id: db.next++, role: 'user', actor: role, text_ar: message, text_en: message, trace: [], blocked },
    { id: db.next++, role: 'assistant', actor: role, text_ar: reply.ar, text_en: reply.en, trace, blocked, report_id: report?.id ?? null, report_ar: report?.title_ar ?? null, report_en: report?.title_en ?? null, report_lang: report?.lang ?? null })
  db.chat = db.chat.slice(-60)
  return { ...reply, trace }
}

// --- routes

const num = (v: string | null) => (v ? Number(v) : null)

async function handle(db: Db, path: string, query: URLSearchParams, body: Row | undefined): Promise<unknown> {
  const [head, id, tail] = path.split('/').slice(1)
  if (head === 'config') return { demo: true, provider: 'demo' }
  if (head === 'action') return id === 'open' ? work.openLink(db, body!.token) : work.actOnLink(db, body!.token, body!.action, body!.note ?? '')
  if (head === 'login') {
    if (!body!.demo_role) throw new SimError('wrong_key', 401)
    db.role = body!.demo_role
    log(db, 'auth.login', db.role!, 'dashboard')
    return { role: db.role }
  }
  if (head === 'logout') { db.role = null; return { ok: true } }
  if (!db.role) throw new SimError('sign_in_required', 401)
  const boss = db.role === 'coordinator'
  if (!boss && (head === 'emails' || head === 'audit' || (body && head !== 'chat'))) throw new SimError('not_allowed', 403)

  if (!body) switch (head) {
    case 'me': return { role: db.role }
    case 'overview': return overview(db, { phase: num(query.get('phase')), member: num(query.get('member')), priority: query.get('priority'), weeks: num(query.get('weeks')) })
    case 'directory': return { members: db.members.map((m) => (boss ? m : { ...m, email: m.email.replace(/^(.)[^@]*/, '$1***') })), phases: db.phases, tasks: loadTasks(db) }
    case 'emails': return work.listMail(db)
    case 'meetings': return id === 'script'
      ? script.map(([member_id, text_ar, text_en]) => { const m = member_id ? by(db.members, member_id)! : { name_ar: 'ضيف خارجي', name_en: 'External guest' }; return { member_id, text_ar, text_en, name_ar: m.name_ar, name_en: m.name_en } })
      : db.meetings.slice(-20).reverse().map(present(db))
    case 'reports': return db.reports.map(({ payload: _, ...r }) => r).reverse()
    case 'chat': return db.chat.filter((c) => c.actor === db.role)
    case 'audit': return { chain: await verify(db), entries: db.audit.slice(-200).reverse() }
  } else switch (head) {
    case 'tasks': return work.unblock(db, Number(id))
    case 'emails': {
      if (tail === 'demo-link') return work.demoLink(db, Number(id))
      if (body.kind !== 'message') {
        if (!body.task_id) throw new SimError('task_required', 422)
        return { id: await work.sendLink(db, body.member_id, body.task_id, body.kind, body.note, db.role) }
      }
      const note = stripAddresses(clean(body.note, 300))
      if (!note) throw new SimError('message_needs_text', 422)
      return { id: work.mail(db, body.member_id, 'message', ['رسالة من منسّق المشروع', 'A message from the project coordinator'], [{ type: 'p', ar: note, en: note }], null, 'out', db.role) }
    }
    case 'meetings': {
      if (id === 'items') return work.addToPlan(db, Number(tail))
      const single = (l: Row) => ({ speaker: l.speaker, text_ar: l.text, text_en: l.text })
      const lines = id === 'call' ? [...work.callLines(db, body.script_lines), ...body.extra.map(single)] : body.lines.map(single)
      if (!lines.length) throw new SimError('empty_transcript', 422)
      const title: [string, string] = id === 'call' ? ['متابعة تجربة خط 3', 'Line 3 pilot check-in'] : [body.title || 'اجتماع', body.title || 'Meeting']
      const m = work.ingest(db, title, id, lines, db.role)
      await runTool(db, 'extract_meeting_actions', { meeting_id: m.id }, 'meeting')
      return present(db)(m)
    }
    case 'reports': {
      let kind = body.kind, sections: string[] | undefined, member = body.member
      if (kind === 'custom') {
        const v = screen(body.prompt, 500)
        if (v.bad) {
          log(db, 'guard.injection_blocked', db.role, 'report prompt', { findings: v.findings }, { severity: 'critical' })
          throw new SimError('prompt_rejected', 422)
        }
        const wanted = planReport(db, v.text)
        kind = wanted.kind; sections = wanted.sections; member = wanted.member_id ?? member
      }
      const { payload: _, ...r } = saveReport(db, kind, body.lang, sections, { phase: body.phase, member, priority: body.priority, weeks: body.weeks }, db.role)
      return r
    }
    case 'chat': return chat(db, body.message)
    case 'agent': return runTool(db, 'scan_bottlenecks', { send_nudges: true }, 'coordinator_chat')
  }
  throw new SimError('not_found', 404)
}

const present = (db: Db) => (m: Row) => ({ ...m, items: m.items.map((i: Row) => { const o = i.owner_id ? by(db.members, i.owner_id) : null; return { ...i, name_ar: o?.name_ar ?? null, name_en: o?.name_en ?? null } }) })

export async function simulate(url: string, body?: unknown): Promise<unknown> {
  const { pathname, searchParams } = new URL(url, 'http://sim')
  try {
    return await transact(seed, (db) => handle(db, pathname, searchParams, body as Row | undefined))
  } catch (e) {
    if (e instanceof SimError) throw new ApiError(e.code, e.status)
    throw e
  }
}

export async function reportFile(id: number, lang?: string): Promise<{ blob: Blob; name: string }> {
  const r = await transact(seed, (db) => {
    const found = by(db.reports, id)
    if (found) log(db, 'report.downloaded', db.role ?? 'viewer', found.title_en, { lang: lang ?? found.lang })
    return found
  })
  if (!r) throw new ApiError('not_found', 404)
  const language = (lang ?? r.lang) as Lang
  const { render } = await import('./docx')
  return { blob: await render(r.payload, language), name: `munassiq-${r.kind}-${r.created_at.slice(0, 10)}-${language}.docx` }
}
