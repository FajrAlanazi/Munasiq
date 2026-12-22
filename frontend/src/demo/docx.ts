// Browser twin of services/docx.py, same layout through the docx package
import { AlignmentType, BorderStyle, Document, Footer, HeadingLevel, LevelFormat, Packer, PageNumber, Paragraph, ShadingType, Table, TableCell, TableRow, TextRun, WidthType } from 'docx'
import type { Lang } from '../lib/i18n'
import { dayText, type Row } from './core'
import { headline } from './kpi'

const T: Record<string, [string, string]> = {
  project: ['المشروع', 'Project'], client: ['العميل', 'Client'], date: ['تاريخ التقرير', 'Report date'], lead: ['إدارة المشروع', 'Project manager'], period: ['مدة المشروع', 'Project dates'],
  scope: ['النطاق', 'Scope'], all: ['المشروع كاملًا', 'Whole project'], summary: ['الملخص', 'Summary'], kpis: ['مؤشرات الأداء', 'Key indicators'], risks: ['المخاطر والتوصيات', 'Risks and recommendations'],
  workload: ['عبء العمل حسب العضو', 'Workload by team member'], tasks: ['المهام المفتوحة', 'Open tasks'], meeting: ['بنود آخر اجتماع', 'From the last meeting'], indicator: ['المؤشر', 'Indicator'],
  now: ['الآن', 'Now'], before: ['قبل أسبوع', 'A week ago'], change: ['التغير', 'Change'], task: ['المهمة', 'Task'], owner: ['المسؤول', 'Owner'], why: ['السبب', 'Why'], fix: ['التوصية', 'Recommendation'],
  due: ['الموعد', 'Due'], status: ['الحالة', 'Status'], progress: ['الإنجاز', 'Progress'], member: ['العضو', 'Member'], open: ['مهام مفتوحة', 'Open tasks'], days: ['أيام عمل متبقية', 'Days of work left'],
  risk_days: ['منها معرّض للخطر', 'Of which at risk'], decisions: ['القرارات', 'Decisions'], actions: ['بنود العمل', 'Action items'], none: ['لا يوجد ما يستدعي الذكر.', 'Nothing to report.'], page: ['صفحة', 'Page'],
  completion: ['نسبة الإنجاز', 'Completion rate'], spi: ['مؤشر أداء الجدول (SPI)', 'Schedule performance index (SPI)'], on_time: ['التسليم في الموعد', 'On-time delivery'], resolution: ['متوسط حل العوائق', 'Average blocker resolution'],
  done: ['مكتملة', 'Done'], in_progress: ['قيد التنفيذ', 'In progress'], todo: ['لم تبدأ', 'Not started'], blocked: ['متوقفة', 'Blocked'],
  critical: ['أولوية حرجة', 'Critical priority'], high: ['أولوية عالية', 'High priority'], medium: ['أولوية متوسطة', 'Medium priority'], low: ['أولوية منخفضة', 'Low priority'],
}
const FILL: Record<string, string> = { high: 'FEE2E2', medium: 'FEF3C7', low: 'D1FAE5', none: 'F1F5F9' }
const FONT = { ascii: 'Arial', hAnsi: 'Arial', cs: 'Arial', eastAsia: 'Arial' }
const cm = (n: number) => Math.round(n * 567)
type Look = { bold?: boolean; size?: number; color?: string }

