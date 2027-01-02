# Les Batostyles et les jeux d'intérieur et d'extérieur — version publique

Jeu de cartes d'activités d'intérieur et d'extérieur à partager avec tes amis par un simple lien, sur le même modèle que Les Batostyles et la lecture.

- Tes amis ouvrent le lien, s'inscrivent avec leur **prénom, leur nom, un pseudo unique, une adresse e-mail et un code personnel** qu'ils choisissent. Connexion par **pseudo + code** (prénom + nom + code en secours pour les anciens comptes). Le **classement affiche le pseudo seul**, jamais le prénom, le nom ni l'e-mail ; l'e-mail (adresse d'un parent pour un enfant) n'est visible que par l'administrateur, pour renvoyer un nouveau code. Les comptes créés avant les pseudos voient un écran « Complète ton compte » à leur prochaine connexion, sans perdre leurs points.
- Le catalogue contient **60 cartes** : 20 cartes basiques et 20 cartes spéciales avec un Défi spécial dans 5 catégories d'intérieur (Créatif, Jeux de société, Précision, Cuisine et Espace de vie), 1 carte Jeux d'extérieur en bois et de lancer, 1 carte Sport d'extérieur, 1 carte Records d'échanges, 12 cartes Banco, la carte Hasard, 3 cartes Quiz (Cuisine, Art, Sport) et la carte L'aidant et l'aidé. Filtres par série et par catégorie, recherche par nom.
- **Jeux de société et Précision** : Victoire +100, Égalité +50, Défaite +10, Tentée 0. **Créatif, Cuisine et Espace de vie** : Présentée à l'observateur +100, Tentée 0.
- **Banco** : choisir une carte de la même catégorie et de la même série, annoncer avant de commencer ; réussi, le score de la carte choisie est multiplié par 10 (victoire 1000, égalité 500, défaite 100, présentée 1000) ; raté, −100 points.
- Chaque joueur voit son **nombre de cartes différentes collectionnées, sur 60**, cartes Banco et Hasard comprises : toute validation autre que Tentée fait entrer la carte dans la collection, un Banco réussi collectionne la carte Banco et la carte choisie, une carte rejouée ne compte qu'une fois mais rapporte ses points à chaque fois.
- **Extérieur** (bois/lancer et sport, selon les moyens à disposition) : annonce avant, Victoire +100, Égalité +50, Défaite +10, pas terminé 0, Banco possible. **Records d'échanges** (volley, sports de raquette ou toute activité physique permettant des records d'échanges) : saisie du record réussi à la validation, points = record × 10, collection dès validation, pas terminé 0. **Quiz** Cuisine/Art/Sport : 10 questions renouvelées sans répétition par joueur, enfants et adultes mélangés, 10 points par bonne réponse, 1000 si 10/10, collection dès 5/10 ; la carte Hasard peut choisir le thème. **L'aidant et l'aidé** : carte déjà validée par l'aidant réalisée ensemble, 1000 points chacun.
- **Carte Hasard** : tirage au hasard parmi les 20 cartes basiques ; réussi, le score de la carte désignée est multiplié par 100, raté, il est divisé par 100 ; un Hasard réussi collectionne la carte Hasard et la carte désignée.
- L'onglet **🏆 Classement** montre le classement des participants **par pseudo**, selon les points gagnés (à égalité, le plus de cartes différentes collectionnées passe devant).
- L'onglet **📜 Règles du jeu** est en haut de la page, visible aussi avant la connexion.
- Toi seul, avec ton **mot de passe administrateur**, vois le classement complet, les adresses e-mail, l'historique détaillé de chaque joueur, et tu peux supprimer une validation erronée ou un joueur. Le bouton **« Nouveau code »** génère un code temporaire affiché une seule fois (ancien code invalidé, joueur déconnecté) : tu l'envoies toi-même à l'adresse e-mail du joueur, le site n'envoie aucun e-mail automatique.

Les comptes et les points de ce site sont **indépendants** de ceux des autres sites Batostyles : tout repart de zéro.

## Mettre le jeu en ligne (nouveau dépôt GitHub + nouveau service Render)

