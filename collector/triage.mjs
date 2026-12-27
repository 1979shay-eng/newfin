// מיון ידיעות עיתונות ב-AI — השלב שמחליט מה מהמדיה נכנס לפיד, ובאיזו כותרת.
//
// למה: ידיעה שלא נתפסה בשום כלל מקבלת 4 ונכנסה לפיד בלי שאיש "קרא" אותה. בשבוע
// 18-25.12.2026 זה היה 78% מהמדיה, וכ-40% ממנה הייתה רעש או כותרת-פיתיון.
//
// לכל ידיעה חדשה המודל קובע: רלוונטית לשוק ההון או לא, האם שיוך החברה נכון, כותרת
// עובדתית במקום פיתיון, ושורה תחתונה. הכל חינמי (Groq), בקבוצות של BATCH כדי שהפרומפט
// ישולם פעם אחת לכמה ידיעות.
//
// עקרונות:
//   • נפסל → ציון 3: נשאר בארכיון, בחיפוש ובדף החברה, לא בפיד.
//   • אין AI (מכסה, תקלה) → הידיעה נשארת בפיד כמו שהיא ותמוין בסבב הבא. לא מאבדים.
//   • כותרת-פיתיון שהעובדה שלה לא מופיעה בתקציר → נפסלת. לא מנחשים.
//   • כל כותרת ושורה תחתונה נבדקות מול המקור: מספר או חברה שלא שם → לא מתקבלות.
import { getEnv } from './env.mjs'
import { flagDeadModel } from './signal.mjs'
import { loadCompanies, inventedCompany, dropRelativeTime, isClickbait } from './rss.mjs'
import { unsupportedAmount } from './amounts.mjs'
import { classifyHeadline } from './headlines.mjs'
import { priorityTag } from './priority.mjs'

const GROQ_KEY = getEnv('GROQ_API_KEY')
// מודל נפרד מההעשרה בכוונה: ב-Groq המכסה (100 בקשות ביום, 8,000 טוקנים בדקה) היא
// לכל מודל בנפרד, כך שהמיון לא לוקח מהשורות התחתונות של מאיה.
const MODEL = getEnv('GROQ_TRIAGE_MODEL') || 'openai/gpt-oss-120b'
const BATCH = 6
const MAX_PER_RUN = 12 // שתי בקשות לסבב
// סבב כל 15 דקות מביא לעתים ידיעה בודדת; בקשה לכל אחת הייתה גומרת את המכסה היומית.
// לכן ממתינים לקבוצה, אבל לא יותר מ-WAIT_MIN דקות מהפרסום.
const MIN_BATCH = 4
const WAIT_MIN = 30
// אחרי זה ידיעה לא מצדיקה בקשה משלה (היא כבר נוסתה כמה פעמים) — רק מצטרפת לקבוצה
const WAIT_MAX = 120
const PAUSE_MS = 2500
const BODY_CHARS = 300
const NO_REJECT_FROM = 8 // אירוע שהכללים זיהו כמהותי ביותר — ה-AI לא מוריד מהפיד
export const NEWS_REJECTED = 3
// עסקה או גיוס של 50 מיליון ומעלה שכתובים בכותרת — לא נפסלים, גם אם ה-AI לא זיהה חברה
// ("אבו רוכש מכצמן 50% מפרויקט בתל השומר ב-130 מלש"ח" הוא נכס של ג'י סיטי).
const DEAL = /רוכש|רכש|תרכוש|רכיש|מוכר|מכר(?!ז)|תמכור|מגייס|גייס|תגייס/
const AMOUNT = /(\d[\d,.]*)\s*(מיליון|מלש|מיליארד)/g
export function bigDeal(title) {
  if (!DEAL.test(title)) return false
  return [...title.matchAll(AMOUNT)].some(([, n, u]) => u === 'מיליארד' || Number(n.replace(/,/g, '')) >= 50)
}

