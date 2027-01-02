'use strict';
/*
 * Les Batostyles et les jeux d\'intérieur et d\'extérieur — version publique autonome.
 * Serveur Node.js sans aucune dépendance externe.
 * Variables d'environnement :
 *   PORT                      port d'écoute (fourni par l'hébergeur, défaut 3000)
 *   ADMIN_PASSWORD            mot de passe administrateur (obligatoire en production)
 *   SUPABASE_URL              adresse du projet Supabase (ex. https://xxxx.supabase.co)
 *   SUPABASE_SERVICE_ROLE_KEY clé « service_role » Supabase (secrète, serveur uniquement)
 *   DATA_FILE                 repli local uniquement : fichier JSON (défaut ./data.json)
 *
 * Si SUPABASE_URL et SUPABASE_SERVICE_ROLE_KEY sont définies, les comptes, points,
 * collections, validations, sessions (joueur, admin et Quiz) et l'état Quiz sans
 * répétition vivent dans Supabase PostgreSQL (tables interieur_*) : les
 * redéploiements Render n'effacent rien. Sans ces deux variables, le serveur
 * retombe sur le fichier local (tests sur ordinateur).
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = Number(process.env.PORT) || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const DATA_FILE = process.env.DATA_FILE
  ? path.resolve(process.env.DATA_FILE)
  : path.join(__dirname, 'data.json');
const SUPABASE_URL = (process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
const SUPABASE_SERVICE_ROLE_KEY = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
if (Boolean(SUPABASE_URL) !== Boolean(SUPABASE_SERVICE_ROLE_KEY)) {
  console.error('ERREUR : SUPABASE_URL et SUPABASE_SERVICE_ROLE_KEY doivent être définies ensemble. ' +
    'Le serveur refuse de démarrer pour ne pas enregistrer les comptes dans le fichier éphémère.');
  process.exit(1);
}
const USE_SUPABASE = Boolean(SUPABASE_URL);
const PUBLIC_DIR = path.join(__dirname, 'public');
const CARDS = JSON.parse(fs.readFileSync(path.join(__dirname, 'cards.json'), 'utf8'));
// Banque de questions Quiz : lue côté serveur uniquement, jamais servie au navigateur
// (les bonnes réponses ne doivent pas fuiter).
let QUIZ_QUESTIONS = {};
try {
  QUIZ_QUESTIONS = JSON.parse(fs.readFileSync(path.join(__dirname, 'quiz-questions.json'), 'utf8'));
} catch (err) {
  console.error('Banque de questions Quiz illisible :', err.message);
}
const CARD_BY_KEY = new Map(CARDS.map((c) => [c.key, c]));
// Les 60 cartes comptent dans la collection, cartes Banco et Hasard comprises.
const COLLECTIBLE_CARDS = CARDS;
const COLLECTIBLE_KEYS = new Set(COLLECTIBLE_CARDS.map((c) => c.key));
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 30; // 30 jours
const MAX_BODY = 64 * 1024;

/* ---------------- Persistance ----------------
 * Deux modes, même comportement joueur :
 *  - Supabase (production) : PostgreSQL via l'API REST, clé service_role côté
 *    serveur uniquement, tables préfixées interieur_ (distinctes des tables
 *    lecture_* du site lecture, même projet Supabase possible). Chaque écriture
 *    est confirmée par Supabase AVANT la réponse au joueur ; en cas d'échec,
 *    rien n'est ajouté en mémoire et le joueur reçoit une erreur claire plutôt
 *    qu'une validation fantôme.
 *  - Fichier local (tests) : data.json, écritures atomiques.
 * L'état est chargé en mémoire au démarrage (une seule instance Render).
 */
let db = { players: [], plays: [], sessions: [], quizSessions: [], quizSeen: {} };
function loadLocalDb() {
  try {
    const raw = fs.readFileSync(DATA_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    db = {
      players: Array.isArray(parsed.players) ? parsed.players : [],
      plays: Array.isArray(parsed.plays) ? parsed.plays : [],
      sessions: Array.isArray(parsed.sessions) ? parsed.sessions : [],
      quizSessions: Array.isArray(parsed.quizSessions) ? parsed.quizSessions : [],
      quizSeen: parsed.quizSeen && typeof parsed.quizSeen === 'object' ? parsed.quizSeen : {},
    };
  } catch (err) {
    if (err.code !== 'ENOENT') console.error('Lecture des données impossible :', err.message);
    db = { players: [], plays: [], sessions: [], quizSessions: [], quizSeen: {} };
  }
}
let saveQueue = Promise.resolve();
function saveLocalDb() {
  const snapshot = JSON.stringify(db, null, 2);
  saveQueue = saveQueue.then(() => new Promise((resolve) => {
    const dir = path.dirname(DATA_FILE);
    fs.mkdir(dir, { recursive: true }, () => {
      const tmp = DATA_FILE + '.tmp-' + crypto.randomBytes(6).toString('hex');
      fs.writeFile(tmp, snapshot, 'utf8', (err) => {
        if (err) { console.error('Écriture des données impossible :', err.message); return resolve(); }
        fs.rename(tmp, DATA_FILE, (err2) => {
          if (err2) console.error('Remplacement des données impossible :', err2.message);
          resolve();
        });
      });
    });
  }));
  return saveQueue;
}

/* ----- Client Supabase REST (PostgREST), sans dépendance ----- */
const T = {
  players: 'interieur_players',
  plays: 'interieur_plays',
  sessions: 'interieur_sessions',
  quizSessions: 'interieur_quiz_sessions',
  quizSeen: 'interieur_quiz_seen',
};
function dbError(message) {
  const err = new Error(message);
  err.statusCode = 503;
  return err;
}
async function sbRequest(pathname, options) {
  const opts = options || {};
  let lastErr = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(SUPABASE_URL + '/rest/v1/' + pathname, {
        method: opts.method || 'GET',
        headers: Object.assign({
          apikey: SUPABASE_SERVICE_ROLE_KEY,
          'Content-Type': 'application/json',
          Prefer: opts.prefer || 'return=representation',
        // Ancienne clé service_role (JWT) : aussi en Authorization.
        // Nouvelle clé secrète sb_secret_… : en-tête apikey uniquement.
        }, SUPABASE_SERVICE_ROLE_KEY.startsWith('sb_')
          ? {}
          : { Authorization: 'Bearer ' + SUPABASE_SERVICE_ROLE_KEY }),
        body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      });
      const text = await res.text();
      let data = null;
      if (text) { try { data = JSON.parse(text); } catch { data = text; } }
      if (res.ok) return data;
      console.error('Supabase a refusé une requête :', res.status, String(text).slice(0, 300));
      if (res.status < 500) {
        const err = dbError('La base de données a refusé l\'enregistrement. Réessaie dans un instant.');
        err.sbStatus = res.status;
        err.sbBody = String(text).slice(0, 500);
        throw err;
      }
      lastErr = dbError('La base de données est momentanément indisponible. Réessaie dans un instant.');
    } catch (err) {
      if (err.statusCode) throw err;
      console.error('Supabase injoignable :', err.message);
      lastErr = dbError('La base de données est momentanément indisponible. Réessaie dans un instant.');
    }
    await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
  }
  throw lastErr;
}
const sbInsert = (table, rows) => sbRequest(table, { method: 'POST', body: rows });
const sbDelete = (table, filter) => sbRequest(table + '?' + filter, { method: 'DELETE', prefer: 'return=minimal' });