export async function render(r: Row, lang: Lang): Promise<Blob> {
  const ar = lang === 'ar', i = ar ? 0 : 1, sep = ar ? '، ' : ', '
  const t = (k: string) => T[k][i]
  const pick = (row: Row, f: string): string => row[`${f}_${lang}`] ?? ''
  const day = (d: string) => dayText(d, lang)
  const run = (text: string, { bold, size = 11, color = '0F172A' }: Look = {}) => new TextRun({ text, bold, size: size * 2, color, font: FONT, rightToLeft: ar })
  const para = (text: string, look?: Look, after = 120, before = 0) => new Paragraph({ bidirectional: ar, spacing: { after, before }, children: [run(text, look)] })
  const heading = (text: string, level: 1 | 2 = 1) => new Paragraph({
    heading: level === 1 ? HeadingLevel.HEADING_1 : HeadingLevel.HEADING_2, bidirectional: ar, keepNext: true, spacing: { before: level === 1 ? 360 : 200, after: 120 }, children: [run(text, { bold: true, size: level === 1 ? 15 : 12 })],
  })
  const line = { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' }, none = { style: BorderStyle.NONE, size: 0, color: 'auto' }
  const table = (widths: number[], head: string[] | null, body: (string | number)[][], fill: (row: number, col: number) => string | undefined = () => undefined) => new Table({
    visuallyRightToLeft: ar, alignment: AlignmentType.CENTER, columnWidths: widths.map(cm), width: { size: widths.reduce((s, w) => s + cm(w), 0), type: WidthType.DXA },
    borders: { top: line, bottom: line, insideHorizontal: line, left: none, right: none, insideVertical: none },
    rows: [...(head ? [head] : []), ...body].map((cells, n) => {
      const isHead = !!head && n === 0
      return new TableRow({ cantSplit: true, tableHeader: isHead, children: cells.map((value, c) => {
        const color = isHead ? 'E2E8F0' : fill(n - (head ? 1 : 0), c)
        return new TableCell({ width: { size: cm(widths[c]), type: WidthType.DXA }, margins: { top: 70, bottom: 70, left: 100, right: 100 },
          shading: color ? { type: ShadingType.CLEAR, color: 'auto', fill: color } : undefined, children: [para(String(value), { bold: isHead || (!head && c % 2 === 0), size: 10 }, 0)] })
      }) })
    }),
  })
  const kpi = (v: number | null, key: string, signed = false) => {
    if (v === null) return '-'
    if (signed && !v) return '0'
    const pct = key === 'completion' || key === 'on_time'
    const unit = key === 'resolution' ? (ar ? ' يوم' : ' days') : !pct ? '' : signed ? (ar ? ' نقطة' : ' pts') : ar ? '٪' : '%'
    return `${signed ? '\u200e' : ''}${signed && v > 0 ? '+' : ''}${v}${unit}`
  }
  const scope = [pick(r.scope, 'phase'), r.scope.priority && t(r.scope.priority), r.scope.weeks && (ar ? `آخر ${r.scope.weeks} أسابيع` : `Last ${r.scope.weeks} weeks`)].filter(Boolean)
  const p = r.project
  const body: (Paragraph | Table)[] = [
    new Table({ visuallyRightToLeft: ar, alignment: AlignmentType.CENTER, columnWidths: [cm(17)], width: { size: cm(17), type: WidthType.DXA }, rows: [new TableRow({ children: [new TableCell({
      width: { size: cm(17), type: WidthType.DXA }, shading: { type: ShadingType.CLEAR, color: 'auto', fill: '0F172A' }, margins: { left: 140, right: 140 },
      children: [para(pick(r, 'title'), { bold: true, size: 20, color: 'FFFFFF' }, 40, 200), para(pick(p, 'name'), { color: 'CBD5E1' }, 200)] })] })] }),
    para('', undefined, 0),
    table([3.2, 5.3, 3.2, 5.3], null, [[t('project'), p.code, t('client'), pick(p, 'client')], [t('lead'), pick(r.lead, 'name'), t('date'), day(r.as_of)],
      [t('period'), `${day(p.start_date)} - ${day(p.end_date)}`, t('scope'), scope.join(sep) || t('all')]]),
    heading(t('summary')), para(headline(r)[i]),
  ]
  for (const s of r.sections as string[]) {
    body.push(heading(t(s)))
    if (s === 'kpis') body.push(table([7.4, 3.2, 3.2, 3.2], ['indicator', 'now', 'before', 'change'].map(t), r.kpis.map((k: Row) => [t(k.key), kpi(k.value, k.key), kpi(k.previous, k.key), kpi(k.delta, k.key, true)])))
    else if (s === 'workload') body.push(table([7.4, 3.2, 3.2, 3.2], ['member', 'open', 'days', 'risk_days'].map(t), r.workload.map((m: Row) => [`${pick(m, 'name')}${sep}${pick(m, 'role')}`, m.open, (m.safe + m.at_risk).toFixed(1), m.at_risk]),
      (n, c) => (c === 3 && r.workload[n].at_risk ? FILL[r.workload[n].at_risk >= 5 ? 'high' : 'medium'] : undefined)))
    else if (s === 'meeting' ? !r.meeting : !r[s].length) body.push(para(t('none')))
    else if (s === 'risks') body.push(table([5.4, 2.9, 3.3, 5.4], ['task', 'owner', 'why', 'fix'].map(t), r.risks.map((x: Row) => [`${x.code} ${pick(x, 'title')}`, pick(x, 'name'), pick(x, 'reason'), pick(x, 'fix')]), (n, c) => (c === 2 ? FILL[r.risks[n].risk] : undefined)))
    else if (s === 'tasks') body.push(table([5.9, 3.2, 3, 2.5, 2.4], ['task', 'owner', 'due', 'status', 'progress'].map(t), r.tasks.map((x: Row) => [`${x.code} ${pick(x, 'title')}`, pick(x, 'name'), day(x.due_date), t(x.status), `${x.progress}${ar ? '٪' : '%'}`]),
      (n, c) => (c === 3 ? FILL[r.tasks[n].status === 'todo' && r.tasks[n].risk === 'low' ? 'none' : r.tasks[n].risk] : undefined)))
    else {
      body.push(para(`${pick(r.meeting, 'title')}${sep}${day(r.meeting.processed_at)}`, { color: '475569' }))
      for (const [kind, label] of [['decision', 'decisions'], ['action', 'actions']]) {
        const items = r.meeting.items.filter((x: Row) => x.kind === kind)
        if (!items.length) continue
        body.push(heading(t(label), 2), ...items.map((x: Row) => new Paragraph({ bidirectional: ar, numbering: { reference: 'dots', level: 0 }, spacing: { after: 80 },
          children: [run(`${pick(x, 'name') ? `${pick(x, 'name')}: ` : ''}${pick(x, 'text')}${x.due_date ? ` (${day(x.due_date)})` : ''}`)] })))
      }
    }
  }
  const doc = new Document({
    title: pick(r, 'title'), creator: 'Munassiq', lastModifiedBy: 'Munassiq', description: '',
    numbering: { config: [{ reference: 'dots', levels: [{ level: 0, format: LevelFormat.BULLET, text: '•', alignment: AlignmentType.START, style: { paragraph: { indent: { start: 480, hanging: 240 } } } }] }] },
    sections: [{ properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: cm(1.8), bottom: cm(1.8), left: cm(2), right: cm(2) } } }, children: body,
      footers: { default: new Footer({ children: [new Paragraph({ bidirectional: ar, children: [run(ar ? 'صادر عن نظام مُنسّق | © 2026 فجر عاطف العنزي' : 'Generated by Munassiq System | © 2026 Fajr Atif Alanazi', { size: 9, color: '475569' })] }), new Paragraph({ bidirectional: ar, children: [run(`${t('page')} `, { size: 9, color: '475569' }), new TextRun({ children: [PageNumber.CURRENT], size: 18, color: '475569', font: FONT, rightToLeft: ar })] })] }) } }],
  })
  return Packer.toBlob(doc)
}
