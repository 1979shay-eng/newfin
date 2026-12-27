// בדיקת סכומים: כל סכום שה-AI כתב חייב להופיע במקור — אותו ערך, אותה יחידה ואותו מטבע.
//
// למה: עד 27.12.2026 המנוע בדק רק חברות מומצאות. ב-5 שורות תחתונות שפורסמו הוא כתב
// "550 מיליארד שקל" כשבמקור היה "550 מיליון" (הפועלים, אאורה, אל על, אורון, ג'נריישן).
// משווים ערך ולא טקסט: "1.27 מיליארד" ו-"1,270 מיליון" הם אותו סכום.

// כותרות מאיה מקצרות: "970 א'שח" = אלף, "20מ'ש" = מיליון, "0.7מ$", "1.8מ' מניות".
// ה-AI ניחש אותן לא נכון (970 אלף הפך ל-970 מיליון), ולכן פותחים אותן לפני שהוא רואה.
const CUR = { שקל: /^(?:₪|ש)/, דולר: /^(?:\$|דולר)/, אירו: /^(?:€|אירו|יורו)/, 'ליש"ט': /^ליש/ }
const ABBR_MONEY = /(\d)\s*([אמ])['׳’`.]?\s*(\$|€|₪|ש["״”'׳]{0,2}ח(?![א-ת])|ש(?![א-ת"״”'׳])|שקל(?:ים)?|דולר|אירו|יורו|ליש["״”]?ט)/g
const ABBR_UNITS = /(\d)\s*([אמ])['׳’`]\s*(?=(?:מנ|אופ|כ\.?\s?אופ|כתבי|יח|אגח|אג["״”]ח|ע\.?\s?נ))/g
const word = (l) => (l === 'א' ? 'אלף' : 'מיליון')
export function expandAbbrev(text) {
  return text
    .replace(ABBR_MONEY, (_, d, l, c) => `${d} ${word(l)} ${Object.keys(CUR).find((k) => CUR[k].test(c))} `)
    .replace(ABBR_UNITS, (_, d, l) => `${d} ${word(l)} `)
}

const SCALE = [
  [/^(?:מיליארד|מילארד|billion|bn|b)/i, 1e9],
  [/^(?:מיליו|מליון|מלש|מלד|million|mn|m)/i, 1e6],
  [/^(?:אלף|אלפי|אלש|thousand|k)/i, 1e3],
]
// "מיליון" בנו"ן סופית, "מיליוני" בלי — אי אפשר לכתוב מיליוני? (תופס "מיליונ")
const HE_UNIT = 'מיליארדי?|מילארד|מיליון|מיליוני|מליון|מלש["״”׳\']{0,2}ח|מלד["״”׳\']{0,2}|אלפי|אלף|אלש["״”׳\']{0,2}ח'
const EN_UNIT = 'billion|million|thousand|bn|mn|[bmk](?![a-z])'
const NUM = '\\d[\\d,]*(?:\\.\\d+)?'
const GAP = '[\\s\\u00a0\\-–—]*'
const WORDS = {
  רבע: 0.25, חצי: 0.5, שני: 2, שתי: 2, שלושה: 3, שלוש: 3, ארבעה: 4, חמישה: 5, שישה: 6, שבעה: 7, שמונה: 8, תשעה: 9, עשרה: 10,
}
// מספר (או טווח "100-120") ואחריו יחידה; או מספר במילים ("חצי מיליארד", "שני מיליון")
const AMOUNT = new RegExp(
  `(?<!\\d|\\d[.,])(?:(${NUM})(?:\\s*[-–—]\\s*|\\s+עד\\s+))?(?:(${NUM})|(?<![א-ת]{2})[בלכהמוש]{0,2}-?(${Object.keys(WORDS).join('|')}))${GAP}(${HE_UNIT}|${EN_UNIT})(\\s+וחצי)?`,
  'giu',
)
// "מיליארד שקל" בלי מספר לפניו = 1
const BARE = new RegExp(
  `(?<![\\d.,]\\s?[-–—]?\\s?|(?:${Object.keys(WORDS).join('|')})\\s)(?<![א-ת]{2})[בלכהמוש]{0,2}-?(מיליארד|מיליון)(?![א-ת])(\\s+וחצי)?`,
  'gu',
)

const toNum = (s) => Number(s.replace(/,/g, ''))
const scaleOf = (u) => SCALE.find(([re]) => re.test(u))?.[1] ?? 1

function currency(text, start, end) {
  const after = text.slice(end, end + 14)
  const before = text.slice(Math.max(0, start - 5), start)
  const unit = text.slice(start, end)
  if (/מלש|אלש/.test(unit) || /^\s*(?:של\s+)?(?:שקל|ש["״”']?ח|₪|NIS|shekel)/i.test(after) || /(?:₪|NIS)\s*$/i.test(before)) return 'ILS'
  if (/מלד/.test(unit) || /^\s*(?:דולר|\$|dollar|USD)/i.test(after) || /\$\s*$/.test(before)) return 'USD'
  if (/^\s*(?:יורו|אירו|€|euro|EUR)/i.test(after) || /€\s*$/.test(before)) return 'EUR'
  return null
}

export function amounts(raw_) {
  const text = expandAbbrev(raw_)
  const out = []
  for (const m of text.matchAll(AMOUNT)) {
    const [raw, from, num, word, unit, half] = m
    const scale = scaleOf(unit)
    const base = word ? WORDS[word] : toNum(num)
    const cur = currency(text, m.index, m.index + raw.length)
    out.push({ value: (base + (half ? 0.5 : 0)) * scale, cur, raw: raw.trim() })
    if (from) out.push({ value: toNum(from) * scale, cur, raw: raw.trim(), range: true })
  }
  for (const m of text.matchAll(BARE)) {
    const scale = scaleOf(m[1])
    out.push({ value: (m[2] ? 1.5 : 1) * scale, cur: currency(text, m.index, m.index + m[0].length), raw: m[0].trim() })
  }
  return out
}

// עיגול סביר מותר ("185.8 מיליון" → "186 מיליון"); סדר גודל אחר — לא
const same = (a, b) => Math.abs(a - b) <= 0.02 * Math.max(a, b)

// מחזיר את הסכום הראשון שאינו נתמך במקור, או null אם הכל תואם
export function unsupportedAmount(text, source) {
  const src = amounts(source)
  // מספר מלא במקור ("2,362,585 מניות", "$1,200,000") תומך גם בצורה המקוצרת
  const plain = (source.match(/\d[\d,]*(?:\.\d+)?/g) || []).map(toNum).filter((n) => n >= 1000)
  for (const a of amounts(text)) {
    if (a.range) continue
    const hits = src.filter((s) => same(s.value, a.value))
    if (!hits.length && !plain.some((n) => same(n, a.value))) return a.raw
    if (a.cur && hits.length && hits.every((s) => s.cur && s.cur !== a.cur)) return `${a.raw} (מטבע)`
  }
  return null
}

// מנקה שורה תחתונה מסכומים שאינם במקור: משפט המשך עם סכום שגוי מושמט, וסכום שגוי
// במשפט הראשון (העובדה עצמה) פוסל את הכל → text=null.
export function dropBadAmounts(text, source) {
  if (!unsupportedAmount(text, source)) return { text, bad: null }
  const [first, ...rest] = text.split(/(?<=[.!?])\s+/)
  const bad = unsupportedAmount(text, source)
  if (unsupportedAmount(first, source)) return { text: null, bad }
  return { text: [first, ...rest.filter((s) => !unsupportedAmount(s, source))].join(' '), bad }
}
