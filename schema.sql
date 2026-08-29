-- ============================================================
--  SERENE — Complete Database Schema
--  Run this entire file ONCE in Supabase SQL Editor
--  (supabase.com → your project → SQL Editor → New Query → paste → Run)
-- ============================================================

-- ── EXTENSIONS ───────────────────────────────────────────────
-- pgvector enables the RAG pipeline (semantic search over embeddings)
create extension if not exists vector;

-- ── USERS ────────────────────────────────────────────────────
-- Extends Supabase's built-in auth.users table with app-specific profile data
create table if not exists public.users (
  id           uuid primary key references auth.users(id) on delete cascade,
  email        text not null,
  full_name    text,
  plan         text default 'free',
  therapy_mode text default 'CBT',
  streak_days  int  default 0,
  preferences  jsonb default '{}',
  created_at   timestamptz default now(),
  updated_at   timestamptz default now()
);

alter table public.users enable row level security;

create policy "Users can view their own profile"
  on public.users for select using (auth.uid() = id);

create policy "Users can update their own profile"
  on public.users for update using (auth.uid() = id);

create policy "Users can insert their own profile"
  on public.users for insert with check (auth.uid() = id);

-- ── CHECKINS ─────────────────────────────────────────────────
-- One row per user per calendar day. Second submission same day = update.
create table if not exists public.checkins (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid references public.users(id) on delete cascade not null,
  date          date not null,
  mood_score    int  not null check (mood_score between 1 and 10),
  anxiety_level int  check (anxiety_level between 1 and 10),
  journal_text  text,
  triggers      text[] default '{}',
  emotions      text[] default '{}',
  created_at    timestamptz default now(),
  updated_at    timestamptz default now(),
  unique (user_id, date)
);

alter table public.checkins enable row level security;

create policy "Users manage their own checkins"
  on public.checkins for all using (auth.uid() = user_id);

create index if not exists checkins_user_date_idx
  on public.checkins (user_id, date desc);

-- ── CHAT SESSIONS ────────────────────────────────────────────
-- Groups messages into logical conversations
create table if not exists public.chat_sessions (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid references public.users(id) on delete cascade not null,
  session_id text not null unique,
  mode       text default 'CBT',
  started_at timestamptz default now(),
  ended_at   timestamptz
);

alter table public.chat_sessions enable row level security;

create policy "Users manage their own sessions"
  on public.chat_sessions for all using (auth.uid() = user_id);

-- ── CHAT MESSAGES ────────────────────────────────────────────
-- Full conversation history. Last 20 per session used as AI context.
create table if not exists public.chat_messages (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid references public.users(id) on delete cascade not null,
  session_id  text not null,
  role        text not null check (role in ('user', 'assistant')),
  content     text not null,
  tokens_used int,
  created_at  timestamptz default now()
);

alter table public.chat_messages enable row level security;

create policy "Users manage their own messages"
  on public.chat_messages for all using (auth.uid() = user_id);

create index if not exists chat_messages_session_idx
  on public.chat_messages (user_id, session_id, created_at);

-- ── THOUGHT RECORDS ──────────────────────────────────────────
-- CBT cognitive restructuring exercises
create table if not exists public.thought_records (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid references public.users(id) on delete cascade not null,
  situation          text not null,
  automatic_thoughts text not null,
  emotions           text[] default '{}',
  emotion_intensity  int check (emotion_intensity between 1 and 10),
  evidence_for       text,
  evidence_against   text,
  balanced_response  text,
  ai_analysis        text,
  analyzed_at        timestamptz,
  created_at         timestamptz default now()
);

alter table public.thought_records enable row level security;

create policy "Users manage their own thought records"
  on public.thought_records for all using (auth.uid() = user_id);

create index if not exists thought_records_user_idx
  on public.thought_records (user_id, created_at desc);

-- ── CLINICAL KNOWLEDGE (RAG — shared, not per-user) ────────────
-- Populated once by scripts/ingest-clinical-data.js
create table if not exists public.clinical_knowledge (
  id           uuid primary key default gen_random_uuid(),
  content      text not null,
  source       text,
  technique    text,
  disorder_tag text[] default '{}',
  embedding    vector(1536),
  created_at   timestamptz default now()
);

-- No RLS here — this is shared clinical reference data, not user data
create index if not exists clinical_knowledge_embedding_idx
  on public.clinical_knowledge
  using ivfflat (embedding vector_cosine_ops) with (lists = 50);

-- ── USER MEMORY (RAG — per-user, built automatically) ──────────
-- Populated by services/memory.js after each chat session ends
create table if not exists public.user_memory (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid references public.users(id) on delete cascade not null,
  content      text not null,
  memory_type  text,
  session_date date,
  embedding    vector(1536),
  created_at   timestamptz default now()
);

alter table public.user_memory enable row level security;

create policy "Users manage their own memory"
  on public.user_memory for all using (auth.uid() = user_id);

create index if not exists user_memory_embedding_idx
  on public.user_memory
  using ivfflat (embedding vector_cosine_ops) with (lists = 50);

-- ── RAG RETRIEVAL FUNCTIONS ──────────────────────────────────
-- These are called directly from services/retrieval.js via supabase.rpc()

create or replace function match_clinical_knowledge(
  query_embedding vector(1536),
  match_threshold float,
  match_count int
)
returns table (
  id         uuid,
  content    text,
  technique  text,
  source     text,
  similarity float
)
language sql stable as $$
  select
    id, content, technique, source,
    1 - (embedding <=> query_embedding) as similarity
  from public.clinical_knowledge
  where 1 - (embedding <=> query_embedding) > match_threshold
  order by embedding <=> query_embedding
  limit match_count;
$$;

create or replace function match_user_memory(
  query_embedding  vector(1536),
  user_id_input    uuid,
  match_threshold  float,
  match_count      int
)
returns table (
  id           uuid,
  content      text,
  memory_type  text,
  session_date date,
  similarity   float
)
language sql stable as $$
  select
    id, content, memory_type, session_date,
    1 - (embedding <=> query_embedding) as similarity
  from public.user_memory
  where user_id = user_id_input
    and 1 - (embedding <=> query_embedding) > match_threshold
  order by embedding <=> query_embedding
  limit match_count;
$$;

-- ── AUTO-CREATE PROFILE ON SIGNUP ────────────────────────────
-- Fires automatically whenever Supabase Auth creates a new user,
-- so the app never has a user without a matching profile row.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
as $$
begin
  insert into public.users (id, email, full_name)
  values (
    new.id,
    new.email,
    new.raw_user_meta_data ->> 'full_name'
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();

-- ============================================================
--  DONE. Verify by running: select * from public.users limit 1;
--  (Should return zero rows, no error — confirms table exists)
-- ============================================================
