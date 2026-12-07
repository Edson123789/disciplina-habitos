-- ============================================================
--  Disciplina · Seguimiento de hábitos
--  Esquema para Supabase (PostgreSQL)
--
--  Cómo usarlo:
--    Supabase → SQL Editor → New query → pega TODO esto → Run.
--    Es idempotente: puedes volver a ejecutarlo sin romper nada.
-- ============================================================

-- ------------------------------------------------------------
--  1. Tablas
-- ------------------------------------------------------------

-- Un hábito del usuario. El id lo genera el cliente (h_xxxxxxxx),
-- por eso la clave primaria es compuesta: dos usuarios distintos
-- podrían generar el mismo id sin pisarse.
create table if not exists public.habits (
  user_id    uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  id         text        not null,
  name       text        not null check (char_length(name) between 1 and 80),
  emoji      text        not null default '',
  color      text        not null default '#22c55e',
  "order"    integer     not null default 0,
  archived   boolean     not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);

-- Marcas de un hábito en un mes. Una fila por (usuario, mes, hábito):
-- los días marcados viven en un jsonb { "1": true, "17": true }.
-- Así un año entero de 10 hábitos son 120 filas, no 3 650.
create table if not exists public.marks (
  user_id    uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  month      text        not null check (month ~ '^\d{4}-\d{2}$'),
  habit_id   text        not null,
  days       jsonb       not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (user_id, month, habit_id)
);

-- Metadatos del mes: notas y objetivos.
create table if not exists public.months (
  user_id    uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  month      text        not null check (month ~ '^\d{4}-\d{2}$'),
  notes      text        not null default '',
  goals      jsonb       not null default '[]'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (user_id, month)
);

-- Preferencias de la persona (por ahora solo el tema).
create table if not exists public.prefs (
  user_id    uuid        primary key default auth.uid() references auth.users (id) on delete cascade,
  theme      text        not null default 'dark' check (theme in ('dark', 'light')),
  updated_at timestamptz not null default now()
);

-- Índice para listar los hábitos ya ordenados.
create index if not exists habits_user_order_idx on public.habits (user_id, "order");

-- ------------------------------------------------------------
--  2. updated_at automático
-- ------------------------------------------------------------

create or replace function public.touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists habits_touch on public.habits;
create trigger habits_touch before update on public.habits
  for each row execute function public.touch_updated_at();

drop trigger if exists marks_touch on public.marks;
create trigger marks_touch before update on public.marks
  for each row execute function public.touch_updated_at();

drop trigger if exists months_touch on public.months;
create trigger months_touch before update on public.months
  for each row execute function public.touch_updated_at();

drop trigger if exists prefs_touch on public.prefs;
create trigger prefs_touch before update on public.prefs
  for each row execute function public.touch_updated_at();

-- ------------------------------------------------------------
--  3. Row Level Security
--
--  Esto es lo que hace que la anon key pueda ir pública en la web:
--  sin sesión iniciada no se ve ni se escribe absolutamente nada,
--  y con sesión solo se ven las filas propias.
-- ------------------------------------------------------------

alter table public.habits enable row level security;
alter table public.marks  enable row level security;
alter table public.months enable row level security;
alter table public.prefs  enable row level security;

-- Una política por tabla que cubre select/insert/update/delete.
-- `using` filtra lo que se puede leer o modificar;
-- `with check` impide escribir filas a nombre de otra persona.
drop policy if exists "habits propios" on public.habits;
create policy "habits propios" on public.habits
  for all
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "marks propias" on public.marks;
create policy "marks propias" on public.marks
  for all
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "months propios" on public.months;
create policy "months propios" on public.months
  for all
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "prefs propias" on public.prefs;
create policy "prefs propias" on public.prefs
  for all
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- ------------------------------------------------------------
--  4. Realtime (sincronización entre dispositivos)
--
--  Añade las tablas a la publicación que Supabase usa para
--  retransmitir los cambios. RLS se sigue aplicando: cada quien
--  solo recibe los eventos de sus propias filas.
-- ------------------------------------------------------------

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (select 1 from pg_publication_tables
                   where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'habits') then
      alter publication supabase_realtime add table public.habits;
    end if;
    if not exists (select 1 from pg_publication_tables
                   where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'marks') then
      alter publication supabase_realtime add table public.marks;
    end if;
    if not exists (select 1 from pg_publication_tables
                   where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'months') then
      alter publication supabase_realtime add table public.months;
    end if;
  end if;
end
$$;

-- ------------------------------------------------------------
--  5. Hábitos de arranque (opcional)
--
--  Descomenta y ejecútalo DESPUÉS de haber iniciado sesión al menos
--  una vez en la web, o ejecútalo desde la propia app. Si lo corres
--  desde el SQL Editor, auth.uid() es NULL y fallará: en ese caso
--  reemplaza auth.uid() por tu uuid (Authentication → Users).
-- ------------------------------------------------------------

-- insert into public.habits (id, name, emoji, color, "order") values
--   ('h_entrenar', 'Entrenar',            '💪', '#22c55e', 0),
--   ('h_agua',     'Tomar 2 L de agua',   '💧', '#3b82f6', 1),
--   ('h_leer',     'Leer 20 páginas',     '📖', '#f59e0b', 2),
--   ('h_correr',   'Correr más de 5 km',  '🏃', '#ef4444', 3),
--   ('h_dormir',   'Dormir 7 horas',      '😴', '#8b5cf6', 4)
-- on conflict (user_id, id) do nothing;