1. Sur GitHub, crée un **nouveau dépôt public** nommé `batostyles-et-les-jeux-interieur`.
2. Dépose-y le **contenu** du dossier extrait du ZIP, fichiers et dossier `public/` ensemble, en les **glissant-déposant** dans la page du dépôt (le sélecteur de fichiers aplatit le dossier `public`). Ne dépose ni le ZIP lui-même, ni le dossier extérieur. Tu dois voir à la racine : `server.js`, `cards.json`, `quiz-questions.json`, `package.json`, `README.md`, `.env.example`, `.gitignore` et le dossier `public/` (qui contient `index.html`, `app.js`, `style.css` et le dossier `cards/` avec les 60 images). N'envoie **jamais** de fichier `.env` ni de vrai mot de passe dans GitHub.
3. Sur Render : **New → Web Service**, puis onglet **Public Git Repository** et colle l'adresse du dépôt : https://github.com/Jerem10036/batostyles-et-les-jeux-interieur
4. Réglages du service :
   - **Name** : `batostyles-et-les-jeux-interieur` (ce sera le début de l'adresse du site)
   - **Language / Runtime** : Node
   - **Branch** : `main`
   - **Root Directory** : laisse vide
   - **Build Command** : `npm install`
   - **Start Command** : `npm start`
   - **Instance Type** : Free (plan gratuit, 0 $/mois ; attention, le plan payant peut être proposé par défaut)
5. Dans **Environment Variables**, ajoute `ADMIN_PASSWORD` : le mot de passe administrateur que **tu choisis seul** (long et unique, ne le partage avec personne, ne l'envoie à personne, pas de photo de cet écran).
6. Clique sur **Deploy web service**. Après quelques minutes, Render donne l'adresse publique du site : c'est **ce lien que tu envoies à tes joueurs**.
7. Ouvre le lien, vérifie la page d'inscription, clique sur « 📜 Règles du jeu », puis sur « Accès administrateur » et entre ton mot de passe : tu verras le classement et l'historique de tous les joueurs.

### ⚠️ Le point important : la conservation des données

En production, les joueurs, points, collections, validations, sessions et
l'état Quiz sans répétition vivent dans **Supabase** (PostgreSQL, tables
`interieur_*`, voir `GUIDE-SUPABASE-INTERIEUR.md` et
`supabase-schema-interieur.sql`) : les redéploiements et redémarrages Render
n'effacent rien. Le même projet Supabase que le site lecture peut être
réutilisé, les tables sont préfixées par jeu.

Sans les variables `SUPABASE_URL` et `SUPABASE_SERVICE_ROLE_KEY`, le serveur
retombe sur un fichier local (`data.json`) : pratique pour les tests, mais
sur le plan gratuit de Render le disque est **éphémère** et les comptes
peuvent être effacés à chaque redéploiement. Si une seule des deux variables
est définie, le serveur refuse de démarrer plutôt que d'enregistrer dans le
fichier éphémère.

À noter aussi : sur le plan gratuit de Render, le service « s'endort » après
un moment sans visite ; la première ouverture du lien peut alors prendre une
trentaine de secondes. C'est normal, le jeu répond ensuite immédiatement.
Pense aussi à redéployer à la main (**Manual Deploy → Deploy latest
commit**) si une mise à jour déposée sur GitHub n'apparaît pas sur le site.

## Lancer le jeu sur ton ordinateur (pour essayer)

Il faut [Node.js](https://nodejs.org) 18 ou plus récent. Dans ce dossier :

```bash
ADMIN_PASSWORD=ton-mot-de-passe node server.js
```

Puis ouvre http://localhost:3000 dans ton navigateur.

## Variables d'environnement

| Variable | Rôle |
|---|---|
| `ADMIN_PASSWORD` | Mot de passe de la partie administrateur. **Obligatoire** : sans lui, l'accès administrateur est désactivé. Ne l'écris jamais dans le code ni dans GitHub. |
| `SUPABASE_URL` | Adresse du projet Supabase (production). À définir avec `SUPABASE_SERVICE_ROLE_KEY`. |
| `SUPABASE_SERVICE_ROLE_KEY` | Clé secrète Supabase, serveur uniquement. À coller uniquement dans Render, jamais dans GitHub. |
| `DATA_FILE` | Repli local uniquement : chemin du fichier JSON des joueurs et validations (défaut : `./data.json`). |
| `PORT` | Port d'écoute. Fourni automatiquement par l'hébergeur ; en local, 3000 par défaut. |

Voir `.env.example` pour un modèle (sans aucun secret).

## Sécurité, en résumé

- Codes personnels des joueurs hachés (scrypt), jamais stockés en clair.
- Mot de passe administrateur lu uniquement depuis la variable d'environnement, comparé en temps constant.
- Sessions par cookie `httpOnly`, limitation des tentatives de connexion (10 échecs en 10 minutes maximum).
- Le classement est visible par les joueurs connectés ; un joueur ne peut ni valider à la place d'un autre, ni accéder aux routes administrateur.
- Si un ami oublie son code personnel, génère-lui un **nouveau code** depuis l'administration et envoie-le-lui à l'adresse e-mail de son compte : il garde ses points et sa collection.
- **Version installable** : le site peut être installé comme une application sur smartphone (icône sur l'écran d'accueil, plein écran, mêmes comptes/points/collection) via l'encart « Mets le jeu sur ton téléphone ! ». Une connexion internet reste nécessaire pour jouer et valider.
