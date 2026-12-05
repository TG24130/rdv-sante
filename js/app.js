/*
 * Mes rendez-vous santé — logique de l'application.
 *
 * Chaque écran correspond à une « adresse » après le # :
 *   #rdv            liste des rendez-vous (écran d'accueil)
 *   #fiche-ID       fiche d'un rendez-vous
 *   #nouveau        formulaire d'ajout
 *   #modifier-ID    formulaire de modification
 *   #profils        prénoms des deux profils
 *   #sauvegarde     export / import des données
 *   #calendrier     calendrier du mois
 *   #contacts       carnet de contacts (un par profil)
 *   #contact-nouveau / #contact-ID   ajout / modification d'un contact
 * Le bouton « retour » du téléphone fonctionne donc naturellement.
 *
 * Deux profils (p1, p2), chacun avec un prénom et une couleur.
 * Chaque rendez-vous appartient à un profil (champ profilId).
 */
(function () {
  'use strict';

  var ecran = document.getElementById('ecran');
  var titre = document.getElementById('titre');

  /* ---------- Profils ---------- */

  var COULEURS = { p1: '#1d4f91', p2: '#8a2c5e' };   // bleu, prune : texte blanc lisible sur les deux
  var PALES = { p1: '#e3ecf7', p2: '#f6e6ef' };
  var profils = [
    { id: 'p1', prenom: 'Profil 1' },
    { id: 'p2', prenom: 'Profil 2' }
  ];
  var profilsConfigures = false;
  var filtre = 'tous';               // 'tous', 'p1' ou 'p2'

  function profil(id) { return profils[id === 'p2' ? 1 : 0]; }
  function profilDe(r) { return r.profilId === 'p2' ? 'p2' : 'p1'; } // anciens rdv sans profil → p1

  function chargerReglages() {
    return Promise.all([DB.lire('reglages', 'profils'), DB.lire('reglages', 'filtre'), DB.lire('reglages', 'sauvegarde')]).then(function (res) {
      if (res[2] && res[2].le) derniereSauvegarde = res[2].le;
      if (res[0] && res[0].liste) { profils = res[0].liste; profilsConfigures = true; }
      if (res[1] && /^(tous|p1|p2)$/.test(res[1].valeur)) filtre = res[1].valeur;
    });
  }

  function badgeProfil(id) {
    return '<span class="badge" style="--c:' + COULEURS[id] + '">' + echapper(profil(id).prenom) + '</span>';
  }

  /* ---------- Petits outils ---------- */

  function echapper(texte) {
    return String(texte == null ? '' : texte)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function deuxChiffres(n) { return (n < 10 ? '0' : '') + n; }

  // Date du jour au format AAAA-MM-JJ, à l'heure locale du téléphone.
  function aujourdhui() {
    var d = new Date();
    return d.getFullYear() + '-' + deuxChiffres(d.getMonth() + 1) + '-' + deuxChiffres(d.getDate());
  }

  // Transforme « 2026-12-08 » en objet Date local (sans décalage horaire).
  function versDate(iso) {
    var p = iso.split('-');
    return new Date(+p[0], +p[1] - 1, +p[2]);
  }

  function decaler(iso, jours) {
    var d = versDate(iso);
    d.setDate(d.getDate() + jours);
    return d.getFullYear() + '-' + deuxChiffres(d.getMonth() + 1) + '-' + deuxChiffres(d.getDate());
  }

  function ecartJours(isoA, isoB) {
    return Math.round((versDate(isoB) - versDate(isoA)) / 86400000);
  }

  var fmtJourComplet = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  var fmtJourCourt = new Intl.DateTimeFormat('fr-FR', { weekday: 'short' });
  var fmtMois = new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric' });

  function jourComplet(iso) { return fmtJourComplet.format(versDate(iso)); }
  function heureLisible(h) { return h ? h.replace(':', ' h ') : ''; }

  function quandRelatif(iso) {
    var n = ecartJours(aujourdhui(), iso);
    if (n === 0) return "Aujourd'hui";
    if (n === 1) return 'Demain';
    if (n === 2) return 'Après-demain';
    if (n > 0) return 'Dans ' + n + ' jours';
    if (n === -1) return 'Hier';
    return 'Il y a ' + (-n) + ' jours';
  }

  function trierParDate(a, b) {
    return (a.date + (a.heure || '99:99')).localeCompare(b.date + (b.heure || '99:99'));
  }

  var dateAPreremplir = null; // date proposée quand on ajoute depuis le calendrier
  var champAFocaliser = null; // champ à sélectionner à l'ouverture du formulaire
  var dejaNavigue = false;    // vrai dès qu'on a changé d'écran dans l'appli
  var minuteur;
  function message(texte) {
    var m = document.getElementById('message');
    m.textContent = texte;
    m.classList.add('visible');
    clearTimeout(minuteur);
    minuteur = setTimeout(function () { m.classList.remove('visible'); }, 2600);
  }

  var ICONE_RETOUR = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>';
  var ICONE_PLUS = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>';
  var ICONE_CARTE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-6.5-6.2-6.5-11a6.5 6.5 0 0113 0c0 4.8-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.4"/></svg>';
  var ICONE_CRAYON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4"/></svg>';
  var ICONE_CLOCHE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 16V11a6 6 0 0112 0v5l1.5 2h-15L6 16zM10 20.5a2 2 0 004 0"/></svg>';
  var ICONE_POUBELLE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6.5 7l1 13h9l1-13M10 11v6M14 11v6"/></svg>';

  function entete(texte, avecRetour) {
    titre.textContent = texte;
    var ancien = document.querySelector('.entete .retour');
    if (ancien) ancien.remove();
    if (avecRetour) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'retour';
      b.innerHTML = ICONE_RETOUR + 'Retour';
      b.addEventListener('click', retour);
      titre.parentNode.insertBefore(b, titre);
    }
  }

  function retour() {
    if (dejaNavigue) history.back();
    else location.hash = 'rdv';
  }

  function ongletActif(nom) {
    document.querySelectorAll('.barre a').forEach(function (a) {
      if (a.dataset.onglet === nom) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });
  }

  /* ---------- Fenêtre de confirmation ---------- */

  var fermerConfirmation = null;

  function confirmer(options) {
    return new Promise(function (resolve) {
      var fond = document.createElement('div');
      fond.className = 'voile';
      fond.innerHTML =
        '<div class="boite" role="alertdialog" aria-modal="true" aria-labelledby="boite-titre" aria-describedby="boite-texte">' +
        '<h2 id="boite-titre">' + echapper(options.titre) + '</h2>' +
        '<p id="boite-texte">' + echapper(options.texte) + '</p>' +
        '<div class="actions">' +
        '<button type="button" class="btn danger-plein large" data-r="oui">' + echapper(options.oui) + '</button>' +
        '<button type="button" class="btn secondaire large" data-r="non">' + echapper(options.non) + '</button>' +
        '</div></div>';
      var avant = document.activeElement;
      function fermer(reponse) {
        document.removeEventListener('keydown', clavier);
        fond.remove();
        fermerConfirmation = null;
        if (avant && avant.focus) avant.focus();
        resolve(reponse);
      }
      function clavier(e) { if (e.key === 'Escape') fermer(false); }
      fond.addEventListener('click', function (e) {
        if (e.target === fond) fermer(false);
        var b = e.target.closest('[data-r]');
        if (b) fermer(b.dataset.r === 'oui');
      });
      document.addEventListener('keydown', clavier);
      document.body.appendChild(fond);
      fermerConfirmation = function () { fermer(false); };
      fond.querySelector('[data-r="non"]').focus();   // par prudence : « Non » sélectionné
    });
  }

  /* ---------- Écran : liste des rendez-vous ---------- */

  function carteRdv(r, passe) {
    var d = versDate(r.date);
    var p = profilDe(r);
    return '<li><button type="button" class="carte' + (passe ? ' passe' : '') + '" style="--c:' + COULEURS[p] + ';--cp:' + PALES[p] + '" data-id="' + echapper(r.id) + '">' +
      '<span class="date-bloc"><span class="j">' + echapper(fmtJourCourt.format(d).replace('.', '')) + '</span>' +
      '<span class="n">' + d.getDate() + '</span></span>' +
      '<span><span class="ligne-haut"><span class="heure">' + echapper(heureLisible(r.heure) || 'Heure à préciser') + '</span>' + badgeProfil(p) + '</span>' +
      '<span class="qui" style="display:block">' + echapper(r.medecin) + '</span>' +
      (r.specialite ? '<span class="sp" style="display:block">' + echapper(r.specialite) + '</span>' : '') +
      '</span></button></li>';
  }

  function grouperParMois(liste, passe) {
    var html = '';
    var moisCourant = '';
    liste.forEach(function (r) {
      var m = r.date.slice(0, 7);
      if (m !== moisCourant) {
        if (moisCourant) html += '</ul>';
        moisCourant = m;
        html += '<h3 class="mois">' + echapper(fmtMois.format(versDate(r.date))) + '</h3><ul class="liste">';
      }
      html += carteRdv(r, passe);
    });
    if (moisCourant) html += '</ul>';
    return html;
  }

  function barreFiltre() {
    var choix = [{ id: 'tous', nom: 'Tous' }].concat(profils.map(function (p) { return { id: p.id, nom: p.prenom }; }));
    return '<div class="filtre" role="group" aria-label="Afficher les rendez-vous de">' + choix.map(function (c) {
      return '<button type="button" data-filtre="' + c.id + '" aria-pressed="' + (filtre === c.id) + '"' +
        (c.id !== 'tous' ? ' style="--c:' + COULEURS[c.id] + '"' : '') + '>' +
        (c.id !== 'tous' ? '<span class="pastille" aria-hidden="true"></span>' : '') + echapper(c.nom) + '</button>';
    }).join('') + '</div>';
  }

  function choisirFiltre(valeur, reafficher) {
    filtre = valeur;
    DB.enregistrer('reglages', { id: 'filtre', valeur: filtre });
    reafficher();
  }

  function ecranListe() {
    entete('Mes rendez-vous', false);
    ongletActif('rdv');
    return DB.tout('rdv').then(function (tous) {
      if (!tous.length) {
        ecran.innerHTML =
          '<div class="vide">' +
          '<svg viewBox="0 0 120 120" aria-hidden="true"><rect x="18" y="24" width="84" height="80" rx="12" fill="#e3ecf7"/>' +
          '<rect x="18" y="24" width="84" height="22" rx="12" fill="#1d4f91"/><rect x="18" y="36" width="84" height="10" fill="#1d4f91"/>' +
          '<rect x="36" y="14" width="8" height="20" rx="4" fill="#143a6c"/><rect x="76" y="14" width="8" height="20" rx="4" fill="#143a6c"/>' +
          '<path d="M60 60v30M45 75h30" stroke="#b8401e" stroke-width="9" stroke-linecap="round"/></svg>' +
          '<h2>Aucun rendez-vous pour l\'instant</h2>' +
          '<p>Ajoutez votre premier rendez-vous médical.</p>' +
          '<button type="button" class="btn large" id="ajouter">' + ICONE_PLUS + 'Ajouter un rendez-vous</button>' +
          '<button type="button" class="btn secondaire large" id="exemples">Essayer avec des exemples</button>' +
          '<button type="button" class="lien" id="recuperer">Nouveau téléphone ? Récupérer une sauvegarde</button><br>' +
          '<button type="button" class="lien" id="prenoms">Prénoms des profils : ' + echapper(profils[0].prenom) + ' et ' + echapper(profils[1].prenom) + '</button>' +
          '</div>';
        document.getElementById('ajouter').addEventListener('click', function () { location.hash = 'nouveau'; });
        document.getElementById('exemples').addEventListener('click', chargerExemples);
        document.getElementById('recuperer').addEventListener('click', function () { location.hash = 'sauvegarde'; });
        document.getElementById('prenoms').addEventListener('click', function () { location.hash = 'profils'; });
        return;
      }

      var jour = aujourdhui();
      var visibles = tous.filter(function (r) { return filtre === 'tous' || profilDe(r) === filtre; });
      var avenir = visibles.filter(function (r) { return r.date >= jour; }).sort(trierParDate);
      var passes = visibles.filter(function (r) { return r.date < jour; }).sort(trierParDate).reverse();

      var html = (sauvegardeEnRetard()
          ? '<div class="rappel"><p><strong>Pensez à sauvegarder vos données.</strong> ' + echapper(texteDerniereSauvegarde()) + '</p>' +
            '<button type="button" class="btn secondaire large" id="rappel-sauvegarde">Sauvegarder maintenant</button></div>'
          : '') +
        '<button type="button" class="btn large" id="ajouter">' + ICONE_PLUS + 'Ajouter un rendez-vous</button>' + barreFiltre();

      if (avenir.length) {
        var p = avenir[0];
        var pid = profilDe(p);
        html += '<h2 class="mois" style="text-transform:none">Prochain rendez-vous</h2>' +
          '<button type="button" class="prochain" style="--c:' + COULEURS[pid] + '" data-id="' + echapper(p.id) + '">' +
          '<span class="etiquettes"><span class="etiquette">' + echapper(quandRelatif(p.date)) + '</span>' +
          '<span class="etiquette pour">' + echapper(profil(pid).prenom) + '</span></span>' +
          '<div class="jour">' + echapper(jourComplet(p.date)) + '</div>' +
          '<div class="heure">' + echapper(heureLisible(p.heure) || 'Heure à préciser') + '</div>' +
          '<div class="qui">' + echapper(p.medecin) + (p.specialite ? ' · ' + echapper(p.specialite) : '') + '</div>' +
          (p.adresse ? '<div class="ou">' + echapper(p.adresse) + '</div>' : '') +
          '</button>';
        if (avenir.length > 1) {
          html += '<h2 class="mois" style="text-transform:none;margin-top:8px">Ensuite</h2>' + grouperParMois(avenir.slice(1), false);
        }
      } else {
        html += '<p class="bientot" style="padding:24px 0">Aucun rendez-vous à venir' +
          (filtre !== 'tous' ? ' pour ' + echapper(profil(filtre).prenom) : '') + '.</p>';
      }

      if (passes.length) {
        html += '<details class="passes"><summary>Rendez-vous passés (' + passes.length + ')</summary>' +
          grouperParMois(passes, true) + '</details>';
      }
      html += '<p style="text-align:center;margin-top:28px"><button type="button" class="lien" id="prenoms">Sauvegarde et profils</button></p>';

      ecran.innerHTML = html;
      document.getElementById('ajouter').addEventListener('click', function () { location.hash = 'nouveau'; });
      document.getElementById('prenoms').addEventListener('click', function () { location.hash = 'sauvegarde'; });
      var rs = document.getElementById('rappel-sauvegarde');
      if (rs) rs.addEventListener('click', function () { location.hash = 'sauvegarde'; });
      ecran.querySelectorAll('[data-filtre]').forEach(function (b) {
        b.addEventListener('click', function () { choisirFiltre(b.dataset.filtre, ecranListe); });
      });
      ecran.querySelectorAll('[data-id]').forEach(function (b) {
        b.addEventListener('click', function () { location.hash = 'fiche-' + b.dataset.id; });
      });
    });
  }

  /* ---------- Écran : calendrier ---------- */

  var moisAffiche = null;   // 'AAAA-MM' du mois affiché
  var jourChoisi = null;    // 'AAAA-MM-JJ' du jour touché
  var NOMS_JOURS = ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'];
  var fmtJourMois = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long' });

  function changerMois(mois, decalage) {
    var p = mois.split('-');
    var d = new Date(+p[0], +p[1] - 1 + decalage, 1);
    return d.getFullYear() + '-' + deuxChiffres(d.getMonth() + 1);
  }

  // Remplissage d'un jour : une couleur, ou deux moitiés si les deux profils ont un rendez-vous.
  function fondJour(ids) {
    if (ids.length === 2) return 'linear-gradient(135deg,' + COULEURS.p1 + ' 50%,' + COULEURS.p2 + ' 50%)';
    return COULEURS[ids[0]];
  }

  function ecranCalendrier() {
    entete('Calendrier', false);
    ongletActif('calendrier');
    var jour = aujourdhui();
    if (!moisAffiche) moisAffiche = jour.slice(0, 7);

    return DB.tout('rdv').then(function (tous) {
      var visibles = tous.filter(function (r) { return filtre === 'tous' || profilDe(r) === filtre; });
      var parJour = {};
      visibles.forEach(function (r) { (parJour[r.date] = parJour[r.date] || []).push(r); });
      Object.keys(parJour).forEach(function (k) { parJour[k].sort(trierParDate); });

      // Jour sélectionné par défaut : aujourd'hui si on regarde le mois en cours, sinon le premier jour avec rendez-vous.
      if (!jourChoisi || jourChoisi.slice(0, 7) !== moisAffiche) {
        if (jour.slice(0, 7) === moisAffiche) jourChoisi = jour;
        else jourChoisi = Object.keys(parJour).filter(function (k) { return k.slice(0, 7) === moisAffiche; }).sort()[0] || null;
      }

      var p = moisAffiche.split('-');
      var annee = +p[0], mois = +p[1] - 1;
      var nbJours = new Date(annee, mois + 1, 0).getDate();
      var decalageLundi = (new Date(annee, mois, 1).getDay() + 6) % 7;   // lundi = 0 … dimanche = 6

      var cases = '';
      for (var v = 0; v < decalageLundi; v++) cases += '<span class="case vide-case" aria-hidden="true"></span>';
      for (var n = 1; n <= nbJours; n++) {
        var iso = moisAffiche + '-' + deuxChiffres(n);
        var rdvs = parJour[iso] || [];
        var ids = [];
        rdvs.forEach(function (r) { var id = profilDe(r); if (ids.indexOf(id) < 0) ids.push(id); });
        ids.sort();
        var etiquette = fmtJourMois.format(versDate(iso)) + (iso === jour ? ", aujourd'hui" : '') +
          (rdvs.length ? ', ' + rdvs.length + ' rendez-vous (' + ids.map(function (i) { return profil(i).prenom; }).join(' et ') + ')' : '');
        cases += '<button type="button" class="case' + (iso === jour ? ' auj' : '') + (iso === jourChoisi ? ' choisi' : '') +
          (rdvs.length ? ' avec' : '') + '" data-jour="' + iso + '" aria-label="' + echapper(etiquette) + '"' +
          (iso === jourChoisi ? ' aria-pressed="true"' : ' aria-pressed="false"') + '>' +
          '<span class="rond"' + (rdvs.length ? ' style="background:' + fondJour(ids) + '"' : '') + '>' + n + '</span>' +
          (rdvs.length > 1 ? '<span class="nb" aria-hidden="true">' + rdvs.length + '</span>' : '') +
          '</button>';
      }

      var detail = '';
      if (jourChoisi) {
        var duJour = parJour[jourChoisi] || [];
        detail = '<section class="detail-jour" aria-live="polite"><h2>' + echapper(jourComplet(jourChoisi)) + '</h2>' +
          (duJour.length
            ? '<ul class="liste">' + duJour.map(function (r) { return carteRdv(r, r.date < jour); }).join('') + '</ul>'
            : '<p class="neant">Aucun rendez-vous ce jour-là.</p>') +
          '<button type="button" class="btn secondaire large" id="ajouter-jour">' + ICONE_PLUS + 'Ajouter un rendez-vous ce jour-là</button>' +
          '</section>';
      }

      ecran.innerHTML =
        barreFiltre() +
        '<div class="nav-mois">' +
          '<button type="button" class="btn secondaire fleche" id="mois-prec" aria-label="Mois précédent">' + ICONE_RETOUR + '</button>' +
          '<h2 id="nom-mois">' + echapper(fmtMois.format(new Date(annee, mois, 1))) + '</h2>' +
          '<button type="button" class="btn secondaire fleche" id="mois-suiv" aria-label="Mois suivant">' + ICONE_RETOUR.replace('M15 5l-7 7 7 7', 'M9 5l7 7-7 7') + '</button>' +
        '</div>' +
        (moisAffiche !== jour.slice(0, 7) ? '<p class="centre"><button type="button" class="lien" id="revenir">Revenir à aujourd\'hui</button></p>' : '') +
        '<div class="grille" role="group" aria-labelledby="nom-mois">' +
          NOMS_JOURS.map(function (j) { return '<span class="nom-jour" aria-hidden="true">' + j + '</span>'; }).join('') +
          cases +
        '</div>' +
        '<div class="legende" aria-hidden="true">' +
          profils.map(function (pr) { return '<span><span class="pastille" style="--c:' + COULEURS[pr.id] + '"></span>' + echapper(pr.prenom) + '</span>'; }).join('') +
          '<span><span class="rond-auj"></span>Aujourd\'hui</span>' +
        '</div>' +
        detail;

      ecran.querySelectorAll('[data-filtre]').forEach(function (b) {
        b.addEventListener('click', function () { choisirFiltre(b.dataset.filtre, ecranCalendrier); });
      });
      document.getElementById('mois-prec').addEventListener('click', function () { moisAffiche = changerMois(moisAffiche, -1); ecranCalendrier(); });
      document.getElementById('mois-suiv').addEventListener('click', function () { moisAffiche = changerMois(moisAffiche, 1); ecranCalendrier(); });
      var rev = document.getElementById('revenir');
      if (rev) rev.addEventListener('click', function () { moisAffiche = jour.slice(0, 7); jourChoisi = jour; ecranCalendrier(); });
      ecran.querySelectorAll('[data-jour]').forEach(function (b) {
        b.addEventListener('click', function () {
          jourChoisi = b.dataset.jour;
          ecranCalendrier().then(function () {
            var d = document.querySelector('.detail-jour');
            if (d && d.getBoundingClientRect().top > window.innerHeight - 160) d.scrollIntoView({ behavior: 'smooth', block: 'start' });
          });
        });
      });
      ecran.querySelectorAll('.detail-jour [data-id]').forEach(function (b) {
        b.addEventListener('click', function () { location.hash = 'fiche-' + b.dataset.id; });
      });
      var aj = document.getElementById('ajouter-jour');
      if (aj) aj.addEventListener('click', function () { dateAPreremplir = jourChoisi; location.hash = 'nouveau'; });
    });
  }

  /* ---------- Contacts (un carnet par profil) ---------- */

  var ICONE_TEL = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4h4l2 5-2.5 1.5a11 11 0 005 5L15 13l5 2v4a2 2 0 01-2 2A16 16 0 013 6a2 2 0 012-2z"/></svg>';

  // Numéro utilisable dans un lien « tel: » (on garde chiffres et +).
  function numeroAppel(tel) { return String(tel || '').replace(/[^\d+]/g, ''); }

  function trierParNom(a, b) { return a.nom.localeCompare(b.nom, 'fr', { sensitivity: 'base' }); }

  // Retrouve le contact lié à un rendez-vous : par son identifiant, sinon par le même nom dans le même profil.
  function contactDuRdv(r, contacts) {
    var pid = profilDe(r);
    return contacts.filter(function (c) { return c.id === r.contactId; })[0] ||
      contacts.filter(function (c) {
        return profilDe(c) === pid && c.nom.trim().toLowerCase() === String(r.medecin || '').trim().toLowerCase();
      })[0] || null;
  }

  function boutonAppeler(c) {
    if (!c.telephone || !numeroAppel(c.telephone)) return '';
    return '<a class="btn large appeler" href="tel:' + echapper(numeroAppel(c.telephone)) + '">' + ICONE_TEL + 'Appeler ' + echapper(c.telephone) + '</a>';
  }

  function carteContact(c) {
    var pid = profilDe(c);
    return '<li class="contact" style="--c:' + COULEURS[pid] + '">' +
      '<div class="contact-tete"><div><h3>' + echapper(c.nom) + '</h3>' +
      (c.specialite ? '<div class="sp">' + echapper(c.specialite) + '</div>' : '') + '</div>' + badgeProfil(pid) + '</div>' +
      (c.adresse ? '<p class="texte-libre">' + echapper(c.adresse) + '</p>' : '') +
      (c.telephone ? boutonAppeler(c) : '<p class="neant">Pas de numéro noté.</p>') +
      '<div class="contact-actions">' +
        (c.adresse ? '<a class="btn secondaire" target="_blank" rel="noopener" href="' + echapper(lienItineraire(c.adresse)) + '">' + ICONE_CARTE + 'Itinéraire</a>' : '') +
        '<button type="button" class="btn secondaire" data-modifier="' + echapper(c.id) + '">' + ICONE_CRAYON + 'Modifier</button>' +
      '</div></li>';
  }

  function ecranContacts() {
    entete('Contacts', false);
    ongletActif('contacts');
    return DB.tout('contacts').then(function (tous) {
      var html = '<button type="button" class="btn large" id="ajouter-contact">' + ICONE_PLUS + 'Ajouter un contact</button>' + barreFiltre();
      var groupes = filtre === 'tous' ? profils : [profil(filtre)];
      groupes.forEach(function (p) {
        var liste = tous.filter(function (c) { return profilDe(c) === p.id; }).sort(trierParNom);
        html += '<h2 class="mois titre-carnet" style="--c:' + COULEURS[p.id] + '"><span class="pastille" aria-hidden="true"></span>Contacts de ' + echapper(p.prenom) +
          ' <span class="compte">(' + liste.length + ')</span></h2>';
        html += liste.length
          ? '<ul class="liste">' + liste.map(carteContact).join('') + '</ul>'
          : '<p class="neant">Aucun contact pour ' + echapper(p.prenom) + '.</p>';
      });
      ecran.innerHTML = html;
      document.getElementById('ajouter-contact').addEventListener('click', function () { location.hash = 'contact-nouveau'; });
      ecran.querySelectorAll('[data-filtre]').forEach(function (b) {
        b.addEventListener('click', function () { choisirFiltre(b.dataset.filtre, ecranContacts); });
      });
      ecran.querySelectorAll('[data-modifier]').forEach(function (b) {
        b.addEventListener('click', function () { location.hash = 'contact-' + b.dataset.modifier; });
      });
    });
  }

  function ecranFormulaireContact(id) {
    entete(id ? 'Modifier le contact' : 'Nouveau contact', true);
    ongletActif('contacts');
    return (id ? DB.lire('contacts', id) : Promise.resolve(null)).then(function (c) {
      if (id && !c) { location.replace('#contacts'); return; }
      c = c || { profilId: filtre === 'p2' ? 'p2' : 'p1', nom: '', specialite: '', telephone: '', adresse: '' };
      var pid = profilDe(c);
      ecran.innerHTML =
        '<form id="form" novalidate>' +
        choixProfil(pid, 'Contact de') +
        '<div class="champ" id="c-nom"><label for="nom">Nom</label>' +
          '<input type="text" id="nom" name="nom" required autocomplete="off" placeholder="Ex. : Dr Martin" value="' + echapper(c.nom) + '"></div>' +
        champSpecialite(c.specialite) +
        '<div class="champ" id="c-telephone"><label for="telephone">Téléphone</label>' +
          '<input type="tel" id="telephone" name="telephone" inputmode="tel" autocomplete="off" placeholder="Ex. : 04 78 00 00 00" value="' + echapper(c.telephone) + '"></div>' +
        '<div class="champ"><label for="adresse">Adresse</label>' +
          '<textarea id="adresse" name="adresse" rows="2" style="min-height:80px" placeholder="Numéro, rue, ville">' + echapper(c.adresse) + '</textarea></div>' +
        '<div class="actions">' +
          '<button type="submit" class="btn large">Enregistrer</button>' +
          '<button type="button" class="btn secondaire large" id="annuler">Annuler</button>' +
          (id ? '<button type="button" class="btn danger large" id="supprimer">' + ICONE_POUBELLE + 'Supprimer ce contact</button>' : '') +
        '</div></form>';

      document.getElementById('annuler').addEventListener('click', retour);
      if (!id) document.getElementById('nom').focus();
      document.getElementById('form').addEventListener('submit', function (e) {
        e.preventDefault();
        var f = e.target;
        f.querySelectorAll('.erreur').forEach(function (x) { x.remove(); });
        f.querySelectorAll('.invalide').forEach(function (x) { x.classList.remove('invalide'); });
        var v = function (nom) { return f.elements[nom].value.trim(); };
        var ok = true;
        if (!v('nom')) { signalerErreur('nom', 'Indiquez le nom.'); ok = false; }
        if (v('telephone') && numeroAppel(v('telephone')).replace('+', '').length < 4) { signalerErreur('telephone', 'Ce numéro semble incomplet.'); ok = false; }
        if (!ok) { f.querySelector('.invalide input').focus(); return; }
        var maintenant = new Date().toISOString();
        DB.enregistrer('contacts', {
          id: id || DB.nouvelId(),
          profilId: f.elements.profilId.value === 'p2' ? 'p2' : 'p1',
          nom: v('nom'), specialite: v('specialite'), telephone: v('telephone'), adresse: v('adresse'),
          creeLe: c.creeLe || maintenant, modifieLe: maintenant
        }).then(function () {
          message(id ? 'Contact modifié' : 'Contact ajouté');
          if (dejaNavigue) history.back(); else location.replace('#contacts');
        }).catch(function () { message("Désolé, l'enregistrement a échoué."); });
      });
      var sup = document.getElementById('supprimer');
      if (sup) sup.addEventListener('click', function () {
        confirmer({
          titre: 'Supprimer ce contact ?',
          texte: c.nom + (c.specialite ? ', ' + c.specialite : '') + '. Les rendez-vous déjà notés ne seront pas effacés.',
          oui: 'Oui, supprimer', non: 'Non, garder'
        }).then(function (oui) {
          if (!oui) return;
          DB.supprimer('contacts', c.id).then(function () {
            message('Contact supprimé');
            location.replace('#contacts');
          });
        });
      });
    });
  }

  /* ---------- Fichiers : téléchargement ---------- */

  // Propose un fichier au téléphone (téléchargement classique).
  function telecharger(nomFichier, contenu, type) {
    var blob = new Blob([contenu], { type: type });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = nomFichier;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
  }

  // Partage (e-mail, Drive, Fichiers…) quand le téléphone le permet.
  function peutPartagerFichier() {
    try {
      return !!(navigator.canShare && navigator.canShare({ files: [new File(['x'], 'x.json', { type: 'application/json' })] }));
    } catch (e) { return false; }
  }

  function partager(nomFichier, contenu, type) {
    var fichier = new File([contenu], nomFichier, { type: type });
    return navigator.share({ files: [fichier], title: nomFichier });
  }

  // « Dr Sophie Lambert » → « dr-sophie-lambert » (pour les noms de fichiers).
  function nomSimple(texte) {
    return String(texte || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'rdv';
  }

  /* ---------- Rappels : fichier agenda (.ics) ---------- */

  // Texte protégé selon la norme des agendas (RFC 5545).
  function icsTexte(t) {
    return String(t || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
  }

  // Les lignes d'un fichier agenda ne doivent pas dépasser 75 octets : on les replie.
  function icsReplier(ligne) {
    var morceaux = [], courant = '', taille = 0;
    Array.from(ligne).forEach(function (car) {
      var octets = unescape(encodeURIComponent(car)).length;
      if (taille + octets > (morceaux.length ? 74 : 75)) { morceaux.push(courant); courant = ''; taille = 0; }
      courant += car; taille += octets;
    });
    morceaux.push(courant);
    return morceaux.join('\r\n ');
  }

  function icsDateHeure(d) {
    return d.getFullYear() + deuxChiffres(d.getMonth() + 1) + deuxChiffres(d.getDate()) + 'T' +
      deuxChiffres(d.getHours()) + deuxChiffres(d.getMinutes()) + '00';
  }

  function creerIcs(r, contact) {
    var pid = profilDe(r);
    var maintenant = new Date();
    var horodatage = maintenant.getUTCFullYear() + deuxChiffres(maintenant.getUTCMonth() + 1) + deuxChiffres(maintenant.getUTCDate()) + 'T' +
      deuxChiffres(maintenant.getUTCHours()) + deuxChiffres(maintenant.getUTCMinutes()) + deuxChiffres(maintenant.getUTCSeconds()) + 'Z';
    var titreRdv = 'RDV ' + r.medecin + (r.specialite ? ' (' + r.specialite + ')' : '') + ' – ' + profil(pid).prenom;

    var description = [];
    if (r.motif) description.push('Motif : ' + r.motif);
    if (contact && contact.telephone) description.push('Téléphone : ' + contact.telephone);
    if ((r.documents || []).length) description.push('Documents à apporter :\n' + r.documents.map(function (d) { return '- ' + d.texte; }).join('\n'));
    if (r.questions) description.push('Questions à poser :\n' + r.questions);

    var lignes = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Mes rendez-vous sante//FR', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
      'BEGIN:VEVENT', 'UID:' + r.id + '@mes-rdv-sante', 'DTSTAMP:' + horodatage];

    if (r.heure) {
      // Heure locale du téléphone (« heure flottante ») : 1 h de rendez-vous, alerte 24 h avant.
      var p = r.heure.split(':');
      var debut = versDate(r.date); debut.setHours(+p[0], +p[1], 0, 0);
      var fin = new Date(debut.getTime() + 3600000);
      lignes.push('DTSTART:' + icsDateHeure(debut), 'DTEND:' + icsDateHeure(fin));
    } else {
      // Heure inconnue : rendez-vous sur la journée, alerte la veille à 9 h.
      lignes.push('DTSTART;VALUE=DATE:' + r.date.replace(/-/g, ''), 'DTEND;VALUE=DATE:' + decaler(r.date, 1).replace(/-/g, ''));
    }
    lignes.push('SUMMARY:' + icsTexte(titreRdv));
    if (r.adresse) lignes.push('LOCATION:' + icsTexte(r.adresse.replace(/\s*\n\s*/g, ', ')));
    if (description.length) lignes.push('DESCRIPTION:' + icsTexte(description.join('\n\n')));
    lignes.push('BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:' + icsTexte('Demain : ' + titreRdv),
      'TRIGGER:' + (r.heure ? '-P1D' : '-PT15H'), 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR');
    return lignes.map(icsReplier).join('\r\n') + '\r\n';
  }

  function ajouterAgenda(r, contact) {
    var nom = 'rdv-' + r.date + '-' + nomSimple(r.medecin) + '.ics';
    telecharger(nom, creerIcs(r, contact), 'text/calendar;charset=utf-8');
    message('Fichier agenda créé');
  }

  /* ---------- Sauvegarde : export et import ---------- */

  var derniereSauvegarde = null;   // date ISO du dernier export

  function joursDepuis(iso) {
    return Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);
  }

  function texteDerniereSauvegarde() {
    if (!derniereSauvegarde) return 'Aucune sauvegarde pour l\'instant.';
    var n = joursDepuis(derniereSauvegarde);
    return 'Dernière sauvegarde : ' + (n === 0 ? "aujourd'hui" : n === 1 ? 'hier' : 'il y a ' + n + ' jours') + '.';
  }

  // Rappel sur la liste : jamais sauvegardé, ou pas depuis 30 jours.
  function sauvegardeEnRetard() {
    return !derniereSauvegarde || joursDepuis(derniereSauvegarde) >= 30;
  }

  function contenuExport() {
    return Promise.all([DB.tout('rdv'), DB.tout('contacts')]).then(function (res) {
      return {
        nom: res[0].length + ' rendez-vous, ' + res[1].length + ' contact' + (res[1].length > 1 ? 's' : ''),
        texte: JSON.stringify({
          application: 'mes-rdv-sante', format: 1, exporteLe: new Date().toISOString(),
          profils: profils, rdv: res[0], contacts: res[1]
        }, null, 1)
      };
    });
  }

  function noterSauvegarde() {
    derniereSauvegarde = new Date().toISOString();
    return DB.enregistrer('reglages', { id: 'sauvegarde', le: derniereSauvegarde });
  }

  function chaine(x) { return typeof x === 'string' ? x : (x == null ? '' : String(x)); }

  // Vérifie et nettoie le contenu d'un fichier de sauvegarde. Renvoie null s'il n'est pas valable.
  function lireSauvegarde(texte) {
    var d;
    try { d = JSON.parse(texte); } catch (e) { return null; }
    if (!d || d.application !== 'mes-rdv-sante' || !Array.isArray(d.rdv) || !Array.isArray(d.contacts)) return null;
    var pid = function (x) { return x === 'p2' ? 'p2' : 'p1'; };
    var rdv = d.rdv.filter(function (r) { return r && r.id && /^\d{4}-\d{2}-\d{2}$/.test(r.date) && r.medecin; }).map(function (r) {
      return {
        id: chaine(r.id), profilId: pid(r.profilId), contactId: chaine(r.contactId), date: r.date,
        heure: /^\d{2}:\d{2}$/.test(r.heure) ? r.heure : '', medecin: chaine(r.medecin), specialite: chaine(r.specialite),
        adresse: chaine(r.adresse), motif: chaine(r.motif),
        documents: (Array.isArray(r.documents) ? r.documents : []).filter(function (x) { return x && x.texte; })
          .map(function (x) { return { texte: chaine(x.texte), fait: !!x.fait }; }),
        questions: chaine(r.questions), compteRendu: chaine(r.compteRendu), creeLe: chaine(r.creeLe), modifieLe: chaine(r.modifieLe)
      };
    });
    var contacts = d.contacts.filter(function (c) { return c && c.id && c.nom; }).map(function (c) {
      return {
        id: chaine(c.id), profilId: pid(c.profilId), nom: chaine(c.nom), specialite: chaine(c.specialite),
        telephone: chaine(c.telephone), adresse: chaine(c.adresse), creeLe: chaine(c.creeLe), modifieLe: chaine(c.modifieLe)
      };
    });
    var lesProfils = Array.isArray(d.profils) && d.profils.length === 2
      ? [{ id: 'p1', prenom: chaine(d.profils[0].prenom).slice(0, 20) || 'Profil 1' }, { id: 'p2', prenom: chaine(d.profils[1].prenom).slice(0, 20) || 'Profil 2' }]
      : null;
    return { rdv: rdv, contacts: contacts, profils: lesProfils, exporteLe: chaine(d.exporteLe) };
  }

  function importer(fichier) {
    var lecteur = new FileReader();
    lecteur.onload = function () {
      var d = lireSauvegarde(lecteur.result);
      if (!d) { message("Ce fichier n'est pas une sauvegarde de l'application."); return; }
      var date = d.exporteLe && !isNaN(new Date(d.exporteLe)) ? ' du ' + fmtJourComplet.format(new Date(d.exporteLe)) : '';
      confirmer({
        titre: 'Remplacer vos données ?',
        texte: 'Le fichier' + date + ' contient ' + d.rdv.length + ' rendez-vous et ' + d.contacts.length + ' contact' + (d.contacts.length > 1 ? 's' : '') +
          '. Toutes les données actuelles de l\'application seront remplacées par celles du fichier.',
        oui: 'Oui, remplacer', non: 'Non, annuler'
      }).then(function (oui) {
        if (!oui) return;
        Promise.all([DB.vider('rdv'), DB.vider('contacts')]).then(function () {
          var ecritures = d.rdv.map(function (r) { return DB.enregistrer('rdv', r); })
            .concat(d.contacts.map(function (c) { return DB.enregistrer('contacts', c); }));
          if (d.profils) { profils = d.profils; profilsConfigures = true; ecritures.push(DB.enregistrer('reglages', { id: 'profils', liste: profils })); }
          return Promise.all(ecritures);
        }).then(function () {
          message('Données récupérées');
          location.hash = 'rdv';
        }).catch(function () { message("Désolé, la récupération a échoué."); });
      });
    };
    lecteur.onerror = function () { message('Impossible de lire ce fichier.'); };
    lecteur.readAsText(fichier);
  }

  function ecranSauvegarde() {
    entete('Sauvegarde', true);
    ongletActif('rdv');
    return contenuExport().then(function (exp) {
      var partage = peutPartagerFichier();
      ecran.innerHTML =
        '<section class="bloc"><h2 class="titre-section">Exporter mes données</h2>' +
          '<p>Crée un fichier avec tous vos rendez-vous et contacts (' + echapper(exp.nom) + '). ' +
          'Gardez-le en lieu sûr : si vous changez de téléphone ou si le téléphone est perdu, vous pourrez tout récupérer.</p>' +
          '<p class="etat-sauvegarde">' + echapper(texteDerniereSauvegarde()) + '</p>' +
          '<button type="button" class="btn large" id="exporter">Enregistrer le fichier</button>' +
          (partage ? '<button type="button" class="btn secondaire large" id="partager">Envoyer le fichier (e-mail, Drive…)</button>' : '') +
          '<p class="aide">Ce fichier contient des informations de santé : ne l\'envoyez qu\'à vous-même.</p>' +
        '</section>' +
        '<section class="bloc"><h2 class="titre-section">Importer une sauvegarde</h2>' +
          '<p>Récupère les données d\'un fichier de sauvegarde. <strong>Attention :</strong> elles remplacent celles qui sont dans l\'application.</p>' +
          '<label class="btn secondaire large" for="fichier-import">Choisir le fichier…</label>' +
          '<input type="file" id="fichier-import" accept=".json,application/json" class="cache">' +
        '</section>' +
        '<section class="bloc"><h2 class="titre-section">Profils</h2>' +
          '<p>' + echapper(profils[0].prenom) + ' et ' + echapper(profils[1].prenom) + '</p>' +
          '<button type="button" class="btn secondaire large" id="prenoms">Modifier les prénoms</button>' +
        '</section>';

      var nomFichier = 'mes-rdv-sante-' + aujourdhui() + '.json';
      function apres() { noterSauvegarde().then(function () { document.querySelector('.etat-sauvegarde').textContent = texteDerniereSauvegarde(); }); }
      document.getElementById('exporter').addEventListener('click', function () {
        contenuExport().then(function (e) {
          telecharger(nomFichier, e.texte, 'application/json');
          message('Fichier de sauvegarde créé');
          apres();
        });
      });
      var bp = document.getElementById('partager');
      if (bp) bp.addEventListener('click', function () {
        contenuExport().then(function (e) {
          return partager(nomFichier, e.texte, 'application/json').then(apres);
        }).catch(function (err) {
          if (!err || err.name !== 'AbortError') message("L'envoi n'a pas pu se faire.");
        });
      });
      document.getElementById('fichier-import').addEventListener('change', function (e) {
        var f = e.target.files && e.target.files[0];
        e.target.value = '';
        if (f) importer(f);
      });
      document.getElementById('prenoms').addEventListener('click', function () { location.hash = 'profils'; });
    });
  }

  /* ---------- Écran : fiche d'un rendez-vous ---------- */

  function lienItineraire(adresse) {
    var a = encodeURIComponent(adresse.replace(/\s*\n\s*/g, ', '));
    var apple = /iPhone|iPad|iPod|Macintosh/.test(navigator.userAgent) && 'ontouchend' in document;
    return apple ? 'https://maps.apple.com/?daddr=' + a : 'https://www.google.com/maps/dir/?api=1&destination=' + a;
  }

  function texteOuVide(texte, vide) {
    return texte ? '<p class="texte-libre">' + echapper(texte) + '</p>' : '<p class="neant">' + echapper(vide) + '</p>';
  }

  function ecranFiche(id) {
    entete('Rendez-vous', true);
    ongletActif('rdv');
    return Promise.all([DB.lire('rdv', id), DB.tout('contacts')]).then(function (res) {
      var r = res[0];
      if (!r) { location.replace('#rdv'); return; }
      var contact = contactDuRdv(r, res[1]);
      var pid = profilDe(r);
      var passe = r.date < aujourdhui();
      var docs = r.documents || [];

      function compteDocs() {
        var n = docs.filter(function (d) { return d.fait; }).length;
        return n === docs.length ? 'Tout est prêt ✓' : n + ' sur ' + docs.length + ' prêt' + (n > 1 ? 's' : '');
      }

      ecran.innerHTML =
        '<section class="tete-fiche" style="--c:' + COULEURS[pid] + '">' +
          '<span class="etiquettes"><span class="etiquette">' + echapper(quandRelatif(r.date)) + '</span>' +
          '<span class="etiquette pour">' + echapper(profil(pid).prenom) + '</span></span>' +
          '<div class="jour">' + echapper(jourComplet(r.date)) + '</div>' +
          '<div class="heure">' + echapper(heureLisible(r.heure) || 'Heure à préciser') + '</div>' +
          '<h2 class="qui">' + echapper(r.medecin) + '</h2>' +
          (r.specialite ? '<div class="ou">' + echapper(r.specialite) + '</div>' : '') +
          (r.motif ? '<div class="motif">Motif : ' + echapper(r.motif) + '</div>' : '') +
        '</section>' +

        (!passe ? '<section class="bloc"><h3>Rappel</h3>' +
          '<button type="button" class="btn large" id="agenda">' + ICONE_CLOCHE + 'Ajouter à mon agenda</button>' +
          '<p class="aide">Crée un fichier pour l\'agenda du téléphone, avec une alerte la veille' + (r.heure ? ' à la même heure' : ' à 9 h') + '.</p></section>' : '') +
        (contact && numeroAppel(contact.telephone) ? '<section class="bloc"><h3>Téléphone</h3>' + boutonAppeler(contact) + '</section>' : '') +
        '<section class="bloc"><h3>Adresse</h3>' +
          (r.adresse
            ? '<p class="texte-libre">' + echapper(r.adresse) + '</p>' +
              '<a class="btn secondaire large" target="_blank" rel="noopener" href="' + echapper(lienItineraire(r.adresse)) + '">' + ICONE_CARTE + 'Itinéraire</a>' +
              '<p class="aide">Ouvre l\'application de cartes du téléphone.</p>'
            : '<p class="neant">Aucune adresse notée.</p>') +
        '</section>' +

        '<section class="bloc"><h3>Documents à apporter' + (docs.length ? ' <span class="compte" id="compte">' + compteDocs() + '</span>' : '') + '</h3>' +
          (docs.length
            ? '<ul class="coches">' + docs.map(function (d, i) {
                return '<li><label><input type="checkbox" data-doc="' + i + '"' + (d.fait ? ' checked' : '') + '><span>' + echapper(d.texte) + '</span></label></li>';
              }).join('') + '</ul>'
            : '<p class="neant">Aucun document noté.</p>') +
        '</section>' +

        '<section class="bloc"><h3>Questions à poser</h3>' + texteOuVide(r.questions, 'Aucune question notée.') + '</section>' +

        '<section class="bloc"><h3>Compte rendu</h3>' +
          texteOuVide(r.compteRendu, passe ? 'Pas encore de compte rendu.' : 'À remplir après le rendez-vous.') +
          (!r.compteRendu && passe ? '<button type="button" class="btn secondaire large" id="ecrire-cr">' + ICONE_CRAYON + 'Écrire le compte rendu</button>' : '') +
        '</section>' +

        '<div class="actions">' +
          '<button type="button" class="btn large" id="modifier">' + ICONE_CRAYON + 'Modifier</button>' +
          '<button type="button" class="btn danger large" id="supprimer">' + ICONE_POUBELLE + 'Supprimer</button>' +
        '</div>';

      ecran.querySelectorAll('[data-doc]').forEach(function (c) {
        c.addEventListener('change', function () {
          docs[+c.dataset.doc].fait = c.checked;
          r.documents = docs;
          r.modifieLe = new Date().toISOString();
          DB.enregistrer('rdv', r).then(function () {
            document.getElementById('compte').textContent = compteDocs();
          }).catch(function () { message("Désolé, l'enregistrement a échoué."); });
        });
      });
      document.getElementById('modifier').addEventListener('click', function () { location.hash = 'modifier-' + r.id; });
      var ag = document.getElementById('agenda');
      if (ag) ag.addEventListener('click', function () { ajouterAgenda(r, contact); });
      var cr = document.getElementById('ecrire-cr');
      if (cr) cr.addEventListener('click', function () { champAFocaliser = 'compteRendu'; location.hash = 'modifier-' + r.id; });
      document.getElementById('supprimer').addEventListener('click', function () {
        confirmer({
          titre: 'Supprimer ce rendez-vous ?',
          texte: r.medecin + ', ' + jourComplet(r.date) + (r.heure ? ' à ' + heureLisible(r.heure) : '') + '. Cette suppression est définitive.',
          oui: 'Oui, supprimer',
          non: 'Non, garder'
        }).then(function (oui) {
          if (!oui) return;
          DB.supprimer('rdv', r.id).then(function () {
            message('Rendez-vous supprimé');
            location.replace('#rdv');
          });
        });
      });
    });
  }

  /* ---------- Écran : formulaire d'ajout / modification ---------- */

  var SPECIALITES = ['Médecin généraliste', 'Cardiologue', 'Ophtalmologue', 'Dentiste', 'Dermatologue', 'Kinésithérapeute',
    'Laboratoire d\'analyses', 'Radiologie', 'Rhumatologue', 'ORL', 'Pharmacie', 'Infirmier', 'Pédicure-podologue', 'Hôpital'];

  function choixProfil(pid, legende) {
    return '<fieldset class="choix-profil"><legend>' + echapper(legende) + '</legend>' +
      profils.map(function (p) {
        return '<label style="--c:' + COULEURS[p.id] + ';--cp:' + PALES[p.id] + '"><input type="radio" name="profilId" value="' + p.id + '"' + (pid === p.id ? ' checked' : '') + '>' +
          '<span>' + echapper(p.prenom) + '</span></label>';
      }).join('') + '</fieldset>';
  }

  function champSpecialite(valeur) {
    return '<div class="champ"><label for="specialite">Spécialité</label>' +
      '<input type="text" id="specialite" name="specialite" list="specialites" autocomplete="off" placeholder="Ex. : Cardiologue" value="' + echapper(valeur) + '">' +
      '<datalist id="specialites">' + SPECIALITES.map(function (x) { return '<option value="' + echapper(x) + '">'; }).join('') + '</datalist></div>';
  }

  function ecranFormulaire(id) {
    entete(id ? 'Modifier' : 'Nouveau rendez-vous', true);
    ongletActif('rdv');
    var charge = id ? DB.lire('rdv', id) : Promise.resolve(null);
    return Promise.all([charge, DB.tout('contacts')]).then(function (res) {
      var r = res[0], contacts = res[1].sort(trierParNom);
      if (id && !r) { location.replace('#rdv'); return; }
      r = r || { profilId: filtre === 'p2' ? 'p2' : 'p1', date: '', heure: '', medecin: '', specialite: '', adresse: '', motif: '', documents: [], questions: '', compteRendu: '' };
      if (!id && dateAPreremplir) { r.date = dateAPreremplir; }
      dateAPreremplir = null;
      var pid = profilDe(r);
      var docsTexte = (r.documents || []).map(function (d) { return d.texte; }).join('\n');

      ecran.innerHTML =
        '<form id="form" novalidate>' +
        choixProfil(pid, 'Pour qui ?') +
        (contacts.length
          ? '<div class="champ"><label for="choix-contact">Remplir depuis mes contacts</label>' +
            '<select id="choix-contact"></select>' +
            '<input type="hidden" name="contactId" value="' + echapper(r.contactId || '') + '"></div>'
          : '<input type="hidden" name="contactId" value="">') +
        '<div class="duo">' +
          '<div class="champ" id="c-date"><label for="date">Date</label>' +
          '<input type="date" id="date" name="date" required value="' + echapper(r.date) + '"></div>' +
          '<div class="champ"><label for="heure">Heure</label>' +
          '<input type="time" id="heure" name="heure" value="' + echapper(r.heure) + '"></div>' +
        '</div>' +
        '<div class="champ" id="c-medecin"><label for="medecin">Médecin ou professionnel</label>' +
          '<input type="text" id="medecin" name="medecin" required autocomplete="off" placeholder="Ex. : Dr Martin" value="' + echapper(r.medecin) + '"></div>' +
        champSpecialite(r.specialite) +
        '<div class="champ"><label for="adresse">Adresse</label>' +
          '<textarea id="adresse" name="adresse" rows="2" style="min-height:80px" placeholder="Numéro, rue, ville">' + echapper(r.adresse) + '</textarea></div>' +
        '<div class="champ"><label for="motif">Motif</label>' +
          '<input type="text" id="motif" name="motif" autocomplete="off" placeholder="Ex. : contrôle annuel" value="' + echapper(r.motif) + '"></div>' +
        '<div class="champ"><label for="documents">Documents à apporter</label>' +
          '<span class="aide" id="aide-docs">Un document par ligne. Vous pourrez les cocher sur la fiche.</span>' +
          '<textarea id="documents" name="documents" aria-describedby="aide-docs" placeholder="Carte Vitale&#10;Ordonnance">' + echapper(docsTexte) + '</textarea></div>' +
        '<div class="champ"><label for="questions">Questions à poser</label>' +
          '<textarea id="questions" name="questions">' + echapper(r.questions) + '</textarea></div>' +
        '<div class="champ"><label for="compteRendu">Compte rendu</label>' +
          '<span class="aide" id="aide-cr">À remplir après le rendez-vous : ce qui a été dit, traitement…</span>' +
          '<textarea id="compteRendu" name="compteRendu" aria-describedby="aide-cr">' + echapper(r.compteRendu) + '</textarea></div>' +
        '<div class="actions">' +
          '<button type="submit" class="btn large">Enregistrer</button>' +
          '<button type="button" class="btn secondaire large" id="annuler">Annuler</button>' +
        '</div>' +
        '</form>';

      document.getElementById('annuler').addEventListener('click', retour);
      document.getElementById('form').addEventListener('submit', function (e) {
        e.preventDefault();
        enregistrerFormulaire(id, r);
      });

      // Liste « Remplir depuis mes contacts » : seulement les contacts du profil choisi.
      var choix = document.getElementById('choix-contact');
      var f = document.getElementById('form');
      function remplirChoix() {
        var p = f.elements.profilId.value;
        var siens = contacts.filter(function (c) { return profilDe(c) === p; });
        choix.innerHTML = '<option value="">' + (siens.length ? '— Choisir un contact —' : '(aucun contact pour ' + echapper(profil(p).prenom) + ')') + '</option>' +
          siens.map(function (c) {
            return '<option value="' + echapper(c.id) + '"' + (c.id === f.elements.contactId.value ? ' selected' : '') + '>' +
              echapper(c.nom + (c.specialite ? ' — ' + c.specialite : '')) + '</option>';
          }).join('');
        choix.disabled = !siens.length;
      }
      if (choix) {
        remplirChoix();
        f.querySelectorAll('input[name=profilId]').forEach(function (x) {
          x.addEventListener('change', function () { f.elements.contactId.value = ''; remplirChoix(); });
        });
        choix.addEventListener('change', function () {
          var c = contacts.filter(function (x) { return x.id === choix.value; })[0];
          f.elements.contactId.value = c ? c.id : '';
          if (!c) return;
          f.elements.medecin.value = c.nom;
          f.elements.specialite.value = c.specialite || '';
          f.elements.adresse.value = c.adresse || '';
          message('Rempli avec ' + c.nom);
        });
        f.elements.medecin.addEventListener('input', function () { f.elements.contactId.value = ''; choix.value = ''; });
      }
      if (champAFocaliser) {
        var c = document.getElementById(champAFocaliser);
        champAFocaliser = null;
        if (c) { c.scrollIntoView({ block: 'center' }); c.focus(); }
      } else if (!id) {
        document.getElementById(r.date ? 'heure' : 'date').focus();
      }
    });
  }

  function signalerErreur(idChamp, texte) {
    var c = document.getElementById('c-' + idChamp);
    c.classList.add('invalide');
    var span = document.createElement('span');
    span.className = 'erreur';
    span.textContent = texte;
    c.appendChild(span);
  }

  function enregistrerFormulaire(id, ancien) {
    var f = document.getElementById('form');
    f.querySelectorAll('.erreur').forEach(function (e) { e.remove(); });
    f.querySelectorAll('.invalide').forEach(function (e) { e.classList.remove('invalide'); });

    var v = function (nom) { return f.elements[nom].value.trim(); };
    var ok = true;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v('date'))) { signalerErreur('date', 'Indiquez la date.'); ok = false; }
    if (!v('medecin')) { signalerErreur('medecin', 'Indiquez le nom du médecin.'); ok = false; }
    if (!ok) { f.querySelector('.invalide input').focus(); return; }

    // On garde les cases déjà cochées pour les documents inchangés.
    var dejaFaits = {};
    (ancien.documents || []).forEach(function (d) { if (d.fait) dejaFaits[d.texte] = true; });
    var documents = v('documents').split('\n').map(function (l) { return l.trim(); }).filter(Boolean)
      .map(function (t) { return { texte: t, fait: !!dejaFaits[t] }; });

    var maintenant = new Date().toISOString();
    var rdv = {
      id: id || DB.nouvelId(),
      profilId: f.elements.profilId.value === 'p2' ? 'p2' : 'p1',
      contactId: f.elements.contactId.value || '',
      date: v('date'),
      heure: v('heure'),
      medecin: v('medecin'),
      specialite: v('specialite'),
      adresse: v('adresse'),
      motif: v('motif'),
      documents: documents,
      questions: v('questions'),
      compteRendu: v('compteRendu'),
      creeLe: ancien.creeLe || maintenant,
      modifieLe: maintenant
    };
    DB.enregistrer('rdv', rdv).then(function () {
      message(id ? 'Rendez-vous modifié' : 'Rendez-vous ajouté');
      if (id && dejaNavigue) history.back();          // retour à la fiche
      else if (id) location.replace('#fiche-' + id);
      else if (dejaNavigue) history.back();         // retour à la liste ou au calendrier
      else location.hash = 'rdv';
    }).catch(function () {
      message("Désolé, l'enregistrement a échoué.");
    });
  }

  /* ---------- Écran : prénoms des profils ---------- */

  function ecranProfils(accueil) {
    entete(accueil ? 'Bienvenue' : 'Profils', !accueil);
    ongletActif('rdv');
    ecran.innerHTML =
      (accueil ? '<p class="intro">Cette application peut suivre les rendez-vous de <strong>deux personnes</strong>. ' +
        'Indiquez leurs prénoms. Vous pourrez les changer plus tard.</p>' : '') +
      '<form id="form-profils" novalidate>' +
      profils.map(function (p, i) {
        return '<div class="champ profil-champ" style="--c:' + COULEURS[p.id] + '">' +
          '<label for="prenom-' + p.id + '"><span class="pastille" aria-hidden="true"></span>Prénom du profil ' + (i + 1) + '</label>' +
          '<input type="text" id="prenom-' + p.id + '" maxlength="20" autocomplete="off" placeholder="' + (i ? 'Ex. : Marie' : 'Ex. : Jean') + '" value="' +
          echapper(profilsConfigures ? p.prenom : '') + '"></div>';
      }).join('') +
      '<div class="actions"><button type="submit" class="btn large">' + (accueil ? 'Commencer' : 'Enregistrer') + '</button>' +
      (accueil ? '' : '<button type="button" class="btn secondaire large" id="annuler">Annuler</button>') + '</div>' +
      '</form>';
    var annuler = document.getElementById('annuler');
    if (annuler) annuler.addEventListener('click', retour);
    document.getElementById('form-profils').addEventListener('submit', function (e) {
      e.preventDefault();
      profils = profils.map(function (p, i) {
        var val = document.getElementById('prenom-' + p.id).value.trim();
        return { id: p.id, prenom: val || 'Profil ' + (i + 1) };
      });
      profilsConfigures = true;
      DB.enregistrer('reglages', { id: 'profils', liste: profils }).then(function () {
        message('Prénoms enregistrés');
        if (accueil) router();
        else retour();
      });
    });
    return Promise.resolve();
  }

  /* ---------- Exemples fictifs (pour essayer) ---------- */

  function chargerExemples() {
    var j = aujourdhui();
    var exemples = [
      { p: 'p1', date: decaler(j, 3), heure: '10:30', medecin: 'Dr Sophie Lambert', specialite: 'Médecin généraliste', adresse: '12 rue des Tilleuls, 69003 Lyon', motif: 'Renouvellement d\'ordonnance', documents: ['Carte Vitale', 'Ordonnance en cours'], questions: 'Vaccin contre la grippe cette année ?\nDouleur à l\'épaule droite depuis un mois' },
      { p: 'p2', date: decaler(j, 6), heure: '15:00', medecin: 'Dr Claire Fontaine', specialite: 'Dermatologue', adresse: '7 rue Garibaldi, 69006 Lyon', motif: 'Contrôle des grains de beauté', documents: ['Carte Vitale', 'Carte de mutuelle'], questions: '' },
      { p: 'p1', date: decaler(j, 12), heure: '14:15', medecin: 'Dr Karim Benali', specialite: 'Ophtalmologue', adresse: 'Clinique du Parc, 155 boulevard Stalingrad, 69006 Lyon', motif: 'Contrôle de la vue', documents: ['Carte Vitale', 'Lunettes actuelles', 'Carte de mutuelle'], questions: '' },
      { p: 'p2', date: decaler(j, 12), heure: '09:00', medecin: 'Cabinet dentaire Morel', specialite: 'Dentiste', adresse: '4 place Bellecour, 69002 Lyon', motif: 'Détartrage', documents: ['Carte Vitale'], questions: '' },
      { p: 'p1', date: decaler(j, 47), heure: '', medecin: 'Laboratoire Bioanalyse', specialite: 'Laboratoire d\'analyses', adresse: '30 avenue Jean Jaurès, 69007 Lyon', motif: 'Prise de sang à jeun', documents: ['Ordonnance du Dr Lambert'], questions: '' },
      { p: 'p1', date: decaler(j, -18), heure: '11:00', medecin: 'Dr Anne Rousseau', specialite: 'Cardiologue', adresse: 'Hôpital Saint-Joseph, 20 quai Claude Bernard, 69007 Lyon', motif: 'Bilan annuel', documents: ['Électrocardiogramme 2025'], questions: 'Faut-il continuer le traitement ?', compteRendu: 'Tension correcte. Continuer le traitement. Revoir dans un an.' },
      { p: 'p2', date: decaler(j, -64), heure: '16:45', medecin: 'Marc Dubois', specialite: 'Kinésithérapeute', adresse: '8 rue Paul Bert, 69003 Lyon', motif: 'Séance genou', documents: [], questions: '' }
    ];
    var maintenant = new Date().toISOString();
    Promise.all(exemples.map(function (e, i) {
      return DB.enregistrer('rdv', {
        id: 'exemple' + i + DB.nouvelId(), profilId: e.p, date: e.date, heure: e.heure, medecin: e.medecin, specialite: e.specialite,
        adresse: e.adresse, motif: e.motif,
        documents: e.documents.map(function (t) { return { texte: t, fait: false }; }),
        questions: e.questions, compteRendu: e.compteRendu || '', creeLe: maintenant, modifieLe: maintenant
      });
    }).concat([
      { p: 'p1', nom: 'Dr Sophie Lambert', specialite: 'Médecin généraliste', telephone: '04 78 00 00 01', adresse: '12 rue des Tilleuls, 69003 Lyon' },
      { p: 'p1', nom: 'Dr Karim Benali', specialite: 'Ophtalmologue', telephone: '04 78 00 00 02', adresse: 'Clinique du Parc, 155 boulevard Stalingrad, 69006 Lyon' },
      { p: 'p1', nom: 'Pharmacie des Tilleuls', specialite: 'Pharmacie', telephone: '04 78 00 00 03', adresse: '14 rue des Tilleuls, 69003 Lyon' },
      { p: 'p2', nom: 'Dr Sophie Lambert', specialite: 'Médecin généraliste', telephone: '04 78 00 00 01', adresse: '12 rue des Tilleuls, 69003 Lyon' },
      { p: 'p2', nom: 'Dr Claire Fontaine', specialite: 'Dermatologue', telephone: '04 78 00 00 04', adresse: '7 rue Garibaldi, 69006 Lyon' },
      { p: 'p2', nom: 'Cabinet dentaire Morel', specialite: 'Dentiste', telephone: '', adresse: '4 place Bellecour, 69002 Lyon' }
    ].map(function (c, i) {
      return DB.enregistrer('contacts', {
        id: 'exemple-contact' + i + DB.nouvelId(), profilId: c.p, nom: c.nom, specialite: c.specialite,
        telephone: c.telephone, adresse: c.adresse, creeLe: maintenant, modifieLe: maintenant
      });
    }))).then(function () {
      message('Exemples ajoutés');
      router();
    });
  }

  /* ---------- Aiguillage entre écrans ---------- */

  function router() {
    if (fermerConfirmation) fermerConfirmation();
    var h = location.hash.replace('#', '') || 'rdv';
    var rendu;
    if (!profilsConfigures) rendu = ecranProfils(true);
    else if (h === 'nouveau') rendu = ecranFormulaire(null);
    else if (h.indexOf('fiche-') === 0) rendu = ecranFiche(h.slice(6));
    else if (h.indexOf('modifier-') === 0) rendu = ecranFormulaire(h.slice(9));
    else if (h === 'profils') rendu = ecranProfils(false);
    else if (h === 'sauvegarde') rendu = ecranSauvegarde();
    else if (h === 'calendrier') rendu = ecranCalendrier();
    else if (h === 'contacts') rendu = ecranContacts();
    else if (h === 'contact-nouveau') rendu = ecranFormulaireContact(null);
    else if (h.indexOf('contact-') === 0) rendu = ecranFormulaireContact(h.slice(8));
    else rendu = ecranListe();
    window.scrollTo(0, 0);
    return rendu;
  }

  window.addEventListener('hashchange', function () {
    dejaNavigue = true;
    router();
  });

  DB.pret().then(function (persistant) {
    if (!persistant) document.getElementById('avertissement').hidden = false;
    // Demande au navigateur de ne pas effacer les données de lui-même.
    if (persistant && navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(function () {});
    return chargerReglages();
  }).then(router);
})();
