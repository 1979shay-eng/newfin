import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react'
import ItemCard, { ImportanceMark } from '../components/ItemCard'
import { fetchFeed, searchFeed, fetchHighImportance } from '../lib/queries'
import { loadWatch, saveWatch, onWatchChanged } from '../lib/watchlist'
import { track } from '../lib/track'
import {
  impLevel,
  sectorColor,
  rankScore,
  dayKey,
  dayLabel,
  readLastSeen,
  markSeenNow,
} from '../lib/feedVisual'
import type { FeedItem } from '../types/db'

type Sort = 'smart' | 'importance' | 'time'
type Tab = 'all' | 'watched'
// 'low' הוסר — חשיבות נמוכה (רעש טכני) לא מוצגת בפיד כלל, אין מה לסנן אליה
type Imp = 'all' | 'high' | 'mid'

const IMP_OPTS: { key: Imp; label: string }[] = [
  { key: 'all', label: 'הכל' },
  { key: 'high', label: 'גבוהה' },
  { key: 'mid', label: 'בינונית ומעלה' },
]
// הבחירה היא סף מינימלי, לא התאמה מדויקת: "בינונית" מציגה בינונית וכל מה שמעליה
const IMP_RANK = { low: 0, mid: 1, high: 2 } as const
const SORT_OPTS: { key: Sort; label: string }[] = [
  { key: 'smart', label: 'משולב' },
  { key: 'importance', label: 'חשיבות' },
  { key: 'time', label: 'זמן' },
]

// "הכי חשוב עכשיו" — כמה ידיעות ביחד, כמה קבוצות, וכל כמה שניות הן מתחלפות
const TOP_PER_PAGE = 3
const TOP_MAX_PAGES = 3
const TOP_ROTATE_SEC = 12