/* ----- Correspondance lignes Supabase <-> objets du jeu ----- */
const playerToRow = (p) => ({
  id: p.id, first_name: p.firstName, last_name: p.lastName,
  name_key: nameKey(p.firstName, p.lastName),
  pseudo: p.pseudo || null,
  pseudo_key: p.pseudo ? pseudoKey(p.pseudo) : null,
  email: p.email || null,
  code_hash: p.codeHash, created_at: p.createdAt,
});
const rowToPlayer = (r) => ({
  id: r.id, firstName: r.first_name, lastName: r.last_name,
  pseudo: r.pseudo || null, email: r.email || null,
  codeHash: r.code_hash, createdAt: r.created_at,
});
const playToRow = (p) => ({
  id: p.id, player_id: p.playerId, card_key: p.cardKey, result: p.result,
  linked_card_key: p.linkedCardKey || null, detail: p.detail || null,
  record: Number.isInteger(p.record) ? p.record : null,
  points: p.points, created_at: p.createdAt,
});
const rowToPlay = (r) => ({
  id: r.id, playerId: r.player_id, cardKey: r.card_key, result: r.result,
  linkedCardKey: r.linked_card_key || null, detail: r.detail || null,
  record: Number.isInteger(r.record) ? r.record : null,
  points: Number(r.points), createdAt: r.created_at,
});
const sessionToRow = (s) => ({
  token_hash: s.tokenHash, kind: s.kind, player_id: s.playerId || null,
  expires_at: new Date(s.expiresAt).toISOString(),
});
const rowToSession = (r) => ({
  tokenHash: r.token_hash, kind: r.kind, playerId: r.player_id || null,
  expiresAt: new Date(r.expires_at).getTime(),
});
const quizToRow = (q) => ({
  id: q.id, player_id: q.playerId, card_key: q.cardKey, via_hasard: q.viaHasard,
  questions: q.questions, used: q.used, expires_at: new Date(q.expiresAt).toISOString(),
});
const rowToQuiz = (r) => ({
  id: r.id, playerId: r.player_id, cardKey: r.card_key, viaHasard: Boolean(r.via_hasard),
  questions: r.questions, used: Boolean(r.used),
  expiresAt: new Date(r.expires_at).getTime(),
});

async function loadSupabaseDb() {
  const nowIso = new Date().toISOString();
  const [players, plays, sessions, quiz, seen] = await Promise.all([
    sbRequest(T.players + '?select=*&order=seq.asc'),
    sbRequest(T.plays + '?select=*&order=seq.asc'),
    sbRequest(T.sessions + '?select=*&expires_at=gt.' + encodeURIComponent(nowIso)),
    sbRequest(T.quizSessions + '?select=*&used=eq.false&expires_at=gt.' + encodeURIComponent(nowIso)),
    sbRequest(T.quizSeen + '?select=*'),
  ]);
  db = {
    players: players.map(rowToPlayer),
    plays: plays.map(rowToPlay),
    sessions: sessions.map(rowToSession),
    quizSessions: quiz.map(rowToQuiz),
    quizSeen: {},
  };
  for (const r of seen) {
    if (!db.quizSeen[r.player_id]) db.quizSeen[r.player_id] = {};
    db.quizSeen[r.player_id][r.theme] = Array.isArray(r.seen) ? r.seen : [];
  }
  // Migration douce : base Supabase vide + ancien fichier local présent
  // (par exemple un data.json exporté) -> import automatique, une seule fois.
  if (!db.players.length && fs.existsSync(DATA_FILE)) {
    loadLocalDb();
    if (db.players.length) {
      console.log('Migration : import de ' + db.players.length + ' joueur(s) depuis ' + DATA_FILE + ' vers Supabase…');
      await sbInsert(T.players, db.players.map(playerToRow));
      if (db.plays.length) await sbInsert(T.plays, db.plays.map(playToRow));
      const validSessions = db.sessions.filter((s) => s.expiresAt > Date.now());
      if (validSessions.length) await sbInsert(T.sessions, validSessions.map(sessionToRow));
      db.sessions = validSessions;
      db.quizSessions = []; // les quiz en cours de l'ancien fichier ne sont pas migrés
      const seenRows = [];
      for (const [playerId, byTheme] of Object.entries(db.quizSeen || {})) {
        if (!db.players.some((p) => p.id === playerId)) continue;
        for (const [theme, list] of Object.entries(byTheme || {})) {
          if (Array.isArray(list)) seenRows.push({ player_id: playerId, theme, seen: list });
        }
      }
      if (seenRows.length) {
        await sbRequest(T.quizSeen, { method: 'POST', body: seenRows, prefer: 'resolution=merge-duplicates,return=minimal' });
      }
      console.log('Migration terminée : comptes et points conservés dans Supabase.');
    } else {
      db = { players: [], plays: [], sessions: [], quizSessions: [], quizSeen: {} };
    }
  }
}

