// התבטאויות של בעלי עניין — מנכ"לים, יו"רים, בעלי שליטה ונושאי משרה של חברות
// סחירות שמדברים על עסקי החברה. פעמיים ביום (08:00 ו-15:00 שעון ישראל).
//
// מאיפה: (א) הכותרות והתקצירים מערוצי ה-RSS שהאתר כבר אוסף — לא נכנסים לכתבות עצמן;
//        (ב) הודעות החברות במאיה — קבצי PDF של דיווחים מהותיים.
// מקור חדש מצטרף לבד ברגע שמוסיפים אותו ל-FEEDS ב-rss.mjs.
//
// עקרונות (כל אחד נאכף בקוד, לא רק בפרומפט):
//   • הציטוט מועתק מהמקור מילה במילה. משפט שלא נמצא במקור — נזרק.
//   • חובה דובר: שם ו/או תפקיד, ושניהם חייבים להופיע במקור. בלי דובר — אין רשומה.
//   • חברה סחירה מזוהה בלבד. ועד עובדים, שרים, רגולטורים ובעלי תפקיד לשעבר — בחוץ.
//
// הרצה: node collector/statements.mjs            — רק אם הגיע מועד שטרם טופל
//       node collector/statements.mjs --days 14  — השלמה לאחור
//       node collector/statements.mjs --dry      — בלי שמירה
import { createHash } from 'crypto'
import { pathToFileURL } from 'url'
import { db } from './db.mjs'
import { getEnv } from './env.mjs'
import { flagDeadModel } from './signal.mjs'
import { loadCompanies, matchCompany } from './rss.mjs'

