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
 *   #agenda-commun  échange des rendez-vous avec un autre téléphone
 *   #ordonnances-ID (contact) / #ordonnance-ID / #ordonnance-nouvelle / #ordonnance-modifier-ID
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
    return Promise.all([DB.lire('reglages', 'profils'), DB.lire('reglages', 'filtre'), DB.lire('reglages', 'sauvegarde'),
      DB.lire('reglages', 'supprimes'), DB.lire('reglages', 'echange')]).then(function (res) {
      if (res[3] && Array.isArray(res[3].ids)) supprimes = res[3].ids;
      if (res[4]) dernierEchange = { envoye: res[4].envoye || '', recu: res[4].recu || '' };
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

  // Oui / Non. Renvoie true ou false.
  function confirmer(options) {
    return choisir({
      titre: options.titre, texte: options.texte, defaut: 'non',
      boutons: [{ r: 'oui', texte: options.oui, classe: 'danger-plein' }, { r: 'non', texte: options.non, classe: 'secondaire' }]
    }).then(function (r) { return r === 'oui'; });
  }

  // Information simple avec un seul bouton.
  function informer(titreBoite, texte) {
    return choisir({ titre: titreBoite, texte: texte, defaut: 'ok', boutons: [{ r: 'ok', texte: "D'accord", classe: '' }] });
  }

  // Fenêtre avec plusieurs choix. Renvoie la valeur du bouton touché, ou null si on ferme.
  function choisir(options) {
    return new Promise(function (resolve) {
      var fond = document.createElement('div');
      fond.className = 'voile';
      fond.innerHTML =
        '<div class="boite" role="alertdialog" aria-modal="true" aria-labelledby="boite-titre" aria-describedby="boite-texte">' +
        '<h2 id="boite-titre">' + echapper(options.titre) + '</h2>' +
        '<p id="boite-texte">' + echapper(options.texte) + '</p>' +
        '<div class="actions">' + options.boutons.map(function (b) {
          return '<button type="button" class="btn large ' + b.classe + '" data-r="' + b.r + '">' + echapper(b.texte) + '</button>';
        }).join('') + '</div></div>';
      var avant = document.activeElement;
      function fermer(reponse) {
        document.removeEventListener('keydown', clavier);
        fond.remove();
        fermerConfirmation = null;
        if (avant && avant.focus) avant.focus();
        resolve(reponse);
      }
      function clavier(e) { if (e.key === 'Escape') fermer(null); }
      fond.addEventListener('click', function (e) {
        if (e.target === fond) fermer(null);
        var b = e.target.closest('[data-r]');
        if (b) fermer(b.dataset.r);
      });
      document.addEventListener('keydown', clavier);
      document.body.appendChild(fond);
      fermerConfirmation = function () { fermer(null); };
      fond.querySelector('[data-r="' + options.defaut + '"]').focus();   // par prudence : choix le moins risqué sélectionné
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
          '<button type="button" class="lien" id="recevoir">Recevoir les rendez-vous d\'un autre téléphone</button><br>' +
          '<button type="button" class="lien" id="recuperer">Nouveau téléphone ? Récupérer une sauvegarde</button><br>' +
          '<button type="button" class="lien" id="prenoms">Prénoms des profils : ' + echapper(profils[0].prenom) + ' et ' + echapper(profils[1].prenom) + '</button>' +
          '</div>';
        document.getElementById('ajouter').addEventListener('click', function () { location.hash = 'nouveau'; });
        document.getElementById('exemples').addEventListener('click', chargerExemples);
        document.getElementById('recuperer').addEventListener('click', function () { location.hash = 'sauvegarde'; });
        document.getElementById('recevoir').addEventListener('click', function () { location.hash = 'agenda-commun'; });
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
      html += '<button type="button" class="btn secondaire large" id="agenda-commun" style="margin-top:28px">' + ICONE_PARTAGE + 'Agenda commun : échanger les rendez-vous</button>' +
        '<p style="text-align:center;margin-top:12px"><button type="button" class="lien" id="prenoms">Sauvegarde, installation et profils</button></p>';

      ecran.innerHTML = html;
      document.getElementById('ajouter').addEventListener('click', function () { location.hash = 'nouveau'; });
      document.getElementById('prenoms').addEventListener('click', function () { location.hash = 'sauvegarde'; });
      document.getElementById('agenda-commun').addEventListener('click', function () { location.hash = 'agenda-commun'; });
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
        detail +
        '<button type="button" class="btn secondaire large" id="agenda-commun" style="margin-top:20px">' + ICONE_PARTAGE + 'Agenda commun : échanger les rendez-vous</button>';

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
      document.getElementById('agenda-commun').addEventListener('click', function () { location.hash = 'agenda-commun'; });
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

  var ICONE_MAIL = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5.5" width="18" height="13" rx="2"/><path d="M3.5 7l8.5 6 8.5-6"/></svg>';

  // Lieux d'exercice d'un soignant : le principal, et un 2e s'il est rempli.
  function lieux(c) {
    var deux = !!(c.adresse2 || c.telephone2);
    var l = [{ n: 1, nom: c.nomLieu1 || (deux ? 'Lieu principal' : ''), adresse: c.adresse || '', telephone: c.telephone || '' }];
    if (deux) l.push({ n: 2, nom: c.nomLieu2 || '2e lieu', adresse: c.adresse2 || '', telephone: c.telephone2 || '' });
    return l;
  }

  // Lieu correspondant à une adresse (celle d'un rendez-vous), sinon le lieu principal.
  function lieuPourAdresse(c, adresse) {
    var a = normaliser(adresse);
    var l = lieux(c);
    return l.filter(function (x) { return a && normaliser(x.adresse) === a; })[0] || l[0];
  }

  function boutonAppeler(tel, libelle) {
    if (!tel || !numeroAppel(tel)) return '';
    return '<a class="btn large appeler" href="tel:' + echapper(numeroAppel(tel)) + '">' + ICONE_TEL +
      '<span>Appeler ' + echapper(tel) + (libelle ? '<small>' + echapper(libelle) + '</small>' : '') + '</span></a>';
  }

  function boutonEmail(email) {
    if (!email) return '';
    return '<a class="btn secondaire large" href="mailto:' + echapper(email) + '">' + ICONE_MAIL +
      '<span>Écrire un e-mail<small>' + echapper(email) + '</small></span></a>';
  }

  function carteContact(c, nbOrdo) {
    var pid = profilDe(c);
    return '<li class="contact" style="--c:' + COULEURS[pid] + '">' +
      '<div class="contact-tete"><div><h3>' + echapper(c.nom) + '</h3>' +
      (c.specialite ? '<div class="sp">' + echapper(c.specialite) + '</div>' : '') + '</div>' + badgeProfil(pid) + '</div>' +
      lieux(c).map(function (l, i, tous) {
        return '<div class="lieu' + (tous.length > 1 ? ' plusieurs' : '') + '">' +
          (tous.length > 1 ? '<h4>' + echapper(l.nom) + '</h4>' : '') +
          (l.adresse ? '<p class="texte-libre">' + echapper(l.adresse) + '</p>' : '') +
          (l.telephone ? boutonAppeler(l.telephone) : (tous.length > 1 || !c.email ? '<p class="neant">Pas de numéro noté.</p>' : '')) +
          (l.adresse ? '<a class="btn secondaire large" target="_blank" rel="noopener" href="' + echapper(lienItineraire(l.adresse)) + '">' + ICONE_CARTE + 'Itinéraire</a>' : '') +
          '</div>';
      }).join('') +
      boutonEmail(c.email) +
      '<div class="contact-actions">' +
        '<button type="button" class="btn secondaire" data-modifier="' + echapper(c.id) + '">' + ICONE_CRAYON + 'Modifier</button>' +
        '<button type="button" class="btn secondaire bouton-ordo" data-ordonnances="' + echapper(c.id) + '">' + ICONE_DOC + 'Ordonnances (' + (nbOrdo || 0) + ')</button>' +
      '</div></li>';
  }

  function ecranContacts() {
    entete('Contacts', false);
    ongletActif('contacts');
    return Promise.all([DB.tout('contacts'), DB.tout('ordonnances')]).then(function (res) {
      var tous = res[0], nbOrdo = compterParContact(res[1]);
      var html = '<div class="deux-boutons"><button type="button" class="btn large" id="ajouter-contact">' + ICONE_PLUS + 'Ajouter un contact</button>' +
        '<button type="button" class="btn secondaire large" id="scanner">' + ICONE_PHOTO + 'Scanner une ordonnance</button></div>' + barreFiltre();
      var groupes = filtre === 'tous' ? profils : [profil(filtre)];
      groupes.forEach(function (p) {
        var liste = tous.filter(function (c) { return profilDe(c) === p.id; }).sort(trierParNom);
        html += '<h2 class="mois titre-carnet" style="--c:' + COULEURS[p.id] + '"><span class="pastille" aria-hidden="true"></span>Contacts de ' + echapper(p.prenom) +
          ' <span class="compte">(' + liste.length + ')</span></h2>';
        html += liste.length
          ? '<ul class="liste">' + liste.map(function (c) { return carteContact(c, nbOrdo[c.id]); }).join('') + '</ul>'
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
      ecran.querySelectorAll('[data-ordonnances]').forEach(function (b) {
        b.addEventListener('click', function () { location.hash = 'ordonnances-' + b.dataset.ordonnances; });
      });
      document.getElementById('scanner').addEventListener('click', function () {
        ordonnanceAPreremplir = { profilId: filtre === 'p2' ? 'p2' : 'p1' };
        location.hash = 'ordonnance-nouvelle';
      });
    });
  }

  function ecranFormulaireContact(id) {
    entete(id ? 'Modifier le contact' : 'Nouveau contact', true);
    ongletActif('contacts');
    return (id ? DB.lire('contacts', id) : Promise.resolve(null)).then(function (c) {
      if (id && !c) { location.replace('#contacts'); return; }
      c = c || { profilId: filtre === 'p2' ? 'p2' : 'p1', nom: '', specialite: '', telephone: '', adresse: '', email: '' };
      var aDeuxLieux = !!(c.adresse2 || c.telephone2 || c.nomLieu2);
      var pourOrdonnance = !!(contactAPreremplir && contactAPreremplir.pourOrdonnance);
      if (!id && contactAPreremplir) {
        ['profilId', 'nom', 'specialite', 'adresse'].forEach(function (k) { c[k] = contactAPreremplir[k] || c[k]; });
      }
      contactAPreremplir = null;
      var pid = profilDe(c);
      ecran.innerHTML =
        '<form id="form" novalidate>' +
        choixProfil(pid, 'Contact de') +
        '<div class="champ" id="c-nom"><label for="nom">Nom</label>' +
          '<input type="text" id="nom" name="nom" required autocomplete="off" placeholder="Ex. : Dr Martin" value="' + echapper(c.nom) + '"></div>' +
        champSpecialite(c.specialite) +
        '<div class="champ" id="c-email"><label for="email">Adresse e-mail</label>' +
          '<input type="email" id="email" name="email" inputmode="email" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Ex. : secretariat@cabinet.fr" value="' + echapper(c.email) + '"></div>' +
        '<fieldset class="groupe-lieu"><legend id="titre-lieu1">' + (aDeuxLieux ? 'Lieu principal' : 'Lieu d\'exercice') + '</legend>' +
          '<div class="champ" id="c-nomLieu1"' + (aDeuxLieux ? '' : ' hidden') + '><label for="nomLieu1">Nom du lieu (facultatif)</label>' +
            '<input type="text" id="nomLieu1" name="nomLieu1" autocomplete="off" placeholder="Ex. : Cabinet" value="' + echapper(c.nomLieu1) + '"></div>' +
          '<div class="champ" id="c-telephone"><label for="telephone">Téléphone</label>' +
            '<input type="tel" id="telephone" name="telephone" inputmode="tel" autocomplete="off" placeholder="Ex. : 04 78 00 00 00" value="' + echapper(c.telephone) + '"></div>' +
          '<div class="champ"><label for="adresse">Adresse</label>' +
            '<textarea id="adresse" name="adresse" rows="2" style="min-height:80px" placeholder="Numéro, rue, ville">' + echapper(c.adresse) + '</textarea></div>' +
        '</fieldset>' +
        '<button type="button" class="btn secondaire large" id="ajouter-lieu2"' + (aDeuxLieux ? ' hidden' : '') + '>' + ICONE_PLUS + 'Ajouter un 2e lieu d\'exercice</button>' +
        '<fieldset class="groupe-lieu" id="lieu2"' + (aDeuxLieux ? '' : ' hidden') + '><legend>2e lieu d\'exercice</legend>' +
          '<div class="champ"><label for="nomLieu2">Nom du lieu (facultatif)</label>' +
            '<input type="text" id="nomLieu2" name="nomLieu2" autocomplete="off" placeholder="Ex. : Clinique du Parc" value="' + echapper(c.nomLieu2) + '"></div>' +
          '<div class="champ" id="c-telephone2"><label for="telephone2">Téléphone</label>' +
            '<input type="tel" id="telephone2" name="telephone2" inputmode="tel" autocomplete="off" placeholder="Ex. : 04 78 00 00 00" value="' + echapper(c.telephone2) + '"></div>' +
          '<div class="champ"><label for="adresse2">Adresse</label>' +
            '<textarea id="adresse2" name="adresse2" rows="2" style="min-height:80px" placeholder="Numéro, rue, ville">' + echapper(c.adresse2) + '</textarea></div>' +
          '<button type="button" class="btn danger large" id="retirer-lieu2">Retirer ce 2e lieu</button>' +
        '</fieldset>' +
        '<div class="actions">' +
          '<button type="submit" class="btn large">Enregistrer</button>' +
          '<button type="button" class="btn secondaire large" id="annuler">Annuler</button>' +
          (id ? '<button type="button" class="btn danger large" id="supprimer">' + ICONE_POUBELLE + 'Supprimer ce contact</button>' : '') +
        '</div></form>';

      document.getElementById('annuler').addEventListener('click', retour);
      if (!id) document.getElementById('nom').focus();
      function afficherLieu2(oui) {
        document.getElementById('lieu2').hidden = !oui;
        document.getElementById('ajouter-lieu2').hidden = oui;
        document.getElementById('c-nomLieu1').hidden = !oui;
        document.getElementById('titre-lieu1').textContent = oui ? 'Lieu principal' : 'Lieu d\'exercice';
      }
      document.getElementById('ajouter-lieu2').addEventListener('click', function () {
        afficherLieu2(true);
        document.getElementById('nomLieu2').focus();
      });
      document.getElementById('retirer-lieu2').addEventListener('click', function () {
        ['nomLieu2', 'telephone2', 'adresse2'].forEach(function (n) { document.getElementById(n).value = ''; });
        afficherLieu2(false);
        document.getElementById('ajouter-lieu2').focus();
      });
      document.getElementById('form').addEventListener('submit', function (e) {
        e.preventDefault();
        var f = e.target;
        f.querySelectorAll('.erreur').forEach(function (x) { x.remove(); });
        f.querySelectorAll('.invalide').forEach(function (x) { x.classList.remove('invalide'); });
        var v = function (nom) { return f.elements[nom].value.trim(); };
        var ok = true;
        if (!v('nom')) { signalerErreur('nom', 'Indiquez le nom.'); ok = false; }
        if (v('telephone') && numeroAppel(v('telephone')).replace('+', '').length < 4) { signalerErreur('telephone', 'Ce numéro semble incomplet.'); ok = false; }
        if (v('telephone2') && numeroAppel(v('telephone2')).replace('+', '').length < 4) { signalerErreur('telephone2', 'Ce numéro semble incomplet.'); ok = false; }
        if (v('email') && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v('email'))) { signalerErreur('email', 'Cette adresse e-mail semble incomplète.'); ok = false; }
        if (!ok) { f.querySelector('.invalide input').focus(); return; }
        var deuxLieux = !!(v('telephone2') || v('adresse2'));
        var maintenant = new Date().toISOString();
        var idContact = id || DB.nouvelId();
        if (!id && pourOrdonnance) dernierContactCree = idContact;   // sera choisi au retour dans l'ordonnance
        DB.enregistrer('contacts', {
          id: idContact,
          profilId: f.elements.profilId.value === 'p2' ? 'p2' : 'p1',
          nom: v('nom'), specialite: v('specialite'), email: v('email'),
          nomLieu1: deuxLieux ? v('nomLieu1') : '', telephone: v('telephone'), adresse: v('adresse'),
          nomLieu2: deuxLieux ? v('nomLieu2') : '', telephone2: deuxLieux ? v('telephone2') : '', adresse2: deuxLieux ? v('adresse2') : '',
          creeLe: c.creeLe || maintenant, modifieLe: maintenant
        }).then(function () {
          message(id ? 'Contact modifié' : 'Contact ajouté');
          if (dejaNavigue) history.back(); else location.replace('#contacts');
        }).catch(function () { message("Désolé, l'enregistrement a échoué."); });
      });
      var sup = document.getElementById('supprimer');
      if (sup) sup.addEventListener('click', function () {
        DB.tout('ordonnances').then(function (ordos) {
          var siennes = ordos.filter(function (o) { return o.contactId === c.id; });
          return confirmer({
            titre: 'Supprimer ce contact ?',
            texte: c.nom + (c.specialite ? ', ' + c.specialite : '') + '. Les rendez-vous déjà notés ne seront pas effacés.' +
              (siennes.length === 1 ? ' ATTENTION : son ordonnance sera aussi supprimée.' : siennes.length > 1 ? ' ATTENTION : ses ' + siennes.length + ' ordonnances seront aussi supprimées.' : ''),
            oui: 'Oui, supprimer', non: 'Non, garder'
          }).then(function (oui) { return oui ? siennes : null; });
        }).then(function (siennes) {
          if (!siennes) return;
          Promise.all(siennes.map(function (o) { return DB.supprimer('ordonnances', o.id); })).then(function () {
            return DB.supprimer('contacts', c.id);
          }).then(function () {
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
    if (contact) {
      var tel = lieuPourAdresse(contact, r.adresse).telephone || contact.telephone || contact.telephone2;
      if (tel) description.push('Téléphone : ' + tel);
      if (contact.email) description.push('E-mail : ' + contact.email);
    }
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

  // Photo → texte (pour le fichier de sauvegarde), et l'inverse.
  function versTexte(blob) {
    return new Promise(function (resolve, reject) {
      var l = new FileReader();
      l.onload = function () { resolve(l.result); };
      l.onerror = function () { reject(l.error); };
      l.readAsDataURL(blob);
    });
  }

  var FORMAT_PAGE = /^data:(image\/(?:jpeg|png|webp)|application\/pdf);base64,([A-Za-z0-9+/=]+)$/;
  function versBlob(texte) {
    var m = FORMAT_PAGE.exec(texte);
    if (!m) return null;
    var binaire = atob(m[2]);
    var octets = new Uint8Array(binaire.length);
    for (var i = 0; i < binaire.length; i++) octets[i] = binaire.charCodeAt(i);
    return { type: m[1], blob: new Blob([octets], { type: m[1] }) };
  }

  function pluriel(n, mot) { return n + ' ' + mot + (n > 1 ? 's' : ''); }

  function resumeContenu(nRdv, nContacts, nOrdos) {
    return nRdv + ' rendez-vous, ' + pluriel(nContacts, 'contact') + ' et ' + pluriel(nOrdos, 'ordonnance');
  }

  function contenuExport(avecTexte) {
    return Promise.all([DB.tout('rdv'), DB.tout('contacts'), DB.tout('ordonnances')]).then(function (res) {
      var resultat = { nom: resumeContenu(res[0].length, res[1].length, res[2].length) };
      if (!avecTexte) return resultat;
      return Promise.all(res[2].map(function (o) {
        return Promise.all((o.pages || []).map(function (p) { return versTexte(p.blob); })).then(function (pages) {
          return { id: o.id, profilId: o.profilId, contactId: o.contactId, date: o.date, note: o.note, pages: pages, creeLe: o.creeLe, modifieLe: o.modifieLe };
        });
      })).then(function (ordos) {
        resultat.texte = JSON.stringify({
          application: 'mes-rdv-sante', format: 2, exporteLe: new Date().toISOString(),
          profils: profils, rdv: res[0], contacts: res[1], ordonnances: ordos
        });
        return resultat;
      });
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
        telephone: chaine(c.telephone), adresse: chaine(c.adresse), email: chaine(c.email), nomLieu1: chaine(c.nomLieu1),
        nomLieu2: chaine(c.nomLieu2), telephone2: chaine(c.telephone2), adresse2: chaine(c.adresse2),
        creeLe: chaine(c.creeLe), modifieLe: chaine(c.modifieLe)
      };
    });
    var lesProfils = Array.isArray(d.profils) && d.profils.length === 2
      ? [{ id: 'p1', prenom: chaine(d.profils[0].prenom).slice(0, 20) || 'Profil 1' }, { id: 'p2', prenom: chaine(d.profils[1].prenom).slice(0, 20) || 'Profil 2' }]
      : null;
    var ordonnances = (Array.isArray(d.ordonnances) ? d.ordonnances : []).filter(function (o) {
      return o && o.id && o.contactId && /^\d{4}-\d{2}-\d{2}$/.test(o.date) && Array.isArray(o.pages);
    }).map(function (o) {
      return {
        id: chaine(o.id), profilId: pid(o.profilId), contactId: chaine(o.contactId), date: o.date, note: chaine(o.note),
        pages: o.pages.map(function (t) { return typeof t === 'string' ? versBlob(t) : null; }).filter(Boolean),
        creeLe: chaine(o.creeLe), modifieLe: chaine(o.modifieLe)
      };
    }).filter(function (o) { return o.pages.length; });
    return { rdv: rdv, contacts: contacts, ordonnances: ordonnances, profils: lesProfils, exporteLe: chaine(d.exporteLe) };
  }

  function importer(fichier) {
    var lecteur = new FileReader();
    lecteur.onload = function () {
      if (/"type"\s*:\s*"agenda"/.test(lecteur.result.slice(0, 200))) {
        message('Ce fichier contient seulement des rendez-vous : ouvrez « Agenda commun » pour le recevoir.');
        return;
      }
      var d = lireSauvegarde(lecteur.result);
      if (!d) { message("Ce fichier n'est pas une sauvegarde de l'application."); return; }
      var date = d.exporteLe && !isNaN(new Date(d.exporteLe)) ? ' du ' + fmtJourComplet.format(new Date(d.exporteLe)) : '';
      confirmer({
        titre: 'Remplacer vos données ?',
        texte: 'Le fichier' + date + ' contient ' + resumeContenu(d.rdv.length, d.contacts.length, d.ordonnances.length) +
          '. Toutes les données actuelles de l\'application seront remplacées par celles du fichier.',
        oui: 'Oui, remplacer', non: 'Non, annuler'
      }).then(function (oui) {
        if (!oui) return;
        Promise.all([DB.vider('rdv'), DB.vider('contacts'), DB.vider('ordonnances')]).then(function () {
          var ecritures = d.rdv.map(function (r) { return DB.enregistrer('rdv', r); })
            .concat(d.contacts.map(function (c) { return DB.enregistrer('contacts', c); }))
            .concat(d.ordonnances.map(function (o) { return DB.enregistrer('ordonnances', o); }));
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
    entete('Sauvegarde et réglages', true);
    ongletActif('rdv');
    // Le fichier est préparé dès l'ouverture : sur iPhone, le partage doit partir aussitôt le bouton touché.
    var exportPret = null;
    var preparation = contenuExport(true).then(function (e) { exportPret = e; return e; });
    function obtenirExport() { return exportPret ? Promise.resolve(exportPret) : preparation; }
    return contenuExport().then(function (exp) {
      var partage = peutPartagerFichier();
      ecran.innerHTML =
        '<section class="bloc"><h2 class="titre-section">Exporter mes données</h2>' +
          '<p>Crée un fichier avec tous vos rendez-vous, contacts et ordonnances (' + echapper(exp.nom) + '). ' +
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
        blocInstallation() +
        '<section class="bloc"><h2 class="titre-section">Profils</h2>' +
          '<p>' + echapper(profils[0].prenom) + ' et ' + echapper(profils[1].prenom) + '</p>' +
          '<button type="button" class="btn secondaire large" id="prenoms">Modifier les prénoms</button>' +
        '</section>';

      var nomFichier = 'mes-rdv-sante-' + aujourdhui() + '.json';
      function apres() { noterSauvegarde().then(function () { document.querySelector('.etat-sauvegarde').textContent = texteDerniereSauvegarde(); }); }
      document.getElementById('exporter').addEventListener('click', function () {
        obtenirExport().then(function (e) {
          telecharger(nomFichier, e.texte, 'application/json');
          message('Fichier de sauvegarde créé');
          apres();
        });
      });
      var bp = document.getElementById('partager');
      if (bp) bp.addEventListener('click', function () {
        obtenirExport().then(function (e) {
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
      var bi = document.getElementById('installer');
      if (bi) bi.addEventListener('click', function () {
        if (!invitationInstallation) return;
        invitationInstallation.prompt();
        invitationInstallation.userChoice.then(function () { invitationInstallation = null; bi.hidden = true; });
      });
    });
  }

  /* ---------- Ordonnances (photos ou PDF), rangées par soignant ---------- */
  /*
   * Une ordonnance : { id, profilId, contactId, date, note, pages: [{ type, blob }] }
   * Le soignant est obligatoirement un contact du profil : c'est ce qui permet
   * de retrouver l'historique des ordonnances de chaque soignant.
   */

  var ICONE_PHOTO = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>';
  var ICONE_DOC = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6"/></svg>';
  var ICONE_PARTAGE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15V4M8 8l4-4 4 4M5 13v7h14v-7"/></svg>';

  var urlsTemporaires = [];        // adresses d'images à libérer en changeant d'écran
  var ordonnanceAPreremplir = null; // { profilId, contactId, date } quand on scanne depuis un contact ou un rendez-vous
  var contactAPreremplir = null;    // { profilId, nom, specialite, adresse } pour créer un contact depuis un rendez-vous
  var dernierContactCree = null;    // pour le sélectionner au retour dans le formulaire d'ordonnance
  var brouillon = null;             // formulaire d'ordonnance en cours (garde les photos si on part ajouter un soignant)

  function urlImage(blob) {
    var u = URL.createObjectURL(blob);
    urlsTemporaires.push(u);
    return u;
  }

  function libererImages() {
    urlsTemporaires.forEach(function (u) { URL.revokeObjectURL(u); });
    urlsTemporaires = [];
  }

  function estPdf(page) { return page.type === 'application/pdf'; }

  // Réduit une photo (2000 px maximum, JPEG) pour ne pas remplir le téléphone. Les PDF sont gardés tels quels.
  function preparerFichier(fichier) {
    if (fichier.type === 'application/pdf') return Promise.resolve({ type: 'application/pdf', blob: fichier });
    if (!/^image\//.test(fichier.type)) return Promise.reject(new Error('type'));
    return new Promise(function (resolve) {
      var img = new Image();
      var u = URL.createObjectURL(fichier);
      img.onload = function () {
        var max = 2000;
        var echelle = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
        var canvas = document.createElement('canvas');
        canvas.width = Math.round(img.naturalWidth * echelle);
        canvas.height = Math.round(img.naturalHeight * echelle);
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        URL.revokeObjectURL(u);
        canvas.toBlob(function (blob) {
          resolve(blob ? { type: 'image/jpeg', blob: blob } : { type: fichier.type, blob: fichier });
        }, 'image/jpeg', 0.85);
      };
      img.onerror = function () { URL.revokeObjectURL(u); resolve({ type: fichier.type, blob: fichier }); };
      img.src = u;
    });
  }

  function vignette(page) {
    return estPdf(page)
      ? '<span class="vignette-pdf">' + ICONE_DOC + 'PDF</span>'
      : '<img src="' + urlImage(page.blob) + '" alt="">';
  }

  function trierOrdonnances(a, b) { return (b.date + b.creeLe).localeCompare(a.date + a.creeLe); }

  function compterParContact(ordonnances) {
    var n = {};
    ordonnances.forEach(function (o) { n[o.contactId] = (n[o.contactId] || 0) + 1; });
    return n;
  }

  function nbPages(o) {
    var n = (o.pages || []).length;
    return n + ' page' + (n > 1 ? 's' : '');
  }

  /* Visionneuse plein écran */
  var fermerVisionneuse = null;
  function ouvrirVisionneuse(blob) {
    var fond = document.createElement('div');
    fond.className = 'visionneuse';
    fond.setAttribute('role', 'dialog');
    fond.setAttribute('aria-modal', 'true');
    fond.setAttribute('aria-label', 'Ordonnance en grand');
    fond.innerHTML = '<div class="visionneuse-barre">' +
      '<button type="button" class="btn secondaire" data-v="zoom">Agrandir</button>' +
      '<button type="button" class="btn" data-v="fermer">Fermer</button></div>' +
      '<div class="visionneuse-image"><img src="' + urlImage(blob) + '" alt="Ordonnance"></div>';
    function fermer() { document.removeEventListener('keydown', clavier); fond.remove(); fermerVisionneuse = null; }
    function clavier(e) { if (e.key === 'Escape') fermer(); }
    fond.addEventListener('click', function (e) {
      var b = e.target.closest('[data-v]');
      if (!b) return;
      if (b.dataset.v === 'fermer') fermer();
      else { var g = fond.classList.toggle('agrandi'); b.textContent = g ? 'Réduire' : 'Agrandir'; }
    });
    document.addEventListener('keydown', clavier);
    document.body.appendChild(fond);
    fermerVisionneuse = fermer;
    fond.querySelector('[data-v=fermer]').focus();
  }

  function nomFichierPage(o, contact, i, page) {
    return 'ordonnance-' + o.date + '-' + nomSimple(contact ? contact.nom : 'soignant') + ((o.pages || []).length > 1 ? '-' + (i + 1) : '') +
      (estPdf(page) ? '.pdf' : '.jpg');
  }

  function envoyerOrdonnance(o, contact) {
    var fichiers = (o.pages || []).map(function (p, i) { return new File([p.blob], nomFichierPage(o, contact, i, p), { type: p.type }); });
    var peut = false;
    try { peut = !!(navigator.canShare && navigator.canShare({ files: fichiers })); } catch (e) { peut = false; }
    if (peut) {
      navigator.share({ files: fichiers, title: 'Ordonnance' }).catch(function (err) {
        if (!err || err.name !== 'AbortError') message("L'envoi n'a pas pu se faire.");
      });
    } else {
      (o.pages || []).forEach(function (p, i) { telecharger(nomFichierPage(o, contact, i, p), p.blob, p.type); });
      message('Fichier enregistré');
    }
  }

  /* Écran : historique des ordonnances d'un soignant */
  function ecranOrdonnancesContact(contactId) {
    entete('Ordonnances', true);
    ongletActif('contacts');
    return Promise.all([DB.lire('contacts', contactId), DB.tout('ordonnances')]).then(function (res) {
      var c = res[0];
      if (!c) { location.replace('#contacts'); return; }
      var pid = profilDe(c);
      var liste = res[1].filter(function (o) { return o.contactId === c.id; }).sort(trierOrdonnances);
      ecran.innerHTML =
        '<section class="tete-fiche" style="--c:' + COULEURS[pid] + '">' +
          '<span class="etiquettes"><span class="etiquette pour">' + echapper(profil(pid).prenom) + '</span></span>' +
          '<h2 class="qui">' + echapper(c.nom) + '</h2>' +
          (c.specialite ? '<div class="ou">' + echapper(c.specialite) + '</div>' : '') +
          '<div class="motif">' + liste.length + ' ordonnance' + (liste.length > 1 ? 's' : '') + '</div>' +
        '</section>' +
        '<button type="button" class="btn large" id="scanner" style="margin:16px 0">' + ICONE_PHOTO + 'Scanner une ordonnance</button>' +
        (liste.length
          ? '<ul class="liste">' + liste.map(function (o) {
              return '<li><button type="button" class="carte-ordo" data-ordo="' + echapper(o.id) + '">' +
                '<span class="vignette">' + vignette(o.pages[0]) + '</span>' +
                '<span><span class="heure" style="display:block">' + echapper(fmtJourComplet.format(versDate(o.date))) + '</span>' +
                (o.note ? '<span class="note-ordo">' + echapper(o.note) + '</span>' : '') +
                '<span class="sp" style="display:block">' + nbPages(o) + '</span></span></button></li>';
            }).join('') + '</ul>'
          : '<p class="neant">Aucune ordonnance pour ce soignant.</p>');
      document.getElementById('scanner').addEventListener('click', function () {
        ordonnanceAPreremplir = { profilId: pid, contactId: c.id, date: aujourdhui() };
        location.hash = 'ordonnance-nouvelle';
      });
      ecran.querySelectorAll('[data-ordo]').forEach(function (b) {
        b.addEventListener('click', function () { location.hash = 'ordonnance-' + b.dataset.ordo; });
      });
    });
  }

  /* Écran : une ordonnance */
  function ecranOrdonnance(id) {
    entete('Ordonnance', true);
    ongletActif('contacts');
    return DB.lire('ordonnances', id).then(function (o) {
      if (!o) { location.replace('#contacts'); return; }
      return DB.lire('contacts', o.contactId).then(function (c) {
        var pid = profilDe(o);
        ecran.innerHTML =
          '<section class="tete-fiche" style="--c:' + COULEURS[pid] + '">' +
            '<span class="etiquettes"><span class="etiquette">Ordonnance</span><span class="etiquette pour">' + echapper(profil(pid).prenom) + '</span></span>' +
            '<div class="jour">' + echapper(fmtJourComplet.format(versDate(o.date))) + '</div>' +
            '<h2 class="qui">' + echapper(c ? c.nom : 'Soignant supprimé') + '</h2>' +
            (c && c.specialite ? '<div class="ou">' + echapper(c.specialite) + '</div>' : '') +
            (o.note ? '<div class="motif texte-libre">' + echapper(o.note) + '</div>' : '') +
          '</section>' +
          '<div class="pages-ordo">' + o.pages.map(function (p, i) {
            return estPdf(p)
              ? '<a class="btn secondaire large" target="_blank" rel="noopener" href="' + urlImage(p.blob) + '">' + ICONE_DOC + 'Ouvrir le PDF' + (o.pages.length > 1 ? ' (page ' + (i + 1) + ')' : '') + '</a>'
              : '<button type="button" class="page-ordo" data-page="' + i + '" aria-label="Voir la page ' + (i + 1) + ' en grand"><img src="' + urlImage(p.blob) + '" alt="Ordonnance, page ' + (i + 1) + '"></button>';
          }).join('') + '</div>' +
          '<p class="aide centre">Touchez une photo pour la voir en grand.</p>' +
          '<div class="actions">' +
            '<button type="button" class="btn large" id="envoyer">' + ICONE_PARTAGE + 'Envoyer ou enregistrer</button>' +
            '<button type="button" class="btn secondaire large" id="modifier">' + ICONE_CRAYON + 'Modifier</button>' +
            '<button type="button" class="btn danger large" id="supprimer">' + ICONE_POUBELLE + 'Supprimer</button>' +
          '</div>';
        ecran.querySelectorAll('[data-page]').forEach(function (b) {
          b.addEventListener('click', function () { ouvrirVisionneuse(o.pages[+b.dataset.page].blob); });
        });
        document.getElementById('envoyer').addEventListener('click', function () { envoyerOrdonnance(o, c); });
        document.getElementById('modifier').addEventListener('click', function () { location.hash = 'ordonnance-modifier-' + o.id; });
        document.getElementById('supprimer').addEventListener('click', function () {
          confirmer({
            titre: 'Supprimer cette ordonnance ?',
            texte: 'Ordonnance du ' + fmtJourComplet.format(versDate(o.date)) + (c ? ' (' + c.nom + ')' : '') + '. Cette suppression est définitive.',
            oui: 'Oui, supprimer', non: 'Non, garder'
          }).then(function (oui) {
            if (!oui) return;
            DB.supprimer('ordonnances', o.id).then(function () {
              message('Ordonnance supprimée');
              if (dejaNavigue) history.back(); else location.replace('#contacts');
            });
          });
        });
      });
    });
  }

  /* Écran : ajout / modification d'une ordonnance */
  function ecranFormulaireOrdonnance(id) {
    entete(id ? 'Modifier l\'ordonnance' : 'Nouvelle ordonnance', true);
    ongletActif('contacts');
    var cle = id || 'nouvelle';
    return Promise.all([id ? DB.lire('ordonnances', id) : Promise.resolve(null), DB.tout('contacts')]).then(function (res) {
      if (id && !res[0]) { location.replace('#contacts'); return; }
      var contacts = res[1].sort(trierParNom);

      // Reprise du brouillon (retour après ajout d'un soignant), sinon ordonnance existante, sinon nouvelle.
      if (!brouillon || brouillon.cle !== cle) {
        var o = res[0];
        var pre = ordonnanceAPreremplir || {};
        brouillon = o
          ? { cle: cle, profilId: profilDe(o), contactId: o.contactId, date: o.date, note: o.note || '', pages: o.pages.slice(), creeLe: o.creeLe }
          : { cle: cle, profilId: pre.profilId || (filtre === 'p2' ? 'p2' : 'p1'), contactId: pre.contactId || '', date: pre.date || aujourdhui(), note: '', pages: [] };
      }
      ordonnanceAPreremplir = null;
      if (dernierContactCree) {
        var nouveau = contacts.filter(function (c) { return c.id === dernierContactCree; })[0];
        if (nouveau) { brouillon.profilId = profilDe(nouveau); brouillon.contactId = nouveau.id; }
        dernierContactCree = null;
      }
      var b = brouillon;

      ecran.innerHTML =
        '<form id="form" novalidate>' +
        choixProfil(b.profilId, 'Pour qui ?') +
        '<div class="champ" id="c-soignant"><label for="soignant">Soignant qui a fait l\'ordonnance</label>' +
          '<select id="soignant" name="soignant"></select>' +
          '<button type="button" class="lien" id="nouveau-soignant" style="justify-self:start;margin:0">Il n\'est pas dans la liste ? Ajouter un soignant</button></div>' +
        '<div class="champ" id="c-date"><label for="date">Date de l\'ordonnance</label>' +
          '<input type="date" id="date" name="date" value="' + echapper(b.date) + '"></div>' +
        '<div class="champ" id="c-pages"><span class="lib">Photos de l\'ordonnance</span>' +
          '<div class="vignettes" id="vignettes"></div>' +
          '<p class="aide" id="traitement" hidden>Préparation de la photo…</p>' +
          '<label class="btn large" for="photo">' + ICONE_PHOTO + 'Prendre en photo</label>' +
          '<input type="file" id="photo" accept="image/*" capture="environment" class="cache">' +
          '<label class="btn secondaire large" for="fichier">' + ICONE_DOC + 'Choisir une photo ou un PDF</label>' +
          '<input type="file" id="fichier" accept="image/*,application/pdf" multiple class="cache">' +
          '<span class="aide">Plusieurs pages ? Reprenez une photo pour chaque page. Posez l\'ordonnance à plat, bien éclairée.</span></div>' +
        '<div class="champ"><label for="note">Note</label>' +
          '<textarea id="note" name="note" placeholder="Ex. : traitement tension, 3 mois, renouvelable">' + echapper(b.note) + '</textarea></div>' +
        '<div class="actions">' +
          '<button type="submit" class="btn large">Enregistrer</button>' +
          '<button type="button" class="btn secondaire large" id="annuler">Annuler</button>' +
        '</div></form>';

      var f = document.getElementById('form');
      var choix = document.getElementById('soignant');

      function remplirSoignants() {
        var siens = contacts.filter(function (c) { return profilDe(c) === b.profilId; });
        if (!siens.some(function (c) { return c.id === b.contactId; })) b.contactId = '';
        choix.innerHTML = '<option value="">' + (siens.length ? '— Choisir le soignant —' : '(aucun contact pour ' + echapper(profil(b.profilId).prenom) + ')') + '</option>' +
          siens.map(function (c) {
            return '<option value="' + echapper(c.id) + '"' + (c.id === b.contactId ? ' selected' : '') + '>' + echapper(c.nom + (c.specialite ? ' — ' + c.specialite : '')) + '</option>';
          }).join('');
      }

      function afficherPages() {
        if (b.pages.length) {
          var cp = document.getElementById('c-pages');
          cp.classList.remove('invalide');
          cp.querySelectorAll('.erreur').forEach(function (x) { x.remove(); });
        }
        document.getElementById('vignettes').innerHTML = b.pages.length
          ? b.pages.map(function (p, i) {
              return '<div class="vignette-page"><span class="vignette">' + vignette(p) + '</span>' +
                '<button type="button" class="btn danger petit" data-retirer="' + i + '">Retirer</button></div>';
            }).join('')
          : '<p class="neant" style="margin:0">Aucune photo pour l\'instant.</p>';
        document.querySelectorAll('[data-retirer]').forEach(function (x) {
          x.addEventListener('click', function () { b.pages.splice(+x.dataset.retirer, 1); afficherPages(); });
        });
      }

      function ajouterFichiers(liste) {
        var fichiers = Array.prototype.slice.call(liste || []);
        if (!fichiers.length) return;
        var t = document.getElementById('traitement');
        t.hidden = false;
        fichiers.reduce(function (suite, fichier) {
          return suite.then(function () {
            return preparerFichier(fichier).then(function (page) { b.pages.push(page); })
              .catch(function () { message('Ce fichier n\'est ni une photo ni un PDF.'); });
          });
        }, Promise.resolve()).then(function () { t.hidden = true; afficherPages(); });
      }

      remplirSoignants();
      afficherPages();
      f.querySelectorAll('input[name=profilId]').forEach(function (x) {
        x.addEventListener('change', function () { b.profilId = x.value; remplirSoignants(); });
      });
      choix.addEventListener('change', function () { b.contactId = choix.value; });
      f.elements.date.addEventListener('change', function () { b.date = f.elements.date.value; });
      f.elements.note.addEventListener('input', function () { b.note = f.elements.note.value; });
      ['photo', 'fichier'].forEach(function (nom) {
        document.getElementById(nom).addEventListener('change', function (e) { ajouterFichiers(e.target.files); e.target.value = ''; });
      });
      document.getElementById('nouveau-soignant').addEventListener('click', function () {
        contactAPreremplir = { profilId: b.profilId, pourOrdonnance: true };
        location.hash = 'contact-nouveau';
      });
      document.getElementById('annuler').addEventListener('click', function () { brouillon = null; retour(); });

      f.addEventListener('submit', function (e) {
        e.preventDefault();
        f.querySelectorAll('.erreur').forEach(function (x) { x.remove(); });
        f.querySelectorAll('.invalide').forEach(function (x) { x.classList.remove('invalide'); });
        var ok = true;
        if (!b.contactId) { signalerErreur('soignant', 'Choisissez le soignant.'); ok = false; }
        if (!/^\d{4}-\d{2}-\d{2}$/.test(b.date)) { signalerErreur('date', 'Indiquez la date.'); ok = false; }
        if (!b.pages.length) { signalerErreur('pages', 'Ajoutez au moins une photo.'); ok = false; }
        if (!ok) { f.querySelector('.invalide').scrollIntoView({ block: 'center' }); return; }
        var maintenant = new Date().toISOString();
        var ordo = {
          id: id || DB.nouvelId(), profilId: b.profilId, contactId: b.contactId, date: b.date, note: b.note.trim(),
          pages: b.pages, creeLe: b.creeLe || maintenant, modifieLe: maintenant
        };
        DB.enregistrer('ordonnances', ordo).then(function () {
          brouillon = null;
          message(id ? 'Ordonnance modifiée' : 'Ordonnance enregistrée');
          if (id && dejaNavigue) history.back();
          else location.replace('#ordonnances-' + ordo.contactId);
        }).catch(function () { message("Désolé, l'enregistrement a échoué. Le téléphone est peut-être plein."); });
      });
    });
  }

  /* ---------- Agenda commun : échange des rendez-vous entre deux téléphones ---------- */
  /*
   * Chaque téléphone garde ses données. Pour avoir un agenda commun, on s'envoie
   * un fichier ne contenant QUE les rendez-vous (par AirDrop, Messages…), et le
   * téléphone qui le reçoit les AJOUTE aux siens :
   *  - rendez-vous absent : ajouté ;
   *  - déjà présent (même identifiant, ou même personne + date + heure + médecin) :
   *    on garde la version modifiée le plus récemment ;
   *  - supprimé sur l'autre téléphone : supprimé ici aussi (liste des suppressions
   *    gardée dans les réglages) ;
   *  - rien d'autre n'est effacé ; contacts et ordonnances ne sont pas concernés.
   * Les profils sont reconnus par leur prénom (si l'autre téléphone les a mis dans l'autre ordre).
   */

  var supprimes = [];          // identifiants des rendez-vous supprimés sur ce téléphone
  var dernierEchange = {};     // { envoye: date ISO, recu: date ISO }

  function noterSuppression(id) {
    if (supprimes.indexOf(id) < 0) supprimes.push(id);
    supprimes = supprimes.slice(-1000);
    return DB.enregistrer('reglages', { id: 'supprimes', ids: supprimes });
  }

  function noterEchange(sens) {
    dernierEchange[sens] = new Date().toISOString();
    return DB.enregistrer('reglages', { id: 'echange', envoye: dernierEchange.envoye || '', recu: dernierEchange.recu || '' });
  }

  function normaliser(t) {
    return String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  }

  function cleRdv(r) { return profilDe(r) + '|' + r.date + '|' + (r.heure || '') + '|' + normaliser(r.medecin); }

  function contenuAgenda() {
    return DB.tout('rdv').then(function (rdv) {
      return JSON.stringify({
        application: 'mes-rdv-sante', type: 'agenda', format: 1, exporteLe: new Date().toISOString(),
        profils: profils, rdv: rdv, supprimes: supprimes
      });
    });
  }

  // Lit un fichier d'agenda (ou une sauvegarde complète, dont on ne prend que les rendez-vous).
  function lireAgenda(texte) {
    var d;
    try { d = JSON.parse(texte); } catch (e) { return null; }
    if (!d || d.application !== 'mes-rdv-sante' || !Array.isArray(d.rdv)) return null;
    var propre = lireSauvegarde(JSON.stringify({ application: 'mes-rdv-sante', rdv: d.rdv, contacts: [], ordonnances: [], profils: d.profils }));
    if (!propre) return null;
    propre.supprimes = (Array.isArray(d.supprimes) ? d.supprimes : []).map(chaine).filter(Boolean);
    return propre;
  }

  // Correspondance des profils du fichier vers ceux de ce téléphone, d'après les prénoms.
  function correspondanceProfils(profilsFichier) {
    var r = { p1: 'p1', p2: 'p2', inverse: false, inconnus: false };
    if (!profilsFichier) return r;
    var f1 = normaliser(profilsFichier[0].prenom), f2 = normaliser(profilsFichier[1].prenom);
    var l1 = normaliser(profils[0].prenom), l2 = normaliser(profils[1].prenom);
    if (f1 !== f2 && f1 === l2 && f2 === l1) { r.p1 = 'p2'; r.p2 = 'p1'; r.inverse = true; }
    else if (f1 !== l1 && f2 !== l2 && f1 !== l2 && f2 !== l1) r.inconnus = true;
    return r;
  }

  function fusionnerAgenda(d) {
    var corr = correspondanceProfils(d.profils);
    return Promise.all([DB.tout('rdv'), DB.tout('contacts')]).then(function (res) {
      var bilan = { ajoutes: 0, misAJour: 0, supprimes: 0, dejaLa: 0, corr: corr };
      var ecritures = [];
      var parId = {}, parCle = {};
      res[0].forEach(function (r) { parId[r.id] = r; parCle[cleRdv(r)] = r; });
      var contactsIci = {};
      res[1].forEach(function (c) { contactsIci[c.id] = true; });

      // 1. Suppressions faites sur l'autre téléphone
      d.supprimes.forEach(function (id) {
        if (parId[id]) {
          delete parCle[cleRdv(parId[id])];
          delete parId[id];
          ecritures.push(DB.supprimer('rdv', id));
          bilan.supprimes++;
        }
        if (supprimes.indexOf(id) < 0) supprimes.push(id);
      });

      // 2. Ajouts et modifications
      d.rdv.forEach(function (r0) {
        if (supprimes.indexOf(r0.id) >= 0) return;          // supprimé ici ou là-bas : on ne le fait pas revenir
        var r = Object.assign({}, r0, {
          profilId: corr[profilDe(r0)],
          contactId: contactsIci[r0.contactId] ? r0.contactId : ''   // les contacts ne sont pas échangés
        });
        var local = parId[r.id] || parCle[cleRdv(r)];
        if (!local) {
          ecritures.push(DB.enregistrer('rdv', r));
          parId[r.id] = r; parCle[cleRdv(r)] = r;
          bilan.ajoutes++;
        } else if (String(r.modifieLe || '') > String(local.modifieLe || '')) {
          var maj = Object.assign({}, r, { id: local.id, creeLe: local.creeLe || r.creeLe, contactId: r.contactId || local.contactId || '' });
          ecritures.push(DB.enregistrer('rdv', maj));
          parId[local.id] = maj; parCle[cleRdv(maj)] = maj;
          bilan.misAJour++;
        } else {
          bilan.dejaLa++;
        }
      });
      supprimes = supprimes.slice(-1000);
      ecritures.push(DB.enregistrer('reglages', { id: 'supprimes', ids: supprimes }));
      return Promise.all(ecritures).then(function () { return bilan; });
    });
  }

  function texteBilanAgenda(b, d) {
    var lignes = [];
    lignes.push(b.ajoutes ? b.ajoutes + ' rendez-vous ajouté' + (b.ajoutes > 1 ? 's' : '') : 'Aucun nouveau rendez-vous');
    if (b.misAJour) lignes.push(b.misAJour + ' mis à jour');
    if (b.supprimes) lignes.push(b.supprimes + ' supprimé' + (b.supprimes > 1 ? 's' : '') + ' (effacé' + (b.supprimes > 1 ? 's' : '') + ' sur l\'autre téléphone)');
    if (b.dejaLa) lignes.push(b.dejaLa + ' déjà à jour');
    var texte = lignes.join(', ') + '.';
    if (b.corr.inconnus && d.profils) {
      texte += ' Attention : les prénoms du fichier (' + d.profils[0].prenom + ' et ' + d.profils[1].prenom +
        ') ne sont pas ceux de ce téléphone. Les rendez-vous de « ' + d.profils[0].prenom + ' » ont été mis chez ' + profils[0].prenom +
        ' et ceux de « ' + d.profils[1].prenom + ' » chez ' + profils[1].prenom + '.';
    }
    return texte;
  }

  function texteDate(iso, vide) {
    if (!iso) return vide;
    var n = joursDepuis(iso);
    return n === 0 ? "aujourd'hui" : n === 1 ? 'hier' : 'il y a ' + n + ' jours';
  }

  function ecranAgendaCommun() {
    entete('Agenda commun', true);
    ongletActif('rdv');
    var fichierPret = null;
    var preparation = contenuAgenda().then(function (t) { fichierPret = t; return t; });
    function obtenir() { return fichierPret ? Promise.resolve(fichierPret) : preparation; }
    var nomFichier = 'agenda-rdv-sante-' + aujourdhui() + '.json';
    var partage = peutPartagerFichier();

    ecran.innerHTML =
      '<p class="intro">Pour voir les rendez-vous de vous deux sur chaque téléphone, échangez-les de temps en temps : ' +
      'chacun envoie ses rendez-vous à l\'autre. Ils s\'<strong>ajoutent</strong> à ceux qui sont déjà là, rien n\'est effacé. ' +
      'Les modifications et les suppressions sont aussi transmises.</p>' +
      '<section class="bloc"><h2 class="titre-section">1. Envoyer mes rendez-vous</h2>' +
        '<p>Choisissez <strong>AirDrop</strong> puis l\'autre iPhone (ou Messages).</p>' +
        (partage
          ? '<button type="button" class="btn large" id="envoyer-agenda">' + ICONE_PARTAGE + 'Envoyer mes rendez-vous</button>'
          : '<button type="button" class="btn large" id="enregistrer-agenda">' + ICONE_PARTAGE + 'Enregistrer le fichier à envoyer</button>') +
        '<p class="aide">Dernier envoi : ' + echapper(texteDate(dernierEchange.envoye, 'jamais')) + '.</p>' +
      '</section>' +
      '<section class="bloc"><h2 class="titre-section">2. Recevoir des rendez-vous</h2>' +
        '<p>Sur l\'iPhone qui reçoit : acceptez l\'AirDrop (le fichier va dans l\'app <strong>Fichiers</strong>, dossier Téléchargements), ' +
        'puis touchez ce bouton et choisissez le fichier.</p>' +
        '<label class="btn secondaire large" for="fichier-agenda">' + ICONE_DOC + 'Recevoir des rendez-vous…</label>' +
        '<input type="file" id="fichier-agenda" accept=".json,application/json" class="cache">' +
        '<p class="aide">Dernière réception : ' + echapper(texteDate(dernierEchange.recu, 'jamais')) + '.</p>' +
      '</section>' +
      '<section class="bloc"><h2 class="titre-section">Bon à savoir</h2>' +
        '<ul class="etapes">' +
        '<li>Donnez les <strong>mêmes prénoms</strong> aux deux profils sur les deux téléphones (actuellement : ' + echapper(profils[0].prenom) + ' et ' + echapper(profils[1].prenom) + ').</li>' +
        '<li>Seuls les rendez-vous sont échangés : chacun garde ses contacts et ses ordonnances.</li>' +
        '<li>Pour être à jour des deux côtés, faites l\'échange <strong>dans les deux sens</strong>.</li>' +
        '</ul></section>';

    function apresEnvoi() { noterEchange('envoye'); }
    var be = document.getElementById('envoyer-agenda');
    if (be) be.addEventListener('click', function () {
      obtenir().then(function (t) { return partager(nomFichier, t, 'application/json'); }).then(apresEnvoi).catch(function (err) {
        if (!err || err.name !== 'AbortError') message("L'envoi n'a pas pu se faire.");
      });
    });
    var bf = document.getElementById('enregistrer-agenda');
    if (bf) bf.addEventListener('click', function () {
      obtenir().then(function (t) { telecharger(nomFichier, t, 'application/json'); message('Fichier enregistré'); apresEnvoi(); });
    });
    document.getElementById('fichier-agenda').addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!f) return;
      var lecteur = new FileReader();
      lecteur.onload = function () {
        var d = lireAgenda(lecteur.result);
        if (!d) { message("Ce fichier ne contient pas de rendez-vous de l'application."); return; }
        fusionnerAgenda(d).then(function (bilan) {
          noterEchange('recu');
          return informer('Rendez-vous reçus', texteBilanAgenda(bilan, d));
        }).then(function () { location.hash = 'rdv'; })
          .catch(function () { message('Désolé, la réception a échoué.'); });
      };
      lecteur.onerror = function () { message('Impossible de lire ce fichier.'); };
      lecteur.readAsText(f);
    });
    return Promise.resolve();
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
    return Promise.all([DB.lire('rdv', id), DB.tout('contacts'), DB.tout('ordonnances')]).then(function (res) {
      var r = res[0];
      if (!r) { location.replace('#rdv'); return; }
      var contact = contactDuRdv(r, res[1]);
      var nbOrdoContact = contact ? (res[2] || []).filter(function (o) { return o.contactId === contact.id; }).length : 0;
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
        (function () {
          if (!contact) return '';
          var l = lieux(contact), ici = lieuPourAdresse(contact, r.adresse);
          var ordre = [ici].concat(l.filter(function (x) { return x.n !== ici.n; }));
          var boutons = ordre.map(function (x) { return boutonAppeler(x.telephone, l.length > 1 ? x.nom : ''); }).join('');
          return (boutons || contact.email) ? '<section class="bloc"><h3>Contacter ' + echapper(contact.nom) + '</h3>' + boutons + boutonEmail(contact.email) + '</section>' : '';
        })() +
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

        '<section class="bloc"><h3>Ordonnances</h3>' +
          (contact
            ? '<button type="button" class="btn secondaire large" id="scanner-ordo">' + ICONE_PHOTO + 'Scanner une ordonnance</button>' +
              (nbOrdoContact ? '<button type="button" class="btn secondaire large" id="voir-ordos">' + ICONE_DOC + 'Ordonnances de ' + echapper(contact.nom) + ' (' + nbOrdoContact + ')</button>' : '')
            : '<p>Pour ranger les ordonnances de ce soignant, ajoutez-le d\'abord à vos contacts.</p>' +
              '<button type="button" class="btn secondaire large" id="creer-contact">' + ICONE_PLUS + 'Ajouter à mes contacts</button>') +
        '</section>' +
        '<div class="actions">' +
          '<button type="button" class="btn large" id="modifier">' + ICONE_CRAYON + 'Modifier</button>' +
          '<button type="button" class="btn danger large" id="supprimer">' + ICONE_POUBELLE + 'Supprimer</button>' +
        '</div>';

      var bs = document.getElementById('scanner-ordo');
      if (bs) bs.addEventListener('click', function () {
        ordonnanceAPreremplir = { profilId: pid, contactId: contact.id, date: r.date <= aujourdhui() ? r.date : aujourdhui() };
        location.hash = 'ordonnance-nouvelle';
      });
      var bv = document.getElementById('voir-ordos');
      if (bv) bv.addEventListener('click', function () { location.hash = 'ordonnances-' + contact.id; });
      var bc = document.getElementById('creer-contact');
      if (bc) bc.addEventListener('click', function () {
        contactAPreremplir = { profilId: pid, nom: r.medecin, specialite: r.specialite, adresse: r.adresse };
        location.hash = 'contact-nouveau';
      });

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
            return noterSuppression(r.id);   // pour que la suppression passe aussi sur l'autre téléphone
          }).then(function () {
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
            var l = lieux(c);
            var ici = c.id === f.elements.contactId.value ? lieuPourAdresse(c, f.elements.adresse.value) : null;
            return l.map(function (x) {
              return '<option value="' + echapper(c.id + '|' + x.n) + '"' + (ici && ici.n === x.n ? ' selected' : '') + '>' +
                echapper(c.nom + (l.length > 1 ? ' — ' + x.nom : (c.specialite ? ' — ' + c.specialite : ''))) + '</option>';
            }).join('');
          }).join('');
        choix.disabled = !siens.length;
      }
      if (choix) {
        remplirChoix();
        f.querySelectorAll('input[name=profilId]').forEach(function (x) {
          x.addEventListener('change', function () { f.elements.contactId.value = ''; remplirChoix(); });
        });
        choix.addEventListener('change', function () {
          var morceaux = choix.value.split('|');
          var c = contacts.filter(function (x) { return x.id === morceaux[0]; })[0];
          f.elements.contactId.value = c ? c.id : '';
          if (!c) return;
          var lieu = lieux(c).filter(function (x) { return String(x.n) === morceaux[1]; })[0] || lieux(c)[0];
          f.elements.medecin.value = c.nom;
          f.elements.specialite.value = c.specialite || '';
          f.elements.adresse.value = lieu.adresse || '';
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

  // Dessine une fausse ordonnance (clairement marquée comme exemple) pour le Dr Lambert du profil 1.
  function ajouterOrdonnanceExemple() {
    return DB.tout('contacts').then(function (contacts) {
      var c = contacts.filter(function (x) { return x.profilId === 'p1' && x.nom === 'Dr Sophie Lambert'; })[0];
      if (!c) return;
      var canvas = document.createElement('canvas');
      canvas.width = 900; canvas.height = 1270;
      var g = canvas.getContext('2d');
      g.fillStyle = '#fff'; g.fillRect(0, 0, 900, 1270);
      g.fillStyle = '#1d2b4a'; g.font = 'bold 40px sans-serif'; g.fillText('Dr Sophie Lambert', 60, 100);
      g.font = '28px sans-serif'; g.fillText('Médecine générale', 60, 145); g.fillText('12 rue des Tilleuls, 69003 Lyon', 60, 185);
      g.fillRect(60, 215, 780, 3);
      g.font = '30px sans-serif'; g.fillText('Lyon, le ' + fmtJourComplet.format(versDate(decaler(aujourdhui(), -18))), 380, 290);
      g.font = 'bold 34px sans-serif'; g.fillText('M. Jean (exemple)', 60, 380);
      g.font = '32px sans-serif';
      ['Paracétamol 1 g : 1 comprimé si douleur,', 'maximum 3 par jour, pendant 5 jours', '', 'Renouvelable 3 mois'].forEach(function (l, i) { g.fillText(l, 90, 500 + i * 52); });
      g.save(); g.translate(450, 900); g.rotate(-0.3);
      g.fillStyle = 'rgba(184,64,30,.35)'; g.font = 'bold 76px sans-serif'; g.textAlign = 'center'; g.fillText('EXEMPLE FICTIF', 0, 0);
      g.restore();
      return new Promise(function (resolve) { canvas.toBlob(resolve, 'image/jpeg', 0.85); }).then(function (blob) {
        if (!blob) return;
        var maintenant = new Date().toISOString();
        return DB.enregistrer('ordonnances', {
          id: 'exemple-ordo' + DB.nouvelId(), profilId: 'p1', contactId: c.id, date: decaler(aujourdhui(), -18),
          note: 'Exemple fictif : traitement de 5 jours', pages: [{ type: 'image/jpeg', blob: blob }], creeLe: maintenant, modifieLe: maintenant
        });
      });
    });
  }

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
      { p: 'p1', nom: 'Dr Karim Benali', specialite: 'Ophtalmologue', telephone: '04 78 00 00 02', adresse: 'Clinique du Parc, 155 boulevard Stalingrad, 69006 Lyon',
        email: 'cabinet.benali@example.com', nomLieu1: 'Clinique du Parc', nomLieu2: 'Cabinet de Villeurbanne', telephone2: '04 78 00 00 05', adresse2: '10 cours Émile Zola, 69100 Villeurbanne' },
      { p: 'p1', nom: 'Pharmacie des Tilleuls', specialite: 'Pharmacie', telephone: '04 78 00 00 03', adresse: '14 rue des Tilleuls, 69003 Lyon' },
      { p: 'p2', nom: 'Dr Sophie Lambert', specialite: 'Médecin généraliste', telephone: '04 78 00 00 01', adresse: '12 rue des Tilleuls, 69003 Lyon' },
      { p: 'p2', nom: 'Dr Claire Fontaine', specialite: 'Dermatologue', telephone: '04 78 00 00 04', adresse: '7 rue Garibaldi, 69006 Lyon' },
      { p: 'p2', nom: 'Cabinet dentaire Morel', specialite: 'Dentiste', telephone: '', adresse: '4 place Bellecour, 69002 Lyon' }
    ].map(function (c, i) {
      return DB.enregistrer('contacts', {
        id: 'exemple-contact' + i + DB.nouvelId(), profilId: c.p, nom: c.nom, specialite: c.specialite,
        telephone: c.telephone, adresse: c.adresse, email: c.email || '', nomLieu1: c.nomLieu1 || '',
        nomLieu2: c.nomLieu2 || '', telephone2: c.telephone2 || '', adresse2: c.adresse2 || '', creeLe: maintenant, modifieLe: maintenant
      });
    }))).then(ajouterOrdonnanceExemple).then(function () {
      message('Exemples ajoutés');
      router();
    });
  }

  /* ---------- Aiguillage entre écrans ---------- */

  function router() {
    if (fermerConfirmation) fermerConfirmation();
    if (fermerVisionneuse) fermerVisionneuse();
    libererImages();
    var h = location.hash.replace('#', '') || 'rdv';
    var rendu;
    if (!profilsConfigures) rendu = ecranProfils(true);
    else if (h === 'nouveau') rendu = ecranFormulaire(null);
    else if (h.indexOf('fiche-') === 0) rendu = ecranFiche(h.slice(6));
    else if (h.indexOf('modifier-') === 0) rendu = ecranFormulaire(h.slice(9));
    else if (h === 'profils') rendu = ecranProfils(false);
    else if (h === 'sauvegarde') rendu = ecranSauvegarde();
    else if (h === 'agenda-commun') rendu = ecranAgendaCommun();
    else if (h === 'calendrier') rendu = ecranCalendrier();
    else if (h === 'contacts') rendu = ecranContacts();
    else if (h === 'ordonnance-nouvelle') rendu = ecranFormulaireOrdonnance(null);
    else if (h.indexOf('ordonnance-modifier-') === 0) rendu = ecranFormulaireOrdonnance(h.slice(20));
    else if (h.indexOf('ordonnances-') === 0) rendu = ecranOrdonnancesContact(h.slice(12));
    else if (h.indexOf('ordonnance-') === 0) rendu = ecranOrdonnance(h.slice(11));
    else if (h === 'contact-nouveau') rendu = ecranFormulaireContact(null);
    else if (h.indexOf('contact-') === 0) rendu = ecranFormulaireContact(h.slice(8));
    else rendu = ecranListe();
    window.scrollTo(0, 0);
    return rendu;
  }

  /* ---------- Installation sur le téléphone ---------- */

  var invitationInstallation = null;   // fournie par Chrome sur Android
  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    invitationInstallation = e;
    var b = document.getElementById('installer');
    if (b) b.hidden = false;
  });
  window.addEventListener('appinstalled', function () { invitationInstallation = null; message('Application installée'); });

  function estInstallee() {
    return (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
  }

  function blocInstallation() {
    if (estInstallee()) return '<section class="bloc"><h2 class="titre-section">Installation</h2><p>L\'application est installée sur ce téléphone ✓</p></section>';
    var iphone = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && 'ontouchend' in document);
    return '<section class="bloc"><h2 class="titre-section">Installer sur l\'écran d\'accueil</h2>' +
      '<p>L\'application aura sa propre icône et fonctionnera sans Internet.</p>' +
      '<button type="button" class="btn large" id="installer"' + (invitationInstallation ? '' : ' hidden') + '>Installer l\'application</button>' +
      (iphone
        ? '<ol class="etapes"><li>Ouvrez cette page dans <strong>Safari</strong>.</li><li>Touchez le bouton <strong>Partager</strong> (carré avec une flèche vers le haut).</li>' +
          '<li>Choisissez <strong>« Sur l\'écran d\'accueil »</strong>, puis <strong>Ajouter</strong>.</li></ol>'
        : '<ol class="etapes"><li>Ouvrez cette page dans <strong>Chrome</strong>.</li><li>Touchez le menu <strong>⋮</strong> en haut à droite.</li>' +
          '<li>Choisissez <strong>« Installer l\'application »</strong> ou <strong>« Ajouter à l\'écran d\'accueil »</strong>.</li></ol>') +
      '</section>';
  }

  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('sw.js').catch(function () {});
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
