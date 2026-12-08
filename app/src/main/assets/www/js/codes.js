/* Collecte GNSS — Arpent-Nord
 * codes.js : codes de points (Pcodes), description « Pcode String.Contrôle », nom du levé (AAMMJJSECT#NATSS)
 * et numéro de point (AJJJSS001), selon NDA-001 (sections 8, 10.2 et 10.3).
 * Les listes publiques viennent de codes-data.js ; reference.json (sur l'appareil) peut remplacer les natures
 * et fournir les codes d'arpenteurs.
 */
(function (root) {
  'use strict';
  var DATA = root.CODES_DATA || (typeof require !== 'undefined' ? require('./codes-data.js') : { codes: [], aide: [], nat: [], types: [] });

  var state = { codes: DATA.codes, aide: DATA.aide, nat: DATA.nat, types: DATA.types, arpenteurs: [], refVersion: null };
  var byCodeIdx = {};
  function index() { byCodeIdx = {}; state.codes.forEach(function (c) { byCodeIdx[c.code] = c; }); }
  index();

  function norm(s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''); }
  function num(c) { var n = parseInt(c.code, 10); return isNaN(n) ? 999999999 : n; }

  /* Recherche comme « Recherche de codes » : chiffres = début du numéro ; lettres = abréviation puis mots. */
  function search(q, limit) {
    var raw = String(q || '').trim(), qq = norm(raw);
    if (!qq) return [];
    var terms = qq.split(/\s+/).filter(Boolean), numeric = /^\d+$/.test(qq);
    var list = state.codes.filter(function (c) {
      var hay = norm(c.code + ' ' + c.aph + ' ' + c.description + ' ' + c.categorie);
      return terms.every(function (t) { return hay.indexOf(t) >= 0; });
    });
    function aphRank(c) { var a = norm(c.aph); if (!a || !/^[a-z]+$/.test(qq)) return 2; return a === qq ? 0 : (a.indexOf(qq) === 0 ? 1 : 2); }
    list.sort(function (a, b) {
      if (numeric) {
        var ex = (a.code === qq ? 0 : 1) - (b.code === qq ? 0 : 1); if (ex) return ex;
        var as = a.code.indexOf(qq) === 0 ? 0 : 1, bs = b.code.indexOf(qq) === 0 ? 0 : 1; if (as !== bs) return as - bs;
      } else {
        var ar = aphRank(a), br = aphRank(b); if (ar !== br) return ar - br;
      }
      return num(a) - num(b);
    });
    return limit ? list.slice(0, limit) : list;
  }
  function byCode(code) { return byCodeIdx[String(code)] || null; }
  /* E.1 : ce que l'arpenteur a tapé dans la recherche désigne-t-il un seul code sans ambiguïté ?
   * numéro exact (211), abréviation exacte unique (POE), ou un seul résultat de recherche. Sinon null. */
  function resolveTyped(q) {
    var raw = String(q || '').trim(); if (!raw) return null;
    if (byCode(raw)) return byCode(raw).code;
    var up = norm(raw), ap = state.codes.filter(function (c) { return c.aph && norm(c.aph) === up; });
    if (ap.length === 1) return ap[0].code;
    var all = search(raw);
    return all.length === 1 ? all[0].code : null;
  }

  /* Codes de contrôle (string Leica CS20) et commandes de calcul. */
  var CONTROLS = [
    { v: '', label: 'Aucun (point de la ligne)' },
    { v: '.1', label: '.1 Début de ligne' },
    { v: '.2', label: '.2 Fermer la forme' },
    { v: '.3', label: '.3 Début de courbe' },
    { v: '.5', label: '.5 Point dans la courbe' },
    { v: '.4', label: '.4 Fin de courbe' },
    { v: '.6', label: '.6 Cercle (1er point)' },
    { v: '.7', label: '.7 Continuer la ligne' }
  ];
  function commands() { return state.aide.filter(function (a) { return a.categorie === 'COMMANDE DE CALCUL'; }); }

  /* « 526 1.1 » -> { base: '526', str: '1', ctl: '.1', extra: '' } ; « 526 1.2_2.1 » -> extra '_2.1'. */
  function parseDesc(desc) {
    var s = String(desc || '').trim(), out = { base: '', str: '', ctl: '', extra: '' };
    if (!s) return out;
    var us = s.indexOf('_'), head = us >= 0 ? s.slice(0, us) : s;
    out.extra = us >= 0 ? s.slice(us) : '';
    var parts = head.trim().split(/\s+/);
    out.base = parts[0] || '';
    if (parts[1]) {
      var m = /^(\d+)(\.[1-7])?$/.exec(parts[1]);
      if (m) { out.str = m[1]; out.ctl = m[2] || ''; }
      else out.extra = ' ' + parts.slice(1).join(' ') + out.extra;
    }
    return out;
  }
  function compose(base, str, ctl, extra) {
    base = String(base || '').trim(); str = String(str || '').trim();
    if (!base) return '';
    var s = base;
    if (str) s += ' ' + str + (ctl || '');
    return s + (extra || '');
  }

  // ---------- Dates : AAMMJJ et jour de l'année (JJJ) ----------
  function pad(n, w) { var s = String(n); while (s.length < w) s = '0' + s; return s; }
  function yymmdd(d) { return pad(d.getFullYear() % 100, 2) + pad(d.getMonth() + 1, 2) + pad(d.getDate(), 2); }
  function dayOfYear(d) { return Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - new Date(d.getFullYear(), 0, 0)) / 864e5); }

  // ---------- Nom du levé : AAMMJJSECT#NATSS (16 caractères) ----------
  function leveName(p) {
    return yymmdd(p.date || new Date()) + String(p.sect || '').toUpperCase() + String(p.type || '') + String(p.nat || '').toUpperCase() + String(p.ss || '');
  }
  function natByCode(c) { for (var i = 0; i < state.nat.length; i++) if (state.nat[i].code === c) return state.nat[i]; return null; }
  function typeByCode(c) { for (var i = 0; i < state.types.length; i++) if (state.types[i].code === c) return state.types[i]; return null; }
  function arpenteur(ss) {
    for (var i = 0; i < state.arpenteurs.length; i++) if (pad(state.arpenteurs[i].ss, 2) === pad(ss, 2)) return state.arpenteurs[i];
    return null;
  }
  /* Vérifie un nom de levé. Retour : { ok, errors: [], parts }.
   * Un nom au format d'un client (profil de nomenclature d'un contrat, ex. REM) est accepté : parts donne alors
   * son équivalent NDA-001 (secteur d'archivage, type et nature convertis) et client décrit le nom du client. */
  function validateLeve(name, ss) {
    var s = String(name || '').trim().toUpperCase(), errors = [];
    var m = /^(\d{2})(\d{2})(\d{2})([A-Z0-9]{4})(\d)([A-Z]{3})(\d{2})$/.exec(s);
    if (!m) {
      var cl = clientLeve(s);
      if (cl) {
        if (ss && pad(ss, 2) !== cl.parts.ss) cl.errors.push('Code d’arpenteur ' + cl.parts.ss + ' différent du vôtre (' + pad(ss, 2) + ')');
        return { ok: !cl.errors.length, errors: cl.errors, parts: cl.nda, client: cl };
      }
      errors.push(s.length !== 16 ? 'Le nom doit compter 16 caractères (' + s.length + ' inscrits)' : 'Forme attendue AAMMJJSECT#NATSS');
      return { ok: false, errors: errors, parts: null };
    }
    var parts = { date: m[1] + m[2] + m[3], sect: m[4], type: m[5], nat: m[6], ss: m[7] };
    var mo = +m[2], dd = +m[3];
    if (mo < 1 || mo > 12 || dd < 1 || dd > 31) errors.push('Date ' + parts.date + ' invalide');
    if (!typeByCode(parts.type)) errors.push('Type de levé « ' + parts.type + ' » inconnu');
    if (!natByCode(parts.nat)) errors.push('Nature « ' + parts.nat + ' » absente de la table');
    if (parts.ss === '00') errors.push('Code d\u2019arpenteur 00 invalide (01 à 99)');
    if (ss && pad(ss, 2) !== parts.ss) errors.push('Code d’arpenteur ' + parts.ss + ' différent du vôtre (' + pad(ss, 2) + ')');
    return { ok: !errors.length, errors: errors, parts: parts };
  }

  // ---------- Nomenclature d'un client (par contrat) ----------
  /* Profil (reference.json, contrat.nomenclature) :
   *   { nom: 'REM', prefixe_archive: 'R', gabarit: [['date',6],['antenne',1],['secteur',2],['type',1],['nature',3],['ss',2]],
   *     antennes: [{ code, nom, secteurs: [{ code, description, utilise }] }],
   *     types: [{ code, description, nda }], natures: [{ code, description, nda }] }
   * Au terrain on n'utilise que les codes du client ; l'équivalent NDA (archivage, plages de numéros) est calculé. */
  var GABARIT_DEFAUT = [['date', 6], ['antenne', 1], ['secteur', 2], ['type', 1], ['nature', 3], ['ss', 2]];
  function keepProfil(n) {
    if (!n || !Array.isArray(n.antennes)) return null;
    var up = function (x) { return String(x || '').toUpperCase(); };
    return {
      nom: n.nom || 'client', prefixe_archive: up(n.prefixe_archive),
      gabarit: Array.isArray(n.gabarit) && n.gabarit.length ? n.gabarit.map(function (g) { return [String(g[0]), +g[1]]; }) : GABARIT_DEFAUT,
      antennes: n.antennes.map(function (a) {
        return { code: up(a.code), nom: a.nom || '', secteurs: (a.secteurs || []).map(function (x) { return { code: up(x.code), description: x.description || '', utilise: x.utilise !== false }; }) };
      }),
      types: (n.types || []).map(function (t) { return { code: up(t.code), description: t.description || '', nda: String(t.nda || '') }; }),
      natures: (n.natures || []).map(function (t) { return { code: up(t.code), description: t.description || '', nda: up(t.nda) }; })
    };
  }
  /* Nom du levé au format du client. p = { date (Date), antenne, secteur, type, nature, ss }. */
  function clientName(prof, p) {
    return prof.gabarit.map(function (g) {
      var v = g[0] === 'date' ? yymmdd(p.date || new Date()) : g[0] === 'ss' ? pad(p.ss, 2) : String(p[g[0]] || '').toUpperCase();
      return v;
    }).join('');
  }
  /* Lit un nom selon le profil du client d'un contrat chargé ; null si aucun profil ne le reconnaît. */
  function clientLeve(s) {
    var cs = state.contrats || [];
    for (var i = 0; i < cs.length; i++) {
      var prof = cs[i].nomenclature; if (!prof) continue;
      var len = prof.gabarit.reduce(function (t, g) { return t + g[1]; }, 0);
      if (s.length !== len) continue;
      var parts = {}, at = 0;
      prof.gabarit.forEach(function (g) { parts[g[0]] = s.substr(at, g[1]); at += g[1]; });
      if (!/^\d{6}$/.test(parts.date || '') || !/^\d{2}$/.test(parts.ss || '')) continue;
      var ant = prof.antennes.filter(function (a) { return a.code === parts.antenne; })[0];
      if (!ant) continue;                                     // pas ce client : on essaie le suivant
      var errors = [], sec = ant.secteurs.filter(function (x) { return x.code === parts.secteur; })[0];
      var ty = prof.types.filter(function (t) { return t.code === parts.type; })[0], na = prof.natures.filter(function (t) { return t.code === parts.nature; })[0];
      var mo = +parts.date.slice(2, 4), dd = +parts.date.slice(4, 6);
      if (mo < 1 || mo > 12 || dd < 1 || dd > 31) errors.push('Date ' + parts.date + ' invalide');
      if (!sec) errors.push('Secteur « ' + parts.secteur + ' » absent de l’antenne ' + ant.code + ' (' + prof.nom + ')');
      if (!ty) errors.push('Type « ' + parts.type + ' » absent des types ' + prof.nom);
      if (!na) errors.push('Nature « ' + parts.nature + ' » absente des natures ' + prof.nom);
      if (parts.ss === '00') errors.push('Code d\u2019arpenteur 00 invalide (01 à 99)');
      var nda = { date: parts.date, sect: (prof.prefixe_archive + parts.antenne + parts.secteur).slice(-4), type: ty ? ty.nda : '', nat: na ? na.nda : '', ss: parts.ss };
      return { profil: prof.nom, contrat: cs[i].numero, nom: s, parts: parts, antenne: ant, secteur: sec, type: ty, nature: na, errors: errors,
        nda: nda, ndaNom: nda.date + nda.sect + nda.type + nda.nat + nda.ss };
    }
    return null;
  }

  /* Nom d'un nouveau travail à partir des choix de l'écran « Créer un travail ».
   * c = contrat (contratsDe) ou null ; p = { date, ss, antenne, secteur, type, nature } (client) ou { date, ss, sect, type, nat } (NDA).
   * Retour : { nom, nda (équivalent NDA-001 pour un nom du client, sinon ''), client (nom du profil ou ''), manque: [] }. */
  function nomTravail(c, p) {
    var prof = c && c.nomenclature, manque = [], up = function (x) { return String(x || '').toUpperCase(); };
    if (!/^\d{1,2}$/.test(String(p.ss || '')) || +p.ss < 1) manque.push('code d\u2019arpenteur');
    if (prof) {
      if (!p.antenne) manque.push('antenne');
      if (!p.secteur) manque.push('secteur');
      var ty = prof.types.filter(function (t) { return t.code === up(p.type); })[0], na = prof.natures.filter(function (t) { return t.code === up(p.nature); })[0];
      if (!ty) manque.push('type');
      if (!na) manque.push('nature');
      if (manque.length) return { nom: '', nda: '', client: prof.nom, manque: manque };
      var d = p.date || new Date();
      return { nom: clientName(prof, { date: d, antenne: p.antenne, secteur: p.secteur, type: ty.code, nature: na.code, ss: pad(p.ss, 2) }),
        nda: yymmdd(d) + (prof.prefixe_archive + up(p.antenne) + up(p.secteur)).slice(-4) + ty.nda + na.nda + pad(p.ss, 2), client: prof.nom, manque: [] };
    }
    if (!/^[A-Z0-9]{4}$/.test(up(p.sect))) manque.push('secteur');
    if (!typeByCode(String(p.type || ''))) manque.push('type');
    if (!natByCode(up(p.nat))) manque.push('nature');
    if (manque.length) return { nom: '', nda: '', client: '', manque: manque };
    return { nom: leveName({ date: p.date || new Date(), sect: p.sect, type: p.type, nat: p.nat, ss: pad(p.ss, 2) }), nda: '', client: '', manque: [] };
  }
  /* Codes d'arpenteurs actifs de reference.json, triés : liste « Code d'arpenteur ». */
  function arpenteursActifs() {
    return (state.arpenteurs || []).filter(function (a) { return a.actif; }).slice().sort(function (a, b) { return a.ss.localeCompare(b.ss); });
  }

  // ---------- Numéro de point : A JJJ SS 001 ----------
  /* A = dernier chiffre de l'année ; en année se terminant par 0, A est fourni (NDA-001, 10.3). */
  function pointPrefix(d, ss, aOverride) {
    var a = aOverride !== undefined && aOverride !== null && aOverride !== '' ? String(aOverride) : String(d.getFullYear() % 10);
    return a + pad(dayOfYear(d), 3) + pad(ss, 2);
  }
  /* Plages NNN de la journée : 001 à 799 levé, 800 à 999 implantation (type 2 NDA, ou son équivalent client).
   * (Décision de René, 2026-12-03 : 199 points par jour, c'est souvent trop court en levé et en TQC.) */
  function pointRange(type) { return String(type) === '2' ? { min: 800, max: 999 } : { min: 1, max: 799 }; }
  /* Prochain numéro libre pour ce préfixe dans la plage, d'après les noms déjà utilisés.
   * Plage pleine : on continue après le plus grand numéro du jour. */
  function nextPointNumber(prefix, names, range) {
    range = range || { min: 1, max: 999 };
    var inRange = range.min - 1, all = 0, re = new RegExp('^' + prefix + '(\\d{3})$');
    (names || []).forEach(function (n) {
      var m = re.exec(String(n)); if (!m) return;
      var v = +m[1]; all = Math.max(all, v);
      if (v >= range.min && v <= range.max) inRange = Math.max(inRange, v);
    });
    var next = inRange + 1 <= range.max ? inRange + 1 : all + 1;
    return next > 999 ? null : prefix + pad(next, 3);
  }
  /* Secteur par défaut (NDA-001, 5.3, priorité 3) : 1re lettre + 3 derniers chiffres du contrat. AN-26-005 -> A005. */
  function defaultSector(contract) {
    var m = /^\s*(AN|MA)-?\d{2}-?(\d{3,4})\s*$/i.exec(String(contract || ''));
    return m ? m[1].charAt(0).toUpperCase() + m[2].slice(-3) : null;
  }

  /* Charge reference.json (Administration). Garde seulement ce qui sert au terrain. */
  function loadReference(ref) {
    if (!ref || typeof ref !== 'object') throw new Error('fichier illisible');
    if (!Array.isArray(ref.arpenteurs) && !Array.isArray(ref.nat)) throw new Error('ce n’est pas un fichier reference.json (ni « arpenteurs » ni « nat »)');
    var kept = { version: ref.version || '', arpenteurs: [], nat: [], contrats: [], affectations: [] };
    (ref.arpenteurs || []).forEach(function (a) { if (a && a.ss !== undefined) kept.arpenteurs.push({ ss: pad(a.ss, 2), nom: a.nom || '', actif: a.actif !== false }); });
    (ref.nat || []).forEach(function (n) { if (n && /^[A-Z]{3}$/.test(n.code)) kept.nat.push({ code: n.code, description: n.description || '' }); });
    // Contrats et affectations des arpenteurs (page Administration) : restent sur l'appareil, jamais dans le dépôt public.
    (ref.contrats || []).forEach(function (c) {
      if (!c || !c.numero) return;
      // Secteurs du contrat, comme CONTRAT_INFO.json de Gestion des levés : mode « wbs » = seuls les secteurs déclarés
      // (préfixe client/projet + secteur = 4 car., avec le WBS du client) ; mode « contrat » = code du numéro + secteurs déclarés.
      var secs = [];
      (c.secteurs || []).forEach(function (x) {
        var code = String(typeof x === 'string' ? x : (x && x.code) || '').toUpperCase();
        if (/^[A-Z0-9]{4}$/.test(code)) secs.push({ code: code, wbs: String((x && x.wbs) || '').toUpperCase(), description: (x && x.description) || '' });
      });
      kept.contrats.push({ numero: String(c.numero).toUpperCase(), nom: c.nom || '', secteur: String(c.secteur || defaultSector(c.numero) || '').toUpperCase(),
        statut: c.statut || 'actif', mode: c.mode_secteur === 'wbs' || c.mode === 'wbs' ? 'wbs' : 'contrat', secteurs: secs,
        nomenclature: keepProfil(c.nomenclature),
        // G : adresse de la liste de consultation M-005 (écrite par l'Administration ; jamais construite ici)
        liste_consultation: /^https:\/\/\S/.test(String(c.liste_consultation || '').trim()) ? String(c.liste_consultation).trim() : '' });
    });
    var ISO = /^\d{4}-\d{2}-\d{2}$/;
    (ref.affectations || []).forEach(function (a) {
      if (!a || !a.contrat || a.ss === undefined || !ISO.test(a.debut || '')) return;
      kept.affectations.push({ contrat: String(a.contrat).toUpperCase(), ss: pad(a.ss, 2), debut: a.debut, fin: ISO.test(a.fin || '') ? a.fin : null, role: a.role || '' });
    });
    return kept;
  }
  /* Contrats auxquels l'arpenteur ss est affecté à la date d (AAAA-MM-JJ) : période en cours, contrat non fermé.
   * Plusieurs périodes (fly-in / fly-out) sur un même contrat : une seule entrée. */
  function contratsDe(ss, d) {
    ss = pad(ss, 2); d = d || isoDay(new Date());
    var byNum = {}, out = [];
    (state.contrats || []).forEach(function (c) { byNum[c.numero] = c; });
    (state.affectations || []).forEach(function (a) {
      if (a.ss !== ss || a.debut > d || (a.fin && a.fin < d)) return;
      var c = byNum[a.contrat] || { numero: a.contrat, nom: '', secteur: defaultSector(a.contrat) || '', statut: 'actif' };
      if (/ferm|archiv|inactif/i.test(c.statut) || out.some(function (x) { return x.numero === c.numero; })) return;
      out.push({ numero: c.numero, nom: c.nom, secteur: c.secteur, role: a.role, fin: a.fin, secteurs: secteursDe(c), nomenclature: c.nomenclature || null, liste_consultation: c.liste_consultation || '' });
    });
    return out.sort(function (a, b) { return a.numero.localeCompare(b.numero); });
  }
  /* Secteurs (SECT) offerts pour un contrat : [{ code, wbs, description }]. */
  function secteursDe(c) {
    var out = [], seen = {};
    function add(x) { if (x && x.code && !seen[x.code]) { seen[x.code] = 1; out.push(x); } }
    if (c.mode !== 'wbs') add({ code: c.secteur || defaultSector(c.numero), wbs: '', description: 'Numéro de contrat' });
    (c.secteurs || []).forEach(add);
    return out;
  }
  function isoDay(dt) { return dt.getFullYear() + '-' + pad(dt.getMonth() + 1, 2) + '-' + pad(dt.getDate(), 2); }
  function applyReference(kept) {
    state.arpenteurs = kept && kept.arpenteurs ? kept.arpenteurs : [];
    state.nat = kept && kept.nat && kept.nat.length ? kept.nat : DATA.nat;
    state.refVersion = kept ? kept.version : null;
    state.contrats = kept && kept.contrats ? kept.contrats : [];
    state.affectations = kept && kept.affectations ? kept.affectations : [];
  }

  var api = {
    search: search, byCode: byCode, resolveTyped: resolveTyped, CONTROLS: CONTROLS, commands: commands, parseDesc: parseDesc, compose: compose,
    yymmdd: yymmdd, dayOfYear: dayOfYear, leveName: leveName, validateLeve: validateLeve,
    pointPrefix: pointPrefix, nextPointNumber: nextPointNumber, pointRange: pointRange, defaultSector: defaultSector,
    loadReference: loadReference, applyReference: applyReference, arpenteur: arpenteur, contratsDe: contratsDe,
    clientName: clientName, nomTravail: nomTravail, arpenteursActifs: arpenteursActifs, isoDay: isoDay, clientLeve: function (n) { return clientLeve(String(n || '').trim().toUpperCase()); },
    hasAffectations: function () { return !!(state.affectations && state.affectations.length); },
    contrats: function () { return state.contrats || []; },
    /* G : adresse de la liste de consultation d'un contrat (« » si pas encore publiée). */
    listeConsultation: function (numero) { var c = (state.contrats || []).filter(function (x) { return x.numero === String(numero || '').toUpperCase(); })[0]; return c ? c.liste_consultation || '' : ''; },
    nat: function () { return state.nat; }, types: function () { return state.types; },
    arpenteurs: function () { return state.arpenteurs; }, refVersion: function () { return state.refVersion; },
    count: function () { return state.codes.length; }
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.Codes = api;
})(typeof window !== 'undefined' ? window : globalThis);