/* ----- Écritures : Supabase d'abord, mémoire ensuite ----- */
async function persistNewPlayer(player, session) {
  if (!USE_SUPABASE) { db.players.push(player); db.sessions.push(session); return saveLocalDb(); }
  await sbInsert(T.players, playerToRow(player));
  try { await sbInsert(T.sessions, sessionToRow(session)); }
  catch (err) { await sbDelete(T.players, 'id=eq.' + player.id).catch(() => {}); throw err; }
  db.players.push(player); db.sessions.push(session);
}
async function persistNewSession(session) {
  if (!USE_SUPABASE) { db.sessions.push(session); return saveLocalDb(); }
  await sbInsert(T.sessions, sessionToRow(session));
  db.sessions.push(session);
}
async function persistDeleteSession(tokenHash, kind) {
  if (USE_SUPABASE) {
    await sbDelete(T.sessions, 'token_hash=eq.' + encodeURIComponent(tokenHash) + '&kind=eq.' + kind);
  }
  db.sessions = db.sessions.filter((s) => !(s.kind === kind && s.tokenHash === tokenHash));
  if (!USE_SUPABASE) await saveLocalDb();
}
async function persistNewPlay(play) {
  if (!USE_SUPABASE) { db.plays.push(play); return saveLocalDb(); }
  await sbInsert(T.plays, playToRow(play));
  db.plays.push(play);
}
async function persistDeletePlay(playId) {
  if (USE_SUPABASE) await sbDelete(T.plays, 'id=eq.' + encodeURIComponent(playId));
  db.plays = db.plays.filter((p) => p.id !== playId);
  if (!USE_SUPABASE) await saveLocalDb();
}
async function persistDeletePlayer(playerId) {
  // ON DELETE CASCADE supprime aussi validations, sessions et état Quiz.
  if (USE_SUPABASE) await sbDelete(T.players, 'id=eq.' + encodeURIComponent(playerId));
  db.players = db.players.filter((p) => p.id !== playerId);
  db.plays = db.plays.filter((p) => p.playerId !== playerId);
  db.sessions = db.sessions.filter((s) => s.playerId !== playerId);
  db.quizSessions = db.quizSessions.filter((q) => q.playerId !== playerId);
  delete db.quizSeen[playerId];
  if (!USE_SUPABASE) await saveLocalDb();
}
async function persistPlayerUpdate(player, fields) {
  // fields : sous-ensemble de { pseudo, email, codeHash } déjà validé.
  if (USE_SUPABASE) {
    const row = {};
    if ('pseudo' in fields) {
      row.pseudo = fields.pseudo || null;
      row.pseudo_key = fields.pseudo ? pseudoKey(fields.pseudo) : null;
    }
    if ('email' in fields) row.email = fields.email || null;
    if ('codeHash' in fields) row.code_hash = fields.codeHash;
    const rows = await sbRequest(T.players + '?id=eq.' + encodeURIComponent(player.id),
      { method: 'PATCH', body: row });
    if (!Array.isArray(rows) || !rows.length) throw dbError('Joueur introuvable dans la base de données.');
  }
  Object.assign(player, fields);
  if (!USE_SUPABASE) await saveLocalDb();
}
async function persistDeletePlayerSessions(playerId) {
  if (USE_SUPABASE) {
    await sbDelete(T.sessions, 'player_id=eq.' + encodeURIComponent(playerId) + '&kind=eq.player');
  }
  db.sessions = db.sessions.filter((s) => !(s.kind === 'player' && s.playerId === playerId));
  if (!USE_SUPABASE) await saveLocalDb();
}
async function persistNewQuizSession(session, playerId, theme, newSeen) {
  // Session Quiz + questions vues (sans répétition) écrites ensemble :
  // si l'état « vues » échoue, la session est retirée, rien n'est joué à moitié.
  if (!USE_SUPABASE) {
    db.quizSessions.push(session);
    if (!db.quizSeen[playerId]) db.quizSeen[playerId] = {};
    db.quizSeen[playerId][theme] = newSeen;
    return saveLocalDb();
  }
  await sbInsert(T.quizSessions, quizToRow(session));
  try {
    await sbRequest(T.quizSeen, {
      method: 'POST',
      body: { player_id: playerId, theme, seen: newSeen },
      prefer: 'resolution=merge-duplicates,return=minimal',
    });
  } catch (err) {
    await sbDelete(T.quizSessions, 'id=eq.' + encodeURIComponent(session.id)).catch(() => {});
    throw err;
  }
  db.quizSessions.push(session);
  if (!db.quizSeen[playerId]) db.quizSeen[playerId] = {};
  db.quizSeen[playerId][theme] = newSeen;
}
async function persistQuizUsed(sess) {
  // Mise à jour conditionnelle : une seule validation possible, même après redémarrage.
  if (!USE_SUPABASE) { sess.used = true; return saveLocalDb(); }
  const rows = await sbRequest(T.quizSessions + '?id=eq.' + encodeURIComponent(sess.id) + '&used=eq.false',
    { method: 'PATCH', body: { used: true } });
  if (!Array.isArray(rows) || !rows.length) {
    throw dbError('Cette partie de quiz est déjà validée. Relance un quiz !');
  }
  sess.used = true;
}
async function persistQuizUnused(sess) {
  sess.used = false;
  if (USE_SUPABASE) {
    await sbRequest(T.quizSessions + '?id=eq.' + encodeURIComponent(sess.id),
      { method: 'PATCH', body: { used: false } }).catch(() => {});
  } else {
    await saveLocalDb();
  }
}
async function cleanupExpired() {
  const now = Date.now();
  const beforeSessions = db.sessions.length;
  const beforeQuiz = db.quizSessions.length;
  db.sessions = db.sessions.filter((s) => s.expiresAt > now);
  db.quizSessions = db.quizSessions.filter((q) => !q.used && q.expiresAt > now);
  if (USE_SUPABASE) {
    const nowIso = encodeURIComponent(new Date(now).toISOString());
    sbDelete(T.sessions, 'expires_at=lt.' + nowIso).catch(() => {});
    sbDelete(T.quizSessions, 'or=(used.eq.true,expires_at.lt.' + nowIso + ')').catch(() => {});
  } else if (db.sessions.length !== beforeSessions || db.quizSessions.length !== beforeQuiz) {
    await saveLocalDb();
  }
}

/* ---------------- Sécurité : hachage, sessions, limitation ---------------- */
function hashCode(code) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(code, salt, 64).toString('hex');
  return salt + ':' + hash;
}
function verifyCode(code, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [salt, hash] = stored.split(':');
  const candidate = crypto.scryptSync(code, salt, 64);
  const expected = Buffer.from(hash, 'hex');
  return candidate.length === expected.length && crypto.timingSafeEqual(candidate, expected);
}
function sha256(text) { return crypto.createHash('sha256').update(String(text)).digest(); }
function adminPasswordOk(candidate) {
  if (!ADMIN_PASSWORD) return false;
  return crypto.timingSafeEqual(sha256(candidate), sha256(ADMIN_PASSWORD));
}
function makeSession(kind, playerId) {
  const token = crypto.randomBytes(32).toString('hex');
  return {
    token,
    session: {
      tokenHash: sha256(token).toString('hex'),
      kind, // 'player' | 'admin'
      playerId: playerId || null,
      expiresAt: Date.now() + SESSION_TTL_MS,
    },
  };
}
function sessionFromRequest(req, kind) {
  const cookies = parseCookies(req.headers.cookie || '');
  const token = cookies[kind === 'admin' ? 'bato_interieur_admin' : 'bato_interieur_player'];
  if (!token) return null;
  const hash = sha256(token).toString('hex');
  const session = db.sessions.find((s) => s.kind === kind && s.tokenHash === hash && s.expiresAt > Date.now());
  return session || null;
}
async function destroySession(req, kind) {
  const cookies = parseCookies(req.headers.cookie || '');
  const token = cookies[kind === 'admin' ? 'bato_interieur_admin' : 'bato_interieur_player'];
  if (!token) return;
  await persistDeleteSession(sha256(token).toString('hex'), kind);
}
const loginAttempts = new Map(); // clé -> [horodatages]
function rateLimited(key) {
  const now = Date.now();
  const list = (loginAttempts.get(key) || []).filter((t) => now - t < 10 * 60 * 1000);
  loginAttempts.set(key, list);
  return list.length >= 10;
}
function recordFailedLogin(key) {
  const list = loginAttempts.get(key) || [];
  list.push(Date.now());
  loginAttempts.set(key, list);
}

