# Guide Supabase — Les Batostyles et les jeux d'intérieur et d'extérieur

Objectif : les comptes, points, collections et validations des joueurs sont
enregistrés dans Supabase (gratuit) au lieu du fichier éphémère de Render.
Après cette mise en place, les mises à jour du site n'effaceront plus rien,
comme pour le site lecture depuis le 30 décembre 2026.

Le plus simple : **réutiliser ton projet Supabase existant**
`batostyles-lecture`. Les tables de ce jeu commencent par `interieur_`,
celles du site lecture par `lecture_` : elles vivent côte à côte sans se
mélanger, et un seul projet à garder actif. Les deux valeurs à copier dans
Render seront donc les mêmes que pour le site lecture.

⚠️ **Avant de commencer, à savoir** : les comptes créés jusqu'ici sur le
site intérieur en ligne vivent dans le fichier éphémère de Render, leurs
codes sont hachés (illisibles) et la version actuelle n'a pas d'export.
Au moment du basculement, ces comptes ne pourront pas être repris tels
quels : les joueurs se réinscriront et repartiront de zéro, sauf si tu me
demandes AVANT l'étape 4 de préparer un import de leurs points (comme pour
le site lecture, avec un code temporaire à leur communiquer).

## Étape 1 — Créer les tables (coller le SQL)

1. Va sur le site de Supabase, connecte-toi et ouvre ton projet existant,
   nom exact :

```
batostyles-lecture
```

   Ne m'envoie jamais ton mot de passe, ni en photo ni en texte.
2. Dans le menu de gauche, clique **SQL Editor**.
3. Clique **New query**.
4. Ouvre le fichier `supabase-schema-interieur.sql` du ZIP, copie **tout**
   son contenu et colle-le dans la grande zone de texte.
5. Clique **Run** (en bas à droite).
6. Tu dois voir un message de réussite (« Success. No rows returned »).
   Si un message rouge s'affiche, ne touche à rien d'autre : envoie-moi une
   photo du message (il ne contient aucun secret) et on corrigera ensemble.
7. Vérification facultative : menu **Table Editor**, tu dois voir 5
   nouvelles tables dont les noms commencent par `interieur_`, à côté des
   tables `lecture_` du site lecture.

## Étape 2 — Déposer le nouveau code sur GitHub

Fais cette étape **avant** d'ajouter les variables dans Render, pour que le
nouveau code soit en place quand le site redémarrera avec Supabase.

1. Extrais le ZIP `batostyles-interieur-exterieur-mise-a-jour.zip` : il
   contient 21 fichiers, parmi lesquels le nouveau fichier marqueur
   `supabase-schema-interieur.sql`. Si ce fichier n'est pas dans le dossier
   extrait, ce n'est pas le bon ZIP.
2. Ouvre ton dépôt GitHub des jeux d'intérieur et vérifie son nom exact en
   haut de la page avant tout dépôt, en texte plein :

```
batostyles-et-les-jeux-interieur
```

   (les dépôts de tes jeux ont des noms voisins ; ce n'est pas le dépôt
   lecture).
3. À la **racine** du dépôt, dépose : `server.js`, `cards.json`,
   `quiz-questions.json`, `package.json`, `README.md`,
   `supabase-schema-interieur.sql`, `GUIDE-SUPABASE-INTERIEUR.md` et
   `.env.example`. Clique **Commit changes**.
4. Dans le dossier **`public`** du dépôt, dépose ensemble : `index.html`,
   `app.js`, `style.css`. Clique **Commit changes**.
5. Dans le dossier **`public/cards`** du dépôt, dépose les 9 nouvelles
   images : `exterieur-bois-1.jpg`, `sport-exterieur-1.jpg`,
   `records-echanges-1.jpg`, `banco-exterieur-bois.jpg`,
   `banco-exterieur-sport.jpg`, `quiz-cuisine.jpg`, `quiz-art.jpg`,
   `quiz-sport.jpg`, `aidant-aide-1.jpg`. Clique **Commit changes**.
6. Sur Render, si le site ne se met pas à jour tout seul, ouvre le service
   des jeux d'intérieur, puis **Manual Deploy** → **Deploy latest commit**.
   À ce stade le site fonctionne encore avec l'ancien fichier de données :
   c'est normal, le basculement se fait à l'étape 3.

