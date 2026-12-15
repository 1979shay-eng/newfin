// זיהוי חברה בטבלת companies לפי שם חופשי (מה ששמיר או המשתמש מקלידים).
//
// הבעיה: בטבלה יושבים השמות המקוצרים של הבורסה ("מנורה מב החזקות", "פיסיבי טכנ", "בינלאומי"),
// ומבקשים לפי השם המלא ("מנורה מבטחים החזקות", "פי.סי.בי טכנולוגיות", "הבנק הבינלאומי הראשון לישראל").
// חיפוש "כל המילים בתוך השם" לא מצא אף אחד מהם.
//
// השיטה: כל מילה בשם המקוצר צריכה להתאים למילה בשם המבוקש — זהה, או קיצור שלה (תחילית:
// "מב" ← "מבטחים", "טכנ" ← "טכנולוגיות"). גרש, גרשיים ונקודות בתוך מילה מוסרים בלי רווח,
// כך ש"ג'נריישן", "נדל"ן" ו"פי.סי.בי" נשארים מילה אחת בשני הצדדים.
// מנצחת החברה שכל מילותיה הותאמו ושיש לה הכי הרבה מילים מותאמות (הספציפית ביותר).

const CORP = new Set(['בע', 'מ', 'בעמ', 'ltd', 'limited', 'inc', 'plc', 'corp', 'corporation'])
const HOLDING = new Set(['חזקות']) // החזקות / אחזקות אחרי נירמול

export function matchTokens(s) {
  return String(s ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\(\d{4}\)/g, ' ')
    .replace(/(\S)["'״׳`.](?=\S)/g, '$1') // סימנים בתוך מילה: נדל"ן, ג'נריישן, פי.סי.בי
    .replace(/["'״׳`.,()\-–—/\\_]+/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map((t) => (t === 'החזקות' || t === 'אחזקות' ? 'חזקות' : t))
    .filter((t) => !CORP.has(t))
}

// מילה מהשם המקוצר (n) מול מילה מהשם המבוקש (q). minPrefix: אורך מינימלי לקיצור —
// 3 למילה הראשונה (שם המותג; "בי" לא יתפוס את "ביטוח"), 2 לשאר ("מב" ← "מבטחים").
const bare = (t) => (t.length >= 4 && t[0] === 'ה' ? t.slice(1) : t) // "הבינלאומי", "הפניקס"
function tokenMatch(n, q, minPrefix = 2) {
  for (const a of new Set([n, bare(n)])) {
    for (const b of new Set([q, bare(q)])) {
      if (a === b) return true
      if (a.length >= minPrefix && b.startsWith(a)) return true // קיצור הבורסה
    }
  }
  return false
}

// מחזיר { company } או { candidates } (לא חד-משמעי) או {} (לא נמצא)
export function resolveCompany(query, companies) {
  const q = matchTokens(query)
  if (!q.length) return {}
  const qCompact = q.join('')
  const scored = []
  for (const c of companies) {
    const n = matchTokens(c.name_he)
    if (!n.length) continue
    const used = new Set()
    let matched = 0
    for (const [j, nt] of n.entries()) {
      const i = q.findIndex((qt, k) => !used.has(k) && tokenMatch(nt, qt, j === 0 ? 3 : 2))
      if (i > -1) {
        used.add(i)
        matched++
      }
    }
    // הראשונה בשם המקוצר היא שם המותג — חייבת להתאים
    if (!matched || !q.some((qt) => tokenMatch(n[0], qt, 3))) continue
    const exact = n.join('') === qCompact
    scored.push({ c, matched, full: matched === n.length, exact, holding: n.some((t) => HOLDING.has(t)) })
  }
  const exact = scored.filter((s) => s.exact)
  if (exact.length === 1) return { company: exact[0].c }

  const pick = (list) => {
    if (!list.length) return null
    const top = Math.max(...list.map((s) => s.matched))
    let best = list.filter((s) => s.matched === top)
    if (best.length > 1) {
      // שם בלי מבחין (למשל "מנורה מבטחים") מכוון בדרך כלל לחברת האם
      const h = best.filter((s) => s.holding)
      if (h.length === 1) best = h
    }
    return best
  }

  const full = pick(scored.filter((s) => s.full))
  if (full?.length === 1) return { company: full[0].c }
  if (full?.length > 1) return { candidates: full.map((s) => s.c) }

  // אף חברה לא הותאמה במלואה — מקבלים התאמה חלקית רק כששתי מילים לפחות הותאמו
  const partial = pick(scored.filter((s) => s.matched >= 2))
  if (partial?.length === 1) return { company: partial[0].c }
  if (partial?.length > 1) return { candidates: partial.map((s) => s.c) }

  // רק שם המותג הותאם. שם של מילה אחת ("עזריאלי" → "עזריאלי קבוצה") — מקבלים כשיש מועמד יחיד;
  // בשם ארוך יותר זה ניחוש ("ביטוח ישיר" → "ישיר הנפק 16"), ולכן מחזירים אפשרויות.
  const loose = scored.map((s) => s.c)
  if (loose.length === 1 && q.length === 1) return { company: loose[0] }
  return loose.length ? { candidates: loose } : {}
}
