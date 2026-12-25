// איחוד כפילויות: אותו סיפור ממקורות שונים → קבוצה אחת (clusters + items.cluster_id).
// הפיד מציג כרטיס אחד לקבוצה עם "דווח גם ב…" (src/lib/queries.ts). בשבוע 18-25.12.2026
// כחמישית מידיעות המדיה היו חזרה על סיפור שכבר הופיע.
//
// דטרמיניסטי וחינמי: דמיון מילים בכותרת ובתקציר, כשמילה נדירה שוקלת יותר ממילה נפוצה
// (TF-IDF). מוטה לזהירות — שני כרטיסים על אותו סיפור עדיפים על סיפור שנעלם בתוך אחר.
// דיווחי מאיה לא נכללים: הם המקור הראשוני ונשארים תמיד ככרטיס עצמאי.
import { db } from './db.mjs'

const WINDOW_DAYS = 4 // כמה אחורה נטענות ידיעות להשוואה
const MAX_GAP_H = 48 // פער פרסום מרבי בין שתי ידיעות על אותו סיפור
const WRAP_GAP_H = 4 // סיכומי מסחר דומים זה לזה מיום ליום — רק סמוכים מתאחדים
// הסף נבחר מול 390 ידיעות של שבוע: מתחתיו כבר נדבקים סיפורים שונים של אותה חברה
const SIM = 0.25
const SIM_SAME_SOURCE = 0.5 // אותו עיתון לרוב כותב כתבת המשך, לא חזרה
const WRAP = /נעילה|ננעל|נסגר|סוגרת|פתיחת|המסחר|וול סטריט|נאסד|הבורסה|מדד ת/

const STOPWORDS = new Set('של על את עם גם לא כל או כי אם זה זו הוא היא הם יש אין עד אחרי לפני בין יותר פחות מה מי איך למה האם רק כך עוד כבר היום שקל מיליון מיליארד דולר אחוז החברה חברת שנה חדש חדשה לפי תמורת היקף בהיקף סך כ-'.split(' '))

// "לרכישת" / "ברכישת" / "הרכישה" → אותו שורש מקורב: הסרת אותיות שימוש וסיומת
function stem(w) {
  if (/\d/.test(w)) return w.replace(/,/g, '').replace(/\.0+$/, '')
  let s = w
  for (let i = 0; i < 2 && s.length > 4 && 'ובכלמשה'.includes(s[0]); i++) s = s.slice(1)
  if (s.length > 4) s = s.replace(/(?:ים|ות|ה|ת|י)$/, '')
  return s
}
export function tokens(text) {
  return (text || '')
    .toLowerCase()
    .replace(/[’‘׳`']/g, '')
    .replace(/["”“״]/g, '')
    .split(/[^א-תa-z0-9.,]+/)
    .map((w) => w.replace(/^[.,]+|[.,]+$/g, ''))
    .filter((w) => w.length > 1 && !STOPWORDS.has(w))
    .map(stem)
}

// מקבץ ידיעות לקבוצות. items: { id, title, body, company_id, source_id, published_at }.
// כותרת שוקלת פי 2 מהתקציר. ידיעה מצטרפת לקבוצה רק אם היא דומה בממוצע לכל חבריה —
// כדי שסיפור א' לא יידבק לסיפור ג' דרך סיפור ב'.
export function groupStories(items) {
  const docs = items.map((it) => {
    const tf = new Map()
    for (const t of tokens(it.title)) tf.set(t, (tf.get(t) ?? 0) + 2)
    for (const t of tokens((it.body || '').slice(0, 300))) tf.set(t, (tf.get(t) ?? 0) + 1)
    return { it, tf, at: +new Date(it.published_at), wrap: WRAP.test(it.title) }
  })
  const df = new Map()
  for (const d of docs) for (const t of d.tf.keys()) df.set(t, (df.get(t) ?? 0) + 1)
  for (const d of docs) {
    let norm = 0
    d.v = new Map()
    for (const [t, f] of d.tf) {
      const w = (1 + Math.log(f)) * Math.log((docs.length + 1) / df.get(t))
      d.v.set(t, w)
      norm += w * w
    }
    d.norm = Math.sqrt(norm) || 1
  }
  const sim = (a, b) => {
    let dot = 0
    for (const [t, w] of a.v) if (b.v.has(t)) dot += w * b.v.get(t)
    return dot / (a.norm * b.norm)
  }
  const groups = []
  for (const d of docs.sort((a, b) => a.at - b.at)) {
    let best = null
    for (const g of groups) {
      const gap = (d.at - g.at(-1).at) / 3600e3
      if (d.wrap !== g[0].wrap) continue // סיכום מסחר שמזכיר חברה אינו הסיפור שלה
      if (gap > (d.wrap ? WRAP_GAP_H : MAX_GAP_H)) continue
      const avg = g.reduce((s, m) => s + sim(d, m), 0) / g.length
      const sameSource = g.some((m) => m.it.source_id === d.it.source_id)
      if (avg >= (sameSource ? SIM_SAME_SOURCE : SIM) && (!best || avg > best.avg)) best = { g, avg }
    }
    if (best) best.g.push(d)
    else groups.push([d])
  }
  return groups.filter((g) => g.length > 1).map((g) => g.map((d) => d.it))
}

export async function clusterNews() {
  const since = new Date(Date.now() - WINDOW_DAYS * 864e5).toISOString()
  const { data, error } = await db
    .from('items')
    .select('id, title, body, company_id, source_id, published_at, cluster_id')
    .eq('status', 'published')
    .neq('reliability', 'verified')
    .gte('materiality_score', 4)
    .gte('published_at', since)
    .order('published_at')
    .limit(1000)
  if (error) throw error

  const groups = groupStories(data)
  const used = new Set()
  let changed = 0
  for (const g of groups) {
    // קבוצה שכבר קיימת ממשיכה עם המזהה שלה; אחרת נוצרת חדשה
    let id = g.map((it) => it.cluster_id).find((c) => c && !used.has(c))
    const row = {
      headline: g[0].title,
      company_id: g.find((it) => it.company_id)?.company_id ?? null,
      confidence: g.length,
      first_seen: g[0].published_at,
      last_seen: g.at(-1).published_at,
    }
    if (!id) {
      const { data: c, error: e } = await db.from('clusters').insert(row).select('id').single()
      if (e) throw e
      id = c.id
    } else if (g.some((it) => it.cluster_id !== id)) {
      const { error: e } = await db.from('clusters').update(row).eq('id', id)
      if (e) throw e
    }
    used.add(id)
    const move = g.filter((it) => it.cluster_id !== id).map((it) => it.id)
    if (!move.length) continue
    const { error: e } = await db.from('items').update({ cluster_id: id }).in('id', move)
    if (e) throw e
    changed += move.length
  }
  // ידיעה שכבר לא שייכת לאף קבוצה — משתחררת
  const grouped = new Set(groups.flat().map((it) => it.id))
  const loose = data.filter((it) => it.cluster_id && !grouped.has(it.id)).map((it) => it.id)
  if (loose.length) {
    const { error: e } = await db.from('items').update({ cluster_id: null }).in('id', loose)
    if (e) throw e
  }
  console.log(`🔗 איחוד כפילויות: ${groups.length} סיפורים ממספר מקורות (${changed} ידיעות שויכו, ${loose.length} שוחררו)`)
}
