'use strict';
const $ = (id) => document.getElementById(id);
let cards = [];
let me = null; // { player, plays }
let authMode = 'login';
let legacyLogin = false;
let adminState = null;
let adminSelectedPlayer = null;
let ranking = null;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}
async function api(path, options) {
  const res = await fetch(path, Object.assign({
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
  }, options || {}));
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || ('Erreur ' + res.status));
  return data;
}
let toastTimer = null;
function toast(message) {
  const t = $('toast');
  t.textContent = message;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
}
function formatDate(iso) {
  return new Date(iso).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });
}
const RESULT_LABELS = {
  victoire: '🏆 Victoire',
  egalite: '🤝 Égalité',
  defaite: '💪 Défaite',
  presentee: '✅ Présentée',
  tentee: '💪 Tentée',
  'banco-reussi': '🎲 Banco réussi',
  'banco-rate': '🎲 Banco raté',
  'hasard-reussi': '❓ Hasard réussi',
  'hasard-rate': '❓ Hasard raté',
  'quiz-reussi': '🧠 Quiz réussi',
  'quiz-tentative': '🧠 Quiz tenté',
  'aidant-aide': "🤝 L'aidant et l'aidé",
  'records-echanges': "🏐 Records d'échanges",
};
const SUCCESS_RESULTS = new Set(['victoire', 'egalite', 'presentee', 'banco-reussi', 'hasard-reussi', 'quiz-reussi', 'aidant-aide', 'records-echanges']);
function pointsText(points) {
  const sign = points > 0 ? '+' : '';
  return sign + points + ' point' + (Math.abs(points) > 1 ? 's' : '');
}

/* ---------- Authentification joueur ---------- */
function setAuthMode(mode) {
  authMode = mode;
  if (mode === 'register') legacyLogin = false;
  $('tab-login').classList.toggle('active', mode === 'login');
  $('tab-register').classList.toggle('active', mode === 'register');
  $('auth-submit').textContent = mode === 'login' ? 'Se connecter' : "S'inscrire et jouer";
  const register = mode === 'register';
  const legacy = mode === 'login' && legacyLogin;
  // Inscription : prénom, nom, pseudo, e-mail, code.
  // Connexion : pseudo + code, ou prénom + nom + code en secours.
  $('first-name-field').hidden = !(register || legacy);
  $('last-name-field').hidden = !(register || legacy);
  $('pseudo-field').hidden = legacy;
  $('pseudo-hint').hidden = !register;
  $('email-field').hidden = !register;
  $('email-hint').hidden = !register;
  $('auth-hint').hidden = !register;
  $('legacy-login-row').hidden = register;
  $('legacy-login-link').textContent = legacy
    ? 'Se connecter avec mon pseudo'
    : 'Compte créé avant les pseudos ou pseudo oublié ?';
  $('first-name').required = register || legacy;
  $('last-name').required = register || legacy;
  $('pseudo').required = !legacy;
  $('email').required = register;
  $('auth-error').textContent = '';
}
$('tab-login').addEventListener('click', () => setAuthMode('login'));
$('tab-register').addEventListener('click', () => setAuthMode('register'));
$('legacy-login-link').addEventListener('click', (event) => {
  event.preventDefault();
  legacyLogin = !legacyLogin;
  setAuthMode('login');
});
$('auth-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  $('auth-error').textContent = '';
  const payload = { code: $('code').value };
  if (authMode === 'register') {
    payload.firstName = $('first-name').value;
    payload.lastName = $('last-name').value;
    payload.pseudo = $('pseudo').value;
    payload.email = $('email').value;
  } else if (legacyLogin) {
    payload.firstName = $('first-name').value;
    payload.lastName = $('last-name').value;
  } else {
    payload.pseudo = $('pseudo').value;
  }
  try {
    await api(authMode === 'login' ? '/api/login' : '/api/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    await loadMe();
    toast(authMode === 'login' ? 'Bon retour !' : 'Bienvenue dans Les Batostyles et les jeux d\'intérieur et d\'extérieur !');
  } catch (err) {
    $('auth-error').textContent = err.message;
  }
});
$('complete-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  $('complete-error').textContent = '';
  try {
    await api('/api/profile', {
      method: 'POST',
      body: JSON.stringify({
        pseudo: $('complete-pseudo').value,
        email: $('complete-email').value,
      }),
    });
    await loadMe();
    toast('Compte complété, à toi de jouer !');
  } catch (err) {
    $('complete-error').textContent = err.message;
  }
});
$('account-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  $('account-error').textContent = '';
  try {
    const data = await api('/api/profile', {
      method: 'POST',
      body: JSON.stringify({ email: $('account-email').value }),
    });
    me.player = data.player;
    render();
    toast('Adresse e-mail enregistrée.');
  } catch (err) {
    $('account-error').textContent = err.message;
  }
});
$('logout-btn').addEventListener('click', async () => {
  await api('/api/logout', { method: 'POST', body: '{}' }).catch(() => {});
  me = null;
  ranking = null;
  render();
});