/* ---------------- Utilitaires HTTP ---------------- */
function parseCookies(header) {
  const out = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}
function isHttps(req) {
  return req.headers['x-forwarded-proto'] === 'https' || Boolean(req.socket.encrypted);
}
function sessionCookie(req, name, token) {
  const secure = isHttps(req) ? '; Secure' : '';
  return `${name}=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${SESSION_TTL_MS / 1000}${secure}`;
}
function clearCookie(name) {
  return `${name}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`;
}
function sendJson(res, status, obj, extraHeaders) {
  const body = JSON.stringify(obj);
  res.writeHead(status, Object.assign({
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  }, extraHeaders || {}));
  res.end(body);
}
function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) { reject(new Error('Corps trop volumineux')); req.destroy(); return; }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch { reject(new Error('JSON invalide')); }
    });
    req.on('error', reject);
  });
}
function securityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Content-Security-Policy',
    "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; base-uri 'self'; form-action 'self'");
}
function cleanName(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim().slice(0, 50);
}
function nameKey(firstName, lastName) {
  return (firstName + ' ' + lastName).toLocaleLowerCase('fr-FR')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}
function cleanPseudo(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim();
}
function pseudoKey(pseudo) {
  return cleanPseudo(pseudo).toLocaleLowerCase('fr-FR')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}