const SYSTEM = `אתה עורך דסק של אתר חדשות לשוק ההון הישראלי. הקוראים: משקיעים ואנליסטים. לכל ידיעה (i, חברה משוערת, כותרת, תקציר) החזר החלטה. JSON בלבד:
{"items":[{"i":1,"why":"<נימוק, עד 5 מילים>","keep":true,"co":true,"title":null,"line":"<שורה תחתונה>","dir":"bull|bear|neutral"}]}

keep=true: מידע שמשקיע יכול להשתמש בו — חברה סחירה או עסקה גדולה (תוצאות, עסקאות, מימון, מינויי צמרת, רגולציה, תביעה, פיטורים, סכסוך עבודה או איום בשביתה), מסחר ומדדים, ריבית/אינפלציה/תקציב/מיסוי, או נתון על ענף שלם (מחירי דירות, משכנתאות, אשראי, אנרגיה).
תמיד keep=true: סיכום מסחר, תנועת מדדים או תנועה חדה במניה — בארץ או בעולם, ועסקה או מימון של 50 מיליון שקל ומעלה.
keep=false: צרכנות ומבצעים, השוואת מחירי סופר, פרסום ושיווק, רכילות, ספורט, אירועים, לייף-סטייל, תיירות, דירה בודדת שנמכרה, תוכנית בנייה מקומית או פסק דין מקומי בלי חברה סחירה, כתבת הסבר או היסטוריה, פרופיל אישי, תוכן שיווקי ("אנשי השנה"), מאמר דעה בלי עובדה חדשה.
כותרת מפתה איננה סיבה לפסול: אם התקציר מגלה מי ומה — keep=true וכותרת חדשה. keep=false רק כשהעובדה לא נמצאת גם בתקציר.

co=false אם החברה המשוערת אינה החברה שבידיעה (שם של אדם, מקום או מילה רגילה).

title: ברירת המחדל null. רק אם מהכותרת אי אפשר לדעת מי או מה (שאלה, חידה, "המניה הלוהטת", "התקדים ש", "זה מה ש") — משפט עובדתי שלם: מי, פועל, נתון. עד 12 מילים, רק מהקלט.
דוגמה: "חגיגה בוול סטריט: המניה הלוהטת זינקה" + תקציר על אנתרופיק שעלתה 11% → "אנתרופיק זינקה ב-11% בוול סטריט". "נאסד"ק טיפס ב-0.6%" → null.
line: 1-2 משפטים בטון עיתונאי: העובדה עם הנתון וההקשר שבתקציר. משמעות עסקית רק אם היא כתובה בקלט — לא לשער. בלי גוף ראשון, בלי המלצה, בלי תחזית למחיר מניה.
אסור להוסיף חברה, מספר או תאריך שאינם בקלט. keep=false → title ו-line הם null.`

// מספרים בטקסט, מנורמלים ("1,450" = "1450", "20.0" = "20")
// רק כותרת שמסתירה את העיקר מוחלפת. כותרת עניינית של העיתון נשארת — הניסוי הראה
// שהמודל "מקצר" גם אותן ומאבד מידע (25.12.2026).
const TEASER = /\?|הלוהט|התקדים|זה מה ש|אלה? ה|(?:המניה|המניות|החברה|הבורסה|המשקיע|העסקה|המיליארדר|הבנק) ש|הסיפור|הפתע|הפתיע|מאחורי|חגיגה|טירוף|דרמה|מדוע|למה |איך |כך /
const isTeaser = (t) => isClickbait(t) || TEASER.test(t)
const MIN_TITLE_WORDS = 4

const numbers = (s) => (s.match(/\d[\d,]*(?:\.\d+)?/g) || []).map((n) => String(Number(n.replace(/,/g, ''))))

// המספרים והחברות שה-AI כתב חייבים להופיע במקור. מחזיר סיבת פסילה או null.
export function unsupported(text, source, companies) {
  const have = new Set(numbers(source))
  const n = numbers(text).find((x) => !have.has(x))
  if (n) return `המספר ${n}`
  const sum = unsupportedAmount(text, source)
  if (sum) return `הסכום ${sum}`
  const co = inventedCompany(text, source, companies)
  return co ? `"${co}"` : null
}

