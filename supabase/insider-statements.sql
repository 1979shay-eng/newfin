-- התבטאויות של בעלי עניין (27.12.2026). נכתב ע"י collector/statements.mjs, מוצג ב-/statements.
-- כבר הורץ במסד. חובה דובר: שם ו/או תפקיד — נאכף גם כאן.
create table if not exists public.statements (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.items(id) on delete cascade,
  company_id uuid not null references public.companies(id) on delete cascade,
  speaker_name text,
  speaker_role text,
  quote text not null,
  is_verbatim boolean not null default true,
  topic text,
  context text,
  is_hidden boolean not null default false,
  published_at timestamptz not null,
  dedupe_key text not null unique,
  created_at timestamptz not null default now(),
  constraint statements_speaker_required check (coalesce(btrim(speaker_name), '') <> '' or coalesce(btrim(speaker_role), '') <> '')
);
create index if not exists statements_published_idx on public.statements (published_at desc);
create index if not exists statements_company_idx on public.statements (company_id, published_at desc);
create index if not exists statements_item_idx on public.statements (item_id);
alter table public.statements enable row level security;
create policy "statements member read" on public.statements for select to authenticated using (is_hidden = false);

-- מועדים שטופלו (08:00 / 15:00). קריאה וכתיבה רק לאספן (service role).
create table if not exists public.statement_runs (
  slot timestamptz primary key,
  candidates int not null default 0,
  saved int not null default 0,
  finished_at timestamptz not null default now()
);
alter table public.statement_runs enable row level security;