const RESERVED_PSEUDOS = new Set(['admin', 'administrateur', 'batostyles']);
function pseudoError(pseudo) {
  if (pseudo.length < 3 || pseudo.length > 24) {
    return 'Choisis un pseudo de 3 à 24 caractères.';
  }
  if (!/^[\p{L}\p{N} .'_\u2019-]+$/u.test(pseudo)) {
    return 'Le pseudo peut contenir des lettres, des chiffres, des espaces, un tiret, une apostrophe, un point ou un underscore (pas de @).';
  }
  if (RESERVED_PSEUDOS.has(pseudoKey(pseudo))) {
    return 'Ce pseudo est réservé. Choisis-en un autre.';
  }
  return null;
}
function cleanEmail(value) {
  if (typeof value !== 'string') return '';
  const email = value.trim();
  const at = email.lastIndexOf('@');
  if (at < 1) return email;
  return email.slice(0, at) + '@' + email.slice(at + 1).toLowerCase();
}
function emailError(email) {
  if (!email || email.length > 254 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
    return 'Indique une adresse e-mail valide (pour un enfant, celle d\'un parent).';
  }
  return null;
}
function needsProfileCompletion(player) {
  return !player.pseudo || !player.email;
}
const SUCCESS_RESULTS = new Set(['victoire', 'egalite', 'presentee', 'banco-reussi', 'hasard-reussi', 'quiz-reussi', 'aidant-aide', 'records-echanges']);
const COLLECTING_RESULTS = new Set(['victoire', 'egalite', 'defaite', 'presentee', 'quiz-reussi', 'aidant-aide', 'records-echanges']);
function collectedCardKeys(plays) {
  const keys = new Set();
  for (const play of plays) {
    // Toute validation autre que Tentée collectionne la carte.
    if (COLLECTING_RESULTS.has(play.result)) keys.add(play.cardKey);
    // Un Banco réussi collectionne la carte Banco ET la carte choisie.
    if (play.result === 'banco-reussi' || play.result === 'hasard-reussi') {
      keys.add(play.cardKey);
      if (play.linkedCardKey) keys.add(play.linkedCardKey);
    }
  }
  return keys;
}
function playerStats(player) {
  const plays = db.plays.filter((p) => p.playerId === player.id);
  const collected = collectedCardKeys(plays);
  return {
    id: player.id,
    createdAt: player.createdAt,
    points: plays.reduce((sum, p) => sum + p.points, 0),
    reussites: plays.filter((p) => SUCCESS_RESULTS.has(p.result)).length,
    tentatives: plays.filter((p) => !SUCCESS_RESULTS.has(p.result)).length,
    distinctCards: collected.size,
    totalCollectibleCards: COLLECTIBLE_CARDS.length,
    collectedCardKeys: Array.from(collected),
    lastPlayedAt: plays.length ? plays[plays.length - 1].createdAt : null,
  };
}
// Classement public : pseudo seul (prénom seul en attendant la complétion
// des anciens comptes), jamais le nom de famille ni l'adresse e-mail.
function rankingPlayer(player) {
  return Object.assign(playerStats(player), {
    pseudo: player.pseudo || null,
    displayName: player.pseudo || player.firstName,
  });
}
// Compte du joueur connecté : ses propres informations, dont son e-mail.
function selfPlayer(player) {
  return Object.assign(playerStats(player), {
    firstName: player.firstName,
    lastName: player.lastName,
    pseudo: player.pseudo || null,
    email: player.email || null,
    displayName: player.pseudo || player.firstName,
    needsProfileCompletion: needsProfileCompletion(player),
  });
}
// Administration : identité complète et adresse e-mail (admin uniquement).
function adminPlayer(player) {
  return Object.assign(selfPlayer(player), {
    needsProfileCompletion: needsProfileCompletion(player),
  });
}
function publicPlay(play) {
  const card = CARD_BY_KEY.get(play.cardKey);
  return {
    id: play.id,
    playerId: play.playerId,
    cardKey: play.cardKey,
    cardName: card ? card.name : play.cardKey,
    category: card ? card.category : '',
    serie: card ? card.serie : '',
    number: card ? card.number : null,
    image: card ? card.image : null,
    result: play.result,
    linkedCardKey: play.linkedCardKey || null,
    detail: play.detail || null,
    record: Number.isInteger(play.record) ? play.record : null,
    points: play.points,
    createdAt: play.createdAt,
  };
}
function currentPlayer(req) {
  const session = sessionFromRequest(req, 'player');
  if (!session) return null;
  return db.players.find((p) => p.id === session.playerId) || null;
}
function clientIp(req) {
  return String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
}

/* ---------------- Routes API ---------------- */
async function handleApi(req, res, url) {
  const route = url.pathname;
  const method = req.method;

  if (route === '/api/health' && method === 'GET') {
    return sendJson(res, 200, { ok: true, storage: USE_SUPABASE ? 'supabase' : 'local', cards: CARDS.length, players: db.players.length });
  }

  if (route === '/api/cards' && method === 'GET') {
    return sendJson(res, 200, { cards: CARDS });
  }

  /* ----- Quiz : tirage sans répétition et correction côté serveur ----- */
  if (route === '/api/quiz/start' && method === 'POST') {
    const player = currentPlayer(req);
    if (!player) return sendJson(res, 401, { error: 'Connecte-toi pour jouer.' });
    if (needsProfileCompletion(player)) {
      return sendJson(res, 403, { error: 'Complète ton compte (pseudo et adresse e-mail) avant de rejouer.', needsProfileCompletion: true });
    }
    const body = await readJsonBody(req);
    let card;
    const viaHasard = body.hasard === true;
    if (viaHasard) {
      // La carte Hasard choisit le thème du Quiz à la place du joueur.
      const pool = CARDS.filter((c) => c.mode === 'quiz');
      card = pool[Math.floor(Math.random() * pool.length)];
    } else {
      card = CARD_BY_KEY.get(body.cardKey);
      if (!card || card.mode !== 'quiz') {
        return sendJson(res, 400, { error: 'Choisis une carte Quiz.' });
      }
    }
    const bank = QUIZ_QUESTIONS[card.theme] || [];
    if (bank.length < 10) {
      return sendJson(res, 503, { error: 'Les questions de ce quiz ne sont pas encore disponibles.' });
    }
    const shuffle = (arr) => {
      const a = arr.slice();
      for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [a[i], a[j]] = [a[j], a[i]];
      }
      return a;
    };
    // Sans retomber sur les mêmes questions : on tire d'abord parmi celles que
    // ce joueur n'a pas encore vues dans ce thème ; banque épuisée, on remélange.
    const seenByTheme = db.quizSeen[player.id] || {};
    let seen = Array.isArray(seenByTheme[card.theme]) ? seenByTheme[card.theme] : [];
    let unseenIdx = bank.map((_, i) => i).filter((i) => !seen.includes(i));
    if (unseenIdx.length < 10) { seen = []; unseenIdx = bank.map((_, i) => i); }
    const pickedIdx = shuffle(unseenIdx).slice(0, 10);
    const newSeen = seen.concat(pickedIdx);
    const picked = pickedIdx.map((idx) => {
      const item = bank[idx];
      const order = shuffle(item.choices.map((_, i) => i));
      return {
        q: item.q,
        choices: order.map((i) => item.choices[i]),
        correct: item.correct.map((i) => order.indexOf(i)).sort((a, b) => a - b),
      };
    });
    const now = Date.now();
    await cleanupExpired();
    const session = {
      id: crypto.randomUUID(),
      playerId: player.id,
      cardKey: card.key,
      viaHasard,
      questions: picked,
      used: false,
      expiresAt: now + 2 * 60 * 60 * 1000,
    };
    await persistNewQuizSession(session, player.id, card.theme, newSeen);
    return sendJson(res, 201, {
      sessionId: session.id,
      viaHasard,
      card: { key: card.key, number: card.number, name: card.name, theme: card.theme, image: card.image },
      // Énoncés et choix uniquement : aucune bonne réponse dans ce payload.
      questions: picked.map((item) => ({ q: item.q, choices: item.choices })),
    });
  }

  if (route === '/api/quiz/submit' && method === 'POST') {
    const player = currentPlayer(req);
    if (!player) return sendJson(res, 401, { error: 'Connecte-toi pour jouer.' });
    if (needsProfileCompletion(player)) {
      return sendJson(res, 403, { error: 'Complète ton compte (pseudo et adresse e-mail) avant de rejouer.', needsProfileCompletion: true });
    }
    const body = await readJsonBody(req);
    const sess = db.quizSessions.find((q) => q.id === body.sessionId);
    if (!sess || sess.playerId !== player.id || sess.used || sess.expiresAt < Date.now()) {
      return sendJson(res, 400, { error: 'Cette partie de quiz est terminée ou introuvable. Relance un quiz !' });
    }
    const answers = Array.isArray(body.answers) ? body.answers : [];
    if (answers.length !== sess.questions.length) {
      return sendJson(res, 400, { error: 'Réponds à toutes les questions avant de valider.' });
    }
    await persistQuizUsed(sess); // anti double validation, avant même la correction
    let correctCount = 0;
    const corrections = sess.questions.map((item, i) => {
      const chosen = Number.isInteger(answers[i]) && answers[i] >= 0 && answers[i] < item.choices.length
        ? [answers[i]] : [];
      const ok = chosen.length === item.correct.length && chosen.every((v, k) => v === item.correct[k]);
      if (ok) correctCount++;
      return { q: item.q, choices: item.choices, correct: item.correct, chosen, ok };
    });
    const quizPoints = correctCount === 10 ? 1000 : correctCount * 10;
    const success = correctCount >= 5;
    const card = CARD_BY_KEY.get(sess.cardKey);
    const play = {
      id: crypto.randomUUID(),
      playerId: player.id,
      cardKey: card.key,
      result: success ? 'quiz-reussi' : 'quiz-tentative',
      linkedCardKey: null,
      detail: (sess.viaHasard ? 'Thème tiré par la carte Hasard : ' : '') +
        card.name + ' : ' + correctCount + '/10 bonnes réponses' +
        (correctCount === 10 ? ' — sans faute, 1000 points !' : ''),
      points: quizPoints,
      createdAt: new Date().toISOString(),
    };
    try { await persistNewPlay(play); }
    catch (err) { await persistQuizUnused(sess); throw err; }
    return sendJson(res, 201, {
      correctCount,
      quizPoints,
      success,
      viaHasard: sess.viaHasard,
      corrections,
      play: publicPlay(play),
      player: selfPlayer(player),
    });
  }

  if (route === '/api/register' && method === 'POST') {
    const body = await readJsonBody(req);
    const firstName = cleanName(body.firstName);
    const lastName = cleanName(body.lastName);
    const pseudo = cleanPseudo(body.pseudo);
    const email = cleanEmail(body.email);
    const code = typeof body.code === 'string' ? body.code : '';
    if (!firstName || !lastName) return sendJson(res, 400, { error: 'Indique ton prénom et ton nom.' });
    const pErr = pseudoError(pseudo);
    if (pErr) return sendJson(res, 400, { error: pErr });
    const eErr = emailError(email);
    if (eErr) return sendJson(res, 400, { error: eErr });
    if (code.length < 4 || code.length > 64) {
      return sendJson(res, 400, { error: 'Choisis un code personnel de 4 caractères minimum (garde-le en tête, il servira à te reconnecter).' });
    }
    const key = nameKey(firstName, lastName);
    if (db.players.some((p) => nameKey(p.firstName, p.lastName) === key)) {
      return sendJson(res, 409, { error: 'Un joueur avec ce prénom et ce nom existe déjà. Connecte-toi avec ton pseudo et ton code personnel.' });
    }
    if (db.players.some((p) => p.pseudo && pseudoKey(p.pseudo) === pseudoKey(pseudo))) {
      return sendJson(res, 409, { error: 'Ce pseudo est déjà pris. Choisis-en un autre.' });
    }
    const player = {
      id: crypto.randomUUID(),
      firstName, lastName, pseudo, email,
      codeHash: hashCode(code),
      createdAt: new Date().toISOString(),
    };
    await cleanupExpired();
    const { token, session } = makeSession('player', player.id);
    try {
      await persistNewPlayer(player, session);
    } catch (err) {
      // Course entre deux inscriptions : l'index unique Supabase tranche.
      if (err.sbStatus === 409 && /pseudo_key/.test(err.sbBody || '')) {
        return sendJson(res, 409, { error: 'Ce pseudo est déjà pris. Choisis-en un autre.' });
      }
      if (err.sbStatus === 409 && /name_key/.test(err.sbBody || '')) {
        return sendJson(res, 409, { error: 'Un joueur avec ce prénom et ce nom existe déjà. Connecte-toi avec ton pseudo et ton code personnel.' });
      }
      throw err;
    }
    return sendJson(res, 201, { player: selfPlayer(player) },
      { 'Set-Cookie': sessionCookie(req, 'bato_interieur_player', token) });
  }

  if (route === '/api/login' && method === 'POST') {
    const body = await readJsonBody(req);
    const pseudo = cleanPseudo(body.pseudo);
    const firstName = cleanName(body.firstName);
    const lastName = cleanName(body.lastName);
    const code = typeof body.code === 'string' ? body.code : '';
    // Connexion normale : pseudo + code. Secours (anciens comptes pas encore
    // complétés, pseudo oublié) : prénom + nom + code.
    const identifier = pseudo ? 'pseudo:' + pseudoKey(pseudo)
      : 'nom:' + nameKey(firstName, lastName);
    const limitKey = 'player:' + clientIp(req) + ':' + identifier;
    if (rateLimited(limitKey)) {
      return sendJson(res, 429, { error: 'Trop de tentatives. Réessaie dans quelques minutes.' });
    }
    const player = pseudo
      ? db.players.find((p) => p.pseudo && pseudoKey(p.pseudo) === pseudoKey(pseudo))
      : db.players.find((p) => nameKey(p.firstName, p.lastName) === nameKey(firstName, lastName));
    if (!player || !verifyCode(code, player.codeHash)) {
      recordFailedLogin(limitKey);
      return sendJson(res, 401, {
        error: pseudo ? 'Pseudo ou code personnel incorrect.'
          : 'Prénom, nom ou code personnel incorrect.',
      });
    }
    await cleanupExpired();
    const { token, session } = makeSession('player', player.id);
    await persistNewSession(session);
    return sendJson(res, 200, { player: selfPlayer(player) },
      { 'Set-Cookie': sessionCookie(req, 'bato_interieur_player', token) });
  }

  if (route === '/api/logout' && method === 'POST') {
    await destroySession(req, 'player');
    return sendJson(res, 200, { ok: true }, { 'Set-Cookie': clearCookie('bato_interieur_player') });
  }

  if (route === '/api/me' && method === 'GET') {
    const player = currentPlayer(req);
    if (!player) return sendJson(res, 401, { error: 'Non connecté.' });
    const plays = db.plays.filter((p) => p.playerId === player.id).map(publicPlay);
    return sendJson(res, 200, { player: selfPlayer(player), plays });
  }

  // Complétion des anciens comptes (pseudo + e-mail) et correction de
  // l'adresse e-mail. Le pseudo, une fois choisi, n'est pas modifiable
  // par le joueur (classement stable).
  if (route === '/api/profile' && method === 'POST') {
    const player = currentPlayer(req);
    if (!player) return sendJson(res, 401, { error: 'Non connecté.' });
    const body = await readJsonBody(req);
    const fields = {};
    if (!player.pseudo) {
      const pseudo = cleanPseudo(body.pseudo);
      const pErr = pseudoError(pseudo);
      if (pErr) return sendJson(res, 400, { error: pErr });
      if (db.players.some((p) => p.id !== player.id && p.pseudo &&
          pseudoKey(p.pseudo) === pseudoKey(pseudo))) {
        return sendJson(res, 409, { error: 'Ce pseudo est déjà pris. Choisis-en un autre.' });
      }
      fields.pseudo = pseudo;
    } else if (body.pseudo !== undefined && cleanPseudo(body.pseudo) !== player.pseudo) {
      return sendJson(res, 400, { error: 'Ton pseudo ne peut pas être modifié. Demande à l\'administrateur en cas d\'erreur.' });
    }
    if (body.email !== undefined || !player.email) {
      const email = cleanEmail(body.email);
      const eErr = emailError(email);
      if (eErr) return sendJson(res, 400, { error: eErr });
      fields.email = email;
    }
    try {
      await persistPlayerUpdate(player, fields);
    } catch (err) {
      if (err.sbStatus === 409 && /pseudo_key/.test(err.sbBody || '')) {
        return sendJson(res, 409, { error: 'Ce pseudo est déjà pris. Choisis-en un autre.' });
      }
      throw err;
    }
    return sendJson(res, 200, { player: selfPlayer(player) });
  }

  if (route === '/api/ranking' && method === 'GET') {
    if (!currentPlayer(req)) return sendJson(res, 401, { error: 'Connecte-toi pour voir le classement.' });
    const players = db.players.map(rankingPlayer)
      .sort((a, b) => b.points - a.points || b.distinctCards - a.distinctCards ||
        b.reussites - a.reussites ||
        a.displayName.localeCompare(b.displayName, 'fr-FR'));
    return sendJson(res, 200, { players, totalCollectibleCards: COLLECTIBLE_CARDS.length });
  }

  if (route === '/api/plays' && method === 'POST') {
    const player = currentPlayer(req);
    if (!player) return sendJson(res, 401, { error: 'Connecte-toi pour jouer.' });
    if (needsProfileCompletion(player)) {
      return sendJson(res, 403, { error: 'Complète ton compte (pseudo et adresse e-mail) avant de rejouer.', needsProfileCompletion: true });
    }
    const body = await readJsonBody(req);
    const card = CARD_BY_KEY.get(body.cardKey);
    if (!card) return sendJson(res, 400, { error: 'Carte inconnue.' });
    let points;
    let detail = null;
    let linkedCardKey = null;
    const result = body.result;
    if (card.mode === 'quiz') {
      return sendJson(res, 400, { error: 'Lance le quiz depuis la carte pour répondre aux questions.' });
    } else if (card.mode === 'records') {
      if (result === 'tentee') {
        points = 0;
        detail = "Record d'échanges tenté, pas terminé : 0 point";
      } else if (result === 'records-echanges') {
        if (!Number.isInteger(body.record) || body.record < 1 || body.record > 10000) {
          return sendJson(res, 400, { error: "Indique ton record d'échanges réussi : un nombre entier d'au moins 1 échange." });
        }
        points = body.record * 10;
        detail = "Record d'échanges réussi : " + body.record + ' échange' + (body.record > 1 ? 's' : '') +
          ' × 10 = ' + points + ' points';
      } else {
        return sendJson(res, 400, { error: "Résultat invalide pour la carte Records d'échanges." });
      }
    } else if (card.mode === 'aidant') {
      if (result !== 'aidant-aide') {
        return sendJson(res, 400, { error: "Résultat invalide pour la carte L'aidant et l'aidé." });
      }
      const linked = CARD_BY_KEY.get(body.linkedCardKey);
      if (!linked || linked.key === card.key || !['normal', 'quiz'].includes(linked.mode)) {
        return sendJson(res, 400, { error: 'Indique la carte réalisée ensemble.' });
      }
      if (body.role !== 'aidant' && body.role !== 'aide') {
        return sendJson(res, 400, { error: 'Indique ton rôle : aidant ou aidé.' });
      }
      linkedCardKey = linked.key;
      points = 1000;
      detail = (body.role === 'aidant' ? "En tant qu'aidant" : "En tant qu'aidé") +
        ', carte réalisée ensemble : ' + linked.name +
        " (déjà validée par l'aidant, pas encore par l'aidé) : 1000 points";
    } else if (card.mode === 'hasard') {
      if (result !== 'hasard-reussi' && result !== 'hasard-rate') {
        return sendJson(res, 400, { error: 'Résultat invalide pour la carte Hasard.' });
      }
      const linked = CARD_BY_KEY.get(body.linkedCardKey);
      if (!linked || linked.mode !== 'normal' || linked.serie !== 'basique') {
        return sendJson(res, 400, { error: 'Tire d\'abord une carte au hasard parmi les 20 cartes basiques.' });
      }
      linkedCardKey = linked.key;
      let base = 100;
      let baseLabel = 'présentée : 100 points';
      if (linked.type === 'victoire') {
        const bases = { victoire: 100, egalite: 50, defaite: 10 };
        if (!(body.linkedResult in bases)) {
          return sendJson(res, 400, { error: 'Indique ton résultat sur la carte désignée : victoire, égalité ou défaite.' });
        }
        base = bases[body.linkedResult];
        baseLabel = body.linkedResult + ' : ' + base + ' points';
      }
      points = result === 'hasard-reussi' ? base * 100 : base / 100;
      const label = linked.category + ' basique' +
        (linked.number != null ? ' n°' + linked.number + ' ' : ' ') + linked.name;
      detail = result === 'hasard-reussi'
        ? 'Carte désignée par le hasard : ' + label + ' (' + baseLabel + ' × 100)'
        : 'Carte désignée par le hasard : ' + label + ' (' + baseLabel + ' ÷ 100)';
    } else if (card.mode === 'banco') {
      if (result !== 'banco-reussi' && result !== 'banco-rate') {
        return sendJson(res, 400, { error: 'Résultat invalide pour une carte Banco.' });
      }
      const linked = CARD_BY_KEY.get(body.linkedCardKey);
      const wantedSerie = { 'banco-basique': 'basique', 'banco-speciale': 'speciale', 'banco-exterieur': 'exterieur' }[card.serie];
      if (!linked || linked.mode !== 'normal' || linked.categoryKey !== card.categoryKey || linked.serie !== wantedSerie) {
        return sendJson(res, 400, { error: 'Choisis une carte de la même catégorie et de la même série que ton Banco.' });
      }
      linkedCardKey = linked.key;
      let base = 100;
      let baseLabel = 'présentée : 100 points';
      if (linked.type === 'victoire') {
        const bases = { victoire: 100, egalite: 50, defaite: 10 };
        if (!(body.linkedResult in bases)) {
          return sendJson(res, 400, { error: 'Indique ton résultat sur la carte choisie : victoire, égalité ou défaite.' });
        }
        base = bases[body.linkedResult];
        baseLabel = body.linkedResult + ' : ' + base + ' points';
      }
      points = result === 'banco-reussi' ? base * 10 : -100;
      const label = (linked.category + ' ' + ({ basique: 'basique', speciale: 'spéciale', exterieur: '' }[linked.serie] || linked.serie)).trim() +
        (linked.number != null ? ' n°' + linked.number + ' ' : ' ') + linked.name;
      detail = result === 'banco-reussi'
        ? 'Carte choisie : ' + label + ' (' + baseLabel + ' × 10)'
        : 'Carte choisie : ' + label + ' (Banco raté : −100 points)';
    } else if (card.type === 'victoire') {
      const pointsByResult = { victoire: 100, egalite: 50, defaite: 10, tentee: 0 };
      if (!(result in pointsByResult)) return sendJson(res, 400, { error: 'Résultat invalide.' });
      points = pointsByResult[result];
    } else {
      const pointsByResult = { presentee: 100, tentee: 0 };
      if (!(result in pointsByResult)) return sendJson(res, 400, { error: 'Résultat invalide.' });
      points = pointsByResult[result];
    }
    const play = {
      id: crypto.randomUUID(),
      playerId: player.id,
      cardKey: card.key,
      result,
      linkedCardKey,
      detail,
      record: card.mode === 'records' && result === 'records-echanges' ? body.record : null,
      points,
      createdAt: new Date().toISOString(),
    };
    await persistNewPlay(play);
    return sendJson(res, 201, { play: publicPlay(play), player: selfPlayer(player) });
  }

  /* ----- Administration (protégée par ADMIN_PASSWORD) ----- */
  if (route === '/api/admin/login' && method === 'POST') {
    if (!ADMIN_PASSWORD) {
      return sendJson(res, 503, { error: "L'accès administrateur n'est pas configuré (variable ADMIN_PASSWORD absente)." });
    }
    const body = await readJsonBody(req);
    const limitKey = 'admin:' + clientIp(req);
    if (rateLimited(limitKey)) {
      return sendJson(res, 429, { error: 'Trop de tentatives. Réessaie dans quelques minutes.' });
    }
    if (!adminPasswordOk(typeof body.password === 'string' ? body.password : '')) {
      recordFailedLogin(limitKey);
      return sendJson(res, 401, { error: 'Mot de passe administrateur incorrect.' });
    }
    await cleanupExpired();
    const { token, session } = makeSession('admin', null);
    await persistNewSession(session);
    return sendJson(res, 200, { ok: true },
      { 'Set-Cookie': sessionCookie(req, 'bato_interieur_admin', token) });
  }

  if (route.startsWith('/api/admin/')) {
    if (!sessionFromRequest(req, 'admin')) {
      return sendJson(res, 401, { error: 'Accès administrateur requis.' });
    }
    if (route === '/api/admin/logout' && method === 'POST') {
      await destroySession(req, 'admin');
      return sendJson(res, 200, { ok: true }, { 'Set-Cookie': clearCookie('bato_interieur_admin') });
    }
    if (route === '/api/admin/state' && method === 'GET') {
      const players = db.players.map(adminPlayer)
        .sort((a, b) => b.points - a.points || b.distinctCards - a.distinctCards || b.reussites - a.reussites);
      const plays = db.plays.map(publicPlay).slice().reverse();
      return sendJson(res, 200, { players, plays });
    }
    const newCodeMatch = route.match(/^\/api\/admin\/players\/([\w-]+)\/new-code$/);
    if (newCodeMatch && method === 'POST') {
      const player = db.players.find((p) => p.id === newCodeMatch[1]);
      if (!player) return sendJson(res, 404, { error: 'Joueur introuvable.' });
      // Code temporaire lisible, affiché une seule fois à l'administrateur,
      // stocké uniquement haché. L'ancien code cesse de fonctionner et les
      // sessions du joueur sont déconnectées. Aucun e-mail automatique :
      // l'administrateur envoie lui-même le code à l'adresse du joueur.
      const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
      let suffix = '';
      for (let i = 0; i < 6; i++) suffix += alphabet[crypto.randomInt(alphabet.length)];
      const temporaryCode = 'BATO-' + suffix;
      await persistPlayerUpdate(player, { codeHash: hashCode(temporaryCode) });
      await persistDeletePlayerSessions(player.id);
      return sendJson(res, 200, { temporaryCode, player: adminPlayer(player) });
    }
    const playMatch = route.match(/^\/api\/admin\/plays\/([\w-]+)$/);
    if (playMatch && method === 'DELETE') {
      if (!db.plays.some((p) => p.id === playMatch[1])) return sendJson(res, 404, { error: 'Validation introuvable.' });
      await persistDeletePlay(playMatch[1]);
      return sendJson(res, 200, { ok: true });
    }
    const playerMatch = route.match(/^\/api\/admin\/players\/([\w-]+)$/);
    if (playerMatch && method === 'DELETE') {
      if (!db.players.some((p) => p.id === playerMatch[1])) return sendJson(res, 404, { error: 'Joueur introuvable.' });
      await persistDeletePlayer(playerMatch[1]);
      return sendJson(res, 200, { ok: true });
    }
  }

  return sendJson(res, 404, { error: 'Route inconnue.' });
}

