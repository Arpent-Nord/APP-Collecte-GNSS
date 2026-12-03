/* Collecte GNSS — Arpent-Nord
 * calib-ui.js : écran « Calibration de site » (onglet Travail).
 *   - choisir la calibration appliquée au travail (selon le système plan du travail) ;
 *   - nouvelle calibration par paires : point connu (référence liée) ↔ point mesuré au GNSS, résidus en direct,
 *     plan / altitude activables par paire ; brouillon gardé sur l'appareil (on peut mesurer entre deux paires) ;
 *   - inscrire les paramètres d'une localisation Emlid Flow ;
 *   - exporter / importer (JSON, pour passer d'un appareil à l'autre), supprimer.
 * Chaque enregistrement est une nouvelle version (même nom, version + 1). Rien ne quitte l'appareil sauf par export.
 */
(function () {
  'use strict';
  var Ctx = window.AppCtx;
  if (!Ctx || !window.Calib) return;
  var $ = function (id) { return document.getElementById(id); };
  var esc = Ctx.esc, S = Ctx.settings;
  function addOpt(sel, v, t) { var o = document.createElement('option'); o.value = v; o.textContent = t; sel.appendChild(o); }
  function fin(v) { return v !== null && v !== undefined && v !== '' && isFinite(v); }
  function mm(v) { if (v === null || v === undefined) return '—'; var t = (v * 1000).toFixed(1); return t === '-0.0' ? '0.0' : t; }
  function num(id) { var v = String($(id).value || '').trim().replace(',', '.'); return v === '' ? null : +v; }
  function jobNoCal() { var j = Ctx.job(); return { hz: j.hz, vt: j.vt, sep: j.sep }; }
  function maxVersion(nom) { return Ctx.calibs().filter(function (c) { return c.nom.toUpperCase() === String(nom).toUpperCase(); }).reduce(function (m, c) { return Math.max(m, c.version); }, 0); }
  function day(d) { return d ? String(d).slice(0, 10) : '—'; }
  /* Période de mesure d'un ensemble de paires : première et dernière date de mesure. */
  function periode(paires) {
    var ds = (paires || []).map(function (p) { return p.mesure && p.mesure.date ? String(p.mesure.date).slice(0, 10) : null; }).filter(Boolean).sort();
    return ds.length ? (ds[0] === ds[ds.length - 1] ? ds[0] : ds[0] + ' au ' + ds[ds.length - 1]) : '';
  }
  function byId(id) { return Ctx.calibs().filter(function (c) { return c.id === id; })[0] || null; }

  // ---------- Choix de la calibration du travail ----------
  function renderSelect() {
    var sel = $('jCal'), hz = Ctx.job().hz, list = Ctx.calibs().filter(function (c) { return c.hz === hz; });
    list.sort(function (a, b) { return a.nom.localeCompare(b.nom) || b.version - a.version; });
    sel.innerHTML = '';
    addOpt(sel, '', list.length ? '— Aucune (système seulement) —' : '— Aucune calibration pour ce système —');
    list.forEach(function (c) {
      addOpt(sel, c.id, Calib.label(c) + ' · ' + (c.source === 'flow' ? 'paramètres Flow' : c.paires.length + ' paire(s)') +
        (c.stats && c.stats.rmsH !== null && c.stats.rmsH !== undefined ? ' · RMS ' + mm(c.stats.rmsH) + ' mm' : '') + ' · ' + String(c.date).slice(0, 10));
    });
    sel.value = list.some(function (c) { return c.id === S.jCal; }) ? S.jCal : '';
    renderInfo();
  }
  function renderInfo() {
    var c = byId($('jCal').value), m = $('calInfo');
    $('calExport').disabled = $('calDel').disabled = !c;
    $('calMore').disabled = !c || c.source === 'flow' || !(c.paires && c.paires.length);
    if (!c) { m.style.display = 'none'; return; }
    var cur = Ctx.currentCal();
    m.style.display = ''; m.className = 'msg' + (cur && cur.zIgnoree ? ' warn' : ' ok');
    m.innerHTML = '<b>' + esc(Calib.label(c)) + '</b> — ' + (c.source === 'flow' ? 'paramètres inscrits (Emlid Flow)' : c.paires.length + ' paire(s)' + (c.periode ? ', mesurées du ' + esc(c.periode) : '')) +
      (c.depuis ? ' · complète ' + esc(c.depuis) : '') +
      (c.contrat ? ' · ' + esc(c.contrat) : '') + ' · ' + esc(String(c.date).slice(0, 10)) + (c.auteur ? ' · arpenteur ' + esc(c.auteur) : '') + '<br>' +
      Calib.describe(c).map(esc).join('<br>') +
      (c.stats && (c.stats.rmsH !== null || c.stats.rmsV !== null) ? '<br>Résidus : RMS plan ' + mm(c.stats.rmsH) + ' mm (max ' + mm(c.stats.maxH) + '), altitude ' + mm(c.stats.rmsV) + ' mm (max ' + mm(c.stats.maxV) + ')' : '') +
      (cur && cur.zIgnoree ? '<br>Modèle d’altitude différent du travail : seule la partie plane s’applique.' : '');
  }
  $('jCal').addEventListener('change', function () {
    S.jCal = this.value; Ctx.save(); renderInfo(); Ctx.jobChanged();
  });
  ['jHz', 'jVt'].forEach(function (id) { $(id).addEventListener('change', function () { renderSelect(); Ctx.jobChanged(); }); });

  // ---------- Brouillon (paires ou paramètres) ----------
  var draft = S.calDraft || null;
  function saveDraft() { S.calDraft = draft; Ctx.save(); }
  function openEdit(mode) {
    if (draft && draft.mode === mode && (draft.paires && draft.paires.length) && !confirm('Reprendre la calibration en cours (' + draft.paires.length + ' paire(s)) ?\nAnnuler = recommencer à zéro.')) draft = null;
    if (!draft || draft.mode !== mode) draft = { mode: mode, nom: '', paires: [], plane: true, flow: {} };
    draft.base = draft.base || null;
    saveDraft(); showEdit();
  }
  function showEdit() {
    if (!draft) { $('calEdit').style.display = 'none'; return; }
    $('calEdit').style.display = '';
    $('calEditTitle').textContent = draft.mode === 'flow' ? 'Inscrire les paramètres d’une calibration' : draft.base ? 'Compléter ' + draft.base + ' (nouvelle version)' : 'Nouvelle calibration par paires';
    $('calNom').value = draft.nom || '';
    $('calPairsBox').style.display = draft.mode === 'paires' ? '' : 'none';
    $('calFlowBox').style.display = draft.mode === 'flow' ? '' : 'none';
    $('calPlane').checked = draft.plane !== false;
    if (draft.mode === 'flow') {
      var f = draft.flow || {};
      [['calFdE', 'dE'], ['calFdN', 'dN'], ['calFoE', 'oE'], ['calFoN', 'oN'], ['calFrot', 'rotSec'], ['calFs', 's'], ['calFdz', 'dz'], ['calFpE', 'pEppm'], ['calFpN', 'pNppm'], ['calFzoE', 'zoE'], ['calFzoN', 'zoN']]
        .forEach(function (k) { $(k[0]).value = fin(f[k[1]]) ? f[k[1]] : ''; });
    } else { fillKnown(); fillMeas(); }
    compute();
  }
  function closeEdit() { draft = null; saveDraft(); showEdit(); }

  // Points connus : sources liées « utilisables » au travail (fichier de coordonnées du client, saisis au terrain, autre travail).
  function knownList() {
    var out = [];
    if (!window.Refs || !Ctx.leve()) return out;
    Refs.linked(Ctx.leve(), 2).forEach(function (s) {
      Refs.pointsOf(s.id).forEach(function (p) { if (fin(p.est) && fin(p.nord)) out.push(p); });
    });
    return out;
  }
  // Points mesurés : positions GNSS gardées (lat, lon, hauteur ellipsoïdale), du travail en cours d'abord.
  function measList() {
    var leve = Ctx.leve(), all = Ctx.points().filter(function (p) { return !p.del && fin(p.lat) && fin(p.lon) && (!p.type || p.type === 'mesure'); });
    return all.filter(function (p) { return p.leve === leve; }).reverse().concat(all.filter(function (p) { return p.leve !== leve; }).reverse());
  }
  function fillKnown() {
    var sel = $('calKnown'), list = knownList(), cur = sel.value; sel.innerHTML = '';
    addOpt(sel, '', list.length ? '— Choisir (' + list.length + ') —' : '— Aucune référence liée utilisable —');
    list.forEach(function (p) { addOpt(sel, p.q, p.q + (p.code ? ' · ' + p.code : '') + ' · E ' + p.est.toFixed(3) + ' N ' + p.nord.toFixed(3) + (fin(p.alt) ? ' Z ' + p.alt.toFixed(3) : '')); });
    if (list.some(function (p) { return p.q === cur; })) sel.value = cur;
    $('calPairsHint').textContent = list.length ? 'Choisir le point connu, puis le point mesuré dessus (mesurer d’abord dans l’onglet Mesure). Trois paires et plus, bien réparties autour du chantier, donnent un contrôle (résidus).'
      : 'Lier d’abord les points connus du chantier : « Références liées » (fichier du client ou « + Inscrire un point connu »), à l’état « utilisable ».';
  }
  function fillMeas() {
    var sel = $('calMeas'), list = measList(), cur = sel.value, leve = Ctx.leve(); sel.innerHTML = '';
    addOpt(sel, '', list.length ? '— Choisir (' + list.length + ') —' : '— Aucun point mesuré —');
    list.forEach(function (p) { addOpt(sel, p.leve + '|' + p.nom, p.nom + (p.code ? ' · ' + p.code : '') + (p.leve !== leve ? ' · ' + p.leve : '') + (p.sigmaH !== undefined && p.sigmaH !== null ? ' · ±' + (p.sigmaH * 100).toFixed(1) + ' cm' : '')); });
    if (Array.prototype.some.call(sel.options, function (o) { return o.value === cur; })) sel.value = cur;
  }
  document.addEventListener('cg:points', function () { if (draft && draft.mode === 'paires') fillMeas(); });
  document.addEventListener('cg:refs', function () { if (draft && draft.mode === 'paires') fillKnown(); });
  document.addEventListener('cg:job', function () { if (draft && draft.mode === 'paires') { fillKnown(); fillMeas(); } });

  $('calAddPair').addEventListener('click', function () {
    var kq = $('calKnown').value, mk = $('calMeas').value;
    if (!kq || !mk) { result('warn', 'Choisir le point connu et le point mesuré.'); return; }
    var k = knownList().filter(function (p) { return p.q === kq; })[0], m = measList().filter(function (p) { return p.leve + '|' + p.nom === mk; })[0];
    if (!k || !m) return;
    if (draft.paires.some(function (p) { return p.mesure.cle === mk; })) { result('warn', 'Le point mesuré ' + m.nom + ' est déjà dans une paire.'); return; }
    draft.paires.push({
      nom: k.nom, connu: { q: k.q, e: k.est, n: k.nord, z: fin(k.alt) ? k.alt : null },
      mesure: { cle: mk, nom: m.nom, leve: m.leve, lat: m.lat, lon: m.lon, hEll: m.hEll, sigmaH: m.sigmaH, sigmaV: m.sigmaV,
        date: m.start || m.end || null, recepteur: m.recepteur || '', pole: m.pole, apc: m.apc, corrSrc: m.corrSrc || '' },
      ajout: new Date().toISOString(),   // versionAjout : version où la paire entre, fixée à l'enregistrement
      plan: $('calUseH').checked, alti: $('calUseV').checked && fin(k.alt)
    });
    $('calKnown').value = ''; $('calMeas').value = '';
    saveDraft(); compute();
  });
  $('calPairs').addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return;
    var i = +b.getAttribute('data-i'), act = b.getAttribute('data-a'), p = draft.paires[i]; if (!p) return;
    if (act === 'del') { if (!confirm('Retirer la paire ' + p.nom + ' ↔ ' + p.mesure.nom + ' ?')) return; draft.paires.splice(i, 1); }
    else if (act === 'h') p.plan = !p.plan;
    else if (act === 'v') { if (fin(p.connu.z)) p.alti = !p.alti; }
    saveDraft(); compute();
  });
  $('calPlane').addEventListener('change', function () { if (draft) { draft.plane = this.checked; saveDraft(); compute(); } });
  $('calNom').addEventListener('input', function () { if (draft) { draft.nom = this.value; saveDraft(); } });
  ['calFdE', 'calFdN', 'calFoE', 'calFoN', 'calFrot', 'calFs', 'calFdz', 'calFpE', 'calFpN', 'calFzoE', 'calFzoN'].forEach(function (id) {
    $(id).addEventListener('input', function () { if (draft) { readFlow(); saveDraft(); compute(); } });
  });
  function readFlow() {
    draft.flow = { dE: num('calFdE'), dN: num('calFdN'), oE: num('calFoE'), oN: num('calFoN'), rotSec: num('calFrot'), s: num('calFs'),
      dz: num('calFdz'), pEppm: num('calFpE'), pNppm: num('calFpN'), zoE: num('calFzoE'), zoN: num('calFzoN') };
  }

  /* Paires → grille du travail (sans calibration), recalculée des positions GNSS gardées. */
  function pairsForSolve() {
    var j = jobNoCal();
    return draft.paires.map(function (p) {
      var c = Proj.convert(p.mesure.lat, p.mesure.lon, p.mesure.hEll, j);
      return { nom: p.nom + ' ↔ ' + p.mesure.nom, connu: p.connu, grille: { e: c.e, n: c.n, z: c.z }, plan: p.plan, alti: p.alti };
    });
  }
  var lastSol = null;
  function compute() {
    lastSol = null;
    if (!draft) return;
    if (draft.mode === 'flow') {
      var cal = Calib.fromFlow(draft.flow || {});
      if (!cal.h && !cal.z) { result('', 'Inscrire au moins les origines (plan) ou le décalage d’altitude.'); return; }
      lastSol = { h: cal.h, z: cal.z, residus: [], stats: null };
      result('ok', Calib.describe(cal).join(' · '));
      return;
    }
    var pr = pairsForSolve(), box = $('calPairs');
    if (!pr.length) { box.innerHTML = ''; result('', 'Aucune paire.'); return; }
    if (pr.some(function (p) { return !fin(p.grille.e); })) { result('bad', 'Système du travail sans coordonnées planes (choisir un MTM).'); return; }
    var sol = Calib.solve(pr, { planIncline: draft.plane !== false });
    lastSol = sol;
    var big = 0.03;
    box.innerHTML = '<table class="calpairs"><tr><th>Connu ↔ mesuré</th><th>Mesuré le</th><th>ΔE</th><th>ΔN</th><th>ΔZ</th><th></th><th></th><th></th></tr>' +
      draft.paires.map(function (p, i) {
        var r = sol.residus[i];
        var cH = !p.plan ? ' class="off"' : r.dH !== null && r.dH > big ? ' class="big"' : '', cV = !p.alti ? ' class="off"' : r.dZ !== null && Math.abs(r.dZ) > big ? ' class="big"' : '';
        return '<tr><td>' + esc(p.nom) + ' ↔ ' + esc(p.mesure.nom) + (p.versionAjout ? ' <small>(v' + p.versionAjout + ')</small>' : ' <small>(nouvelle)</small>') + '</td><td>' + esc(day(p.mesure.date)) + '</td><td' + cH + '>' + mm(r.dE) + '</td><td' + cH + '>' + mm(r.dN) + '</td><td' + cV + '>' + mm(r.dZ) + '</td>' +
          '<td><button data-i="' + i + '" data-a="h" class="' + (p.plan ? 'on' : '') + '" title="Utiliser en plan">P</button></td>' +
          '<td><button data-i="' + i + '" data-a="v" class="' + (p.alti ? 'on' : '') + '" title="Utiliser en altitude"' + (fin(p.connu.z) ? '' : ' disabled') + '>A</button></td>' +
          '<td><button data-i="' + i + '" data-a="del" title="Retirer">✕</button></td></tr>';
      }).join('') + '</table><p class="hint">Résidus = connu − calculé, en mm. P / A : paire utilisée en plan / en altitude (une paire retirée du calcul garde son résidu affiché).</p>';
    var msgs = Calib.describe(sol), per = periode(draft.paires);
    if (per) msgs.unshift('Mesures du ' + per);
    if (sol.stats.rmsH !== null || sol.stats.rmsV !== null) msgs.push('RMS plan ' + mm(sol.stats.rmsH) + ' mm (max ' + mm(sol.stats.maxH) + ') · altitude ' + mm(sol.stats.rmsV) + ' mm (max ' + mm(sol.stats.maxV) + ')');
    var warn = false;
    if (sol.nPlan === 1) msgs.push('1 paire en plan : translation seule, sans contrôle.');
    else if (sol.nPlan === 2) { msgs.push('2 paires en plan : aucun contrôle (résidus nuls) ; ajouter une 3e paire.'); warn = true; }
    if (sol.nAlti && sol.nAlti < 3) msgs.push(sol.nAlti + ' paire(s) en altitude : décalage seul.');
    if ((sol.stats.maxH || 0) > big || (sol.stats.maxV || 0) > big) { msgs.push('Résidu de plus de 30 mm : vérifier la paire (point connu, hauteur de canne) ou la retirer du calcul.'); warn = true; }
    if (sol.h && Math.abs(sol.h.s - 1) > 2e-4) { msgs.push('Facteur d’échelle loin de 1 (' + sol.h.s.toFixed(6) + ') : système ou points connus à vérifier.'); warn = true; }
    result(warn ? 'warn' : 'ok', msgs.join(' · '));
  }
  function result(cls, t) { var m = $('calResult'); m.style.display = t ? '' : 'none'; m.className = 'msg' + (cls ? ' ' + cls : ''); m.textContent = t; }

  $('calSave').addEventListener('click', function () {
    var nom = String($('calNom').value || '').trim();
    if (!nom) { result('warn', 'Donner un nom à la calibration (ex. REM SADB).'); $('calNom').focus(); return; }
    if (!lastSol || (!lastSol.h && !lastSol.z)) { result('warn', draft.mode === 'flow' ? 'Paramètres incomplets.' : 'Ajouter au moins une paire.'); return; }
    var all = Ctx.calibs(), j = Ctx.job(), meta = Ctx.leve() ? Ctx.jobMeta(Ctx.leve()) : null;
    var version = 1 + maxVersion(nom);
    var c = {
      id: 'cal-' + Date.now().toString(36), nom: nom, version: version, hz: j.hz, vt: j.vt, date: new Date().toISOString(),
      auteur: S.jSS || '', contrat: meta && meta.contrat ? meta.contrat.numero : '', travail: Ctx.leve() || '',
      source: draft.mode === 'flow' ? 'flow' : 'paires', h: lastSol.h, z: lastSol.z, stats: lastSol.stats,
      flow: draft.mode === 'flow' ? draft.flow : undefined,
      paires: draft.mode === 'flow' ? [] : draft.paires.map(function (p, i) { return Object.assign({}, p, { residu: lastSol.residus[i], versionAjout: p.versionAjout || version }); }),
      planIncline: draft.plane !== false, periode: draft.mode === 'flow' ? '' : periode(draft.paires), depuis: draft.base || ''
    };
    if (!confirm('Enregistrer la calibration ' + Calib.label(c) + ' et l’appliquer au travail ?')) return;
    all.push(c); Ctx.saveCalibs();
    S.jCal = c.id; Ctx.save();
    closeEdit(); renderSelect(); Ctx.jobChanged();
  });
  $('calCancel').addEventListener('click', function () {
    if (draft && draft.paires && draft.paires.length && !confirm('Abandonner cette calibration (' + draft.paires.length + ' paire(s)) ?')) return;
    closeEdit();
  });
  $('calNewPairs').addEventListener('click', function () { openEdit('paires'); });
  /* Repartir d'une calibration par paires (même appareil ou importée d'un autre) : ses paires gardent les coordonnées
   * connues et la position GNSS brute des points mesurés ; on en ajoute, on en retire, et l'enregistrement crée la version suivante. */
  $('calMore').addEventListener('click', function () {
    var c = byId($('jCal').value); if (!c || !c.paires.length) return;
    if (draft && draft.paires && draft.paires.length && !confirm('Remplacer la calibration en cours (' + draft.paires.length + ' paire(s)) par les paires de ' + Calib.label(c) + ' ?')) return;
    if (c.hz !== Ctx.job().hz) { result('warn', 'Choisir le système ' + Proj.horizontalById(c.hz).label + ' dans le travail.'); return; }
    draft = { mode: 'paires', nom: c.nom, base: Calib.label(c), plane: c.planIncline !== false, flow: {},
      paires: c.paires.map(function (p) { var q = Object.assign({}, p); delete q.residu; q.connu = Object.assign({}, p.connu); q.mesure = Object.assign({}, p.mesure); return q; }) };
    saveDraft(); showEdit();
    if (c.vt !== Ctx.job().vt) result('warn', 'Modèle d’altitude du travail différent de celui de ' + Calib.label(c) + ' : les altitudes des paires seront recalculées avec le modèle du travail.');
  });
  $('calNewFlow').addEventListener('click', function () { openEdit('flow'); });

  // ---------- Export / import / suppression ----------
  $('calExport').addEventListener('click', function () {
    var c = byId($('jCal').value); if (!c) return;
    var base = ('CALIBRATION_' + c.nom + '_v' + c.version).replace(/[^A-Za-z0-9_-]+/g, '_');
    Ctx.saveText(base + '.json', 'application/json', JSON.stringify({ type: 'calibration-collecte-gnss', version_format: 1, calibration: c }, null, 2));
    if (c.paires.length) {
      var lines = ['Point_connu;Point_mesure;Travail;Date_mesure;Ajout;Version_ajout;E_connu;N_connu;Z_connu;Plan;Altitude;dE_mm;dN_mm;dZ_mm'];
      c.paires.forEach(function (p) {
        var r = p.residu || {};
        lines.push([p.connu.q, p.mesure.nom, p.mesure.leve, p.mesure.date || '', p.ajout || '', p.versionAjout || 1, p.connu.e.toFixed(3), p.connu.n.toFixed(3), fin(p.connu.z) ? p.connu.z.toFixed(3) : '',
          p.plan ? 'oui' : 'non', p.alti ? 'oui' : 'non', mm(r.dE), mm(r.dN), mm(r.dZ)].join(';'));
      });
      Ctx.saveText(base + '_RESIDUS.csv', 'text/csv', lines.join('\r\n'));
    }
  });
  $('calFile').addEventListener('change', function () {
    var f = this.files && this.files[0]; this.value = ''; if (!f) return;
    var fr = new FileReader();
    fr.onload = function () {
      try {
        var d = JSON.parse(String(fr.result).replace(/^﻿/, '')), c = d && d.calibration;
        if (!c || !c.nom || !c.hz || (!c.h && !c.z)) throw new Error('ce n’est pas une calibration de Collecte GNSS');
        var all = Ctx.calibs();
        if (all.some(function (x) { return x.nom.toUpperCase() === String(c.nom).toUpperCase() && x.version === c.version; })) throw new Error(Calib.label(c) + ' existe déjà sur l’appareil');
        if (all.some(function (x) { return x.id === c.id; })) c.id = 'cal-' + Date.now().toString(36);
        c.paires = c.paires || []; all.push(c); Ctx.saveCalibs();
        renderSelect();
        var m = $('calInfo'); m.style.display = ''; m.className = 'msg ok';
        m.textContent = 'Calibration ' + Calib.label(c) + ' importée' + (c.hz !== Ctx.job().hz ? ' (système ' + Proj.horizontalById(c.hz).label.split(' — ')[0] + ' : choisir ce système pour l’appliquer).' : '. La choisir dans la liste pour l’appliquer.');
      } catch (e) { var m2 = $('calInfo'); m2.style.display = ''; m2.className = 'msg bad'; m2.textContent = 'Fichier refusé : ' + e.message + '.'; }
    };
    fr.readAsText(f);
  });
  $('calDel').addEventListener('click', function () {
    var c = byId($('jCal').value); if (!c) return;
    if (!confirm('Supprimer la calibration ' + Calib.label(c) + ' de cet appareil ?\nLes points déjà mesurés gardent leurs coordonnées.')) return;
    var all = Ctx.calibs(); all.splice(all.indexOf(c), 1); Ctx.saveCalibs();
    S.jCal = ''; Ctx.save(); renderSelect(); Ctx.jobChanged();
  });

  renderSelect();
  showEdit();
})();
