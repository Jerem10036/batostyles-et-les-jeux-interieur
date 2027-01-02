-- Les Batostyles et les jeux d'intérieur et d'extérieur — tables Supabase
-- À coller en entier dans Supabase : SQL Editor -> New query -> Run.
-- Ce script peut être relancé sans danger (il ne supprime rien).
-- Il peut être exécuté dans le MÊME projet Supabase que le site lecture
-- (projet « batostyles-lecture ») : les tables de ce jeu commencent par
-- « interieur_ », celles du site lecture par « lecture_ », elles ne se
-- mélangent pas.
-- Sécurité : RLS activée et aucune règle publique. Seul le serveur du jeu,
-- avec la clé secrète « service_role », peut lire et écrire ces tables.
-- Ne partage jamais cette clé : elle ne va que dans Render (Environment).

create table if not exists public.interieur_players (
  seq bigint generated always as identity,
  id uuid primary key,
  first_name text not null,
  last_name text not null,
  name_key text not null unique,
  pseudo text,
  pseudo_key text,
  email text,
  code_hash text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.interieur_plays (
  seq bigint generated always as identity,
  id uuid primary key,
  player_id uuid not null references public.interieur_players(id) on delete cascade,
  card_key text not null,
  result text not null,
  linked_card_key text,
  detail text,
  record integer,
  points double precision not null,
  created_at timestamptz not null default now()
);

create table if not exists public.interieur_sessions (
  token_hash text primary key,
  kind text not null check (kind in ('player', 'admin')),
  player_id uuid references public.interieur_players(id) on delete cascade,
  expires_at timestamptz not null
);

create table if not exists public.interieur_quiz_sessions (
  id uuid primary key,
  player_id uuid not null references public.interieur_players(id) on delete cascade,
  card_key text not null,
  via_hasard boolean not null default false,
  questions jsonb not null,
  used boolean not null default false,
  expires_at timestamptz not null
);

-- Questions Quiz déjà vues par chaque joueur et chaque thème
-- (cuisine / art / sport) : le tirage évite les répétitions jusqu'à
-- épuisement de la banque, puis remélange.
create table if not exists public.interieur_quiz_seen (
  player_id uuid not null references public.interieur_players(id) on delete cascade,
  theme text not null,
  seen jsonb not null default '[]'::jsonb,
  primary key (player_id, theme)
);

create index if not exists interieur_plays_player_idx
  on public.interieur_plays (player_id, seq);
create index if not exists interieur_sessions_expires_idx
  on public.interieur_sessions (expires_at);
create index if not exists interieur_quiz_sessions_expires_idx
  on public.interieur_quiz_sessions (expires_at);

-- Pseudo et e-mail (mise à jour du 2027-01-02) : ajout idempotent pour les
-- tables déjà créées, sans toucher aux comptes ni aux points existants.
alter table public.interieur_players
  add column if not exists pseudo text,
  add column if not exists pseudo_key text,
  add column if not exists email text;

create unique index if not exists interieur_players_pseudo_key_unique
  on public.interieur_players (pseudo_key)
  where pseudo_key is not null;

alter table public.interieur_players enable row level security;
alter table public.interieur_plays enable row level security;
alter table public.interieur_sessions enable row level security;
alter table public.interieur_quiz_sessions enable row level security;
alter table public.interieur_quiz_seen enable row level security;

grant select, insert, update, delete on public.interieur_players to service_role;
grant select, insert, update, delete on public.interieur_plays to service_role;
grant select, insert, update, delete on public.interieur_sessions to service_role;
grant select, insert, update, delete on public.interieur_quiz_sessions to service_role;
grant select, insert, update, delete on public.interieur_quiz_seen to service_role;