/* ---------------- Fichiers statiques ---------------- */
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
};
const PRIVATE_FILES = new Set(['data.json', 'quiz-questions.json', 'server.js', 'cards.json', 'package.json', 'supabase-schema-interieur.sql', 'GUIDE-SUPABASE-INTERIEUR.md', 'batostyles-interieur-migration-pseudo-email.sql', '.env', '.env.example', 'README.md']);
function serveStatic(req, res, url) {
  let pathname = decodeURIComponent(url.pathname);
  if (PRIVATE_FILES.has(path.basename(pathname))) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Page introuvable');
  }
  if (pathname === '/') pathname = '/index.html';
  const candidates = [
    path.normalize(path.join(PUBLIC_DIR, pathname)),
    path.normalize(path.join(__dirname, pathname)),
    path.normalize(path.join(__dirname, path.basename(pathname))),
  ].filter((candidate, index, list) => list.indexOf(candidate) === index);
  if (candidates.some((candidate) => !candidate.startsWith(__dirname))) { res.writeHead(403); return res.end('Interdit'); }
  const tryRead = (index) => {
    if (index >= candidates.length) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Page introuvable');
    }
    const filePath = candidates[index];
    fs.readFile(filePath, (err, data) => {
    if (err) return tryRead(index + 1);
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': (ext === '.jpg' || ext === '.png') ? 'public, max-age=604800' : 'no-cache',
    });
    res.end(data);
    });
  };
  tryRead(0);
}