/* ---------- Jeu ---------- */
async function loadCards() {
  const data = await api('/api/cards');
  cards = data.cards;
}
async function loadMe() {
  try { me = await api('/api/me'); }
  catch { me = null; }
  render();
}
function render() {
  const logged = Boolean(me);
  const needsCompletion = logged && me.player.needsProfileCompletion;
  $('auth-section').hidden = logged || !$('admin-section').hidden || !$('rules-section').hidden;
  $('complete-section').hidden = !needsCompletion;
  $('game-section').hidden = !logged || needsCompletion;
  $('player-bar').hidden = !logged;
  if (logged) {
    $('player-name').textContent = me.player.displayName;
    $('player-points').textContent = me.player.points + ' points';
    $('player-collection').textContent = '🃏 ' + me.player.distinctCards + ' / ' + me.player.totalCollectibleCards + ' cartes différentes';
    $('count-reussites').textContent = me.player.reussites;
    $('count-tentatives').textContent = me.player.tentatives;
    $('account-summary').textContent = 'Pseudo : ' + (me.player.pseudo || 'à choisir') +
      ' · ' + me.player.firstName + ' ' + me.player.lastName;
    if (document.activeElement !== $('account-email')) {
      $('account-email').value = me.player.email || '';
    }
    if (!needsCompletion) {
      renderCards();
      renderPlays(true, $('reussites-list'));
      renderPlays(false, $('tentatives-list'));
    }
  }
}
function renderCards() {
  const family = $('family-filter').value;
  const serie = $('serie-filter').value;
  const query = $('search').value.trim().toLocaleLowerCase('fr-FR');
  const grid = $('cards-grid');
  grid.replaceChildren();
  const visible = cards.filter((card) =>
    (!family || card.category === family) &&
    (!serie || (serie === 'banco' ? card.mode === 'banco' : card.serie === serie)) &&
    (!query || card.name.toLocaleLowerCase('fr-FR').includes(query)));
  if (!visible.length) {
    grid.appendChild(el('p', 'empty', 'Aucune carte ne correspond à ta recherche.'));
    return;
  }
  for (const card of visible) {
    const box = el('article', 'card');
    const img = el('img');
    img.src = card.image;
    img.alt = card.name;
    img.loading = 'lazy';
    box.appendChild(img);
    const meta = el('div', 'meta');
    const title = el('div', 'title', (card.number != null ? 'n°' + card.number + ' — ' : '') + card.name);
    title.appendChild(el('span', 'badge',
      card.serie === 'basique' ? 'Basique' : card.serie === 'speciale' ? 'Spéciale ★' :
      card.serie === 'exterieur' ? 'Extérieur' : card.serie === 'quiz' ? 'Quiz' :
      card.serie === 'aidant' ? 'Entraide' :
      card.serie === 'banco-basique' ? 'Banco basique' : card.serie === 'banco-speciale' ? 'Banco spécial' :
      card.serie === 'banco-exterieur' ? 'Banco extérieur' : 'Hasard ×100'));
    meta.appendChild(title);
    meta.appendChild(el('div', 'sub', card.category + ' · ' + card.pointsLabel));
    box.appendChild(meta);
    const actions = el('div', 'actions');
    const addBtn = (label, className, result, extra) => {
      const btn = el('button', className, label);
      btn.type = 'button';
      btn.addEventListener('click', () => recordPlay(card, result, btn, extra ? extra() : null));
      actions.appendChild(btn);
      return btn;
    };
    if (card.mode === 'hasard') {
      const picker = el('div', 'banco-picker');
      const tirage = el('p', 'sub', 'Clique pour tirer une carte au hasard parmi les 20 cartes basiques.');
      picker.appendChild(tirage);
      const resultSelect = el('select');
      resultSelect.setAttribute('aria-label', 'Ton résultat sur la carte désignée');
      resultSelect.hidden = true;
      picker.appendChild(resultSelect);
      box.appendChild(picker);
      let designated = null;
      const drawBtn = el('button', 'btn-reussite', '❓ Tirer une carte au hasard');
      drawBtn.type = 'button';
      actions.appendChild(drawBtn);
      const linked = () => ({ linkedCardKey: designated ? designated.key : null, linkedResult: resultSelect.value || 'presentee' });
      const okBtn = addBtn('', 'btn-reussite', 'hasard-reussi', linked);
      const koBtn = addBtn('', 'btn-tentative', 'hasard-rate', linked);
      okBtn.hidden = true; koBtn.hidden = true;
      const refreshLabels = () => {
        const bases = { victoire: 100, egalite: 50, defaite: 10, presentee: 100 };
        const base = bases[resultSelect.value || 'presentee'];
        okBtn.textContent = '❓ Hasard réussi +' + (base * 100);
        koBtn.textContent = '❓ Hasard raté +' + (base / 100);
      };
      resultSelect.addEventListener('change', refreshLabels);
      drawBtn.addEventListener('click', () => {
        const pool = cards.filter((c) => c.mode === 'normal' && c.serie === 'basique');
        designated = pool[Math.floor(Math.random() * pool.length)];
        tirage.textContent = '🎲 Le hasard a désigné : ' + designated.category + ' basique' +
          (designated.number != null ? ' n°' + designated.number : '') + ' — ' + designated.name +
          '. Réalise-la, puis indique ton résultat et valide !';
        resultSelect.replaceChildren();
        const options = designated.type === 'victoire'
          ? [['victoire', 'Victoire (100)'], ['egalite', 'Égalité (50)'], ['defaite', 'Défaite (10)']]
          : [['presentee', 'Présentée (100)']];
        for (const [value, label] of options) {
          const opt = el('option', null, label);
          opt.value = value;
          resultSelect.appendChild(opt);
        }
        resultSelect.hidden = false;
        refreshLabels();
        okBtn.hidden = false; koBtn.hidden = false;
        drawBtn.textContent = '❓ Tirer une autre carte au hasard';
      });
      const quizBtn = el('button', 'btn-reussite', '🧠 Le Hasard choisit mon thème de Quiz');
      quizBtn.type = 'button';
      quizBtn.addEventListener('click', () => startQuiz(card, box, actions, true));
      actions.appendChild(quizBtn);
    } else if (card.mode === 'banco') {
      const picker = el('div', 'banco-picker');
      const select = el('select');
      select.setAttribute('aria-label', 'Carte choisie pour le Banco');
      const wantedSerie = { 'banco-basique': 'basique', 'banco-speciale': 'speciale', 'banco-exterieur': 'exterieur' }[card.serie];
      for (const linked of cards.filter((c) => c.mode === 'normal' && c.categoryKey === card.categoryKey && c.serie === wantedSerie)) {
        const opt = el('option', null,
          (linked.number != null ? 'n°' + linked.number + ' — ' : '') + linked.name);
        opt.value = linked.key;
        select.appendChild(opt);
      }
      picker.appendChild(el('label', null, 'Ta carte choisie :'));
      picker.appendChild(select);
      let resultSelect = null;
      if (['societe', 'precision', 'bois', 'sport'].includes(card.categoryKey)) {
        resultSelect = el('select');
        resultSelect.setAttribute('aria-label', 'Ton résultat sur la carte choisie');
        for (const [value, label] of [['victoire', 'Victoire (100)'], ['egalite', 'Égalité (50)'], ['defaite', 'Défaite (10)']]) {
          const opt = el('option', null, label);
          opt.value = value;
          resultSelect.appendChild(opt);
        }
        picker.appendChild(el('label', null, 'Ton résultat :'));
        picker.appendChild(resultSelect);
      }
      box.appendChild(picker);
      const linked = () => ({ linkedCardKey: select.value, linkedResult: resultSelect ? resultSelect.value : 'presentee' });
      const okBtn = addBtn('', 'btn-reussite', 'banco-reussi', linked);
      const koBtn = addBtn('🎲 Banco raté −100', 'btn-tentative', 'banco-rate', linked);
      const refreshLabels = () => {
        const bases = { victoire: 100, egalite: 50, defaite: 10, presentee: 100 };
        const base = bases[resultSelect ? resultSelect.value : 'presentee'];
        okBtn.textContent = '🎲 Banco réussi +' + (base * 10);
      };
      if (resultSelect) resultSelect.addEventListener('change', refreshLabels);
      refreshLabels();
    } else if (card.mode === 'quiz') {
      const info = el('p', 'sub', '10 questions tirées au hasard, renouvelées à chaque partie, enfants et adultes mélangés. Collection dès 5 bonnes réponses.');
      box.appendChild(info);
      const startBtn = el('button', 'btn-reussite', '🧠 Lancer le Quiz ' + card.name.replace('Quiz ', ''));
      startBtn.type = 'button';
      startBtn.addEventListener('click', () => startQuiz(card, box, actions, false));
      actions.appendChild(startBtn);
    } else if (card.mode === 'aidant') {
      const picker = el('div', 'banco-picker');
      const select = el('select');
      select.setAttribute('aria-label', 'Carte réalisée ensemble');
      for (const linked of cards.filter((c) => ['normal', 'quiz'].includes(c.mode))) {
        const opt = el('option', null, linked.category + ' — ' + linked.name);
        opt.value = linked.key;
        select.appendChild(opt);
      }
      picker.appendChild(el('label', null, 'La carte réalisée ensemble :'));
      picker.appendChild(select);
      const roleSelect = el('select');
      roleSelect.setAttribute('aria-label', 'Ton rôle');
      for (const [value, label] of [['aidant', "Je suis l'aidant (je l'avais déjà validée)"], ['aide', "Je suis l'aidé (pas encore validée)"]]) {
        const opt = el('option', null, label);
        opt.value = value;
        roleSelect.appendChild(opt);
      }
      picker.appendChild(el('label', null, 'Ton rôle :'));
      picker.appendChild(roleSelect);
      box.appendChild(picker);
      addBtn('🤝 Réalisée ensemble +1000', 'btn-reussite', 'aidant-aide',
        () => ({ linkedCardKey: select.value, role: roleSelect.value }));
    } else if (card.mode === 'records') {
      const picker = el('div', 'banco-picker');
      const recordInput = el('input');
      recordInput.type = 'number';
      recordInput.min = '1';
      recordInput.max = '10000';
      recordInput.step = '1';
      recordInput.inputMode = 'numeric';
      recordInput.placeholder = 'Exemple : 12';
      recordInput.setAttribute('aria-label', "Ton record d'échanges réussi");
      picker.appendChild(el('label', null, "Ton record d'échanges réussi :"));
      picker.appendChild(recordInput);
      picker.appendChild(el('p', 'sub', 'Tes points : ton record multiplié par 10. La carte entre dans ta collection dès la validation.'));
      box.appendChild(picker);
      const recordBtn = addBtn('🏐 Valider mon record × 10', 'btn-reussite', 'records-echanges',
        () => ({ record: Number(recordInput.value) }));
      recordInput.addEventListener('input', () => {
        const record = Number(recordInput.value);
        recordBtn.textContent = Number.isInteger(record) && record >= 1 && record <= 10000
          ? '🏐 Record réussi +' + (record * 10)
          : '🏐 Valider mon record × 10';
      });
      addBtn('Tentée 0', 'btn-tentative', 'tentee');
    } else if (card.type === 'victoire') {
      actions.classList.add('actions-grid');
      addBtn('🏆 Victoire +100', 'btn-reussite', 'victoire');
      addBtn('🤝 Égalité +50', 'btn-reussite', 'egalite');
      addBtn('💪 Défaite +10', 'btn-tentative', 'defaite');
      addBtn('Tentée 0', 'btn-tentative', 'tentee');
    } else {
      addBtn('✅ Présentée +100', 'btn-reussite', 'presentee');
      addBtn('Tentée 0', 'btn-tentative', 'tentee');
    }
    box.appendChild(actions);
    grid.appendChild(box);
  }
}

