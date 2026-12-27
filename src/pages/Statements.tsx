import { useEffect, useMemo, useState } from 'react'
import { fetchStatements } from '../lib/queries'
import { clockParts } from '../lib/feedVisual'
import type { Statement } from '../types/db'

// התבטאויות של בעלי עניין במדיה. הדובר (שם ו/או תפקיד) תמיד צמוד לציטוט.
const norm = (s: string) => s.toLowerCase().replace(/['"’.\-\s]/g, '')
const squash = (s: string) => s.replace(/[^א-תa-z0-9]/gi, '')
const TOPICS = ['תוצאות ותחזית', 'אסטרטגיה וצמיחה', 'עסקאות', 'שוק וביקושים', 'מימון', 'רגולציה']

function Card({ s }: { s: Statement }) {
  const { time, date } = clockParts(s.published_at)
  return (
    <article
      className="rounded-[14px] border px-5 py-4 sm:px-6 sm:py-5"
      style={{ background: 'var(--surface)', borderColor: 'var(--line2)', boxShadow: 'var(--shadow)' }}
    >
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
        <span className="text-[15px] font-bold" style={{ color: 'var(--ink2)' }}>
          {s.company_name}
        </span>
        {s.topic && (
          <span className="rounded-md px-2.5 py-1 text-[12px] font-bold" style={{ background: 'var(--chip)', color: 'var(--chip-ink)' }}>
            {s.topic}
          </span>
        )}
      </div>

      <figure className="mt-2.5">
        <blockquote className="font-display max-w-[70ch] text-[19px] font-bold leading-[1.5]" style={{ color: 'var(--ink)' }}>
          {s.is_verbatim ? `"${s.quote}"` : s.quote}
        </blockquote>
        <figcaption className="mt-2 text-[15px]" style={{ color: 'var(--ink2)' }}>
          {!s.is_verbatim && <span style={{ color: 'var(--muted)' }}>לדברי </span>}
          {s.speaker_name && <b>{s.speaker_name}</b>}
          {s.speaker_name && s.speaker_role && ', '}
          {s.speaker_role && <span>{s.speaker_role}</span>}
        </figcaption>
      </figure>

      {/* ההקשר = כותרת המקור עצמה, לא תקציר AI: בהרצת הניסיון ה-AI עיוות את כוונת הדובר */}
      {!squash(s.source_title).includes(squash(s.quote)) && (
        <p className="mt-2 max-w-[75ch] text-[14.5px] leading-[1.65]" style={{ color: 'var(--muted)' }}>
          מתוך: {s.source_title}
        </p>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[12px]" style={{ color: 'var(--muted2)' }}>
        <span className="rounded px-2 py-0.5 font-semibold" style={{ background: 'var(--chip)', color: 'var(--chip-ink)' }}>
          {s.source_name === 'מאיה' ? 'הודעת החברה · מאיה' : s.source_name}
        </span>
        <span className="tabular-nums">
          {time} · {date}
        </span>
        {s.source_url && /^https?:\/\//i.test(s.source_url) && (
          <a
            href={s.source_url}
            target="_blank"
            rel="noreferrer"
            title={s.source_title}
            className="nf-hit mr-auto font-bold hover:underline"
            style={{ color: 'var(--accent)' }}
          >
            למקור ↗
          </a>
        )}
      </div>
    </article>
  )
}

export default function Statements() {
  const [rows, setRows] = useState<Statement[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [query, setQuery] = useState('')
  const [topic, setTopic] = useState<string | null>(null)

  const load = () => {
    setFailed(false)
    fetchStatements()
      .then(setRows)
      .catch(() => setFailed(true))
  }
  useEffect(load, [])

  const topics = useMemo(() => TOPICS.filter((t) => rows?.some((r) => r.topic === t)), [rows])
  const shown = useMemo(() => {
    const q = norm(query)
    return (rows ?? []).filter(
      (r) => (!topic || r.topic === topic) && (!q || norm(`${r.company_name}${r.speaker_name ?? ''}`).includes(q)),
    )
  }, [rows, query, topic])

  return (
    <div>
      <div className="mb-4">
        <h1 className="font-serif text-[32px] font-black tracking-[-0.01em]" style={{ color: 'var(--ink)' }}>
          התבטאויות של בעלי עניין
        </h1>
        <p className="mt-1 max-w-[75ch] text-sm leading-relaxed" style={{ color: 'var(--muted)' }}>
          מה אומרים מנכ"לים, יו"רים ובעלי שליטה על החברות שלהם. מתעדכן ב-08:00 וב-15:00. הדברים הם עמדת הדובר ולא
          נבדקו על ידינו.
        </p>
      </div>

      <div
        className="mb-4 rounded-xl border p-2"
        style={{ background: 'var(--surface)', borderColor: 'var(--line2)', boxShadow: 'var(--shadow)' }}
      >
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="חיפוש חברה או דובר"
          placeholder="חיפוש חברה או דובר..."
          className="w-full rounded-lg bg-transparent px-3 py-2 text-sm outline-none placeholder:opacity-70"
          style={{ color: 'var(--ink)' }}
        />
        {topics.length > 1 && (
          <div className="mt-1 flex flex-wrap gap-1.5 px-1 pb-1">
            {[null, ...topics].map((t) => (
              <button
                key={t ?? 'all'}
                onClick={() => setTopic(t)}
                aria-pressed={topic === t}
                className="rounded-lg px-3 py-2 text-[13px] font-bold transition-colors"
                style={
                  topic === t
                    ? { background: 'var(--accent-fill)', color: '#fff' }
                    : { background: 'var(--field)', color: 'var(--muted)' }
                }
              >
                {t ?? 'הכל'}
              </button>
            ))}
          </div>
        )}
      </div>

      {failed ? (
        <p role="alert" className="py-8 text-center" style={{ color: 'var(--muted)' }}>
          הטעינה נכשלה.{' '}
          <button onClick={load} className="nf-hit font-bold hover:underline" style={{ color: 'var(--accent)' }}>
            נסה שוב
          </button>
        </p>
      ) : !rows ? (
        <div className="space-y-3">
          {[...Array(4)].map((_, i) => (
            <div key={i} className="h-36 animate-pulse rounded-[14px]" style={{ background: 'var(--hover)' }} />
          ))}
        </div>
      ) : shown.length === 0 ? (
        <p className="py-8 text-center" style={{ color: 'var(--muted)' }}>
          {rows.length ? 'אין התבטאויות שמתאימות לחיפוש.' : 'עדיין לא נאספו התבטאויות.'}
        </p>
      ) : (
        <div className="space-y-3">
          {shown.map((s) => (
            <Card key={s.id} s={s} />
          ))}
        </div>
      )}
    </div>
  )
}