const server = http.createServer((req, res) => {
  securityHeaders(res);
  let url;
  try { url = new URL(req.url, 'http://localhost'); }
  catch { res.writeHead(400); return res.end('Requête invalide'); }
  if (url.pathname.startsWith('/api/')) {
    handleApi(req, res, url).catch((err) => {
      console.error(err);
      if (!res.headersSent) sendJson(res, err.statusCode || 400, { error: err.message || 'Erreur.' });
    });
  } else if (req.method === 'GET') {
    serveStatic(req, res, url);
  } else {
    res.writeHead(405); res.end('Méthode non autorisée');
  }
});

async function start() {
  if (USE_SUPABASE) {
    await loadSupabaseDb();
    console.log('Données : Supabase (' + db.players.length + ' joueur(s), ' + db.plays.length + ' validation(s))');
  } else {
    loadLocalDb();
    console.log('Données : fichier local ' + DATA_FILE + ' (repli tests, éphémère chez l\'hébergeur)');
  }
  server.listen(PORT, () => {
    console.log(`Les Batostyles et les jeux d\'intérieur et d\'extérieur en écoute sur le port ${PORT}`);
    if (!ADMIN_PASSWORD) {
      console.warn('ATTENTION : ADMIN_PASSWORD non défini, la partie administrateur est désactivée.');
    }
  });
}
start().catch((err) => {
  console.error('Démarrage impossible :', err.message);
  console.error('Vérifie SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY et que le script supabase-schema-interieur.sql a bien été exécuté dans Supabase.');
  process.exit(1);
});
