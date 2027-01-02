'use strict';
/*
 * Les Batostyles et les jeux d\'intérieur et d\'extérieur — version publique autonome.
 * Serveur Node.js sans aucune dépendance externe.
 * Variables d'environnement :
 *   PORT           port d'écoute (fourni par l'hébergeur, défaut 3000)
 *   ADMIN_PASSWORD mot de passe de la partie administrateur (obligatoire en production)
 *   DATA_FILE      chemin du fichier JSON de données (défaut ./data.json)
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

/* ---------------- Persistance (fichier JSON, écritures atomiques) ---------------- */
let db = { players: [], plays: [], sessions: [], quizSessions: [], quizSeen: {} };
function loadDb() {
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
function saveDb() {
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
loadDb();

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
function newSession(kind, playerId) {
  const token = crypto.randomBytes(32).toString('hex');
  db.sessions = db.sessions.filter((s) => s.expiresAt > Date.now());
  db.sessions.push({
    tokenHash: sha256(token).toString('hex'),
    kind, // 'player' | 'admin'
    playerId: playerId || null,
    expiresAt: Date.now() + SESSION_TTL_MS,
  });
  return token;
}
function sessionFromRequest(req, kind) {
  const cookies = parseCookies(req.headers.cookie || '');
  const token = cookies[kind === 'admin' ? 'bato_interieur_admin' : 'bato_interieur_player'];
  if (!token) return null;
  const hash = sha256(token).toString('hex');
  const session = db.sessions.find((s) => s.kind === kind && s.tokenHash === hash && s.expiresAt > Date.now());
  return session || null;
}
function destroySession(req, kind) {
  const cookies = parseCookies(req.headers.cookie || '');
  const token = cookies[kind === 'admin' ? 'bato_interieur_admin' : 'bato_interieur_player'];
  if (!token) return;
  const hash = sha256(token).toString('hex');
  db.sessions = db.sessions.filter((s) => !(s.kind === kind && s.tokenHash === hash));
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
function publicPlayer(player) {
  const plays = db.plays.filter((p) => p.playerId === player.id);
  const collected = collectedCardKeys(plays);
  return {
    id: player.id,
    firstName: player.firstName,
    lastName: player.lastName,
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
    return sendJson(res, 200, { ok: true, cards: CARDS.length, players: db.players.length });
  }

  if (route === '/api/cards' && method === 'GET') {
    return sendJson(res, 200, { cards: CARDS });
  }

  /* ----- Quiz : tirage sans répétition et correction côté serveur ----- */
  if (route === '/api/quiz/start' && method === 'POST') {
    const player = currentPlayer(req);
    if (!player) return sendJson(res, 401, { error: 'Connecte-toi pour jouer.' });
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
    if (!db.quizSeen[player.id]) db.quizSeen[player.id] = {};
    let seen = Array.isArray(db.quizSeen[player.id][card.theme]) ? db.quizSeen[player.id][card.theme] : [];
    let unseenIdx = bank.map((_, i) => i).filter((i) => !seen.includes(i));
    if (unseenIdx.length < 10) { seen = []; unseenIdx = bank.map((_, i) => i); }
    const pickedIdx = shuffle(unseenIdx).slice(0, 10);
    db.quizSeen[player.id][card.theme] = seen.concat(pickedIdx);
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
    db.quizSessions = db.quizSessions.filter((q) => !q.used && q.expiresAt > now);
    const session = {
      id: crypto.randomUUID(),
      playerId: player.id,
      cardKey: card.key,
      viaHasard,
      questions: picked,
      used: false,
      expiresAt: now + 2 * 60 * 60 * 1000,
    };
    db.quizSessions.push(session);
    await saveDb();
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
    const body = await readJsonBody(req);
    const sess = db.quizSessions.find((q) => q.id === body.sessionId);
    if (!sess || sess.playerId !== player.id || sess.used || sess.expiresAt < Date.now()) {
      return sendJson(res, 400, { error: 'Cette partie de quiz est terminée ou introuvable. Relance un quiz !' });
    }
    const answers = Array.isArray(body.answers) ? body.answers : [];
    if (answers.length !== sess.questions.length) {
      return sendJson(res, 400, { error: 'Réponds à toutes les questions avant de valider.' });
    }
    sess.used = true; // anti double validation, avant même la correction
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
    db.plays.push(play);
    await saveDb();
    return sendJson(res, 201, {
      correctCount,
      quizPoints,
      success,
      viaHasard: sess.viaHasard,
      corrections,
      play: publicPlay(play),
      player: publicPlayer(player),
    });
  }

  if (route === '/api/register' && method === 'POST') {
    const body = await readJsonBody(req);
    const firstName = cleanName(body.firstName);
    const lastName = cleanName(body.lastName);
    const code = typeof body.code === 'string' ? body.code : '';
    if (!firstName || !lastName) return sendJson(res, 400, { error: 'Indique ton prénom et ton nom.' });
    if (code.length < 4 || code.length > 64) {
      return sendJson(res, 400, { error: 'Choisis un code personnel de 4 caractères minimum (garde-le en tête, il servira à te reconnecter).' });
    }
    const key = nameKey(firstName, lastName);
    if (db.players.some((p) => nameKey(p.firstName, p.lastName) === key)) {
      return sendJson(res, 409, { error: 'Un joueur avec ce prénom et ce nom existe déjà. Connecte-toi avec ton code personnel.' });
    }
    const player = {
      id: crypto.randomUUID(),
      firstName, lastName,
      codeHash: hashCode(code),
      createdAt: new Date().toISOString(),
    };
    db.players.push(player);
    const token = newSession('player', player.id);
    await saveDb();
    return sendJson(res, 201, { player: publicPlayer(player) },
      { 'Set-Cookie': sessionCookie(req, 'bato_interieur_player', token) });
  }

  if (route === '/api/login' && method === 'POST') {
    const body = await readJsonBody(req);
    const firstName = cleanName(body.firstName);
    const lastName = cleanName(body.lastName);
    const code = typeof body.code === 'string' ? body.code : '';
    const limitKey = 'player:' + clientIp(req) + ':' + nameKey(firstName, lastName);
    if (rateLimited(limitKey)) {
      return sendJson(res, 429, { error: 'Trop de tentatives. Réessaie dans quelques minutes.' });
    }
    const key = nameKey(firstName, lastName);
    const player = db.players.find((p) => nameKey(p.firstName, p.lastName) === key);
    if (!player || !verifyCode(code, player.codeHash)) {
      recordFailedLogin(limitKey);
      return sendJson(res, 401, { error: 'Prénom, nom ou code personnel incorrect.' });
    }
    const token = newSession('player', player.id);
    await saveDb();
    return sendJson(res, 200, { player: publicPlayer(player) },
      { 'Set-Cookie': sessionCookie(req, 'bato_interieur_player', token) });
  }

  if (route === '/api/logout' && method === 'POST') {
    destroySession(req, 'player');
    await saveDb();
    return sendJson(res, 200, { ok: true }, { 'Set-Cookie': clearCookie('bato_interieur_player') });
  }

  if (route === '/api/me' && method === 'GET') {
    const player = currentPlayer(req);
    if (!player) return sendJson(res, 401, { error: 'Non connecté.' });
    const plays = db.plays.filter((p) => p.playerId === player.id).map(publicPlay);
    return sendJson(res, 200, { player: publicPlayer(player), plays });
  }

  if (route === '/api/ranking' && method === 'GET') {
    if (!currentPlayer(req)) return sendJson(res, 401, { error: 'Connecte-toi pour voir le classement.' });
    const players = db.players.map(publicPlayer)
      .sort((a, b) => b.points - a.points || b.distinctCards - a.distinctCards ||
        b.reussites - a.reussites ||
        (a.firstName + ' ' + a.lastName).localeCompare(b.firstName + ' ' + b.lastName, 'fr-FR'));
    return sendJson(res, 200, { players, totalCollectibleCards: COLLECTIBLE_CARDS.length });
  }

  if (route === '/api/plays' && method === 'POST') {
    const player = currentPlayer(req);
    if (!player) return sendJson(res, 401, { error: 'Connecte-toi pour jouer.' });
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
    db.plays.push(play);
    await saveDb();
    return sendJson(res, 201, { play: publicPlay(play), player: publicPlayer(player) });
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
    const token = newSession('admin', null);
    await saveDb();
    return sendJson(res, 200, { ok: true },
      { 'Set-Cookie': sessionCookie(req, 'bato_interieur_admin', token) });
  }

  if (route.startsWith('/api/admin/')) {
    if (!sessionFromRequest(req, 'admin')) {
      return sendJson(res, 401, { error: 'Accès administrateur requis.' });
    }
    if (route === '/api/admin/logout' && method === 'POST') {
      destroySession(req, 'admin');
      await saveDb();
      return sendJson(res, 200, { ok: true }, { 'Set-Cookie': clearCookie('bato_interieur_admin') });
    }
    if (route === '/api/admin/state' && method === 'GET') {
      const players = db.players.map(publicPlayer)
        .sort((a, b) => b.points - a.points || b.distinctCards - a.distinctCards || b.reussites - a.reussites);
      const plays = db.plays.map(publicPlay).slice().reverse();
      return sendJson(res, 200, { players, plays });
    }
    const playMatch = route.match(/^\/api\/admin\/plays\/([\w-]+)$/);
    if (playMatch && method === 'DELETE') {
      const before = db.plays.length;
      db.plays = db.plays.filter((p) => p.id !== playMatch[1]);
      if (db.plays.length === before) return sendJson(res, 404, { error: 'Validation introuvable.' });
      await saveDb();
      return sendJson(res, 200, { ok: true });
    }
    const playerMatch = route.match(/^\/api\/admin\/players\/([\w-]+)$/);
    if (playerMatch && method === 'DELETE') {
      const before = db.players.length;
      db.players = db.players.filter((p) => p.id !== playerMatch[1]);
      if (db.players.length === before) return sendJson(res, 404, { error: 'Joueur introuvable.' });
      db.plays = db.plays.filter((p) => p.playerId !== playerMatch[1]);
      db.sessions = db.sessions.filter((s) => s.playerId !== playerMatch[1]);
      db.quizSessions = db.quizSessions.filter((q) => q.playerId !== playerMatch[1]);
      delete db.quizSeen[playerMatch[1]];
      await saveDb();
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
};
const PRIVATE_FILES = new Set(['data.json', 'quiz-questions.json', 'server.js', 'cards.json', 'package.json', '.env', '.env.example', 'README.md']);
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
      'Cache-Control': ext === '.jpg' ? 'public, max-age=604800' : 'no-cache',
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
      if (!res.headersSent) sendJson(res, 400, { error: err.message || 'Erreur.' });
    });
  } else if (req.method === 'GET') {
    serveStatic(req, res, url);
  } else {
    res.writeHead(405); res.end('Méthode non autorisée');
  }
});

server.listen(PORT, () => {
  console.log(`Les Batostyles et les jeux d\'intérieur et d\'extérieur en écoute sur le port ${PORT}`);
  console.log(`Données : ${DATA_FILE}`);
  if (!ADMIN_PASSWORD) {
    console.warn('ATTENTION : ADMIN_PASSWORD non défini, la partie administrateur est désactivée.');
  }
});
