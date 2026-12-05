# Mes rendez-vous santé

Application personnelle (PWA) pour noter ses rendez-vous médicaux.
HTML, CSS et JavaScript, sans serveur ni compte : tout reste sur le téléphone
(IndexedDB, base `mes-rdv-sante`).

Pour l'essayer sur ordinateur : `python3 -m http.server` dans ce dossier,
puis ouvrir http://localhost:8000.

## Avancement

1. [x] Ajout et liste des rendez-vous
2. [x] Fiche + 2 profils (liste commune en couleur, filtre Tous / prénom)
3. [x] Calendrier (mois, lundi en premier, couleurs des profils)
4. [x] Contacts (un carnet par profil, e-mail, 2e lieu d'exercice, boutons Appeler / E-mail / Itinéraire)
5. [x] Rappels (.ics, alerte la veille) et sauvegarde (export / import JSON)
5 bis. [x] Ordonnances par profil : photo ou PDF, historique par soignant
6 bis. [x] Agenda commun : échange des rendez-vous entre deux téléphones (AirDrop), fusion sans effacement,
   modifications et suppressions transmises, profils reconnus par le prénom
6. [x] Installation sur le téléphone (hors connexion) : https://tg24130.github.io/rdv-sante/

## Fichiers

| Fichier | Rôle |
|---|---|
| `index.html` | La page, l'en-tête et la barre du bas |
| `css/app.css` | L'apparence (gros caractères, contraste) |
| `js/db.js` | L'enregistrement des données sur le téléphone (rendez-vous, contacts, ordonnances) |
| `js/app.js` | Les écrans et leur fonctionnement |
| `manifest.webmanifest` | Nom, icônes et couleurs de l'appli installée |
| `sw.js` | Fonctionnement hors connexion (augmenter `VERSION` à chaque publication) |
| `icons/` | Icônes de l'écran d'accueil |
| `fonts/` | Police Atkinson Hyperlegible (licence SIL OFL), embarquée pour le hors connexion |