async function askBatch(batch) {
  const user = batch
    .map(({ it }, k) => `i=${k + 1}\nחברה משוערת: ${it.company_name ?? '—'}\nכותרת: ${it.title}\nתקציר: ${(it.body || '—').slice(0, BODY_CHARS)}`)
    .join('\n\n')
  const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${GROQ_KEY}` },
    body: JSON.stringify({
      model: MODEL,
      temperature: 0.1,
      reasoning_effort: 'low',
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: SYSTEM },
        { role: 'user', content: user },
      ],
    }),
  })
  if (!res.ok) {
    flagDeadModel(res.status, MODEL)
    throw new Error(`Groq ${res.status}${res.status === 429 ? ' (מכסה)' : ''}`)
  }
  const data = await res.json()
  const out = JSON.parse(data.choices?.[0]?.message?.content ?? '{}')
  if (!Array.isArray(out.items)) throw new Error('תשובה בלי items')
  return { items: new Map(out.items.map((x) => [Number(x.i), x])), tokens: data.usage?.total_tokens ?? 0 }
}

const reject = (r) => {
  r.score.materiality_score = NEWS_REJECTED
  r.score.direction = 'neutral'
  r.bottom_line = null
}

// מחיל החלטה אחת על רשומה. מחזיר 'kept' / 'rejected' / 'pending' (ינוסה שוב).
export function applyDecision(r, d, companies) {
  if (!d || typeof d.keep !== 'boolean') return 'pending'
  // המודל כותב מקף לא-שביר (U+2011) — מנורמל כדי שחיפוש והשוואה יעבדו
  for (const k of ['title', 'line']) if (typeof d[k] === 'string') d[k] = d[k].replace(/[\u2010\u2011]/g, '-').replace(/\u202f|\u00a0/g, ' ')
  const { it, score } = r
  if (process.env.TRIAGE_DEBUG) console.log(`   ${d.keep ? '✓' : '✗'} ${d.why} | ${it.title.slice(0, 60)}`)
  const source = `${it.title} ${it.company_name ?? ''} ${it.body ?? ''}`
  if (d.co === false && it.company_id) {
    it.company_id = null
    it.company_name = null
    r.headlineTag ??= classifyHeadline(it.title) ?? priorityTag(it) ?? (it.feed_sector ? { tag: it.feed_sector, type: 'sector' } : null)
  }
  if (!d.keep) {
    // אירוע שהכללים סימנו כמהותי ביותר לא נפסל — אלא אם גם שיוך החברה היה שגוי
    if ((score.materiality_score >= NO_REJECT_FROM && it.company_id) || (bigDeal(it.title) && (it.company_id || r.headlineTag))) {
      score.materiality_score = Math.max(score.materiality_score, 5) // 5+ → ההעשרה המלאה תכתוב לה שורה תחתונה
      return 'kept'
    }
    reject(r)
    return 'rejected'
  }
  // בלי חברה ובלי תגית הפיד ממילא לא מציג
  if (!it.company_id && !r.headlineTag) {
    reject(r)
    return 'rejected'
  }
  const title = typeof d.title === 'string' && isTeaser(it.title) ? dropRelativeTime(d.title.trim(), source).text : ''
  if (title && title.split(/\s+/).length >= MIN_TITLE_WORDS) {
    const bad = unsupported(title, source, companies)
    if (!bad) it.title = title.slice(0, 200)
    else {
      console.warn(`🚫 כותרת נפסלה — ${bad} לא במקור: ${it.title.slice(0, 60)}`)
      if (isClickbait(it.title)) {
        reject(r)
        return 'rejected'
      }
    }
  }
  if (['bull', 'bear', 'neutral'].includes(d.dir)) score.direction = d.dir
  const line = typeof d.line === 'string' ? dropRelativeTime(d.line.trim(), source).text : ''
  const bad = line ? unsupported(line, source, companies) : 'ריקה'
  if (bad) {
    // שורה לא נתמכת — לא מפרסמים אותה. התקציר מהמקור נשאר על הכרטיס.
    console.warn(`🚫 שורה תחתונה נפסלה — ${bad}: ${it.title.slice(0, 60)}`)
    return 'pending'
  }
  r.bottom_line = line.slice(0, 500)
  r.fresh = true // מהותית במיוחד תקבל עוד בסבב הזה ניתוח מלא במקום השורה הקצרה
  return 'kept'
}

// ממיין את הידיעות שטרם מוינו, מהחדשה לישנה. משנה את הרשומות במקום.
export async function triageNews(pending) {
  if (!GROQ_KEY || !pending.length) return
  const waited = pending.some((r) => {
    const age = (Date.now() - new Date(r.it.published_at)) / 60000
    return age > WAIT_MIN && age < WAIT_MAX
  })
  if (pending.length < MIN_BATCH && !waited) {
    console.log(`🗞️  מיון עיתונות: ${pending.length} ידיעות טריות ממתינות לקבוצה`)
    return
  }
  const companies = await loadCompanies()
  const queue = [...pending].sort((a, b) => new Date(b.it.published_at) - new Date(a.it.published_at)).slice(0, MAX_PER_RUN)
  const count = { kept: 0, rejected: 0, pending: 0 }
  let tokens = 0
  for (let i = 0; i < queue.length; i += BATCH) {
    const batch = queue.slice(i, i + BATCH)
    try {
      const ans = await askBatch(batch)
      tokens += ans.tokens
      batch.forEach((r, k) => count[applyDecision(r, ans.items.get(k + 1), companies)]++)
    } catch (e) {
      console.warn(`⚠️ מיון העיתונות נעצר: ${e.message} — ${queue.length - i} ידיעות נשארות בפיד וימוינו בסבב הבא`)
      break
    }
    await new Promise((res) => setTimeout(res, PAUSE_MS))
  }
  console.log(`🗞️  מיון עיתונות: ${count.kept} נשארו, ${count.rejected} ירדו לארכיון, ${count.pending} ימוינו שוב (מתוך ${pending.length} ממתינות, ${tokens} טוקנים)`)
}