const GROQ_KEY = getEnv('GROQ_API_KEY')
// המכסה ב-Groq היא לכל מודל בנפרד: אם הראשון מיצה אותה, עוברים לשני
const MODELS = [getEnv('GROQ_STATEMENTS_MODEL') || 'openai/gpt-oss-120b', 'qwen/qwen3.8-27b']
export const SLOTS = [8, 15]
const RETRY_HOURS = 3 // מועד שנכשל ינוסה שוב בכל סבב, עד 3 שעות
const LOOKBACK_H = 36 // חפיפה מכוונת בין מועדים; כפילויות נחסמות לפי הציטוט
const BATCH = 5
const PAUSE_MS = 20000 // מגבלת 8,000 טוקנים בדקה
const MAX_QUOTE_WORDS = 45
const MIN_QUOTE_WORDS = 4
const MAX_PDFS = 25
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// ── נירמול ──
const norm = (s) =>
  (s || '')
    .replace(/&bull;/g, '•')
    .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')
    .replace(/[”“״„]|''|׳׳/g, '"')
    .replace(/[’‘׳`]/g, "'")
    .replace(/[–—־‑]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()

const ROLE_PATTERNS = [
  /מנכ"לי?ת?/, /יו"ר/, /בעלי? (?:ה)?שליטה|בעלת (?:ה)?שליטה/, /סמנכ"לי?ת?/, /משנה למנכ"ל/,
  /מייסד/, /נשיא/, /דירקטור/, /בעלי? (?:ה)?מניות|בעלת (?:ה)?מניות/,
]
const ROLE = new RegExp(ROLE_PATTERNS.map((r) => r.source).join('|'))
const NOT_INSIDER =
  /ועד (?:ה)?עובדי|ארגון (?:ה)?עובדי|הוועד|הסתדרות|לשעבר|משרד ה|רשות ני"ע|רשות ניירות|אנליסט|שר(?:ת)? ה|ראש (?:ה)?ממשלה|נגיד/

// פועל אמירה. בלעדיו (או בלי "דובר:") משפט שאינו במירכאות הוא דיווח של העיתון,
// לא התבטאות — "יוגב יתמנה ליו"ר" נכנס כך בהרצת הניסיון הראשונה.
const SAYS = 'אמר|אמרה|אומר|אומרת|מסר|מסרה|ציין|ציינה|הוסיף|הוסיפה|טוען|טוענת|לדברי|לדבריו|לדבריה|סיפר|סיפרה|מספר|מספרת|הבהיר|הבהירה|הסביר|הסבירה|מסביר|מסבירה|העריך|מעריך|מעריכה|כתב|כתבה|הדגיש|הדגישה'
const LEAD = new RegExp(`(?:^|[ "(])(?:${SAYS})(?![א-ת])[^.•■;]{0,110}$|(?:${ROLE.source})[^.•■;"]{0,60}: ?$`)

// האם שווה לשלוח ל-AI: ציטוט של ממש לצד תפקיד או "שם שם:", או תפקיד עם פועל אמירה
export function isCandidate(text) {
  const t = norm(text)
  const quoted = /(?<![א-ת])"[^"]*(?:[א-ת]"[א-ת][^"]*)*"/.test(t) && [...t.matchAll(/(?<![א-ת])"((?:[^"]|(?<=[א-ת])"(?=[א-ת]))+)"/g)].some((m) => m[1].trim().split(' ').length >= MIN_QUOTE_WORDS)
  const named = /[א-ת'"]{2,} [א-ת'"]{2,}: ?"/.test(t)
  if (quoted) return ROLE.test(t) || named
  return new RegExp(`(?:${ROLE.source})[^.•■;]{0,60}(?:: |(?<![א-ת])(?:${SAYS})(?![א-ת]))`).test(t)
}

// מאתר את הציטוט במקור גם כשה-AI שינה פיסוק או רווח, ומחזיר את הנוסח של המקור עצמו
export function locate(src, quote) {
  const keep = /[א-תa-z0-9]/i
  const pos = []
  let flat = ''
  for (let i = 0; i < src.length; i++) if (keep.test(src[i])) { flat += src[i]; pos.push(i) }
  const q = [...quote].filter((c) => keep.test(c)).join('')
  const at = q ? flat.indexOf(q) : -1
  if (at === -1) return null
  const start = pos[at]
  const end = pos[at + q.length - 1] + 1
  // חייב להתחיל ולהסתיים בגבול מילה
  if (keep.test(src[start - 1] ?? ' ') || keep.test(src[end] ?? ' ')) return null
  return { at: start, text: src.slice(start, end) }
}

// ── המועד האחרון שהגיע (Date), לפי שעון ישראל ──
export function lastSlot(now = new Date()) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Jerusalem', hour12: false,
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    }).formatToParts(now).map((x) => [x.type, Number(x.value)]),
  )
  const offset = Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute) - Math.floor(now / 60000) * 60000
  const hour = SLOTS.filter((h) => h <= p.hour % 24).pop()
  if (hour == null) return null // לפני 08:00 — המועד של אתמול כבר לא רלוונטי
  return new Date(Date.UTC(p.year, p.month - 1, p.day, hour) - offset)
}

const SYSTEM = `אתה עורך באתר שוק הון ישראלי. מהטקסטים שתקבל חלץ התבטאויות של בעלי עניין בחברות ציבוריות על עסקי החברה שלהם. JSON בלבד:
{"items":[{"i":1,"quote":"","name":null,"role":null,"company":"","topic":""}]}

מי נחשב: מנכ"ל, יו"ר דירקטוריון, בעל שליטה, בעל מניות מהותי, מייסד, סמנכ"ל, משנה למנכ"ל, דירקטור — בתפקיד כיום.
מי לא: ועד עובדים, שר, רגולטור, אנליסט, עיתונאי, לקוח, עורך דין, מי שכבר אינו בתפקיד, וחברה זרה.
מה נחשב: תוצאות, תחזית, אסטרטגיה, עסקאות, ביקושים ושוק, מימון, רגולציה שמשפיעה על החברה.
מה לא: ידיעה של העיתון על מינוי, פרישה או עסקה שאין בה דברים שמישהו אמר, פוליטיקה, הספד, ברכות, עניינים אישיים, עדות במשפט, סיסמה שיווקית ריקה.

quote: העתקה מדויקת, תו בתו, של דברי הדובר מהטקסט. אסור לקצר באמצע, לתקן או לנסח מחדש. 4 עד 45 מילים, בלי המירכאות שמסביב.
name: שם הדובר המלא כפי שבטקסט, או null. role: תפקידו כפי שבטקסט, או null. לפחות אחד מהם חובה. אסור להשלים שם או תפקיד מידע כללי.
company: שם החברה שהדובר מייצג, כפי שבטקסט. שם של אדם אינו חברה.
topic: אחד מ: תוצאות ותחזית | אסטרטגיה וצמיחה | עסקאות | שוק וביקושים | מימון | רגולציה
עד 2 התבטאויות לטקסט, השונות זו מזו. טקסט בלי התבטאות מתאימה — אל תחזיר עבורו דבר.`

const TOPICS = ['תוצאות ותחזית', 'אסטרטגיה וצמיחה', 'עסקאות', 'שוק וביקושים', 'מימון', 'רגולציה']

async function ask(batch) {
  const user = batch
    .map((c, k) => `i=${k + 1}\nטקסט: ${c.text}`)
    .join('\n\n')
  let quota = 0
  for (const model of MODELS) {
    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${GROQ_KEY}` },
      body: JSON.stringify({
        model,
        temperature: 0,
        reasoning_effort: 'low',
        response_format: { type: 'json_object' },
        messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: user }],
      }),
    })
    if (res.ok) {
      try {
        const out = JSON.parse((await res.json()).choices?.[0]?.message?.content ?? '{}')
        if (Array.isArray(out.items)) return out.items
      } catch { /* JSON שבור — עוברים למודל הבא */ }
      console.warn(`⚠️ תשובה לא תקינה (${model})`)
      continue
    }
    flagDeadModel(res.status, model)
    if (res.status === 429) quota++
    console.warn(`⚠️ Groq ${res.status} (${model})`)
  }
  return quota === MODELS.length ? 'quota' : null
}