/* ---------- Quiz ---------- */
async function startQuiz(card, box, actions, viaHasard) {
  actions.querySelectorAll('button').forEach((b) => { b.disabled = true; });
  try {
    const data = await api('/api/quiz/start', {
      method: 'POST',
      body: JSON.stringify(viaHasard ? { hasard: true } : { cardKey: card.key }),
    });
    renderQuiz(data, box, actions);
  } catch (err) {
    toast(err.message);
    actions.querySelectorAll('button').forEach((b) => { b.disabled = false; });
  }
}
function renderQuiz(data, box, actions) {
  box.querySelectorAll('.quiz-zone').forEach((n) => n.remove());
  const zone = el('div', 'quiz-zone');
  zone.appendChild(el('p', 'quiz-title',
    (data.viaHasard ? '❓ Le Hasard a choisi : ' : '🧠 ') + data.card.name +
    ' — 10 questions, 10 points par bonne réponse, 1000 si 10/10 !'));
  const form = el('form', 'quiz-form');
  data.questions.forEach((item, qi) => {
    const fieldset = el('fieldset', 'quiz-question');
    fieldset.appendChild(el('legend', null, (qi + 1) + '. ' + item.q));
    item.choices.forEach((choice, ci) => {
      const label = el('label', 'quiz-choice');
      const input = el('input');
      input.type = 'radio';
      input.name = 'quiz-q' + qi;
      input.value = String(ci);
      input.required = true;
      label.appendChild(input);
      label.appendChild(document.createTextNode(' ' + choice));
      fieldset.appendChild(label);
    });
    form.appendChild(fieldset);
  });
  const submit = el('button', 'primary', 'Valider mes réponses');
  submit.type = 'submit';
  form.appendChild(submit);
  const resultZone = el('div', 'quiz-result');
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const answers = data.questions.map((_, qi) => {
      const checked = form.querySelector('input[name="quiz-q' + qi + '"]:checked');
      return checked ? Number(checked.value) : -1;
    });
    if (answers.includes(-1)) { toast('Réponds à toutes les questions !'); return; }
    submit.disabled = true;
    try {
      const res = await api('/api/quiz/submit', {
        method: 'POST',
        body: JSON.stringify({ sessionId: data.sessionId, answers }),
      });
      me.plays.push(res.play);
      me.player = res.player;
      ranking = null;
      resultZone.replaceChildren();
      resultZone.appendChild(el('p', 'quiz-score',
        (res.success ? '🎉 Quiz réussi ! ' : '💪 Quiz terminé. ') +
        res.correctCount + '/10 bonnes réponses : ' + pointsText(res.play.points) +
        (res.correctCount === 10 ? ' — sans faute !' : '') +
        (res.success ? ' La carte entre dans ta collection.' : ' Il faut 5 bonnes réponses pour collectionner la carte.')));
      res.corrections.forEach((c, i) => {
        const line = el('p', c.ok ? 'quiz-ok' : 'quiz-ko',
          (c.ok ? '✅ ' : '❌ ') + (i + 1) + '. ' + c.q +
          (c.ok ? '' : ' Bonne réponse : ' + c.correct.map((k) => c.choices[k]).join(', ') + '.'));
        resultZone.appendChild(line);
      });
      form.querySelectorAll('input').forEach((n) => { n.disabled = true; });
      toast((res.success ? '🧠 Quiz réussi' : '🧠 Quiz tenté') + ' : ' + pointsText(res.play.points) + ' !');
      // Mettre à jour points/collection sans perdre la correction affichée.
      $('player-points').textContent = me.player.points + ' points';
      $('player-collection').textContent = '🃏 ' + me.player.distinctCards + ' / ' + me.player.totalCollectibleCards + ' cartes différentes';
      $('count-reussites').textContent = me.player.reussites;
      $('count-tentatives').textContent = me.player.tentatives;
      renderPlays(true, $('reussites-list'));
      renderPlays(false, $('tentatives-list'));
    } catch (err) {
      toast(err.message);
      submit.disabled = false;
    }
  });
  zone.appendChild(form);
  zone.appendChild(resultZone);
  box.appendChild(zone);
  zone.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function recordPlay(card, result, button, extra) {
  button.disabled = true;
  try {
    const data = await api('/api/plays', {
      method: 'POST',
      body: JSON.stringify(Object.assign({ cardKey: card.key, result }, extra || {})),
    });
    me.plays.push(data.play);
    me.player = data.player;
    ranking = null;
    render();
    toast((RESULT_LABELS[result] || result) + ' : ' + pointsText(data.play.points) + ' !');
  } catch (err) {
    toast(err.message);
  } finally {
    button.disabled = false;
  }
}
function playBox(play, extra) {
  const box = el('article', 'play');
  if (play.image) {
    const img = el('img');
    img.src = play.image;
    img.alt = play.cardName;
    img.loading = 'lazy';
    box.appendChild(img);
  }
  const meta = el('div', 'meta');
  meta.appendChild(el('div', null,
    (RESULT_LABELS[play.result] || play.result) +
    ' — ' + (play.number != null ? 'n°' + play.number + ' ' : '') + play.cardName));
  if (play.detail) meta.appendChild(el('div', 'sub', play.detail));
  meta.appendChild(el('div', null, pointsText(play.points) + ' · ' + formatDate(play.createdAt)));
  if (extra) meta.appendChild(extra);
  box.appendChild(meta);
  return box;
}
function renderPlays(success, container) {
  container.replaceChildren();
  const list = me.plays.filter((p) => SUCCESS_RESULTS.has(p.result) === success).slice().reverse();
  if (!list.length) {
    container.appendChild(el('p', 'empty',
      success ? 'Aucune réussite pour le moment. À toi de jouer !' : 'Aucune tentative pour le moment.'));
    return;
  }
  for (const play of list) container.appendChild(playBox(play));
}
async function loadRanking() {
  try { ranking = await api('/api/ranking'); }
  catch { ranking = null; }
  renderRanking();
}
function renderRanking() {
  const container = $('ranking-list');
  container.replaceChildren();
  if (!ranking || !ranking.players.length) {
    $('ranking-summary').textContent = '';
    container.appendChild(el('p', 'empty', 'Aucun participant pour le moment.'));
    return;
  }
  $('ranking-summary').textContent = 'Classement par points gagnés. À égalité, le plus de cartes différentes collectionnées passe devant.';
  const table = el('table');
  const head = el('tr');
  for (const label of ['#', 'Pseudo', 'Points', 'Cartes différentes', 'Réussites', 'Tentatives']) {
    head.appendChild(el('th', null, label));
  }
  table.appendChild(head);
  ranking.players.forEach((player, index) => {
    const row = el('tr', me && player.id === me.player.id ? 'current-player' : null);
    row.appendChild(el('td', null, String(index + 1)));
    row.appendChild(el('td', null, player.displayName));
    row.appendChild(el('td', null, String(player.points)));
    row.appendChild(el('td', null, player.distinctCards + ' / ' + player.totalCollectibleCards));
    row.appendChild(el('td', null, String(player.reussites)));
    row.appendChild(el('td', null, String(player.tentatives)));
    table.appendChild(row);
  });
  container.appendChild(table);
}
document.querySelectorAll('.tabs button').forEach((button) => {
  button.addEventListener('click', () => {
    document.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('active', b === button));
    for (const tab of ['cards', 'reussites', 'tentatives', 'classement', 'regles']) {
      $('tab-' + tab).hidden = tab !== button.dataset.tab;
    }
    if (button.dataset.tab === 'classement') loadRanking();
    if (button.dataset.tab === 'regles') {
      $('tab-regles').appendChild($('rules-section'));
      $('rules-section').hidden = false;
      $('rules-back-row').hidden = true;
    }
  });
});
$('family-filter').addEventListener('change', renderCards);
$('serie-filter').addEventListener('change', renderCards);
$('search').addEventListener('input', renderCards);

