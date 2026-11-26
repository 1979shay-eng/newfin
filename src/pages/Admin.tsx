import { useEffect, useMemo, useState } from 'react'
import { useAuth } from '../lib/useAuth'
import { supabase } from '../lib/supabase'

type UserStat = {
  id: string
  email: string | null
  tier: 'free' | 'premium'
  is_admin: boolean
  created_at: string
  last_seen: string | null
  event_count: number
  login_count: number
  watch_count: number
}

type EventRow = {
  id: number
  type: string
  meta: Record<string, unknown> | null
  created_at: string
  users: { email: string | null } | null
}

const EVENT_LABEL: Record<string, string> = {
  login: 'כניסה',
  page_view: 'צפייה בעמוד',
  search: 'חיפוש',
  watch_add: 'הוספת מעקב',
  watch_remove: 'הסרת מעקב',
  error_report: 'דיווח טעות',
}

export default function Admin() {
  const { isAdmin, loading: authLoading } = useAuth()
  const [users, setUsers] = useState<UserStat[]>([])
  const [events, setEvents] = useState<EventRow[]>([])
  const [reports, setReports] = useState<EventRow[]>([])
  const [loading, setLoading] = useState(true)
  // גישה לדף השווקים לפי משתמש (users.markets_access) + שמירות שעדיין בדרך
  const [access, setAccess] = useState<Record<string, boolean>>({})
  const [saving, setSaving] = useState<Record<string, boolean>>({})
  const [accessError, setAccessError] = useState<string | null>(null)

  const toggleAccess = async (u: UserStat) => {
    const next = !access[u.id]
    setAccessError(null)
    setAccess((a) => ({ ...a, [u.id]: next }))
    setSaving((s) => ({ ...s, [u.id]: true }))
    const { error } = await supabase.rpc('set_markets_access', { target: u.id, allowed: next })
    setSaving((s) => ({ ...s, [u.id]: false }))
    if (error) {
      setAccess((a) => ({ ...a, [u.id]: !next }))
      setAccessError(`השינוי לא נשמר (${u.email ?? u.id}). נסה שוב.`)
    }
  }

  useEffect(() => {
    if (!isAdmin) return
    let alive = true
    Promise.all([
      supabase.from('admin_user_stats').select('*').order('last_seen', { ascending: false, nullsFirst: false }),
      supabase
        .from('usage_events')
        .select('id, type, meta, created_at, users ( email )')
        .order('created_at', { ascending: false })
        .limit(80),
      // דיווחי טעות נשלפים בנפרד — בין 80 האירועים האחרונים הם נבלעים בצפיות
      supabase
        .from('usage_events')
        .select('id, type, meta, created_at, users ( email )')
        .eq('type', 'error_report')
        .order('created_at', { ascending: false })
        .limit(30),
      supabase.from('users').select('id, markets_access'),
    ]).then(([u, e, r, a]) => {
      if (!alive) return
      setUsers((u.data as UserStat[]) ?? [])
      setAccess(
        Object.fromEntries(((a.data as { id: string; markets_access: boolean }[]) ?? []).map((x) => [x.id, x.markets_access])),
      )
      setEvents((e.data as unknown as EventRow[]) ?? [])
      setReports((r.data as unknown as EventRow[]) ?? [])
      setLoading(false)
    })
    return () => {
      alive = false
    }
  }, [isAdmin])

  const totals = useMemo(() => {
    const today = new Date().toISOString().slice(0, 10)
    return {
      users: users.length,
      activeToday: users.filter((u) => u.last_seen?.slice(0, 10) === today).length,
      events: users.reduce((s, u) => s + Number(u.event_count), 0),
      logins: users.reduce((s, u) => s + Number(u.login_count), 0),
    }
  }, [users])

  if (authLoading) return null
  if (!isAdmin)
    return (
      <div className="rounded-xl border border-white/10 bg-white shadow-sm p-10 text-center">
        <p className="text-lg font-bold text-slate-900">אין הרשאה</p>
        <p className="mt-1 text-sm text-slate-400">העמוד הזה זמין למנהלי המערכת בלבד.</p>
      </div>
    )

  return (
    <div>
      <div className="mb-5">
        <h1 className="text-2xl font-extrabold tracking-tight text-slate-900">ניהול</h1>
        <p className="mt-1 text-sm text-slate-400">משתמשים, פעילות ושימוש במערכת.</p>
      </div>

      {/* כרטיסי סיכום */}
      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatCard label="משתמשים" value={totals.users} />
        <StatCard label="פעילים היום" value={totals.activeToday} accent />
        <StatCard label="סה״כ כניסות" value={totals.logins} />
        <StatCard label="סה״כ אירועים" value={totals.events} />
      </div>

      {/* דיווחי טעות ממשתמשים — לטיפול מהיר (תיקון או הסרה של הידיעה) */}
      {reports.length > 0 && (
        <div className="mb-6">
          <h2 className="mb-2 text-sm font-semibold text-slate-600">דיווחי טעות ({reports.length})</h2>
          <div className="space-y-1.5 rounded-xl border border-amber-300/60 bg-amber-50/40 p-2">
            {reports.map((e) => (
              <div key={e.id} className="rounded-lg px-2 py-1.5 text-[13px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-semibold text-slate-800">{String(e.meta?.title ?? '—')}</span>
                  <span className="shrink-0 text-[11px] tabular-nums text-slate-500">{relTime(e.created_at)}</span>
                </div>
                <div className="text-slate-600">{String(e.meta?.note ?? '')}</div>
                <div className="text-[11px] text-slate-400" dir="ltr">
                  {e.users?.email ?? '—'} · item {String(e.meta?.item_id ?? '')}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {loading ? (
        <div className="space-y-3">
          {[...Array(4)].map((_, i) => (
            <div key={i} className="h-12 animate-pulse rounded-lg bg-slate-200/60" />
          ))}
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-5">
          {/* טבלת משתמשים */}
          <div className="lg:col-span-3">
            <h2 className="mb-2 text-sm font-semibold text-slate-600">משתמשים ({users.length})</h2>
            {accessError && (
              <p role="alert" className="mb-2 text-[13px] font-semibold" style={{ color: 'var(--down)' }}>
                {accessError}
              </p>
            )}
            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="w-full text-right text-sm">
                <thead className="bg-white shadow-sm text-[11px] uppercase text-slate-500">
                  <tr>
                    <th className="px-3 py-2 font-medium">משתמש</th>
                    <th className="px-3 py-2 font-medium">כניסה אחרונה</th>
                    <th className="px-3 py-2 text-center font-medium">כניסות</th>
                    <th className="px-3 py-2 text-center font-medium">מעקב</th>
                    <th className="px-3 py-2 text-center font-medium" title="גישה לדף השווקים">
                      שווקים
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {users.map((u) => (
                    <tr key={u.id} className="hover:bg-slate-50">
                      <td className="px-3 py-2.5">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-slate-800" dir="ltr">
                            {u.email ?? '—'}
                          </span>
                          {u.is_admin && (
                            <span className="shrink-0 rounded bg-brand-light/15 px-1.5 py-0.5 text-[10px] font-bold text-brand-light">
                              מנהל
                            </span>
                          )}
                          {u.tier === 'premium' && (
                            <span className="shrink-0 rounded bg-amber-300/15 px-1.5 py-0.5 text-[10px] font-bold text-amber-300">
                              פרימיום
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-slate-400">{relTime(u.last_seen)}</td>
                      <td className="px-3 py-2.5 text-center tabular-nums text-slate-600">{u.login_count}</td>
                      <td className="px-3 py-2.5 text-center tabular-nums text-slate-600">{u.watch_count}</td>
                      <td className="px-3 py-2.5 text-center">
                        {/* למנהל יש גישה תמיד — המתג מוצג דלוק ונעול */}
                        <AccessSwitch
                          on={u.is_admin || !!access[u.id]}
                          locked={u.is_admin}
                          busy={!!saving[u.id]}
                          label={`גישה לדף השווקים — ${u.email ?? 'משתמש'}`}
                          onToggle={() => toggleAccess(u)}
                        />
                      </td>
                    </tr>
                  ))}
                  {users.length === 0 && (
                    <tr>
                      <td colSpan={5} className="px-3 py-6 text-center text-slate-500">
                        עדיין אין משתמשים רשומים.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* פעילות אחרונה */}
          <div className="lg:col-span-2">
            <h2 className="mb-2 text-sm font-semibold text-slate-600">פעילות אחרונה</h2>
            <div className="max-h-[28rem] space-y-1.5 overflow-y-auto rounded-xl border border-slate-200 p-2">
              {events.map((e) => (
                <div key={e.id} className="flex items-start gap-2 rounded-lg px-2 py-1.5 text-[13px] hover:bg-white shadow-sm">
                  <span className="mt-0.5 shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                    {EVENT_LABEL[e.type] ?? e.type}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-slate-600" dir="ltr">
                      {e.users?.email ?? '—'}
                    </div>
                    {metaText(e) && <div className="truncate text-[11px] text-slate-500">{metaText(e)}</div>}
                  </div>
                  <span className="shrink-0 text-[11px] tabular-nums text-slate-600">{relTime(e.created_at)}</span>
                </div>
              ))}
              {events.length === 0 && (
                <p className="py-6 text-center text-sm text-slate-500">אין פעילות עדיין.</p>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

// מתג הרשאה — מסילה 36×20, ידית 16. ב-RTL "דלוק" = הידית זזה שמאלה (לסוף השורה).
// nf-hit מרחיב את שטח הנגיעה ל-44px במסך מגע בלי לשנות את הגודל החזותי.
function AccessSwitch({
  on,
  locked,
  busy,
  label,
  onToggle,
}: {
  on: boolean
  locked: boolean
  busy: boolean
  label: string
  onToggle: () => void
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      title={locked ? 'למנהל יש גישה תמיד' : on ? 'יש גישה — לחיצה מבטלת' : 'אין גישה — לחיצה נותנת גישה'}
      disabled={locked || busy}
      onClick={onToggle}
      className="nf-hit relative inline-flex h-5 w-9 shrink-0 items-center rounded-full align-middle transition-colors duration-150 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed"
      style={{
        // כבוי: אפור שעומד ב-3:1 מול המשטח (רכיב ממשק), לא קו המפריד הבהיר
        background: on ? 'var(--accent-fill)' : 'color-mix(in oklab, var(--muted2) 75%, var(--surface))',
        opacity: locked ? 0.55 : busy ? 0.75 : 1,
        outlineColor: 'var(--accent)',
      }}
    >
      <span
        aria-hidden
        className="absolute right-0.5 h-4 w-4 rounded-full bg-white shadow-sm transition-transform duration-150 ease-out"
        style={{ transform: on ? 'translateX(-16px)' : 'translateX(0)' }}
      />
    </button>
  )
}

function StatCard({ label, value, accent = false }: { label: string; value: number; accent?: boolean }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white shadow-sm p-4">
      <div className={`text-2xl font-black tabular-nums ${accent ? 'text-brand-light' : 'text-slate-900'}`}>
        {value.toLocaleString('he-IL')}
      </div>
      <div className="mt-0.5 text-xs text-slate-400">{label}</div>
    </div>
  )
}

function metaText(e: EventRow): string {
  if (!e.meta) return ''
  if (e.type === 'search' && e.meta.q) return `"${e.meta.q}"`
  if (e.type === 'page_view' && e.meta.path) return String(e.meta.path)
  if ((e.type === 'watch_add' || e.type === 'watch_remove') && e.meta.company) return String(e.meta.company)
  if (e.type === 'error_report') return `${e.meta.note ?? ''} ← ${e.meta.title ?? ''}`
  return ''
}

function relTime(iso: string | null): string {
  if (!iso) return 'מעולם'
  const diff = Date.now() - new Date(iso).getTime()
  const m = Math.floor(diff / 60000)
  if (m < 1) return 'עכשיו'
  if (m < 60) return `לפני ${m} ד׳`
  const h = Math.floor(m / 60)
  if (h < 24) return `לפני ${h} ש׳`
  const d = Math.floor(h / 24)
  return `לפני ${d} י׳`
}
