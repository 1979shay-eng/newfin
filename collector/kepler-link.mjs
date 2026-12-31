// שכבת הדוחות של שמיר (לשעבר קפלר; שמות הקובץ, הפונקציות והטבלאות kepler_* נשארו בכוונה) — עזרים משותפים לשני האספנים:
//   financial-reports.mjs  (PDF ממאיה)      ·  magna-xbrl.mjs (נתונים מתויגים ממגנא)
// שמיר יושב באותו פרויקט Supabase של האתר, ולכן האספן כותב ישירות לטבלאות kepler_*.
import { createRequire } from 'node:module'
import { db } from './db.mjs'

// ── קישור לישות בשמיר ─────────────────────────────────────────────
// שמות החברות שונים בכל מקור: מאיה "מטריקס", מגנא "מטריקס אי.טי. בע\"מ", שמיר "מטריקס אי.טי".
// משווים אחרי נירמול (בלי בע"מ/סיומות תאגיד/פיסוק), ואז לפי כינויים.
// הסיומות מוסרות אחרי שהפיסוק כבר הפך לרווח: בע"מ → "בע מ", אי.טי → "אי טי".
const CORP_SUFFIX = /(^|\s)(בע מ|בעמ|ltd|limited|inc|plc|corp|corporation)(?=\s|$)/g
export function normName(s) {
  return String(s ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\(\d{4}\)/g, ' ') // "(1988)"
    .replace(/["'״׳`.,()\-–—/\\_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(CORP_SUFFIX, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

let entityCache = null
export async function loadKeplerCompanies() {
  if (entityCache) return entityCache
  const { data, error } = await db.from('kepler_entities').select('id,name,slug,aliases').eq('kind', 'company')
  if (error) throw error
  entityCache = (data || []).map((e) => ({
    id: e.id,
    name: e.name,
    keys: new Set([normName(e.name), e.slug, ...(e.aliases || []).map((a) => normName(a.replace(/-/g, ' ')))].filter(Boolean)),
  }))
  return entityCache
}

// מחזיר { id, name } של ישות שמיר התואמת לשם חברה, או null.
// התאמה מדויקת קודם; אחר כך הכלה (שם קצר בתוך ארוך) רק כשיש מועמד יחיד.
export async function matchKeplerEntity(...names) {
  const ents = await loadKeplerCompanies()
  const keys = names.map(normName).filter(Boolean)
  if (!keys.length) return null
  for (const e of ents) for (const k of keys) if (e.keys.has(k)) return { id: e.id, name: e.name }
  const cands = ents.filter((e) => [...e.keys].some((ek) => ek.length >= 3 && keys.some((k) => k.includes(ek) || ek.includes(k))))
  return cands.length === 1 ? { id: cands[0].id, name: cands[0].name } : null
}

// ── סיווג דיווחים ממאיה ────────────────────────────────────────────
// מסווג לפי הכותרת בלבד (ה-formId במאיה לא אחיד בין חברות רגילות לדואליות).
// סוגים: annual · quarterly · presentation · rating (דוח מעקב/אשרור דירוג, לא דירוג הנפקה) ·
//        debt (מצבת התחייבויות לפי מועדי פירעון — דיווח HTML) · reserves (דוח עתודות/משאבים של נכס נפט וגז) · other
// "דוחות שנתיים של הנאמן לאג"ח" הוא דוח של הנאמן, לא של החברה — מסונן
const NOT_REPORT = /מועד פרסום|צפוי(ה)? לפרסם|זימון|שיחת ועידה|אישור סקירת|Form 52-109|הודעה בדבר|דחיית|תזכורת|נאמן|שטר נאמנות/
const RATING_AGENCY = /מידרוג|מעלות|S&P|Fitch|Moody/i
// דירוג של הנפקה/סדרה חדשה — לא זה שמבקשים לניתוח
const RATING_ISSUANCE = /להנפק|שתנפיק|שינפיק|הנפקת|קובעת דירוג|מתן דירוג|נתנה דירוג|דירוג מקדמי|דרוג מקדמי|מותנה|\(P\)|סדרה חדשה|מסירה את ההתניה|ני["״]?ע מסחריים/
const RATING_FOLLOWUP = /מותירה על כנ|מאשרר|אשרר|אישרור|מעקב|מעלה (את )?(ה)?דירוג|מורידה (את )?(ה)?דירוג|מעדכנת|משנה (את )?(ה)?אופק|אופק הדירוג|תחזית הדירוג|דוח הדירוג המלא|הערכת האיתנות/
// "דוח עתודות, משאבים מותנים ... בנכס הנפט סי-ליון" — דיווח מיידי נפרד לכל נכס
const RESERVES = /דו["״]?ח(ות)?\s+(ה)?(עתודות|משאבים)|משאבים\s+(מותנים|מנובאים)|עתודות.{0,40}תזרים/
export function classifyReport(title) {
  const t = String(title ?? '')
  if (/מצבת התחייבו(ת|יות)|מועדי פר[יע]?עון/.test(t) && !/דחיית/.test(t)) return 'debt'
  if (RATING_AGENCY.test(t) || /דו["״]?ח דירוג/.test(t)) {
    if (RATING_FOLLOWUP.test(t) && !RATING_ISSUANCE.test(t)) return 'rating'
    return 'other'
  }
  if (NOT_REPORT.test(t)) return 'other'
  if (/מצגת/.test(t)) return /דוח|רבעון|תוצאות|שוק ההון|משקיעים|כספי|שנת/.test(t) ? 'presentation' : 'other'
  if (RESERVES.test(t) && !/תקופתי/.test(t)) return 'reserves'
  if (/דו["״]?ח(ות)? (תקופתי|שנתי)|תקופתי ושנתי|annual report|10-?K\b/i.test(t)) return 'annual'
  if (/דו["״]?ח(ות)? (רבעוני|רבעון|כספי|ביניים|לרבעון)|רבעון \d|חצי שנתי|quarterly report|10-?Q\b|6-?K\b/i.test(t)) return 'quarterly'
  return 'other'
}

// שם הנכס מתוך הכותרת: "... בנכסי הנפט טיבריוס ולוגן" → "טיבריוס ולוגן". הדוח האחרון נשמר לכל נכס בנפרד.
// זהה ל-reserveAsset בפונקציית ה-Edge shamir-reserves.
export function reserveAsset(title) {
  // כותרת עם כמה נושאים ("...FID בפרויקט ההרחבה;דוח משאבים ... בחזקות לוויתן") → החלק של הדוח
  const seg = String(title ?? '').split(';').filter((x) => /עתודות|משאבים/.test(x)).pop() ?? String(title ?? '')
  const t = seg.replace(/\s+/g, ' ').trim()
  const m = t.match(/(?:^|\s)[בל](?:נכסי|נכס|פרויקט|חזקות|חזקת|רישיונות|רישיון|מאגרי|מאגר|שדות|שדה)\s+(?:ה?נפט(?: והגז| וגז)?\s+|ה?גז\s+)?(.+)$/)
  return (m ? m[1] : t).replace(/^[-–\s]+|^של\s+/, '').split(/\s*[,(–]|\s+-\s+|\s+ורישיו|\s+ליום\s/)[0].trim() || t
}

// "משבצות" הסט המלא לניתוח חברה. מצגת שנתית = מצגת שתקופתה מסתיימת ב-31.12.
// maxMonths = חלון סביר אחורה; מסמך ישן יותר לא ממלא את המשבצת (עדיף "חסר" מאשר מצגת מ-2016).
export const DOSSIER_SLOTS = [
  { key: 'annual', label: 'דוח שנתי אחרון', maxMonths: 15, match: (r) => r.report_kind === 'annual' },
  { key: 'quarterly', label: 'דוח רבעוני אחרון', maxMonths: 6, match: (r) => r.report_kind === 'quarterly' },
  { key: 'presentation', label: 'מצגת אחרונה', maxMonths: 6, match: (r) => r.report_kind === 'presentation' },
  { key: 'presentation_annual', label: 'מצגת שנתית', maxMonths: 15, match: (r) => r.report_kind === 'presentation' && /-12-31$/.test(r.period_end || '') },
  { key: 'rating', label: 'דוח דירוג אחרון (מעקב)', maxMonths: 24, match: (r) => r.report_kind === 'rating' },
  { key: 'debt', label: 'מצבת התחייבויות אחרונה (HTML)', maxMonths: 6, match: (r) => r.report_kind === 'debt' },
]
export const DOSSIER_MAX_MONTHS = Math.max(...DOSSIER_SLOTS.map((s) => s.maxMonths))
export const monthsAgo = (iso) => (iso ? (Date.now() - new Date(iso).getTime()) / (30.44 * 86400000) : Infinity)

// תאריך סוף התקופה מתוך הכותרת. מחזיר 'YYYY-MM-DD' או null.
export function periodEndFromTitle(title) {
  const t = String(title ?? '')
  let m = t.match(/(\d{1,2})[./](\d{1,2})[./](\d{2,4})/)
  if (m) {
    const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3])
    return `${y}-${String(m[2]).padStart(2, '0')}-${String(m[1]).padStart(2, '0')}`
  }
  m = t.match(/רבעון\s*(\d)(?:\/חצי שנתי)?\s*(?:לשנת|של שנת|שנת)?\s*(\d{4})/) || t.match(/(?:ה)?רבעון\s*ה?(ראשון|שני|שלישי|רביעי)\s*(?:לשנת|של שנת|שנת)?\s*(\d{4})/)
  if (m) {
    const q = { 1: 1, 2: 2, 3: 3, 4: 4, ראשון: 1, שני: 2, שלישי: 3, רביעי: 4 }[m[1]]
    return `${m[2]}-${['03-31', '06-30', '09-30', '12-31'][q - 1]}`
  }
  m = t.match(/חצי שנתי\s*(?:לשנת)?\s*(\d{4})/)
  if (m) return `${m[1]}-06-30`
  m = t.match(/(?:תקופתי|שנתי|לשנת)\D{0,12}(\d{4})/)
  if (m) return `${m[1]}-12-31`
  // "מצגת לסיכום שנת 2025" / "תוצאות שנת 2025" — שנה בלי רבעון = מצגת שנתית
  m = t.match(/(?:סיכום |תוצאות )?שנת\s*(\d{4})/)
  if (m && !/רבעון|חצי|Q[1-3]|תשעת|ששת|שלושת/.test(t)) return `${m[1]}-12-31`
  // אנגלית: "As of June 30, 2026" / "as at 30 June 2026" / "Q3 2026"
  const MONTHS = { january: '01', february: '02', march: '03', april: '04', may: '05', june: '06', july: '07', august: '08', september: '09', october: '10', november: '11', december: '12' }
  m = t.match(/\b([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})\b/) || t.match(/\b(\d{1,2})\s+([A-Za-z]+),?\s+(\d{4})\b/)
  if (m) {
    const [a, b] = /^\d/.test(m[1]) ? [m[2], m[1]] : [m[1], m[2]]
    const mm = MONTHS[a.toLowerCase()]
    if (mm) return `${m[3]}-${mm}-${String(b).padStart(2, '0')}`
  }
  m = t.match(/\bQ([1-4])[\s-]*(\d{4})\b/i)
  if (m) return `${m[2]}-${['03-31', '06-30', '09-30', '12-31'][Number(m[1]) - 1]}`
  m = t.match(/\b(?:annual report|10-?K)\D{0,12}(\d{4})\b/i)
  if (m) return `${m[1]}-12-31`
  return null
}

// ── חילוץ טקסט מ-PDF (pdfjs) ───────────────────────────────────────
// שורות נבנות לפי קואורדינטת Y, כך שטבלאות נשארות שורה-שורה. העברית יוצאת בסדר לוגי.
let pdfjsMod = null
async function pdfjs() {
  if (pdfjsMod) return pdfjsMod
  const require = createRequire(import.meta.url)
  const p = require.resolve('pdfjs-dist/legacy/build/pdf.mjs')
  pdfjsMod = await import('file:///' + p.replace(/\\/g, '/'))
  return pdfjsMod
}
export const MAX_TEXT = 1_500_000
export async function pdfToText(buf, { maxPages = 400 } = {}) {
  const lib = await pdfjs()
  const warn = console.warn
  console.warn = () => {} // pdfjs מדפיס אזהרות גופנים לכל עמוד
  try {
    const doc = await lib.getDocument({ data: new Uint8Array(buf), useSystemFonts: true, disableFontFace: true, verbosity: 0 }).promise
    const pages = []
    const n = Math.min(doc.numPages, maxPages)
    let total = 0
    for (let p = 1; p <= n && total < MAX_TEXT; p++) {
      const page = await doc.getPage(p)
      const tc = await page.getTextContent()
      const lines = []
      let line = ''
      let lastY = null
      for (const it of tc.items) {
        if (!('str' in it)) continue
        const y = Math.round(it.transform[5])
        if (lastY !== null && Math.abs(y - lastY) > 2) {
          lines.push(line)
          line = ''
        }
        line += it.str + (it.hasEOL ? '' : ' ')
        lastY = y
      }
      lines.push(line)
      const txt = `[עמוד ${p}]\n` + lines.map((l) => l.replace(/\s+$/, '')).filter((l) => l.trim()).join('\n')
      pages.push(txt)
      total += txt.length
      page.cleanup()
    }
    return { text: pages.join('\n\n').slice(0, MAX_TEXT), pages: doc.numPages }
  } finally {
    console.warn = warn
  }
}

// ── דיווחי HTML של מאיה (טפסים מובנים כמו מצבת התחייבויות, ת126) ───────
// הקבצים ב-windows-1255. טבלאות → שורה לכל <tr>, תאים מופרדים ב-" | ".
export function htmlToText(buf) {
  let html
  try {
    html = new TextDecoder('windows-1255').decode(buf)
    if (/charset=["']?utf-?8/i.test(html.slice(0, 2000)) || /[�]/.test(html.slice(0, 5000))) html = buf.toString('utf8')
  } catch {
    html = buf.toString('utf8')
  }
  const strip = (s) =>
    s
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&quot;/g, '"')
      .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
      .replace(/\s+/g, ' ')
      .trim()
  html = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<!--[\s\S]*?-->/gi, '')
  const lines = []
  // טבלאות: כל שורה בנפרד
  const rows = html.split(/<\/tr\s*>/i)
  for (const row of rows) {
    const cells = row
      .split(/<\/t[dh]\s*>/i)
      .map((c) => strip(c.replace(/^[\s\S]*<t[dh][^>]*>/i, (m) => m.replace(/^[\s\S]*?(<t[dh][^>]*>)$/i, '$1')).replace(/^[\s\S]*?<t[dh][^>]*>/i, '')))
      .filter((c) => c)
    if (cells.length) lines.push(cells.join(' | '))
    else {
      const t = strip(row)
      if (t) lines.push(t)
    }
  }
  return lines
    .map((l) => l.replace(/^(\|\s*)+|(\s*\|)+$/g, '').trim())
    .filter((l) => l && !/^_+$/.test(l) && l !== 'false' && !/^\|( \|)*$/.test(l))
    .join('\n')
}

// ── דוחות iXBRL של מאיה (מ-2026: דוח רבעוני/שנתי בלי PDF) ──────────────
// הקובץ הוא PDF שהומר ל-HTML במיקום מוחלט: עמוד = div.stl_02, שורה = div עם top/left,
// מילה = span. המילים בשורה עברית שמורות בסדר חזותי (משמאל לימין) — הופכים לסדר לוגי
// (רצפים באנגלית נשארים בסדרם, פיסוק שוליים חוזר לסוף). התגים ix:* נשמרים כטקסט רגיל.
const HEB = /[֐-׿]/
function fixToken(t) {
  // בשורה עברית: ".1.11" → "1.11." (פיסוק שוליים חוזר לסוף)
  const m = t.match(/^([.,:;!?]+)(.*[\p{L}\p{N}].*)$/u)
  return m ? m[2] + m[1] : t
}
const LATIN = /^[^֐-׿]*[A-Za-z][^֐-׿]*$/
function logicalOrder(words) {
  // היפוך סדר המילים, ואז החזרת רצפים לטיניים ("G City Europe") לסדרם הטבעי
  const rev = words.slice().reverse().map(fixToken)
  const out = []
  for (let i = 0; i < rev.length; ) {
    if (LATIN.test(rev[i])) {
      let j = i
      while (j < rev.length && LATIN.test(rev[j])) j++
      out.push(...rev.slice(i, j).reverse())
      i = j
    } else out.push(rev[i++])
  }
  return out.join(' ')
}
export function ixbrlToText(buf) {
  const decode = (s) =>
    s.replace(/&nbsp;|&#160;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
  let html = buf.toString('utf8')
  html = html.replace(/<ix:header[\s\S]*?<\/ix:header>/gi, '').replace(/<img[^>]*>/gi, '').replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/gi, '')
  const pages = html.split(/<div class="stl_ stl_02">/i).slice(1)
  if (!pages.length) return ixbrlFormatB(html, decode)
  const out = []
  pages.forEach((pg, i) => {
    const lines = []
    // שורה: div עם left/top בסגנון; התוכן עד ה-div הבא באותה רמה
    const re = /<div[^>]*style="[^"]*left:\s*([\d.]+)em;\s*top:\s*([\d.]+)em;[^"]*"[^>]*>([\s\S]*?)(?=<div[^>]*style="[^"]*left:|$)/gi
    let m
    while ((m = re.exec(pg))) {
      const words = []
      const sre = /<span[^>]*>([\s\S]*?)<\/span>/gi
      let s
      const inner = m[3].replace(/<\/?ix:[^>]*>/gi, '')
      while ((s = sre.exec(inner))) {
        const w = decode(s[1].replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim()
        if (w) words.push(w)
      }
      if (!words.length) continue
      let text = words.join(' ')
      if (HEB.test(text)) text = logicalOrder(text.split(' '))
      lines.push({ left: Number(m[1]), top: Number(m[2]), text })
    }
    // סדר קריאה: מלמעלה למטה; באותה שורה (הפרש גובה קטן) — מימין לשמאל
    lines.sort((a, b) => (Math.abs(a.top - b.top) < 0.35 ? b.left - a.left : a.top - b.top))
    const merged = []
    for (const l of lines) {
      const last = merged[merged.length - 1]
      if (last && Math.abs(last.top - l.top) < 0.35) last.text += ' | ' + l.text
      else merged.push({ top: l.top, text: l.text })
    }
    out.push(`[עמוד ${i + 1}]`, ...merged.map((l) => l.text), '')
  })
  return { text: out.join('\n'), pages: pages.length }
}

// פורמט שני (div-absolute לעמוד, span class="t ..." לשורה) — הטקסט כבר בסדר לוגי.
// אם גם הוא לא נמצא — המרה כללית לפי תגי בלוק.
function ixbrlFormatB(html, decode) {
  const clean = (s) => decode(s.replace(/<\/?ix:[^>]*>/gi, '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim()
  const pages = html.split(/<div[^>]*class="div-absolute"[^>]*>/i).slice(1)
  const out = []
  if (pages.length) {
    pages.forEach((pg, i) => {
      const lines = []
      const re = /<span[^>]*class="t [^"]*"[^>]*>([\s\S]*?)<\/span>(?=\s*(?:<span[^>]*class="t |<\/div|$))/gi
      let m
      while ((m = re.exec(pg))) { const t = clean(m[1]); if (t) lines.push(t) }
      // טבלאות בתוך העמוד: שורה לכל tr
      for (const tr of pg.split(/<\/tr\s*>/i).slice(0, -1)) {
        const cells = tr.split(/<\/t[dh]\s*>/i).map((c) => clean(c.replace(/^[\s\S]*<t[dh][^>]*>/i, ''))).filter(Boolean)
        if (cells.length > 1) lines.push(cells.join(' | '))
      }
      out.push(`[עמוד ${i + 1}]`, ...lines, '')
    })
    const text = out.join('\n')
    if (text.replace(/\[עמוד \d+\]/g, '').trim().length > 2000) return { text, pages: pages.length }
  }
  const body = html.replace(/<\/(p|div|tr|h\d|li)\s*>|<br\s*\/?>/gi, '\n').replace(/<\/t[dh]\s*>/gi, ' | ')
  const text = body.split('\n').map(clean).filter(Boolean).join('\n')
  return { text, pages: 1 }
}

export const BUCKET = 'kepler-files'
export async function uploadToKepler(path, buf, contentType) {
  const { error } = await db.storage.from(BUCKET).upload(path, buf, { contentType, upsert: true })
  if (error) throw new Error(`אחסון נכשל (${path}): ${error.message}`)
  return path
}

// תוצאת הבאה לפי דרישה — שמיר (shamir_fetch_status) קורא את הקובץ הזה כדי לדעת שהסתיים.
export async function writeJobStatus(job, obj) {
  if (!job) return
  const body = Buffer.from(JSON.stringify({ job, ...obj, finished_at: new Date().toISOString() }))
  await uploadToKepler(`jobs/${job}.json`, body, 'application/json').catch((e) => console.error('כתיבת סטטוס נכשלה:', e.message))
}

// ── הורדת דוח ממאיה ושמירתו ─────────────────────────────────────────
// משותף להבאה לפי דרישה (financial-reports.mjs) ולשמירה כשהדוח עובר בפיד (run.mjs).
const MAYA = 'https://maya.tase.co.il'
const MAYA_FILES = 'https://mayafiles.tase.co.il'

// Incapsula מחדשת אתגר באמצע ריצה (בעיקר מכתובות IP של GitHub) → 403. טעינת עמוד
// מחדש מקבעת עוגיות חדשות באותו context, ואז הבקשה עוברת. מנסים עד פעמיים.
export async function rewarmMaya(ctx) {
  const page = await ctx.newPage()
  try {
    await page.goto(MAYA + '/he', { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {})
    await page.waitForTimeout(3000)
  } finally {
    await page.close()
  }
}
async function withRewarm(ctx, label, fn) {
  for (let attempt = 0; ; attempt++) {
    const r = await fn()
    if (r.status() === 200) return r
    if (r.status() !== 403 || attempt >= 2) throw new Error(`${label} -> ${r.status()}`)
    await rewarmMaya(ctx)
    await new Promise((res) => setTimeout(res, 2000 * (attempt + 1)))
  }
}
export async function mayaGet(ctx, path) {
  const r = await withRewarm(ctx, `GET ${path}`, () => ctx.request.get(MAYA + path, { headers: { Accept: 'application/json' }, timeout: 20000 }))
  return r.json()
}
export async function mayaPost(ctx, path, body) {
  const r = await withRewarm(ctx, `POST ${path}`, () => ctx.request.post(MAYA + path, { headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, data: body, timeout: 20000 }))
  return r.json()
}
export async function mayaFile(ctx, url, timeout = 120000) {
  const r = await withRewarm(ctx, `הורדה ${url.split('/').pop()}`, () => ctx.request.get(url, { timeout }))
  return r.body()
}

// אילו דיווחים כבר שמורים (עם טקסט) מתוך רשימת מזהים / לחברה
export async function savedReportIds({ ids, mayaCompanyId } = {}) {
  let q = db.from('kepler_reports').select('maya_report_id,text')
  if (ids) q = q.in('maya_report_id', ids.map(String))
  if (mayaCompanyId) q = q.eq('maya_company_id', String(mayaCompanyId))
  const { data, error } = await q
  if (error) throw error
  return new Set((data || []).filter((r) => r.text).map((r) => r.maya_report_id))
}

// rep: { id, title, kind, publishDate } · company: { maya_company_id, name_he } · entity: { id } | null
export async function fetchAndStoreReport(ctx, rep, company, entity) {
  const full = await mayaGet(ctx, `/api/v1/reports/${rep.id}`)
  const pdf = (full.attachments || []).find((a) => String(a.fileType).toLowerCase().startsWith('pdf'))
  // מ-2026 דוחות רבעוניים ושנתיים רבים מגיעים כ-iXBRL בלי PDF; ה-htm שלצדו הוא רק דף השער
  const ixbrl = (full.attachments || []).find((a) => String(a.fileType).toLowerCase() === 'ixbrl')
  const htm = (full.attachments || []).find((a) => String(a.fileType) === 'htm')
  const xbrl = (full.attachments || []).find((a) => String(a.fileType) === 'xbrl')
  // טפסים מובנים (מצבת התחייבויות) מגיעים כ-HTML בלבד; עבורם ה-HTML הוא המקור
  // כשיש iXBRL — הוא הדוח עצמו; קובצי PDF לצדו הם נספחים (שומות, מכתבי הסכמה)
  const useIx = ixbrl && (rep.kind === 'quarterly' || rep.kind === 'annual' || !pdf) && rep.kind !== 'debt'
  const useHtml = !useIx && htm && (!pdf || rep.kind === 'debt')
  const row = {
    maya_report_id: String(rep.id),
    maya_company_id: String(company.maya_company_id),
    company_name: company.name_he,
    entity_id: entity?.id ?? null,
    title: rep.title,
    report_kind: rep.kind,
    period_end: periodEndFromTitle(rep.title),
    published_at: new Date(String(full.publishDate || rep.publishDate).replace(/([+-]\d{2}:?\d{2}|Z)?$/, '+02:00')).toISOString(),
    pdf_url: pdf ? `${MAYA_FILES}/${pdf.url}` : useIx ? `${MAYA_FILES}/${ixbrl.url}` : htm ? `${MAYA_FILES}/${htm.url}` : `${MAYA}/he/reports/companies/${company.maya_company_id}`,
    xbrl_url: xbrl ? `${MAYA_FILES}/${xbrl.url}` : null,
    form_id: full.formId || null,
    fetched_at: new Date().toISOString(),
    error: null,
    // טקסט חדש → התקציר השמור (של שמיר) כבר לא תקף
    digest: null,
    digest_meta: null,
    digest_version: null,
  }
  if (useIx) {
    const raw = await mayaFile(ctx, `${MAYA_FILES}/${ixbrl.url}`, 180000)
    // שומרים בלי התמונות המוטמעות (חוסך חצי מהנפח); הטקסט והתגים נשמרים
    const buf = Buffer.from(raw.toString('utf8').replace(/<img[^>]*>/gi, ''), 'utf8')
    row.bytes = raw.length
    row.file_path = await uploadToKepler(`reports/${company.maya_company_id}/${rep.id}.ixbrl.htm`, buf, 'text/html; charset=utf-8')
    const { text, pages } = ixbrlToText(buf)
    row.text = text.slice(0, MAX_TEXT)
    row.pages = pages
    row.chars = row.text.length
    if (row.chars < 2000) row.error = 'iXBRL ריק'
  } else if (useHtml) {
    const buf = await mayaFile(ctx, `${MAYA_FILES}/${htm.url}`, 60000)
    row.bytes = buf.length
    row.file_path = await uploadToKepler(`reports/${company.maya_company_id}/${rep.id}.htm`, buf, 'text/html; charset=windows-1255')
    const text = htmlToText(buf).slice(0, MAX_TEXT)
    row.text = text
    row.pages = 1
    row.chars = text.length
    if (text.length < 100) row.error = 'HTML ריק'
  } else if (!pdf) {
    row.error = 'אין קובץ PDF מצורף'
  } else {
    const buf = await mayaFile(ctx, row.pdf_url)
    row.bytes = buf.length
    row.file_path = await uploadToKepler(`reports/${company.maya_company_id}/${rep.id}.pdf`, buf, 'application/pdf')
    const { text, pages } = await pdfToText(buf)
    row.text = text
    row.pages = pages
    row.chars = text.length
    if (text.replace(/\[עמוד \d+\]/g, '').trim().length < 200) row.error = 'PDF סרוק — אין שכבת טקסט'
  }
  const { error } = await db.from('kepler_reports').upsert(row, { onConflict: 'maya_report_id' })
  if (error) throw new Error(`כתיבה ל-kepler_reports נכשלה: ${error.message}`)
  return row
}
