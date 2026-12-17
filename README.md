# Dépenses

Application de suivi de dépenses personnelles, installable sur le téléphone et utilisable hors ligne.
Pas de compte, pas de serveur, pas de traceur : **vos dépenses restent uniquement dans votre téléphone**
(stockage IndexedDB du navigateur). Seul le code de l'app est en ligne.

## Installer sur le téléphone

Ouvrez l'adresse de l'app (ex. `https://VOTRE-PSEUDO.github.io/depenses/`), puis :

**iPhone (Safari obligatoire)**
1. Touchez le bouton **Partager** (carré avec une flèche vers le haut).
2. Choisissez **Sur l'écran d'accueil**, puis **Ajouter**.
3. Ouvrez l'app depuis l'icône « Dépenses » (et non depuis Safari) : c'est cette version qui garde vos données.

**Android (Chrome)**
1. Touchez le menu **⋮** en haut à droite.
2. Choisissez **Installer l'application** (ou **Ajouter à l'écran d'accueil**).

Après la première ouverture, l'app fonctionne sans réseau.

> Important sur iPhone : les données de l'app installée et celles de Safari sont séparées.
> Utilisez toujours l'icône de l'écran d'accueil.

## Sauvegarder (à faire au moins une fois par mois)

Vos données ne sont nulle part ailleurs que dans le téléphone. Si vous le perdez ou supprimez l'app, elles disparaissent.

- **Réglages → Sauvegarder (fichier JSON)** : enregistrez le fichier dans iCloud Drive, Google Drive
  ou envoyez-le vous par e-mail. Un rappel discret apparaît si la dernière sauvegarde date de plus de 30 jours.
- **Réglages → Restaurer une sauvegarde…** : remplace toutes les données actuelles par celles du fichier
  (une confirmation est demandée avant tout écrasement). Sert aussi à changer de téléphone.
- **Réglages → Exporter en CSV (Excel)** : tableau lisible directement dans Excel en français.

Ne déposez jamais ces fichiers dans le dépôt GitHub (le fichier `.gitignore` les bloque par sécurité).

## Modifier l'app

Le code est en HTML/CSS/JavaScript simple, sans outil à installer :

| Fichier | Rôle |
|---|---|
| `index.html` | Structure des 4 écrans |
| `css/app.css` | Apparence (couleurs en haut du fichier, clair/sombre) |
| `js/core.js` | Calculs : montants, dates, récurrences, CSV, budgets |
| `js/db.js` | Stockage sur le téléphone |
| `js/app.js` | Écrans et boutons |
| `sw.js` | Fonctionnement hors ligne |
| `tests/tests.html` | Tests automatiques (utilise une base séparée, sans risque pour vos données) |

**À chaque modification publiée, augmentez le numéro `VERSION` en haut de `sw.js`** (ex. `1.0.0` → `1.0.1`).
Sinon les téléphones continueront d'utiliser l'ancienne version en cache. Au prochain lancement, l'app
télécharge la nouvelle version ; fermez-la puis rouvrez-la pour l'appliquer.

Les mises à jour ne remplacent que le code : vos dépenses ne sont jamais effacées. Si vous modifiez `js/db.js`,
ne supprimez jamais de magasin de données dans `onupgradeneeded` (ajoutez seulement).

Pour modifier un fichier sur GitHub : ouvrez-le, cliquez sur le crayon ✏️, modifiez, puis **Commit changes**.
La nouvelle version est en ligne une à deux minutes plus tard.
