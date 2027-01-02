-- Les Batostyles et les jeux d'intérieur et d'extérieur
-- Migration pseudo + adresse e-mail
-- À coller en entier dans Supabase : SQL Editor -> New query -> Run,
-- AVANT de déposer le nouveau code du site sur GitHub.
-- Projet Supabase : batostyles-lecture (le même que le site lecture).
-- Ce script ne touche qu'à la table interieur_players de ce jeu :
-- il ne modifie ni les tables lecture_* du site lecture, ni les comptes,
-- ni les points, ni les collections existants.
-- Il peut être relancé sans danger : il ne supprime rien.
-- Les comptes actuels garderont leurs points et leur code ; ils choisiront
-- leur pseudo et indiqueront leur adresse e-mail à leur prochaine connexion.

alter table public.interieur_players
  add column if not exists pseudo text,
  add column if not exists pseudo_key text,
  add column if not exists email text;

create unique index if not exists interieur_players_pseudo_key_unique
  on public.interieur_players (pseudo_key)
  where pseudo_key is not null;
