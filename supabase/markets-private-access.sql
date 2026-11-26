-- דף השווקים: גלוי רק למנהל ולמשתמשים שהמנהל נתן להם גישה
-- הוחל על הפרויקט ב-26.11.2026 (מיגרציה markets_private_access).

-- 1. הרשאה לכל משתמש
alter table public.users add column if not exists markets_access boolean not null default false;

-- 2. סגירת פרצה: עד עכשיו משתמש מחובר יכול היה לעדכן בשורה שלו כל עמודה,
--    כולל is_admin. מהיום הדפדפן רשאי לעדכן רק את last_seen.
revoke update on public.users from anon, authenticated;
grant update (last_seen) on public.users to authenticated;

-- 3. מי רשאי לראות את נתוני השווקים
create or replace function public.can_view_markets() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select is_admin or markets_access from public.users where id = auth.uid()), false);
$$;

-- 4. מתן/שלילת גישה — רק מנהל
create or replace function public.set_markets_access(target uuid, allowed boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then
    raise exception 'not allowed';
  end if;
  update public.users set markets_access = allowed where id = target;
end;
$$;
revoke execute on function public.set_markets_access(uuid, boolean) from public, anon;
grant execute on function public.set_markets_access(uuid, boolean) to authenticated;

-- 5. אחסון פרטי לקבצי השווקים
insert into storage.buckets (id, name, public) values ('private-data', 'private-data', false)
on conflict (id) do nothing;

create policy "markets data for permitted users" on storage.objects
  for select to authenticated
  using (bucket_id = 'private-data' and public.can_view_markets());