## Étape 3 — Copier les 2 valeurs dans Render

Il faut deux valeurs de Supabase, les mêmes que pour le site lecture.
Ne me les envoie jamais, ni en photo ni en texte : tu les colles toi-même
dans Render.

1. Dans Supabase, projet `batostyles-lecture`, menu **Settings** puis
   **API Keys** (sur les anciens écrans : **Settings** puis **API**).
2. Repère l'adresse du projet, **Project URL**, de la forme
   `https://xxxxxxxxxxxx.supabase.co` : c'est la première valeur.
3. Repère la clé secrète : **Secret key** (elle commence par `sb_secret_`)
   ou, sur les anciens écrans, **service_role**. Clique pour l'afficher
   puis copie-la : c'est la deuxième valeur.
   ⚠️ Ne prends pas la clé **Publishable** / **anon** : elle ne donne pas
   accès aux tables du jeu, le site refuserait de démarrer.
4. Va sur Render, ouvre le service des jeux d'intérieur, celui dont
   l'adresse est, en texte plein :

```
https://batostyles-et-les-jeux-interieur.onrender.com
```

   Vérifie le nom exact du service en haut de la page avant de toucher aux
   réglages (ce n'est pas le service lecture).
5. Menu **Settings**, puis **Environment Variables**, puis
   **+ Add variable** (clique le texte, pas la flèche noire à côté).
6. Première variable, nom exact à copier-coller dans le champ du nom
   (ne le retape pas à la main) :

```
SUPABASE_URL
```

   Dans le champ de la valeur, colle l'adresse du projet copiée à
   l'étape 3.2.
7. Clique **+ Add variable** à nouveau. Deuxième variable, nom exact à
   copier-coller :

```
SUPABASE_SERVICE_ROLE_KEY
```

   Dans le champ de la valeur, colle la clé secrète copiée à l'étape 3.3.
8. Ne touche pas à la variable `ADMIN_PASSWORD` déjà présente.
9. Clique **Save Changes**. Render redéploie le site tout seul : c'est le
   moment du basculement. Les anciens comptes du fichier éphémère
   disparaissent (voir l'avertissement en haut de ce guide), les nouveaux
   comptes vivront dans Supabase.

## Étape 4 — Vérifier que tout est bien branché

1. Ouvre l'adresse du site, puis ajoute à la fin, en texte plein :

```
/api/health
```

   Adresse complète, en texte plein :

```
https://batostyles-et-les-jeux-interieur.onrender.com/api/health
```

2. La page doit afficher un texte contenant `"storage":"supabase"` et
   `"cards":60`. Si tu lis `"storage":"local"`, les deux variables de
   l'étape 3 ne sont pas sur le bon service Render, ou leurs noms ont une
   faute : dis-le-moi avant de faire jouer qui que ce soit.
3. Crée un compte joueur d'essai, valide une carte, puis redéploie le site
   (Manual Deploy) : après redéploiement, reconnecte-toi, ton compte et
   tes points doivent toujours être là. C'est la preuve que ça marche.
4. Vérifie aussi l'accès administrateur avec ton mot de passe habituel.

## À retenir : la pause du plan gratuit Supabase

- Le projet Supabase gratuit est **mis en pause après 1 semaine sans
  activité**. Comme les deux jeux partagent le même projet, il suffit
  qu'un joueur joue à l'un des deux chaque semaine.
- Si le site affiche un jour une erreur de base de données après une
  longue période sans joueurs : va sur Supabase, ouvre le projet
  `batostyles-lecture` et clique **Restore project** (ou **Resume
  project**), attends une minute, puis recharge le site. Les comptes et
  les points des deux jeux sont conservés pendant la pause.
- Supabase envoie un e-mail d'avertissement avant la pause.

## Sécurité

- La clé secrète Supabase ne va **que** dans Render (Environment).
  Jamais dans GitHub, jamais dans un message, jamais en photo.
- Si tu penses qu'elle a été vue par quelqu'un, dis-le-moi : on la
  remplacera dans Supabase puis dans les deux services Render (lecture et
  intérieur), sans perdre les comptes.