// ── אימות מול המקור. מחזיר { row } או { why } ──
export function verify(out, cand, companies) {
  const src = norm(cand.text)
  const found = locate(src, norm(out.quote))
  if (!found) return { why: 'הציטוט לא נמצא במקור' }
  const { at } = found
  let quote = found.text
  // ציטוט ארוך שנקטע באמצע משפט → עד סוף המשפט השלם האחרון
  if (quote.split(' ').length > 25 && !/^\s*(?:[.!?"•■]|$)/.test(src.slice(at + quote.length))) {
    const cut = quote.search(/[.!?] [^.!?]*$/)
    if (cut > 0 && quote.slice(0, cut).split(' ').length >= MIN_QUOTE_WORDS) quote = quote.slice(0, cut)
  }
  const words = quote.split(' ').length
  if (words < MIN_QUOTE_WORDS || words > MAX_QUOTE_WORDS) return { why: `אורך ציטוט ${words}` }
  // בתוך מירכאות במקור = ציטוט ישיר; אחרת חייב לבוא אחרי "אמר כי" או "המנכ"ל:"
  const is_verbatim = (src.slice(0, at).match(/(?<![א-ת])"|"(?![א-ת])/g) || []).length % 2 === 1
  if (!is_verbatim && !LEAD.test(src.slice(0, at))) return { why: 'דיווח של העיתון, לא התבטאות' }

  let name = norm(out.name) || null
  if (name && !name.split(' ').every((w) => src.includes(w))) name = null
  if (name && (ROLE.test(name) || /^דבר /.test(name) || !/^\S{2,}(?: \S{2,}){1,4}$/.test(name))) name = null
  let role = norm(out.role) || null
  if (role && (!ROLE.test(role) || role.length > 70)) role = null
  // כל תפקיד שנטען חייב להופיע במקור
  if (role && ROLE_PATTERNS.some((p) => p.test(role) && !p.test(src))) role = null
  if (!name && !role) return { why: 'אין שם או תפקיד' }
  if (NOT_INSIDER.test(role ?? '')) return { why: `לא בעל עניין: ${role}` }
  // "מנכ"ל דיפלומט לשעבר", "יו"ר הוועד" — התפקיד במקור מסויג גם אם ה-AI השמיט זאת
  if (/(?:מנכ"לי?ת?|יו"ר|סמנכ"לי?ת?)[^.,:;•"]{0,25}לשעבר/.test(src)) return { why: 'תפקיד לשעבר' }
  if (!name && /יו"ר (?:ה)?(?:ועד|ארגון)/.test(src)) return { why: 'ועד עובדים' }

  const co = norm(out.company)
  const coWord = co.split(' ').find((w) => w.length > 2 && !/^(חברת|קבוצת|בנק|קרן)$/.test(w))
  if (!coWord || !src.includes(coWord)) return { why: `החברה "${co}" לא במקור` }
  // בהודעת מאיה החברה ידועה מהדיווח; בעיתונות — מזוהה מחדש, כי השיוך הקיים נשען על
  // הכותרת בלבד ("הראל ויזל" שויך להראל ביטוח במקום לפוקס)
  // אם התפקיד עצמו נוקב בחברה ("מנכ"ל קבוצת פוקס") — הוא הקובע
  const asCompany = (x) => matchCompany(`חברת ${x.replace(/^(?:חברת|קבוצת) /, '')}`, companies)
  const roleCo = (role ?? '').match(/(?:מנכ"לי?ת?|יו"ר|בעלי? (?:ה)?שליטה ב?-?|מייסד) ?(?:של )?((?:קבוצת |חברת |בנק )?[א-ת'".-]{3,}(?: [א-ת'".-]+){0,2})$/)?.[1]
  let m = cand.official ? { company_id: cand.company_id, company_name: cand.company_name } : { company_id: null }
  if (!m.company_id && roleCo) m = asCompany(roleCo)
  if (!m.company_id) m = asCompany(co)
  // ה-AI קיצר את השם ("אפ טכנולוגיות" במקום באפ) — החברה שהפיד זיהה, אם השמות חולקים מילה
  if (!m.company_id && cand.company_id && co.split(' ').some((w) => w.length > 3 && (cand.company_name ?? '').split(' ').includes(w)))
    m = { company_id: cand.company_id, company_name: cand.company_name }
  // שם פרטי של הדובר שהוא גם שם חברה ("הראל ויזל") אינו זיהוי חברה
  if (!cand.official && m.company_name && name?.split(' ').includes(m.company_name) && !new RegExp(`(?:חברת|קבוצת|מניית|ביטוח) ${m.company_name}`).test(src))
    return { why: `"${m.company_name}" הוא שם הדובר` }
  if (!m.company_id) return { why: `"${co}" אינה חברה סחירה מזוהה` }

  return {
    row: {
      item_id: cand.item_id,
      company_id: m.company_id,
      speaker_name: name,
      speaker_role: role,
      quote,
      is_verbatim,
      topic: TOPICS.includes(out.topic) ? out.topic : null,
      published_at: cand.published_at,
      dedupe_key: createHash('sha1').update(`${m.company_id}|${quote.replace(/[^א-תa-z0-9]/gi, '')}`).digest('hex'),
    },
    company: m.company_name,
  }
}

// אותם דברים בשני עיתונים בניסוח מעט שונה → נשאר הראשון
const bag = (s) => new Set(norm(s).replace(/[^א-תa-z0-9 ]/gi, '').split(' ').filter((w) => w.length > 2))
export function sameSaying(a, b) {
  if (a.company_id !== b.company_id) return false
  const A = bag(a.quote), B = bag(b.quote)
  const hit = [...A].filter((w) => B.has(w)).length
  return hit / Math.max(1, Math.min(A.size, B.size)) >= 0.6
}

// ── מועמדים מהעיתונות ──
async function newsCandidates(sinceIso) {
  const out = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db
      .from('items')
      .select('id, title, body, published_at, company_id, companies ( name_he ), sources!inner ( name )')
      .eq('status', 'published')
      .eq('lang', 'he')
      .neq('sources.name', 'מאיה')
      .gte('published_at', sinceIso)
      .order('published_at', { ascending: false })
      .range(from, from + 999)
    if (error) throw error
    out.push(...data)
    if (data.length < 1000) break
  }
  return out
    .map((r) => ({
      item_id: r.id, published_at: r.published_at, company_id: r.company_id,
      company_name: r.companies?.name_he ?? null, text: `${r.title}. ${(r.body || '').slice(0, 700)}`,
    }))
    .filter((c) => isCandidate(c.text))
}

// קטעים מהודעת חברה שבהם נושא משרה מצוטט. בלי ציטוט — לא שולחים ל-AI בכלל.
export function pressSnippets(text) {
  const t = norm(text)
  // הגרש שבתוך מילה (ארה"ב, מנכ"ל) אינו סוף הציטוט; ציטוט ארוך נחתך — ה-AI בוחר ממנו משפט
  const re = /(?:מנכ"לי?ת?|יו"ר(?! האסיפה)|בעלי? השליטה|מייסד)(?:[^"]|(?<=[א-ת])"(?=[א-ת])){0,120}?(?::|אמר|אמרה|מסר|מסרה|ציין|ציינה|הוסיף|הוסיפה)[^"]{0,60}(?<![א-ת])"(?:[^"]|(?<=[א-ת])"(?=[א-ת])){25,1500}/g
  return [...t.matchAll(re)].slice(0, 2).map((m) => t.slice(Math.max(0, m.index - 80), m.index + m[0].length).slice(0, 800))
}

// ── מועמדים מהודעות החברות במאיה ──
async function mayaCandidates(sinceIso, limit = MAX_PDFS, verbose = false) {
  const { data, error } = await db
    .from('items')
    .select('id, title, original_url, published_at, company_id, companies ( name_he ), sources!inner ( name )')
    .eq('sources.name', 'מאיה')
    .gte('materiality_score', 6)
    .gte('published_at', sinceIso)
    .ilike('original_url', '%.pdf')
    .not('company_id', 'is', null)
    .order('published_at', { ascending: false })
    .limit(limit)
  if (error) throw error
  if (!data.length) return []
  const { openMaya } = await import('./maya.mjs')
  const { mayaFile, pdfToText } = await import('./kepler-link.mjs')
  const { browser, ctx } = await openMaya()
  const out = []
  let read = 0
  let withRole = 0
  try {
    for (const r of data) {
      try {
        const { text } = await pdfToText(await mayaFile(ctx, r.original_url, 40000), { maxPages: 12 })
        read++
        if (/מנכ"ל[^.]{0,80}(?:אמר|מסר|ציין|:)/.test(norm(text))) {
          withRole++
          if (verbose) console.log('  ?', norm(text).match(/.{0,60}מנכ"ל[^.]{0,80}(?:אמר|מסר|ציין|:).{0,120}/)?.[0])
        }
        for (const s of pressSnippets(text)) {
          out.push({
            item_id: r.id, published_at: r.published_at, company_id: r.company_id,
            company_name: r.companies?.name_he, official: true, text: `${r.companies?.name_he}: ${r.title}. ${s}`,
          })
        }
      } catch (e) {
        console.warn(`⚠️ מאיה ${r.original_url.split('/').pop()}: ${e.message.slice(0, 80)}`)
      }
      await sleep(800)
    }
  } finally {
    await browser.close()
  }
  console.log(`📄 מאיה: נקראו ${read}/${data.length} הודעות, ב-${withRole} מוזכר מנכ"ל שמדבר, ${out.length} קטעים עם ציטוט`)
  return out
}

async function main() {
  const arg = (n) => { const i = process.argv.indexOf(n); return i > -1 ? process.argv[i + 1] : null }
  if (process.argv.includes('--maya')) {
    // אבחון: מה נמצא בהודעות מאיה, בלי AI ובלי שמירה
    for (const c of await mayaCandidates(new Date(Date.now() - (Number(arg('--days')) || 14) * 86400e3).toISOString(), 120, true)) console.log('  •', c.text)
    return
  }
  const days = Number(arg('--days')) || 0
  const dry = process.argv.includes('--dry')
  const slot = days || dry ? null : lastSlot()
  if (!days && !dry) {
    if (!slot || Date.now() - slot > RETRY_HOURS * 3600e3) return console.log('🗣️  התבטאויות — אין מועד פתוח')
    const { data, error } = await db.from('statement_runs').select('slot').eq('slot', slot.toISOString()).maybeSingle()
    if (error) throw error
    if (data) return console.log('🗣️  התבטאויות — המועד כבר טופל')
  }
  if (!GROQ_KEY) return console.warn('🗣️  התבטאויות — אין GROQ_API_KEY')

  const since = new Date(Date.now() - (days ? days * 24 : LOOKBACK_H) * 3600e3).toISOString()
  const companies = await loadCompanies()
  const cands = await newsCandidates(since)
  console.log(`🗣️  עיתונות: ${cands.length} מועמדים`)
  try {
    cands.push(...(await mayaCandidates(since, days ? 120 : MAX_PDFS)))
  } catch (e) {
    console.warn('⚠️ מאיה לא נקראה הפעם:', e.message)
  }

  // מה שכבר נשמר — לא נשלח שוב ל-AI, ומשמש לזיהוי כפילויות בין עיתונים
  const { data: existing, error } = await db
    .from('statements')
    .select('item_id, company_id, quote')
    .gte('published_at', new Date(new Date(since) - 72 * 3600e3).toISOString())
  if (error) throw error
  const done = new Set(existing.map((r) => r.item_id))
  const queue = cands.filter((c) => !done.has(c.item_id))

  const rows = []
  let failed = 0
  let quotaOut = false
  for (let i = 0; i < queue.length; i += BATCH) {
    if (i) await sleep(PAUSE_MS)
    const batch = queue.slice(i, i + BATCH)
    let ans = await ask(batch)
    if (ans === 'quota') {
      await sleep(65000) // מגבלת הדקה מתאפסת; אם גם אז נדחה — זו המכסה היומית
      ans = await ask(batch)
    }
    if (ans === 'quota') { quotaOut = true; break }
    if (!ans) {
      // תשובה שבורה על קבוצה → כל טקסט לבד; מה שנכשל גם אז נספר ולא מפיל את הריצה
      ans = []
      for (const [k, c] of batch.entries()) {
        await sleep(6000)
        const one = await ask([c])
        if (Array.isArray(one)) ans.push(...one.map((o) => ({ ...o, i: k + 1 })))
        else failed++
      }
    }
    for (const o of ans) {
      const cand = batch[Number(o.i) - 1]
      if (!cand) continue
      const v = verify(o, cand, companies)
      if (!v.row) { console.log(`  ✗ ${v.why} — ${norm(o.quote).slice(0, 60)}`); continue }
      if ([...existing, ...rows].some((r) => sameSaying(r, v.row))) { console.log(`  = כפול — ${v.row.quote.slice(0, 60)}`); continue }
      rows.push(v.row)
      console.log(`  ✓ ${v.company} | ${v.row.speaker_name ?? '—'} | ${v.row.speaker_role ?? '—'} | ${v.row.is_verbatim ? 'ציטוט' : 'מסירה'} | ${v.row.quote}`)
    }
  }
  if (rows.length && !dry) {
    const { error: e } = await db.from('statements').upsert(rows, { onConflict: 'dedupe_key', ignoreDuplicates: true })
    if (e) throw e
  }
  if (failed) console.warn(`⚠️ ${failed} טקסטים לא נבדקו (תשובות לא תקינות)`)
  // מכסה שאזלה → המועד נשאר פתוח וינוסה בסבב הבא; מה שנמצא כבר נשמר
  if (quotaOut) return console.warn(`⚠️ המכסה היומית אזלה — נשמרו ${rows.length}, ההמשך בסבב הבא`)
  if (slot) {
    const { error: e } = await db.from('statement_runs').upsert({ slot: slot.toISOString(), candidates: queue.length, saved: rows.length })
    if (e) throw e
  }
  console.log(`✅ התבטאויות: ${rows.length} ${dry ? 'נמצאו (בלי שמירה)' : 'נשמרו'} מתוך ${queue.length} טקסטים`)
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    await main()
  } catch (e) {
    console.error('⛔ התבטאויות נכשל:', e.message)
    process.exitCode ||= 1
  }
}