/* ---------- Règles du jeu (avant connexion) ---------- */
$('show-rules-auth').addEventListener('click', (event) => {
  event.preventDefault();
  document.querySelector('main').appendChild($('rules-section'));
  $('auth-section').hidden = true;
  $('rules-section').hidden = false;
  $('rules-back-row').hidden = false;
});
$('rules-back').addEventListener('click', () => {
  $('rules-section').hidden = true;
  render();
});

/* ---------- Administration ---------- */
$('show-admin').addEventListener('click', (event) => {
  event.preventDefault();
  $('auth-section').hidden = true;
  $('admin-section').hidden = false;
  loadAdminState();
});
$('admin-back').addEventListener('click', () => {
  $('admin-section').hidden = true;
  render();
});
$('admin-login-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  $('admin-error').textContent = '';
  try {
    await api('/api/admin/login', {
      method: 'POST',
      body: JSON.stringify({ password: $('admin-password').value }),
    });
    $('admin-password').value = '';
    await loadAdminState();
  } catch (err) {
    $('admin-error').textContent = err.message;
  }
});
$('admin-logout').addEventListener('click', async () => {
  await api('/api/admin/logout', { method: 'POST', body: '{}' }).catch(() => {});
  adminState = null;
  adminSelectedPlayer = null;
  $('admin-new-code').hidden = true;
  $('admin-new-code').replaceChildren();
  $('admin-panel').hidden = true;
  $('admin-login-form').hidden = false;
});
async function loadAdminState() {
  try {
    adminState = await api('/api/admin/state');
  } catch {
    adminState = null;
  }
  $('admin-login-form').hidden = Boolean(adminState);
  $('admin-panel').hidden = !adminState;
  if (adminState) renderAdmin();
}
function renderAdmin() {
  const container = $('admin-ranking');
  container.replaceChildren();
  if (!adminState.players.length) {
    container.appendChild(el('p', 'empty', 'Aucun joueur inscrit pour le moment.'));
  } else {
    const table = el('table');
    const head = el('tr');
    for (const label of ['#', 'Pseudo', 'Joueur', 'Adresse e-mail', 'Points', 'Cartes différentes', 'Réussites', 'Tentatives', 'Dernière partie', '']) {
      head.appendChild(el('th', null, label));
    }
    table.appendChild(head);
    adminState.players.forEach((player, index) => {
      const row = el('tr', 'clickable');
      row.title = "Voir l'historique de ce joueur";
      row.appendChild(el('td', null, String(index + 1)));
      row.appendChild(el('td', null, player.pseudo || '(à compléter)'));
      row.appendChild(el('td', null, player.firstName + ' ' + player.lastName));
      const emailCell = el('td');
      if (player.email) {
        const mail = el('a', null, player.email);
        mail.href = 'mailto:' + player.email;
        mail.addEventListener('click', (event) => event.stopPropagation());
        emailCell.appendChild(mail);
      } else {
        emailCell.textContent = '—';
      }
      row.appendChild(emailCell);
      row.appendChild(el('td', null, String(player.points)));
      row.appendChild(el('td', null, player.distinctCards + ' / ' + player.totalCollectibleCards));
      row.appendChild(el('td', null, String(player.reussites)));
      row.appendChild(el('td', null, String(player.tentatives)));
      row.appendChild(el('td', null, player.lastPlayedAt ? formatDate(player.lastPlayedAt) : '—'));
      const cell = el('td');
      const newCode = el('button', null, 'Nouveau code');
      newCode.type = 'button';
      newCode.addEventListener('click', async (event) => {
        event.stopPropagation();
        if (!confirm('Générer un nouveau code pour ' + (player.pseudo || player.firstName) +
            ' ? Son ancien code ne fonctionnera plus et il sera déconnecté.')) return;
        try {
          const data = await api('/api/admin/players/' + player.id + '/new-code',
            { method: 'POST', body: '{}' });
          const box = $('admin-new-code');
          box.replaceChildren();
          box.appendChild(el('p', null,
            'Nouveau code de ' + (data.player.pseudo || data.player.firstName) +
            ' (affiché une seule fois, copie-le maintenant' +
            (data.player.email ? ' et envoie-le à ' + data.player.email : '') + ') :'));
          const codeLine = el('p', 'new-code-value', data.temporaryCode);
          box.appendChild(codeLine);
          const copy = el('button', null, 'Copier le code');
          copy.type = 'button';
          copy.addEventListener('click', async () => {
            try { await navigator.clipboard.writeText(data.temporaryCode); toast('Code copié.'); }
            catch { toast('Copie impossible : recopie le code à la main.'); }
          });
          box.appendChild(copy);
          box.hidden = false;
          box.scrollIntoView({ behavior: 'smooth', block: 'center' });
        } catch (err) {
          toast(err.message);
        }
      });
      cell.appendChild(newCode);
      const del = el('button', null, 'Supprimer');
      del.type = 'button';
      del.addEventListener('click', async (event) => {
        event.stopPropagation();
        if (!confirm('Supprimer ' + player.firstName + ' ' + player.lastName + ' et toutes ses validations ?')) return;
        await api('/api/admin/players/' + player.id, { method: 'DELETE' });
        if (adminSelectedPlayer === player.id) adminSelectedPlayer = null;
        await loadAdminState();
      });
      cell.appendChild(del);
      row.appendChild(cell);
      row.addEventListener('click', () => {
        adminSelectedPlayer = adminSelectedPlayer === player.id ? null : player.id;
        renderAdmin();
      });
      table.appendChild(row);
    });
    container.appendChild(table);
  }
  const history = $('admin-history');
  history.replaceChildren();
  const selected = adminState.players.find((p) => p.id === adminSelectedPlayer);
  $('admin-history-title').textContent = selected
    ? 'Historique de ' + (selected.pseudo || selected.firstName) + ' (' + selected.firstName + ' ' + selected.lastName + ') (clique à nouveau sur la ligne pour tout afficher)'
    : 'Historique de tous les joueurs';
  const nameById = new Map(adminState.players.map((p) => [p.id,
    (p.pseudo ? p.pseudo + ' (' : '') + p.firstName + ' ' + p.lastName + (p.pseudo ? ')' : '')]));
  const plays = adminState.plays.filter((p) => !adminSelectedPlayer || p.playerId === adminSelectedPlayer);
  if (!plays.length) {
    history.appendChild(el('p', 'empty', 'Aucune validation pour le moment.'));
    return;
  }
  for (const play of plays) {
    const extra = el('div');
    extra.appendChild(el('div', null, 'Joueur : ' + (nameById.get(play.playerId) || 'inconnu')));
    const del = el('button', null, 'Supprimer cette validation');
    del.type = 'button';
    del.addEventListener('click', async () => {
      if (!confirm('Supprimer cette validation ? Ses points seront retirés.')) return;
      await api('/api/admin/plays/' + play.id, { method: 'DELETE' });
      await loadAdminState();
    });
    extra.appendChild(del);
    history.appendChild(playBox(play, extra));
  }
}

