# Les Batostyles et les jeux d'intérieur — version publique

Jeu de cartes d'activités d'intérieur à partager avec tes amis par un simple lien, sur le même modèle que Les Batostyles et la lecture.

- Tes amis ouvrent le lien, s'inscrivent avec leur **prénom, leur nom et un code personnel** qu'ils choisissent (il leur sert à se reconnecter et à retrouver leurs points).
- Le catalogue contient **51 cartes** : 20 cartes basiques, 20 cartes spéciales avec un Défi spécial, et 10 cartes Banco fluo (un par catégorie et par série) et la carte Hasard, dans 5 catégories : Créatif, Jeux de société, Précision, Cuisine et Espace de vie. Filtres par série et par catégorie, recherche par nom.
- **Jeux de société et Précision** : Victoire +100, Égalité +50, Défaite +10, Tentée 0. **Créatif, Cuisine et Espace de vie** : Présentée à l'observateur +100, Tentée 0.
- **Banco** : choisir une carte de la même catégorie et de la même série, annoncer avant de commencer ; réussi, le score de la carte choisie est multiplié par 10 (victoire 1000, égalité 500, défaite 100, présentée 1000) ; raté, −100 points.
- Chaque joueur voit son **nombre de cartes différentes collectionnées, sur 51**, cartes Banco comprises : toute validation autre que Tentée fait entrer la carte dans la collection, un Banco réussi collectionne la carte Banco et la carte choisie, une carte rejouée ne compte qu'une fois mais rapporte ses points à chaque fois.
- **Carte Hasard** : tirage au hasard parmi les 20 cartes basiques ; réussi, le score de la carte désignée est multiplié par 100, raté, il est divisé par 100 ; un Hasard réussi collectionne la carte Hasard et la carte désignée.
- L'onglet **🏆 Classement** montre le classement des participants selon les points gagnés (à égalité, le plus de cartes différentes collectionnées passe devant).
- L'onglet **📜 Règles du jeu** est en haut de la page, visible aussi avant la connexion.
- Toi seul, avec ton **mot de passe administrateur**, vois le classement complet, l'historique détaillé de chaque joueur, et tu peux supprimer une validation erronée ou un joueur.

Les comptes et les points de ce site sont **indépendants** de ceux des autres sites Batostyles : tout repart de zéro.

## Mettre le jeu en ligne (nouveau dépôt GitHub + nouveau service Render)

1. Sur GitHub, crée un **nouveau dépôt public** nommé `batostyles-et-les-jeux-interieur`.
2. Dépose-y le **contenu** du dossier extrait du ZIP, fichiers et dossier `public/` ensemble, en les **glissant-déposant** dans la page du dépôt (le sélecteur de fichiers aplatit le dossier `public`). Ne dépose ni le ZIP lui-même, ni le dossier extérieur. Tu dois voir à la racine : `server.js`, `cards.json`, `package.json`, `README.md`, `.env.example`, `.gitignore` et le dossier `public/` (qui contient `index.html`, `app.js`, `style.css` et le dossier `cards/` avec les 51 images). N'envoie **jamais** de fichier `.env` ni de vrai mot de passe dans GitHub.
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

Les joueurs et leurs points sont enregistrés dans un fichier (`data.json`). Sur le plan **gratuit** de Render, le disque est **éphémère** : les comptes et les points peuvent être **effacés à chaque redéploiement ou redémarrage** du service. Pour un essai ou une partie courte, ça peut suffire. Pour une partie durable, il faudra un plan payant avec un **disque persistant** (« Persistent Disk ») : monte le disque par exemple sur `/data` et définis la variable `DATA_FILE=/data/data.json`. Le lien du site restera le même.

À noter aussi : sur le plan gratuit de Render, le service « s'endort » après un moment sans visite ; la première ouverture du lien peut alors prendre une trentaine de secondes. C'est normal, le jeu répond ensuite immédiatement. Pense aussi à redéployer à la main (**Manual Deploy → Deploy latest commit**) si une mise à jour déposée sur GitHub n'apparaît pas sur le site.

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
| `DATA_FILE` | Chemin du fichier JSON des joueurs et validations (défaut : `./data.json`). Chez l'hébergeur, pointe vers le disque persistant. |
| `PORT` | Port d'écoute. Fourni automatiquement par l'hébergeur ; en local, 3000 par défaut. |

Voir `.env.example` pour un modèle (sans aucun secret).

## Sécurité, en résumé

- Codes personnels des joueurs hachés (scrypt), jamais stockés en clair.
- Mot de passe administrateur lu uniquement depuis la variable d'environnement, comparé en temps constant.
- Sessions par cookie `httpOnly`, limitation des tentatives de connexion (10 échecs en 10 minutes maximum).
- Le classement est visible par les joueurs connectés ; un joueur ne peut ni valider à la place d'un autre, ni accéder aux routes administrateur.
- Si un ami oublie son code personnel, il ne peut pas le récupérer tout seul : supprime son compte depuis l'administration (il perdra ses points) ou laisse-le se réinscrire sous un nom légèrement différent.