export default function Feed() {
  const [items, setItems] = useState<FeedItem[]>([])
  const [loading, setLoading] = useState(true)
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null)
  const [tab, setTab] = useState<Tab>('all')
  const [importance, setImportance] = useState<Imp>('all')
  const [sector, setSector] = useState<string>('all')
  const [query, setQuery] = useState('')
  // תוצאות חיפוש ארכיון (עד 9 חודשים אחורה) — null כשאין חיפוש פעיל
  const [archive, setArchive] = useState<FeedItem[] | null>(null)
  const [searching, setSearching] = useState(false)
  // ארכיון "חשיבות גבוהה" (8+ עד 9 חודשים אחורה) — נטען רק כשהסינון פעיל
  const [highArchive, setHighArchive] = useState<FeedItem[] | null>(null)
  const [loadingHigh, setLoadingHigh] = useState(false)
  const [sort, setSort] = useState<Sort>('time')
  const [compact, setCompact] = useState(false)
  const [watch, setWatch] = useState<string[]>(() => loadWatch())
  const watchSet = useMemo(() => new Set(watch), [watch])
  // חותמת הביקור הקודם — נקראת פעם אחת ונשמרת ב-state, כך שהסימון "חדש"
  // יציב לאורך הסשן ולא נמחק ברענון האוטומטי כל 2 דקות.
  const [lastSeen] = useState<number | null>(() => readLastSeen())

  // טעינה + רענון שקט כל 2 דקות (פיד חי). תקלה בשרת לא מוחקת את מה שכבר נטען:
  // אם אין עדיין ידיעות — הודעת שגיאה עם "נסה שוב"; אם יש — הן נשארות, ובכותרת
  // מסומן שהרענון נכשל. retry מפעיל את הטעינה מחדש.
  const [loadError, setLoadError] = useState(false)
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    let alive = true
    const load = () =>
      fetchFeed(80)
        .then((data) => {
          if (!alive) return
          setItems(data)
          setLastUpdated(new Date())
          setLoadError(false)
          setLoading(false)
        })
        .catch(() => {
          if (!alive) return
          setLoadError(true)
          setLoading(false)
        })
    load()
    const id = setInterval(load, 120000)
    return () => {
      alive = false
      clearInterval(id)
    }
  }, [retry])
  const tryAgain = () => {
    setLoading(items.length === 0)
    setRetry((n) => n + 1)
  }

  useEffect(() => onWatchChanged(() => setWatch(loadWatch())), [])

  // חותמים "נצפה" רק אחרי שהחותמת הקודמת כבר נקראה ל-state
  useEffect(() => markSeenNow(), [])

  useEffect(() => {
    const q = query.trim()
    if (q.length < 2) return
    const id = setTimeout(() => track('search', { q }), 800)
    return () => clearTimeout(id)
  }, [query])

  // חיפוש ארכיון מול המאגר — מופעל בהשהיה קלה אחרי ההקלדה (debounce)
  useEffect(() => {
    const q = query.trim()
    if (q.length < 2) {
      setArchive(null)
      setSearching(false)
      return
    }
    setSearching(true)
    let alive = true
    const id = setTimeout(() => {
      searchFeed(q).then((results) => {
        if (!alive) return
        setArchive(results)
        setSearching(false)
      })
    }, 350)
    return () => {
      alive = false
      clearTimeout(id)
    }
  }, [query])

  // סינון "גבוהה" → שליפת כל הידיעות החשובות מהמאגר (לא רק מה שנטען למסך)
  useEffect(() => {
    if (importance !== 'high') {
      setHighArchive(null)
      setLoadingHigh(false)
      return
    }
    let alive = true
    setLoadingHigh(true)
    fetchHighImportance().then((results) => {
      if (!alive) return
      setHighArchive(results)
      setLoadingHigh(false)
    })
    return () => {
      alive = false
    }
  }, [importance])

  function toggleWatch(id: string) {
    setWatch((prev) => {
      const adding = !prev.includes(id)
      const next = adding ? [...prev, id] : prev.filter((x) => x !== id)
      saveWatch(next)
      const company = items.find((it) => it.company_id === id)?.company_name ?? null
      void track(adding ? 'watch_add' : 'watch_remove', { company_id: id, company })
      return next
    })
  }

  // הסקטור של פריט (חברה או תגית כותרת)
  const itemSector = (it: FeedItem) =>
    it.company_sector && it.company_sector !== 'אחר' ? it.company_sector : it.headline_tag

  // הבסיס לתצוגה: חיפוש פעיל → תוצאות הארכיון מהמאגר (עד 9 חודשים אחורה).
  // סינון "גבוהה" → ארכיון הידיעות החשובות (8+ עד 9 חודשים).
  // אחרת → 80 הידיעות הטריות כרגיל.
  const base = archive ?? (importance === 'high' && highArchive ? highArchive : items)

  // הסקטורים בתצוגה הנוכחית + כמה דיווחים בכל אחד, לפי שכיחות.
  // המונה עונה על "איפה קורה משהו עכשיו" עוד לפני שלוחצים.
  const sectors = useMemo(() => {
    const count = new Map<string, number>()
    for (const it of base) {
      const s = itemSector(it)
      if (s) count.set(s, (count.get(s) ?? 0) + 1)
    }
    return [...count.entries()].sort((a, b) => b[1] - a[1])
  }, [base])

  const filtered = useMemo(() => {
    const q = query.trim()
    let r = base.filter((it) => {
      if (importance !== 'all' && IMP_RANK[impLevel(it.materiality_score)] < IMP_RANK[importance]) return false
      if (sector !== 'all' && itemSector(it) !== sector) return false
      // סינון טקסט בצד-לקוח רק כשאין תוצאות שרת (המאגר כבר סינן טוב יותר)
      if (q && !archive) {
        const hay = `${it.company_name ?? ''} ${it.title} ${it.bottom_line ?? ''} ${itemSector(it) ?? ''}`
        if (!hay.includes(q)) return false
      }
      return true
    })
    if (tab === 'watched') r = r.filter((it) => it.company_id && watchSet.has(it.company_id))
    const byTime = (a: FeedItem, b: FeedItem) => +new Date(b.published_at) - +new Date(a.published_at)
    return r.sort((a, b) => {
      // "משולב": עדיפות מקור + מהותיות (מצף את מאיה לראש), שובר שוויון לפי זמן.
      // "חשיבות": מהותיות בלבד. "זמן": כרונולוגי בלבד.
      if (sort === 'time') return byTime(a, b)
      const diff = sort === 'smart' ? rankScore(b) - rankScore(a) : b.materiality_score - a.materiality_score
      return diff !== 0 ? diff : byTime(a, b)
    })
  }, [base, importance, sector, query, sort, tab, watchSet, archive])

  const isNew = (it: FeedItem) => lastSeen !== null && +new Date(it.published_at) > lastSeen
  const newCount = useMemo(() => filtered.filter(isNew).length, [filtered, lastSeen])

  // "הכי חשוב עכשיו": עד 9 ידיעות בחשיבות גבוהה מ-24 השעות האחרונות, לפי דירוג משולב —
  // מוצגות 3 בכל פעם ומתחלפות (ראה TopNow). קבוצה חלקית לא מוצגת, כדי שלא יהיה חור.
  // ידיעה אחת לחברה: חברה שהגישה ביום אחד דוחות לשלושה רבעונים מילאה קבוצה שלמה.
  // רק במיון לפי זמן (בשאר המיונים הרשימה עצמה כבר מתחילה בחשובות) ובלי חיפוש פעיל.
  const topNow = useMemo(() => {
    if (sort !== 'time' || archive || query.trim()) return []
    const since = Date.now() - 24 * 3600e3
    const seen = new Set<string>()
    const top = filtered
      .filter((it) => impLevel(it.materiality_score) === 'high' && +new Date(it.published_at) >= since)
      .sort((a, b) => rankScore(b) - rankScore(a))
      .filter((it) => {
        const key = it.company_id ?? it.id
        return !seen.has(key) && !!seen.add(key)
      })
      .slice(0, TOP_PER_PAGE * TOP_MAX_PAGES)
    return top.length > TOP_PER_PAGE ? top.slice(0, top.length - (top.length % TOP_PER_PAGE)) : top
  }, [filtered, sort, archive, query])

  return (
    <div className="mx-auto max-w-[1200px]">
      {/* כותרת */}
      <h1 className="font-serif text-[38px] font-black leading-[1.05] tracking-[-0.01em]" style={{ color: 'var(--ink)' }}>
        הפיד
      </h1>
      <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[15px]" style={{ color: 'var(--muted)' }}>
        <span>דיווחים משוק ההון, מדורגים לפי חשיבות</span>
        {lastUpdated && (
          <>
            <Dot />
            <span className="flex items-center gap-1.5">
              <span className="inline-block h-[7px] w-[7px] rounded-full" style={{ background: 'var(--up-fill)' }} />
              מתעדכן אוטומטית
            </span>
            <Dot />
            <span>
              עודכן {lastUpdated.toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' })}
            </span>
          </>
        )}
        {/* הרענון נכשל אבל יש ידיעות על המסך — הן נשארות, וההודעה כאן */}
        {loadError && items.length > 0 && (
          <>
            <Dot />
            <span role="status" style={{ color: 'var(--down)' }}>
              הרענון האחרון נכשל
            </span>
            <button onClick={tryAgain} className="nf-hit font-bold hover:underline" style={{ color: 'var(--accent)' }}>
              נסה שוב
            </button>
          </>
        )}
      </p>

      {/* שורת סינון — שתי שורות במקום ארבע (היו ~25 בחירות לפני הידיעה הראשונה):
          (1) מה מציגים + חיפוש + תמציתי; (2) חשיבות, מיון וסקטור. הסקטורים בבורר
          אחד עם מונה, במקום 14 צ'יפים עם פס גלילה. */}
      <div className="mt-5 rounded-[14px] border p-3" style={{ background: 'var(--surface)', borderColor: 'var(--line2)' }}>
        <div className="flex flex-wrap items-center gap-2">
          <Seg
            opts={[
              { key: 'all' as Tab, label: 'כללי' },
              { key: 'watched' as Tab, label: watch.length > 0 ? `במעקב (${watch.length})` : 'במעקב' },
            ]}
            value={tab}
            onChange={setTab}
          />
          <div
            className="nf-search order-last flex w-full min-w-0 items-center gap-2.5 rounded-[11px] px-3 py-2 sm:order-none sm:w-auto sm:flex-1"
            style={{ background: 'var(--field)', border: '1px solid var(--line2)' }}
          >
            <svg
              width="15"
              height="15"
              viewBox="0 0 24 24"
              fill="none"
              stroke="var(--muted2)"
              strokeWidth="2.2"
              strokeLinecap="round"
              className="shrink-0"
              aria-hidden
            >
              <circle cx="11" cy="11" r="7" />
              <path d="m21 21-4.3-4.3" />
            </svg>
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="חיפוש חברה או מילת מפתח..."
              className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:opacity-70"
              style={{ color: 'var(--ink)' }}
            />
            {query && (
              <button
                onClick={() => setQuery('')}
                title="נקה חיפוש"
                className="nf-hit flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[13px] leading-none transition-colors"
                style={{ background: 'var(--chip)', color: 'var(--chip-ink)' }}
              >
                ×
              </button>
            )}
          </div>
          <button
            onClick={() => setCompact((c) => !c)}
            aria-pressed={compact}
            title="תצוגה תמציתית — כותרות בלבד"
            className="ms-auto inline-flex shrink-0 items-center gap-1.5 rounded-[11px] px-3 py-2 text-[13px] font-bold transition-colors sm:ms-0"
            style={compact ? { background: 'var(--accent-fill)', color: 'var(--on-accent)' } : { background: 'var(--field)', color: 'var(--muted)' }}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden>
              <path d="M4 7h16M4 12h16M4 17h10" />
            </svg>
            תמציתי
          </button>
        </div>

        <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-2">
          <Seg label="חשיבות" opts={IMP_OPTS} value={importance} onChange={setImportance} />
          <Seg label="מיון" opts={SORT_OPTS} value={sort} onChange={setSort} />
          {sectors.length > 0 && <SectorSelect value={sector} onChange={setSector} sectors={sectors} />}
        </div>
      </div>

      {topNow.length > 0 && <TopNow items={topNow} />}

      {/* רשימה — כל דיווח בכרטיס נפרד */}
      <div className="mt-4">
        <div
          className="flex items-center justify-between px-2 pb-2.5 text-[12.5px] font-semibold"
          style={{ color: 'var(--muted2)' }}
        >
          <span className="flex items-center gap-2">
            {loading || (loadError && items.length === 0)
              ? '—'
              : searching || loadingHigh
                ? 'מחפש בארכיון...'
                : archive
                  ? `${filtered.length} תוצאות מ-9 החודשים האחרונים`
                  : importance === 'high' && highArchive
                    ? `${filtered.length} דיווחים בחשיבות גבוהה מ-9 החודשים האחרונים`
                    : `${filtered.length} דיווחים`}
            {!loading && !archive && newCount > 0 && (
              <span
                className="nf-sc rounded-full px-2 py-0.5 text-[12px] font-bold"
                style={{ ['--sc' as string]: 'var(--accent)' }}
              >
                {newCount} חדשים מאז הביקור האחרון
              </span>
            )}
          </span>
          <span>מדורג לפי {sort === 'time' ? 'זמן עדכון' : sort === 'smart' ? 'עדיפות מקור וחשיבות' : 'חשיבות'}</span>
        </div>

        {loading ? (
          <div className="space-y-4">
            {[...Array(6)].map((_, i) => (
              <div
                key={i}
                className="rounded-[14px] border px-6 py-5"
                style={{ background: 'var(--surface)', borderColor: 'var(--line2)' }}
              >
                <div className="h-5 w-40 animate-pulse rounded" style={{ background: 'var(--hover)' }} />
                <div className="mt-3 h-6 w-full animate-pulse rounded" style={{ background: 'var(--hover)' }} />
              </div>
            ))}
          </div>
        ) : loadError && items.length === 0 ? (
          <ListCard>
            <div role="alert" className="px-6 py-14 text-center">
              <p className="text-base font-bold" style={{ color: 'var(--ink2)' }}>
                לא הצלחנו לטעון את הדיווחים
              </p>
              <p className="mt-1 text-sm" style={{ color: 'var(--muted)' }}>
                כנראה תקלה זמנית בחיבור לשרת. זה לא קשור לסינון.
              </p>
              <button
                onClick={tryAgain}
                className="mt-4 rounded-[11px] px-5 py-2.5 text-sm font-bold"
                style={{ background: 'var(--accent-fill)', color: 'var(--on-accent)' }}
              >
                נסה שוב
              </button>
            </div>
          </ListCard>
        ) : tab === 'watched' && watch.length === 0 ? (
          <ListCard>
            <Empty
              title="עדיין לא סימנת חברות למעקב"
              sub="לחץ על הכוכב ☆ ליד שם חברה בפיד הכללי כדי לעקוב אחריה."
            />
          </ListCard>
        ) : filtered.length === 0 ? (
          <ListCard>
            <Empty title="אין דיווחים תואמים" sub="נסה לשנות את הסינון או לנקות את החיפוש." />
          </ListCard>
        ) : (
          <div className="space-y-4">
            {filtered.map((item, i) => {
              // מפריד יום — רק במיון כרונולוגי, אחרת התאריכים מעורבבים
              // והכותרת "היום" הייתה משקרת.
              const newDay =
                sort === 'time' &&
                (i === 0 || dayKey(item.published_at) !== dayKey(filtered[i - 1].published_at))
              return (
                <Fragment key={item.id}>
                  {newDay && <DayDivider label={dayLabel(item.published_at)} />}
                  <ItemCard
                    item={item}
                    compact={compact}
                    isNew={isNew(item)}
                    watched={!!item.company_id && watchSet.has(item.company_id)}
                    onToggleWatch={item.company_id ? () => toggleWatch(item.company_id as string) : undefined}
                  />
                </Fragment>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}

// ── הכי חשוב עכשיו ───────────────────────────────────────────────
// עמוד ראשון של עיתון: 3 כותרות זו לצד זו, מופרדות בקווים דקים — בלי כרטיסים ובלי
// צל. כותרת בלבד (בלי תקציר AI); לחיצה קופצת לכרטיס המלא ברשימה.
// כשיש יותר מ-3 הקבוצות מתחלפות כל TOP_ROTATE_SEC שניות. ההחלפה נעצרת בריחוף, במיקוד
// מקלדת ובכפתור ההשהיה (חובת נגישות, WCAG 2.2.2), ולא מתחילה לבד כשהמשתמש ביקש
// במערכת ההפעלה פחות תנועה. כל הקבוצות מונחות זו על זו באותו תא, ולכן הגובה קבוע
// והרשימה שמתחת לא קופצת.
function TopNow({ items }: { items: FeedItem[] }) {
  const pages: FeedItem[][] = []
  for (let i = 0; i < items.length; i += TOP_PER_PAGE) pages.push(items.slice(i, i + TOP_PER_PAGE))
  const [current, setCurrent] = useState(0)
  const [paused, setPaused] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  const page = current % pages.length // רענון הפיד יכול לצמצם את מספר הקבוצות
  const rotating = pages.length > 1 && !paused && !hovered && !focused

  useEffect(() => {
    if (!rotating) return
    const id = setInterval(() => {
      if (!document.hidden) setCurrent((page + 1) % pages.length)
    }, TOP_ROTATE_SEC * 1000)
    return () => clearInterval(id)
  }, [rotating, page, pages.length])

  return (
    <section
      aria-labelledby="top-now"
      className="mt-5"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={(e) => setFocused(e.target.matches(':focus-visible'))}
      onBlur={() => setFocused(false)}
    >
      <div className="mb-2 flex min-h-6 items-center justify-between gap-4 px-1">
        <h2 id="top-now" className="text-[13px] font-bold" style={{ color: 'var(--muted)' }}>
          הכי חשוב עכשיו · 24 השעות האחרונות
        </h2>
        {pages.length > 1 && (
          <div className="flex shrink-0 items-center">
            {pages.map((_, i) => (
              <button
                key={i}
                onClick={() => setCurrent(i)}
                aria-label={`קבוצה ${i + 1} מתוך ${pages.length}`}
                aria-current={i === page ? 'true' : undefined}
                className="flex h-6 w-6 items-center justify-center"
              >
                <span
                  className={`h-2 rounded-full ${i === page ? 'w-4' : 'w-2'}`}
                  style={{ background: i === page ? 'var(--accent)' : 'var(--muted2)' }}
                />
              </button>
            ))}
            <button
              onClick={() => setPaused((p) => !p)}
              aria-label={paused ? 'הפעלת ההתחלפות' : 'השהיית ההתחלפות'}
              title={paused ? 'הפעלת ההתחלפות' : 'השהיית ההתחלפות'}
              className="flex h-6 w-6 items-center justify-center"
              style={{ color: 'var(--muted)' }}
            >
              <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
                <path d={paused ? 'M7 4v16l13-8z' : 'M6 4h4v16H6zM14 4h4v16h-4z'} />
              </svg>
            </button>
          </div>
        )}
      </div>
      <div
        className="grid overflow-hidden rounded-[14px] border"
        style={{ background: 'var(--surface)', borderColor: 'var(--line2)' }}
      >
        {pages.map((group, p) => (
          <ol
            key={p}
            aria-hidden={p !== page}
            data-on={p === page}
            className="nf-top-page col-start-1 row-start-1 grid lg:grid-cols-3"
          >
            {group.map((it, i) => (
              <TopNowItem key={it.id} item={it} index={i} />
            ))}
          </ol>
        ))}
      </div>
    </section>
  )
}

function TopNowItem({ item: it, index: i }: { item: FeedItem; index: number }) {
  const sector = it.company_sector && it.company_sector !== 'אחר' ? it.company_sector : it.headline_tag
  return (
    <li className={i ? 'border-t lg:border-r lg:border-t-0' : undefined} style={{ borderColor: 'var(--line2)' }}>
      <a
        href={`#item-${it.id}`}
        className="flex h-full flex-col gap-2 px-5 py-4 transition-colors duration-150 hover:bg-[var(--hover)]"
      >
        <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13px] font-bold" style={{ color: 'var(--ink2)' }}>
          <ImportanceMark score={it.materiality_score} />
          {it.company_name && <span>{it.company_name}</span>}
          {sector && (
            <span className="nf-sc rounded-md px-2 py-0.5 text-[12px]" style={{ ['--sc' as string]: sectorColor(sector) }}>
              {sector}
            </span>
          )}
        </span>
        <span className="font-display text-[18px] font-bold leading-[1.4]" style={{ color: 'var(--ink)' }}>
          {it.title}
        </span>
        <span className="mt-auto text-[12px] tabular-nums" style={{ color: 'var(--muted)' }}>
          {new Date(it.published_at).toLocaleTimeString('he-IL', { timeZone: 'Asia/Jerusalem', hour: '2-digit', minute: '2-digit' })}
        </span>
      </a>
    </li>
  )
}

// ── עזרי תצוגה ──────────────────────────────────────────────────
function Dot() {
  return <span style={{ color: 'var(--muted2)' }}>·</span>
}

// מפריד יום — עוגן התמצאות בגלילה ארוכה. קו שיער דק ותווית שקטה:
// מספיק כדי לעצור את העין, לא מספיק כדי להתחרות בכותרות הדיווחים.
function DayDivider({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-3 px-1 pt-2 first:pt-0">
      <span className="text-[12.5px] font-bold" style={{ color: 'var(--muted2)' }}>
        {label}
      </span>
      <span className="h-px flex-1" style={{ background: 'var(--line2)' }} />
    </div>
  )
}

// מעטפת כרטיס למצבי ריק/הודעה — אותה שפה ויזואלית כמו כרטיסי הדיווחים
function ListCard({ children }: { children: ReactNode }) {
  return (
    <div
      className="rounded-[14px] border"
      style={{ background: 'var(--surface)', borderColor: 'var(--line2)', boxShadow: 'var(--shadow)' }}
    >
      {children}
    </div>
  )
}

function Seg<T extends string>({
  label,
  opts,
  value,
  onChange,
}: {
  label?: string
  opts: { key: T; label: string }[]
  value: T
  onChange: (v: T) => void
}) {
  return (
    <div className="flex items-center gap-2">
      {label && (
        <span className="text-[12.5px] font-bold" style={{ color: 'var(--muted2)' }}>
          {label}
        </span>
      )}
      <div className="inline-flex gap-0.5 rounded-[11px] p-[3px]" style={{ background: 'var(--seg)' }}>
        {opts.map((o) => {
          const on = value === o.key
          return (
            <button
              key={o.key}
              onClick={() => onChange(o.key)}
              aria-pressed={on}
              className="nf-hit rounded-lg px-3 py-1.5 text-[12.5px] font-bold transition-colors"
              style={
                on
                  ? { background: 'var(--seg-active)', color: 'var(--ink)', boxShadow: 'var(--seg-active-shadow)' }
                  : { color: 'var(--muted)' }
              }
            >
              {o.label}
            </button>
          )
        })}
      </div>
    </div>
  )
}

// בורר סקטור — select מקורי (נגיש ומוכר), במקום 14 צ'יפים. המונה בכל אפשרות
// עונה על "איפה קורה משהו עכשיו"; כשנבחר סקטור, נקודה בצבע שלו (אותו גוון כמו
// התגית בכרטיס) מזכירה את הסינון הפעיל.
function SectorSelect({
  value,
  onChange,
  sectors,
}: {
  value: string
  onChange: (v: string) => void
  sectors: [string, number][]
}) {
  return (
    <label className="flex items-center gap-2">
      <span className="text-[12.5px] font-bold" style={{ color: 'var(--muted2)' }}>
        סקטור
      </span>
      <span
        className="nf-search relative inline-flex items-center gap-2 rounded-[11px] py-1.5 pl-8 pr-3"
        style={{ background: 'var(--seg)', border: '1px solid transparent' }}
      >
        {value !== 'all' && (
          <span aria-hidden className="h-2 w-2 shrink-0 rounded-full" style={{ background: sectorColor(value) }} />
        )}
        <select
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="cursor-pointer appearance-none bg-transparent text-[12.5px] font-bold outline-none"
          style={{ color: value === 'all' ? 'var(--muted)' : 'var(--ink)' }}
        >
          <option value="all">כל הסקטורים</option>
          {sectors.map(([s, n]) => (
            <option key={s} value={s}>
              {s} ({n})
            </option>
          ))}
        </select>
        <svg
          aria-hidden
          width="12"
          height="12"
          viewBox="0 0 24 24"
          fill="none"
          stroke="var(--muted)"
          strokeWidth="2.6"
          strokeLinecap="round"
          className="pointer-events-none absolute left-2.5"
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </span>
    </label>
  )
}

function Empty({ title, sub }: { title: string; sub: string }) {
  return (
    <div className="px-6 py-14 text-center">
      <p className="text-base font-bold" style={{ color: 'var(--ink2)' }}>
        {title}
      </p>
      <p className="mt-1 text-sm" style={{ color: 'var(--muted)' }}>
        {sub}
      </p>
    </div>
  )
}