/* ---------- Démarrage ---------- */
setAuthMode('login');
(async () => {
  await loadCards().catch(() => { cards = []; });
  await loadMe();
})();

/* ---------- Version installable (application sur smartphone) ---------- */
(function initInstall() {
  const box = $('install-box');
  if (!box) return;

  const isStandalone = window.matchMedia('(display-mode: standalone)').matches
    || window.navigator.standalone === true;
  if (isStandalone) return; // déjà installée et ouverte depuis l'icône

  let dismissed = false;
  try { dismissed = localStorage.getItem('batostyles-interieur-install-dismissed') === '1'; } catch (e) { /* stockage indisponible */ }
  if (dismissed) return;

  const isIos = /iphone|ipad|ipod/i.test(window.navigator.userAgent)
    || (window.navigator.platform === 'MacIntel' && window.navigator.maxTouchPoints > 1);
  let deferredPrompt = null;

  const showBox = () => { box.hidden = false; };

  // Android / Chrome : le navigateur propose l'installation.
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredPrompt = event;
    $('install-btn').hidden = false;
    showBox();
  });

  // iPhone / iPad : pas de bouton automatique, on montre les étapes Safari.
  if (isIos) showBox();

  $('install-btn').addEventListener('click', async () => {
    if (!deferredPrompt) {
      $('install-help').hidden = false;
      return;
    }
    deferredPrompt.prompt();
    const choice = await deferredPrompt.userChoice.catch(() => null);
    deferredPrompt = null;
    if (choice && choice.outcome === 'accepted') box.hidden = true;
  });

  $('install-help-btn').addEventListener('click', () => {
    const help = $('install-help');
    help.hidden = !help.hidden;
  });

  $('install-dismiss').addEventListener('click', () => {
    box.hidden = true;
    try { localStorage.setItem('batostyles-interieur-install-dismissed', '1'); } catch (e) { /* stockage indisponible */ }
  });

  window.addEventListener('appinstalled', () => { box.hidden = true; });
})();

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => { /* le site marche sans */ });
  });
}
