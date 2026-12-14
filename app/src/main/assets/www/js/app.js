/* Collecte GNSS — Arpent-Nord
 * app.js : interface. Parle au module natif Android (window.GnssNative) quand il existe;
 * sinon (navigateur) seul le mode simulation est offert.
 */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var Native = window.GnssNative || null;
  // La position (GGA) part vers le serveur NTRIP depuis le service natif (écran éteint compris).
  var NATIVE_GGA = !!(Native && Native.nativeGga && Native.nativeGga());
  var STORE_SETTINGS = 'cg.settings.v1', STORE_POINTS = 'cg.points.v1', STORE_REF = 'cg.reference.v1', STORE_JOBS = 'cg.jobs.v1', STORE_CALIB = 'cg.calib.v1';

  // ---------- Stockage local (sur l'appareil seulement) ----------
  function load(key, def) { try { var v = localStorage.getItem(key); return v ? JSON.parse(v) : def; } catch (e) { return def; } }
  function save(key, v) { try { localStorage.setItem(key, JSON.stringify(v)); } catch (e) { /* stockage indisponible */ } }

  var settings = load(STORE_SETTINGS, {});
  var points = load(STORE_POINTS, []);
  var jobs = load(STORE_JOBS, {});      // { nom du travail : { created: ISO } }
  var calibs = load(STORE_CALIB, []);   // calibrations de site (calib-ui.js), toutes versions, sur l'appareil seulement

  var FIELDS = ['selDriver', 'nHost', 'nPort', 'nUser', 'nPass', 'nMount', 'nGga', 'nAgent', 'bScreen', 'kSrc', 'kAgeMax', 'kBaseName', 'kBaseE', 'kBaseN', 'kBaseZ',
    'mLeve', 'mNom', 'mCode', 'mStr', 'jSS', 'jNum', 'jA', 'jSect', 'jType', 'jNat', 'mPole', 'cDur', 'cMin', 'cSH', 'cSV', 'cFix', 'cAuto', 'jHz', 'jVt', 'jSep', 'jBaseMax'];
  var LEVE_TEMPLATE = 'AAMMJJSECT#NATSS';
  function restoreFields() {
    FIELDS.forEach(function (id) {
      if (!(id in settings)) return;
      var el = $(id);
      if (el.type === 'checkbox') el.checked = !!settings[id]; else el.value = settings[id];
    });
  }
  function persistFields() {
    FIELDS.forEach(function (id) {
      var el = $(id);
      settings[id] = el.type === 'checkbox' ? el.checked : el.value;
    });
    save(STORE_SETTINGS, settings);
  }

  // ---------- État GNSS ----------
  var state = { connected: false, driver: null, decoder: null, sim: null, gga: null, gst: null, lastGgaAt: 0,
    ggaCount: 0, rate: 0, lastGgaToCaster: 0, ntripOn: false, recorder: null, pending: null };

  function fmtCm(m) { return m === null || m === undefined ? '—' : (m * 100).toFixed(1) + ' cm'; }
  function fmtDeg(d) { return d === null || d === undefined ? '—' : d.toFixed(8) + '°'; }

  function onSentence(s) {
    if (s.type === 'GST') { state.gst = s; if (state.recorder && !state.recorder.done) state.recorder.feedGst(s); return; }
    if (s.type === 'GSA') { if (s.pdop !== null && s.pdop !== undefined) { state.pdop = s.pdop; state.pdopAt = Date.now(); } return; }
    if (s.type !== 'GGA') return;
    state.gga = s; state.lastGgaAt = Date.now(); state.ggaCount++;
    logLine(s.raw);
    // Position envoyée au serveur NTRIP (réseaux VRS), aux 10 s.
    if (Native && !NATIVE_GGA && state.ntripOn && $('nGga').checked && s.quality > 0 && Date.now() - state.lastGgaToCaster > 10000) {
      state.lastGgaToCaster = Date.now();
      Native.ntripGga(s.raw);
    }
    if (state.recorder && !state.recorder.done) {
      if (s.quality >= 2 && s.ageCorr !== null && s.ageCorr !== undefined) state.measAgeMax = Math.max(state.measAgeMax || 0, s.ageCorr);
      var st = state.recorder.feed(s, state.gst, Date.now());
      $('prog').style.width = (st.progress * 100).toFixed(0) + '%';
      var need = state.recorder.opts.requireFixed ? 'RTK fixe' : 'une solution';
      $('measTxt').textContent = st.waiting
        ? 'En attente de ' + need + '…' + (st.rejected ? ' (' + st.rejected + ' époque(s) rejetée(s))' : '')
        : 'Mesure ' + st.elapsed.toFixed(0) + ' / ' + state.recorder.opts.durationSec + ' s · ' + st.accepted + ' époque(s) retenue(s)' +
          (st.rejected ? ' · ' + st.rejected + ' rejetée(s)' : '');
      if (st.done) finishMeasure();
    }
  }

  var logBuf = [];
  function logLine(t) {
    logBuf.push(t); if (logBuf.length > 40) logBuf.shift();
  }

  function render() {
    var g = state.gga, fresh = g && Date.now() - state.lastGgaAt < 3000;
    var fix = $('sbFix');
    if (!state.connected) { fix.className = 'fix off'; fix.textContent = 'Déconnecté'; }
    else if (!fresh) { fix.className = 'fix'; fix.textContent = state.lastGgaAt ? 'Aucune donnée depuis ' + Math.round((Date.now() - state.lastGgaAt) / 1000) + ' s' : 'Aucune donnée'; }
    else if (corrTooOld(g)) { fix.className = 'fix old'; fix.textContent = g.qualityLabel + ' · corr. ' + g.ageCorr.toFixed(0) + ' s'; }
    else { fix.className = 'fix q' + g.quality; fix.textContent = g.qualityLabel; }
    $('dAgeKv').classList.toggle('far', !!(fresh && corrTooOld(g)));
    var gs = fresh ? state.gst : null;
    var sh = gs && gs.sigmaLat !== null ? Math.sqrt(gs.sigmaLat * gs.sigmaLat + gs.sigmaLon * gs.sigmaLon) : null;
    $('sbSH').textContent = fmtCm(sh);
    $('sbSV').textContent = fmtCm(gs ? gs.sigmaAlt : null);
    $('sbSats').textContent = fresh && g.sats !== null ? g.sats : '—';
    $('dFix').textContent = fresh ? g.qualityLabel : '—';
    $('dAge').textContent = fresh && g.quality >= 2 && g.ageCorr !== null ? g.ageCorr.toFixed(1) + ' s' : '—';
    $('dHdop').textContent = fresh && g.hdop !== null ? g.hdop.toFixed(1) : '—';
    $('dLat').textContent = fresh ? fmtDeg(g.lat) : '—';
    $('dLon').textContent = fresh ? fmtDeg(g.lon) : '—';
    $('dH').textContent = fresh && g.hEll !== null ? g.hEll.toFixed(3) + ' m' : '—';
    $('dRef').textContent = fresh && g.refStation ? g.refStation : '—';
    $('dRate').textContent = state.connected ? String(state.rate) : '—';
    $('dBad').textContent = state.decoder ? state.decoder.stats.bad : 0;
    var bk = fresh ? baseKm() : null, far = bk !== null && bk > numVal('jBaseMax', 10);
    $('sbBase').textContent = bk === null ? '—' : bk.toFixed(1) + ' km';
    var bid = baseIdNow();
    $('dBase').textContent = bk === null ? '—' : bk.toFixed(1) + ' km' + (bid !== null ? ' (' + (radioMode() ? '' : 'station ') + bid + ')' : '');
    $('sbBaseKv').classList.toggle('far', far); $('dBaseKv').classList.toggle('far', far);
    var c = fresh && g.hEll !== null ? Proj.convert(g.lat, g.lon, g.hEll - numVal('mPole', 0) - numVal('mApc', 0), job()) : null;
    $('dE').textContent = c && c.e !== null ? c.e.toFixed(3) : '—';
    $('dN').textContent = c && c.n !== null ? c.n.toFixed(3) : '—';
    $('dZ').textContent = c && c.z !== null ? c.z.toFixed(3) : '—';
    if (c && c.warn !== state.lastWarn) { state.lastWarn = c.warn; updateJobUi(); }
    $('log').textContent = logBuf.join('\n');
    var measuring = state.recorder && !state.recorder.done;
    var jw = jobWritable();
    $('btnMeasure').disabled = !state.connected || !fresh || measuring || !!state.pending || !jw.ok;
    $('jobWarn').style.display = jw.ok ? 'none' : ''; if (!jw.ok) $('jobWarn').textContent = jw.why;
    $('btnMeasure').textContent = measuring ? 'Mesure en cours' : 'Mesurer';
    $('mbName').textContent = $('mNom').value.trim() || '—';
    $('critSum').textContent = numVal('cDur', 5) + ' s · ' + numVal('cMin', 3) + ' époques · H ' + numVal('cSH', 2) + ' / V ' + numVal('cSV', 3) + ' cm' + ($('cFix').checked ? ' · fixe' : '') + ($('cAuto').checked ? ' · auto' : '');
    renderPole(); renderSysWarn();
    $('poleSum').textContent = 'canne ' + numVal('mPole', 0).toFixed(3) + ' m' + (numVal('mApc', 0) ? ' · décalage ' + numVal('mApc', 0).toFixed(3) : '') + ($('mNote').value.trim() ? ' · note' : '');
    var tc = typedCode(), kc = codeBase ? Codes.byCode(codeBase) : null;
    $('mbDesc').textContent = ($('mCode').value.trim() || '—') + (kc && kc.aph ? ' ' + kc.aph : '');
    var mw = $('mbWarn');
    if (tc.state === 'pending') { mw.style.display = ''; mw.className = 'mbwarn bad'; mw.textContent = 'Choisir le code dans la liste (« ' + tc.q + ' » tapé, code actif ' + (codeBase || 'aucun') + ')'; }
    else if (tc.state === 'auto') { var kk = Codes.byCode(tc.code); mw.style.display = ''; mw.className = 'mbwarn'; mw.textContent = 'Code ' + tc.code + (kk && kk.aph ? ' ' + kk.aph : '') + ' sera appliqué à la mesure'; }
    else mw.style.display = 'none';
    if (tc.state === 'pending' && !measuring) $('btnMeasure').disabled = true;
  }
  setInterval(function () { state.rate = state.ggaCount; state.ggaCount = 0; }, 1000);
  setInterval(render, 250);

  // ---------- Pilotes et appareils ----------
  function fillDrivers() {
    var sel = $('selDriver');
    Drivers.DRIVERS.forEach(function (d) {
      if (!Native && d.transport !== 'simulation') return;
      var o = document.createElement('option'); o.value = d.id; o.textContent = d.label; sel.appendChild(o);
    });
  }
  function currentDriver() { return Drivers.byId($('selDriver').value) || Drivers.DRIVERS[0]; }
  function onDriverChange() {
    var d = currentDriver();
    $('driverSetup').textContent = d.setup;
    $('selDevice').disabled = d.transport === 'simulation';
    var byDrv = settings.apcByDriver || {};
    var apc = byDrv[d.id] !== undefined ? byDrv[d.id] : (d.apcDefault !== undefined ? d.apcDefault : 0);
    $('mApc').value = Number(apc).toFixed(3);
    persistFields();
  }
  function refreshDevices() {
    var sel = $('selDevice'); sel.innerHTML = '';
    if (!Native) { addOpt(sel, '', 'Bluetooth disponible seulement dans l’application Android'); return; }
    var list = [];
    try { list = JSON.parse(Native.listDevices() || '[]'); } catch (e) { list = []; }
    if (!list.length) addOpt(sel, '', 'Aucun appareil apparié (voir Réglages Android > Bluetooth)');
    list.forEach(function (d) { addOpt(sel, d.address, d.name + ' (' + d.address + ')'); });
    if (settings.lastDevice) sel.value = settings.lastDevice;
  }
  function addOpt(sel, v, t) { var o = document.createElement('option'); o.value = v; o.textContent = t; sel.appendChild(o); }

  function setBtMsg(text, cls) { var m = $('btMsg'); m.textContent = text; m.className = 'msg' + (cls ? ' ' + cls : ''); }

  function connect() {
    var d = currentDriver();
    state.driver = d;
    state.decoder = d.createDecoder(onSentence);
    state.gga = null; state.gst = null;
    if (d.transport === 'simulation') {
      state.sim = new Drivers.Simulator(function (txt) { state.decoder.pushText(txt); });
      state.sim.start();
      onConnected('Simulation en cours (données fictives).');
      return;
    }
    var addr = $('selDevice').value;
    if (!addr) { setBtMsg('Choisir un appareil apparié.', 'warn'); return; }
    settings.lastDevice = addr; save(STORE_SETTINGS, settings);
    setBtMsg('Connexion…');
    $('btnConnect').disabled = true;
    Native.connect(addr);
  }
  function onConnected(msg) {
    state.connected = true;
    $('btnConnect').disabled = true; $('btnDisconnect').disabled = false;
    $('selDriver').disabled = true; $('selDevice').disabled = true;
    setBtMsg(msg, 'ok');
  }
  function onDisconnected(msg, cls) {
    state.connected = false;
    if (state.sim) { state.sim.stop(); state.sim = null; }
    if (state.recorder && !state.recorder.done) { state.recorder.stop(); finishMeasure(); }
    $('btnConnect').disabled = false; $('btnDisconnect').disabled = true;
    $('selDriver').disabled = false; onDriverChange();
    setBtMsg(msg || 'Non connecté.', cls);
  }
  function disconnect() {
    if (state.sim) { onDisconnected('Simulation arrêtée.'); return; }
    if (Native) Native.disconnect();
  }

  // ---------- Arrière-plan (écran éteint) ----------
  function applyScreen() { if (Native && Native.keepScreenOn) Native.keepScreenOn($('bScreen').checked); }
  function renderBackground() {
    var restricted = !!(Native && Native.batteryRestricted && Native.batteryRestricted());
    $('btnBattery').style.display = restricted ? '' : 'none';
    var m = $('bgMsg');
    if (!Native) { m.textContent = 'Disponible dans l’application Android.'; m.className = 'msg'; return; }
    m.textContent = restricted
      ? 'Android peut ralentir l’application écran éteint (optimisation de la batterie). Autoriser l’arrière-plan pour un lien stable.'
      : 'Le lien au récepteur et les corrections restent actifs écran éteint (notification « Collecte GNSS »).';
    m.className = 'msg ' + (restricted ? 'warn' : 'ok');
  }

  // ---------- Profils NTRIP (plusieurs fournisseurs : SmartNet, CAN-NET…) ----------
  var PROF_FIELDS = { host: 'nHost', port: 'nPort', user: 'nUser', pass: 'nPass', mount: 'nMount', gga: 'nGga', agent: 'nAgent' };
  function profFromFields(name) {
    var p = { name: name };
    Object.keys(PROF_FIELDS).forEach(function (k) { var el = $(PROF_FIELDS[k]); p[k] = el.type === 'checkbox' ? el.checked : el.value; });
    return p;
  }
  function profToFields(p) {
    Object.keys(PROF_FIELDS).forEach(function (k) {
      var el = $(PROF_FIELDS[k]), v = p[k];
      if (el.type === 'checkbox') el.checked = v !== false; else el.value = v === undefined || v === null ? '' : v;
    });
    $('nMountSel').innerHTML = ''; $('mountSelWrap').style.display = 'none';
  }
  function initProfiles() {
    if (!settings.ntripProfiles || !settings.ntripProfiles.length) {
      var first = profFromFields($('nHost').value.indexOf('smartnet') >= 0 ? 'SmartNet' : 'Profil 1');
      settings.ntripProfiles = [first, {
        name: 'CAN-NET', host: 'gps.can-net.ca', port: '2300', user: '', pass: '', mount: 'qcvrsrtcm32', gga: true, agent: ''
      }];
      if (first.host === 'gps.can-net.ca') settings.ntripProfiles.pop();
      settings.ntripActive = 0;
      save(STORE_SETTINGS, settings);
    }
    renderProfiles();
  }
  function renderProfiles() {
    var sel = $('nProfile'); sel.innerHTML = '';
    settings.ntripProfiles.forEach(function (p, i) { addOpt(sel, String(i), p.name || ('Profil ' + (i + 1))); });
    sel.value = String(settings.ntripActive || 0);
    $('nProfName').value = settings.ntripProfiles[settings.ntripActive || 0].name || '';
    $('btnProfDel').disabled = settings.ntripProfiles.length < 2;
  }
  function saveActiveProfile() {
    var i = settings.ntripActive || 0, cur = settings.ntripProfiles[i];
    settings.ntripProfiles[i] = profFromFields(cur ? cur.name : 'Profil');
    persistFields();
  }
  function switchProfile(i) {
    if (state.ntripOn) { setNtripMsg('Arrêter les corrections avant de changer de profil.', 'warn'); renderProfiles(); return; }
    saveActiveProfile();
    settings.ntripActive = i;
    profToFields(settings.ntripProfiles[i]);
    persistFields(); renderProfiles();
    state.base = null;
    setNtripMsg('Profil « ' + settings.ntripProfiles[i].name + ' » chargé.');
  }
  function newProfile() {
    if (state.ntripOn) { setNtripMsg('Arrêter les corrections avant de changer de profil.', 'warn'); return; }
    saveActiveProfile();
    settings.ntripProfiles.push({ name: 'Profil ' + (settings.ntripProfiles.length + 1), host: '', port: '2101', user: '', pass: '', mount: '', gga: true, agent: '' });
    switchProfile(settings.ntripProfiles.length - 1);
    $('nProfName').focus(); $('nProfName').select();
  }
  function renameProfile() {
    var p = settings.ntripProfiles[settings.ntripActive || 0], name = $('nProfName').value.trim();
    if (!name) { $('nProfName').value = p.name; return; }
    p.name = name; save(STORE_SETTINGS, settings); renderProfiles();
  }
  function deleteProfile() {
    if (settings.ntripProfiles.length < 2 || state.ntripOn) return;
    var i = settings.ntripActive || 0;
    if (!confirm('Supprimer le profil « ' + settings.ntripProfiles[i].name + ' » ?')) return;
    settings.ntripProfiles.splice(i, 1);
    settings.ntripActive = 0;
    profToFields(settings.ntripProfiles[0]); persistFields(); renderProfiles();
  }

  // ---------- NTRIP ----------
  function setNtripMsg(text, cls) { var m = $('ntripMsg'); m.textContent = text; m.className = 'msg' + (cls ? ' ' + cls : ''); }
  function ntripStart() {
    persistFields();
    if (!Native) { setNtripMsg('Corrections disponibles seulement dans l’application Android.', 'warn'); return; }
    if (radioMode()) { setNtripMsg('Source « Radio » choisie : le NTRIP mélangerait deux sources de corrections.', 'warn'); return; }
    if (!state.connected || state.sim) { setNtripMsg('Connecter d’abord un récepteur réel.', 'warn'); return; }
    if (!$('nHost').value || !$('nMount').value) { setNtripMsg('Serveur et point de montage requis.', 'warn'); return; }
    state.ntripOn = true; state.lastGgaToCaster = 0;
    $('btnNtrip').disabled = true; $('btnNtripStop').disabled = false;
    if (Native.ntripSetAgent) Native.ntripSetAgent($('nAgent').value.trim());
    if (Native.ntripGgaEnabled) Native.ntripGgaEnabled($('nGga').checked);
    // La position est remise AVANT la connexion : certains serveurs (iMAX, VRS) l'exigent dès la demande.
    if (state.gga && $('nGga').checked) { Native.ntripGga(state.gga.raw); state.lastGgaToCaster = Date.now(); }
    Native.ntripStart($('nHost').value.trim(), parseInt($('nPort').value, 10) || 2101, $('nMount').value.trim(),
      $('nUser').value.trim(), $('nPass').value);
  }
  function ntripStop() {
    state.ntripOn = false; state.base = null;
    $('btnNtrip').disabled = false; $('btnNtripStop').disabled = true;
    if (Native) Native.ntripStop();
    setNtripMsg('Corrections arrêtées.');
  }
  function sourcetable() {
    persistFields();
    if (!Native) { setNtripMsg('Disponible seulement dans l’application Android.', 'warn'); return; }
    if (!$('nHost').value) { setNtripMsg('Indiquer le serveur.', 'warn'); return; }
    setNtripMsg('Lecture de la liste…');
    Native.ntripSourcetable($('nHost').value.trim(), parseInt($('nPort').value, 10) || 2101, $('nUser').value, $('nPass').value);
  }

  // ---------- Système plan (K.1, K.5) et hauteur de canne (K.8) ----------
  function planeOk() { var h = Proj.horizontalById($('jHz').value); return !!(h && h.id !== 'geo'); }
  function rxFresh() { return !!(state.connected && state.gga && Date.now() - state.lastGgaAt < 3000); }
  var NO_PLANE = 'Système plan non choisi — Travail → Système de coordonnées (ex. NAD83 / MTM 7).';
  function specialMode() { return (window.Stake && Stake.active()) ? 'stake' : (window.Refs && Refs.control.active()) ? 'ctl' : ''; }
  function renderSysWarn() {
    var el = $('mbSys'), job = $('mLeve').value.trim(), refs = window.Refs && job ? Refs.linked(job, 1).length : 0;
    var stakeOn = document.body.classList.contains('stake-mode');
    var show = !planeOk() && (refs || stakeOn || specialMode());
    el.style.display = show ? '' : 'none';
    if (show) el.textContent = 'Ce travail n’a pas de système plan — Travail → Système de coordonnées. Implantation et contrôle impossibles.';
  }
  function poleTxt(v) { return v.toFixed(3).replace('.', ',') + ' m'; }
  function renderPole() {
    var v = numVal('mPole', 0), apc = numVal('mApc', 0), b = $('mbPole');
    b.textContent = 'Canne ' + poleTxt(v); b.classList.toggle('zero', v === 0);
    $('mbPoleInfo').textContent = v === 0 ? 'hauteur à 0 : altitude de l’antenne, pas du sol' : (apc ? '+ décalage antenne ' + apc.toFixed(3) + ' m (' + currentDriver().label + ')' : 'bas du support');
  }
  /* Change la hauteur de canne ; 0 demande une confirmation. Vrai si la valeur est retenue. */
  function setPole(v, silent) {
    if (isNaN(v) || v < 0 || v > 10) { alert('Hauteur de canne invalide (0 à 10 m).'); return false; }
    if (v === 0 && !confirm('Hauteur de canne à 0 : mesure au centre de phase de l’antenne?\n\nSinon, toutes les altitudes seront trop hautes de la longueur de la canne.')) return false;
    var old = numVal('mPole', 0);
    $('mPole').value = v.toFixed(3); persistFields(); renderPole();
    if (v === 0) state.zeroOk = $('mLeve').value.trim();
    if (!silent && old !== v) toast('Canne ' + poleTxt(v) + ' : s’applique aux prochains points. Points déjà mesurés : onglet Points, bouton canne.', '', 5000);
    return true;
  }
  function askPole(why) {
    var cur = numVal('mPole', 0);
    for (;;) {
      var t = prompt((why ? why + '\n\n' : '') + 'Hauteur de canne (m), du sol au bas du support du récepteur :', cur.toFixed(3));
      if (t === null) return false;
      var v = parseFloat(String(t).replace(',', '.'));
      if (setPole(v)) return true;
    }
  }

  // ---------- Mesure ----------
  function numVal(id, def) { var v = parseFloat(String($(id).value).replace(',', '.')); return isNaN(v) ? def : v; }
  function startMeasure() {
    // E.1 : le code tapé est appliqué s'il est sans ambiguïté ; sinon on ne mesure pas avec un autre code que celui affiché.
    if (!applyTypedCode()) { alertMsg('Choisir le code dans la liste : « ' + $('codeQ').value.trim() + ' » ne désigne pas un seul code (code actif : ' + (codeBase || 'aucun') + ').'); $('codeQ').focus(); renderCodeList(); return; }
    // E.2 : en levé, numéro dans 001–799 ; 800–999 réservé aux points d'implantation.
    if (!(window.Stake && Stake.active())) refreshAutoName();
    persistFields();
    if (!$('mNom').value.trim()) { alertMsg('Indiquer un nom de point.'); return; }
    var sp = specialMode(); state.forced = false;
    if (sp && !planeOk()) { alertMsg((sp === 'stake' ? 'Implantation' : 'Contrôle') + ' impossible : ' + NO_PLANE + ' Rien n’est mesuré ni enregistré.'); return; }
    if (sp && state.gga && state.gga.quality !== 4) {
      if (!confirm('Solution actuelle : ' + (Nmea.FIX_LABELS[state.gga.quality] || state.gga.quality) + ' (pas RTK fixe).\n\n' + (sp === 'stake' ? 'Implanter' : 'Contrôler') + ' quand même? La solution sera écrite avec la mesure.')) return;
      state.forced = true;
    }
    if (numVal('mPole', 0) === 0 && state.zeroOk !== $('mLeve').value.trim()) {
      if (!askPole('Hauteur de canne à 0 : l’altitude serait celle de l’antenne, pas du sol.')) return;
    }
    state.measDesc = $('mCode').value.trim();
    state.recorder = new Survey.Recorder({
      durationSec: numVal('cDur', 5), minEpochs: numVal('cMin', 3),
      maxSigmaH: numVal('cSH', 2) / 100, maxSigmaV: numVal('cSV', 3) / 100,
      requireFixed: $('cFix').checked
    });
    state.measAgeMax = null;
    $('result').style.display = 'none';
    $('prog').style.width = '0%';
    $('measTxt').textContent = 'Mesure…';
    $('measBox').classList.add('on');
  }
  function cancelMeasure() {
    state.recorder = null; state.pending = null;
    $('measBox').classList.remove('on'); $('prog').style.width = '0%';
    alertMsg('Mesure annulée.');
  }
  function alertMsg(t) { $('result').style.display = 'block'; $('rTitle').textContent = 'Attention'; $('rMsg').textContent = t; $('rMsg').className = 'msg warn'; $('rList').innerHTML = ''; }

  function finishMeasure() {
    var r = state.recorder.result(numVal('mPole', 0), numVal('mApc', 0));
    $('measBox').classList.remove('on');
    if (r.n) {
      var cv = Proj.convert(r.lat, r.lon, r.hEll, job());
      r.est = cv.e; r.nord = cv.n; r.alt = cv.z; r.sep = cv.N; r.warn = cv.warn;
      var sl = sysLabels(cv.hz, cv.vt, cv.z !== null, cv.cal);
      r.systeme = sl.systeme; r.systemeAlti = cv.z !== null ? sl.systemeAlti : 'Ellipsoidale';
      r.calib = cv.cal ? Calib.snapshot(cv.cal) : null;
    }
    r.desc = state.measDesc !== undefined ? state.measDesc : $('mCode').value.trim();   // E.1 : description affichée au moment de Mesurer
    r.qualityLabel = r.n ? (Nmea.FIX_LABELS[r.quality] || String(r.quality)) : ''; r.forced = !!state.forced;
    var sp = specialMode(), pv = null, block = '';
    if (sp && r.n) {
      // J.3 : le point implanté (ou le contrôle gardé) prend le Pcode du point visé, sans ligne — jamais le code de l'écran Mesure.
      r.desc = sp === 'stake' ? Stake.code() : ctlCode();
      pv = sp === 'stake' ? Stake.preview(r) : ctlPreview(r);
      if (!pv) block = (sp === 'stake' ? 'Implantation' : 'Contrôle') + ' impossible : ' + NO_PLANE + ' Rien n’est enregistré.';
      else if (pv.dH > numVal('stMaxDev', 100)) block = 'Écart anormal (' + Math.round(pv.dH).toLocaleString('fr-CA') + ' m) — vérifier le système de coordonnées et la cible. Rien n’est enregistré.';
    }
    r.stk = pv; r.blocked = block;
    r.baseKm = baseKm(); r.baseId = baseIdNow(); r.baseEcef = baseEcefNow();
    r.pdop = state.pdop !== undefined && Date.now() - (state.pdopAt || 0) < 10000 ? state.pdop : null;
    r.corrSrc = corrSourceLabel(); r.ageMax = state.measAgeMax;
    var ageLim = numVal('kAgeMax', 5);
    if (r.n && r.ageMax !== null && r.ageMax !== undefined && r.ageMax > ageLim) {
      r.reasons.push('Âge des corrections jusqu\u2019à ' + r.ageMax.toFixed(1) + ' s (> ' + ageLim + ' s) : liaison ' + (radioMode() ? 'radio' : 'Internet') + ' faible, vérifier ou répéter');
      r.baseWarn = true; r.ageWarn = true;
    }
    // B.5 : ligne de base longue — avertie une seule fois par session (l'info reste dans le résultat et au point).
    var baseNote = '';
    if (r.n && r.baseKm !== null && r.baseKm > numVal('jBaseMax', 10)) {
      r.baseFar = true;
      if (!state.baseWarned) {
        state.baseWarned = true;
        baseNote = 'Ligne de base ' + r.baseKm.toFixed(1) + ' km > ' + numVal('jBaseMax', 10) + ' km : altitude moins fiable, répéter plus tard ou fermer sur un repère (avertissement affiché une fois par session)';
        r.reasons.push(baseNote); r.baseWarn = true;
      }
    }
    state.pending = r;
    var box = $('result'); box.style.display = 'block';
    $('rTitle').textContent = (sp === 'stake' ? 'Implantation — point ' : sp === 'ctl' ? 'Contrôle — mesure ' : 'Point ') + $('mNom').value.trim();
    renderVerdict(r, sp);
    var msg = $('rMsg');
    if (r.ok && r.baseWarn) { msg.className = 'msg warn'; msg.textContent = 'Critères respectés, mais : ' + r.reasons.join(' · '); }
    else if (r.ok) { msg.className = 'msg ok'; msg.textContent = 'Critères respectés.' + (r.reasons.length ? ' ' + r.reasons.join(' · ') : ''); }
    else { msg.className = 'msg bad'; msg.textContent = r.reasons.join(' · ') || 'Mesure invalide.'; }
    var rows = [];
    if (r.n) {
      rows = sp ? [] : [['Description enregistrée', '<b>' + esc(r.desc || '(aucune)') + '</b>' + (codeDescription(r.desc) ? ' · ' + esc(codeDescription(r.desc)) : '')]];
      if (r.est !== null) rows.push(['Est / Nord', r.est.toFixed(3) + ' / ' + r.nord.toFixed(3)]);
      if (r.alt !== null) rows.push(['Altitude CGVD28', r.alt.toFixed(3) + ' m']);
      rows.push(['Canne / antenne', 'canne ' + (r.pole || 0).toFixed(3) + ' m · décalage antenne ' + (r.apc || 0).toFixed(3) + ' m' + (r.systemeAlti ? ' · ' + esc(r.systemeAlti) : '')]);
      if (r.warn) rows.push(['Avertissement', esc(r.warn)]);
      rows = rows.concat([
        ['Latitude', fmtDeg(r.lat)], ['Longitude', fmtDeg(r.lon)],
        ['H ellipsoïdale (au sol)', r.hEll.toFixed(3) + ' m'],
        ['Précision H / V', fmtCm(r.sigmaH) + ' / ' + fmtCm(r.sigmaV)],
        ['Dispersion H / V', fmtCm(r.spreadH) + ' / ' + fmtCm(r.spreadV)],
        ['Époques', r.n + ' retenues' + (r.rejected ? ', ' + r.rejected + ' rejetées (non incluses dans la moyenne)' : '')],
        ['Solution', Nmea.FIX_LABELS[r.quality] || r.quality],
        ['Ligne de base', r.baseKm === null ? 'inconnue' : r.baseKm.toFixed(1) + ' km' + (r.baseId !== null ? ' (' + esc(String(r.baseId)) + ')' : '')],
        ['Corrections', esc(r.corrSrc) + (r.ageMax !== null && r.ageMax !== undefined ? ' · âge max ' + r.ageMax.toFixed(1) + ' s' : '')]
      ]);
    } else rows = [['Époques rejetées', String(r.rejected)]];
    $('rList').innerHTML = rows.map(function (x) { return '<dt>' + x[0] + '</dt><dd>' + x[1] + '</dd>'; }).join('');
    $('btnKeep').disabled = !r.n || !!r.blocked;
    $('btnKeep').textContent = r.ok ? 'Conserver' : 'Conserver quand même';
    // B.3 : enregistrement automatique si les critères sont respectés (pas en implantation ni en contrôle : écarts à voir).
    var special = (window.Stake && Stake.active()) || (window.Refs && Refs.control.active());
    if (r.ok && r.n && !r.ageWarn && $('cAuto').checked && !special) {
      var nm = $('mNom').value.trim();
      keepPoint();
      if (state.pending) $('result').scrollIntoView({ block: 'center' });
      else toast('Point ' + nm + ' enregistré · H ' + fmtCm(r.sigmaH) + ' / V ' + fmtCm(r.sigmaV) + (baseNote ? ' — ' + baseNote : ''), baseNote ? 'warn' : '', baseNote ? 7000 : 2500);
    } else box.scrollIntoView({ block: sp ? 'start' : 'center' });
  }
  /* J.1 / J.5 : écart au point visé et verdict, en tête du résultat ; la qualité suit. */
  function fm(v) { return Math.abs(v).toFixed(3).replace('.', ',') + ' m'; }
  function renderVerdict(r, sp) {
    var box = $('rStake'); $('rQualT').style.display = sp && r.n ? '' : 'none';
    if (!sp || !r.n) { box.style.display = 'none'; return; }
    box.style.display = '';
    if (r.blocked) { box.className = 'stverdict bad'; box.innerHTML = '<b class="big">' + esc(r.blocked) + '</b>'; return; }
    var o = r.stk, parts = [];
    if (o.dN !== null && o.dN !== undefined) parts.push(fm(o.dN) + (o.dN >= 0 ? ' Nord' : ' Sud'), fm(o.dE) + (o.dE >= 0 ? ' Est' : ' Ouest'));
    if (o.off !== undefined) parts.push('ch ' + o.ch.toFixed(3) + ' · déport ' + fm(o.off) + (o.off >= 0 ? ' droite' : ' gauche'));
    parts.push(o.dZ === null ? 'Z : non comparée' : 'Z : ' + (o.dZ >= 0 ? 'déblai ' : 'remblai ') + fm(o.dZ));
    box.className = 'stverdict ' + (o.ok ? 'ok' : 'bad');
    box.innerHTML = '<b class="big">' + esc(o.kind) + ' ' + esc(o.name) + ' — écart ' + fm(o.dH) + '</b><br>Point mesuré : ' + parts.join(' · ') +
      '<br><span class="vd">' + (o.ok ? 'Conforme' : 'Hors tolérance (' + (o.okH ? 'V ' + fm(o.dZ) : 'H ' + fm(o.dH)) + ')') + '</span> <small>tolérance H ≤ ' + o.tolH.toFixed(3) + ' · V ≤ ' + o.tolV.toFixed(3) + ' m</small>' +
      (r.forced ? '<br><small>Solution ' + esc(r.qualityLabel) + ' (pas RTK fixe) : notée avec la mesure.</small>' : '') +
      (sp === 'stake' || $('ctlKeep').checked ? '<br>Description enregistrée : <b id="rStkCode">' + esc(r.desc || '(aucune)') + '</b> <button class="btn edit" id="rStkEdit" type="button" title="Changer la description du point">✎</button>' : '<br><small>Seuls les écarts sont enregistrés (rien n’entre au levé).</small>');
    var ed = $('rStkEdit');
    if (ed) ed.addEventListener('click', function () {
      var nv = prompt('Description du point ' + (sp === 'stake' ? 'implanté' : 'de contrôle') + ' (Pcode, sans ligne) :', r.desc || '');
      if (nv === null) return; r.desc = nv.trim(); $('rStkCode').textContent = r.desc || '(aucune)';
    });
  }
  function ctlCode() { var t = Refs.control.target(), c = t && t.code ? String(t.code).trim() : ''; if (!c) return ''; return Codes.parseDesc(c).base || c.split(/\s+/)[0]; }
  function ctlPreview(r) {
    var t = Refs.control.target(); if (!t || r.est === null || r.est === undefined || !isFinite(r.est) || t.est === null || t.est === undefined) return null;
    var tol = window.Stake ? Stake.tol() : { h: 0.02, v: 0.02 };
    var o = { kind: 'Contrôle', name: t.q || t.nom, dE: r.est - t.est, dN: r.nord - t.nord, tolH: tol.h, tolV: tol.v };
    o.dH = Math.hypot(o.dE, o.dN); o.dZ = t.alt === null || t.alt === undefined || r.alt === null || r.alt === undefined ? null : r.alt - t.alt;
    o.okH = o.dH <= tol.h; o.okV = o.dZ === null || Math.abs(o.dZ) <= tol.v; o.ok = o.okH && o.okV;
    return o;
  }
  var toastTimer = null;
  function toast(t, cls, ms) {
    var el = $('toast'); el.textContent = t; el.className = 'toast on' + (cls ? ' ' + cls : '');
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { el.className = 'toast' + (cls ? ' ' + cls : ''); }, ms || 2500);
  }
  /* B.4 : signal court (vibration + bip) quand un point est enregistré. */
  var audioCtx = null;
  function signalSaved() {
    try { if (navigator.vibrate) navigator.vibrate(120); } catch (e) { /* sans vibreur */ }
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      var o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.frequency.value = 1320; g.gain.value = 0.15; o.connect(g); g.connect(audioCtx.destination);
      o.start(); o.stop(audioCtx.currentTime + 0.12);
    } catch (e) { /* audio indisponible */ }
  }
  function keepPoint() {
    var r = state.pending; if (!r || !r.n) return;
    if (r.blocked) { alertMsg(r.blocked); return; }
    var spk = specialMode();
    var jw = jobWritable(); if (!jw.ok) { alertMsg(jw.why); return; }
    var nm = $('mNom').value.trim();
    if (jobPoints().some(function (q) { return q.nom === nm; })) {
      var nx = settings.jNum === 'libre' ? null : autoPointName();
      alertMsg('Le point ' + nm + ' existe déjà dans ce travail. Changer le nom' + (nx ? ' (prochain libre : ' + nx + ')' : '') + ' puis conserver.');
      if (nx) $('mNom').value = nx;
      return;
    }
    // Contrôle sur un point de référence liée : enregistré au travail (écarts), sans ajouter le point d'origine au levé.
    var ctlNote = '';
    if (window.Refs && Refs.control.active()) {
      var cr = Refs.control.record(r, $('mLeve').value.trim());
      if (!cr.keep) { state.pending = null; state.recorder = null; $('result').style.display = 'none'; $('prog').style.width = '0%'; renderJobBar(); return; }
      ctlNote = cr.note;
    }
    // Point implanté : écarts à la cible enregistrés au travail et notés au point.
    var stake = window.Stake && Stake.active() ? Stake.record(r, $('mLeve').value.trim(), $('mNom').value.trim()) : null;
    if (stake) ctlNote = (ctlNote + ' ' + stake.note).trim();
    var p = {
      leve: $('mLeve').value.trim(), nom: $('mNom').value.trim(), code: r.desc !== undefined ? r.desc : $('mCode').value.trim(), note: ($('mNote').value.trim() + (ctlNote ? ' ' + ctlNote : '')).trim(),
      codeDesc: codeDescription(r.desc !== undefined ? r.desc : $('mCode').value), type: 'mesure',
      est: r.est, nord: r.nord, alt: r.alt, systeme: r.systeme, systemeAlti: r.systemeAlti, sep: r.sep,
      baseKm: r.baseKm, baseId: r.baseId, corrSrc: r.corrSrc, ageMax: r.ageMax,
      lat: r.lat, lon: r.lon, hEll: r.hEll, sigmaH: r.sigmaH, sigmaV: r.sigmaV, n: r.n, rejected: r.rejected,
      qualityLabel: (Nmea.FIX_LABELS[r.quality] || r.quality) + (r.ok ? '' : ' (hors critères)'),
      pole: r.pole, apc: r.apc, recepteur: state.driver ? state.driver.label : '', start: r.start, end: r.end,
      quality: r.quality, pdop: r.pdop, baseEcef: r.baseEcef
    };
    if (r.calib) p.calib = r.calib;
    if (stake) { p.implante = stake.cible; p.implantation = stake.detail; p.type = 'mesure'; }
    if (spk === 'ctl' && r.stk) p.controle = { cible: r.stk.name, dE: r.stk.dE, dN: r.stk.dN, dH: r.stk.dH, dZ: r.stk.dZ, verdict: r.stk.ok ? 'Conforme' : 'Hors tolérance', tolH: r.stk.tolH, tolV: r.stk.tolV };
    if (r.forced) p.qualityLabel += ' (mesure forcée)';
    points.push(p); save(STORE_POINTS, points);
    // J.3 : en implantation / contrôle, le code et la ligne de l'écran Mesure restent tels quels.
    if (!spk) { rememberCode(Codes.parseDesc(p.code).base); if (!(window.LeveCodes && LeveCodes.active())) afterPointCode(); }
    $('mNom').value = settings.jNum === 'libre' ? Survey.nextPointName(p.nom) : (autoPointName() || Survey.nextPointName(p.nom));
    $('mNote').value = '';
    persistFields();
    state.pending = null; state.recorder = null;
    $('result').style.display = 'none'; $('prog').style.width = '0%';
    renderPoints();
    // B.4 : prêt pour le suivant — retour en haut (point par point), numéro incrémenté, code et ligne gardés, contrôle avancé.
    signalSaved();
    if (!(window.LeveCodes && LeveCodes.active()) && !(window.Stake && Stake.active())) window.scrollTo(0, 0);
  }
  function dropPoint() { state.pending = null; state.recorder = null; $('result').style.display = 'none'; $('prog').style.width = '0%'; }
  function redo() { dropPoint(); startMeasure(); }

  // ---------- Ligne de base ----------
  // NTRIP : position de la station lue dans les corrections (1005/1006).
  // Radio : position de la base inscrite (ou prise d'un point mesuré) dans l'onglet Récepteur.
  function baseKm() {
    var g = state.gga;
    if (!g || g.hEll === null || g.lat === null) return null;
    if (radioMode()) {
      var rb = radioBase();
      return rb ? Ntrip.baselineKm(g.lat, g.lon, g.hEll, rb.x, rb.y, rb.z) : null;
    }
    var b = state.base;
    if (!b || Date.now() - b.at > 120000) return null;
    return Ntrip.baselineKm(g.lat, g.lon, g.hEll, b.x, b.y, b.z);
  }
  /* Position de la base (ECEF) au moment de la mesure, pour l'export Flow 360. */
  function baseEcefNow() {
    if (radioMode()) { var rb = radioBase(); return rb ? { x: rb.x, y: rb.y, z: rb.z } : null; }
    var b = state.base;
    return b && Date.now() - b.at <= 120000 ? { x: b.x, y: b.y, z: b.z } : null;
  }
  function baseIdNow() {
    if (radioMode()) {
      var nm = $('kBaseName').value.trim();
      if (nm) return nm;
      return state.gga && state.gga.refStation ? 'station ' + state.gga.refStation : null;
    }
    return state.base ? state.base.id : null;
  }
  function corrTooOld(g) { return g && g.quality >= 2 && g.ageCorr !== null && g.ageCorr !== undefined && g.ageCorr > numVal('kAgeMax', 5); }

  // ---------- Source des corrections : NTRIP (tablette) ou radio (récepteur) ----------
  function radioMode() { return $('kSrc').value === 'radio'; }
  function corrSourceLabel() {
    if (radioMode()) return 'Radio (recepteur)';
    return state.ntripOn ? 'NTRIP ' + $('nMount').value.trim() : 'Aucune relayee par la tablette';
  }
  /* Position de la base (radio) : Est / Nord / Altitude dans le système du travail -> ECEF. */
  function radioBase() {
    var e = numVal('kBaseE', NaN), n = numVal('kBaseN', NaN);
    if (isNaN(e) || isNaN(n)) return null;
    var hz = Proj.horizontalById($('jHz').value);
    if (!hz.zone) return null;
    var gr = Proj.toGrid(e, n, numVal('kBaseZ', NaN), job());   // calibration de site retirée
    var geo = Proj.mtm(hz.zone).inverse(gr.e, gr.n); // NAD83 ou SCRS : écart d'environ 1 m, négligeable pour une ligne de base
    var z = isNaN(gr.z) ? NaN : gr.z, vt = Proj.verticalById($('jVt').value), N = null;
    if (vt.grid) N = Proj.gridValue(vt.grid, geo.lat, geo.lon);
    else if (vt.id === '10588-sep') N = numVal('jSep', NaN);
    var h = isNaN(z) ? (state.gga && state.gga.hEll !== null ? state.gga.hEll : 0) : z + (N === null || isNaN(N) ? 0 : N);
    var p = Ntrip.geoToEcef(geo.lat, geo.lon, h);
    p.lat = geo.lat; p.lon = geo.lon;
    return p;
  }
  function applySrc() {
    var radio = radioMode();
    $('radioBox').style.display = radio ? '' : 'none';
    $('ntripBox').style.display = radio ? 'none' : '';
    if (radio && state.ntripOn) ntripStop();
    renderRadio();
  }
  function renderRadio() {
    if (!radioMode()) return;
    var m = $('radioMsg'), hz = Proj.horizontalById($('jHz').value);
    if (!hz.zone) { m.className = 'msg warn'; m.textContent = 'Choisir un système MTM dans l\u2019onglet Travail pour inscrire la base en Est / Nord.'; return; }
    var rb = radioBase();
    if (!rb) { m.className = 'msg'; m.textContent = 'Inscrire Est et Nord de la base (ou prendre un point mesuré) pour obtenir la ligne de base.'; return; }
    m.className = 'msg ok';
    m.textContent = 'Base : ' + rb.lat.toFixed(6) + '°, ' + rb.lon.toFixed(6) + '°' + (isNaN(numVal('kBaseZ', NaN)) ? ' (altitude non inscrite : hauteur du mobile utilisée)' : '') + '.';
  }
  function fillBasePoints() {
    var sel = $('kBasePt'); sel.innerHTML = '';
    addOpt(sel, '', points.length ? '— Choisir un point (' + points.length + ') —' : '— Aucun point mesuré —');
    points.forEach(function (p, i) { if (p.lat !== null && p.lat !== undefined) addOpt(sel, String(i), p.nom + (p.code ? ' (' + p.code + ')' : '')); });
  }
  function takeBasePoint() {
    var i = $('kBasePt').value; if (i === '') return;
    var p = points[+i]; if (!p) return;
    var cv = Proj.convert(p.lat, p.lon, p.hEll, job()); // recalculé dans le système actuel du travail
    if (cv.e === null) { $('radioMsg').className = 'msg warn'; $('radioMsg').textContent = 'Système du travail sans coordonnées planes.'; return; }
    $('kBaseE').value = cv.e.toFixed(3); $('kBaseN').value = cv.n.toFixed(3);
    $('kBaseZ').value = cv.z !== null ? cv.z.toFixed(3) : '';
    if (!$('kBaseName').value.trim()) $('kBaseName').value = p.nom;
    $('kBasePt').value = '';
    persistFields(); renderRadio();
  }

  // ---------- Travail : nom du levé et systèmes ----------
  /* Calibration de site choisie pour le travail, si elle convient à son système plan.
   * La partie altitude ne s'applique qu'avec le même modèle d'altitude que lors de la calibration. */
  function currentCal() {
    var id = settings.jCal; if (!id) return null;
    var c = calibs.filter(function (x) { return x.id === id; })[0];
    if (!c || c.hz !== $('jHz').value) return null;
    return { id: c.id, nom: c.nom, version: c.version, h: c.h, z: c.vt === $('jVt').value ? c.z : null, zIgnoree: !!c.z && c.vt !== $('jVt').value };
  }
  function job() { return { hz: $('jHz').value, vt: $('jVt').value, sep: numVal('jSep', NaN), cal: currentCal() }; }
  /* Systèmes notés aux points : « EPSG:2950 + CAL REM SADB (2) » quand une calibration s'applique. */
  function sysLabels(hz, vt, hasZ, cal) {
    var calTxt = cal ? ' + CAL ' + Calib.label(cal) : '';
    return {
      systeme: (hz.epsg ? 'EPSG:' + hz.epsg : 'Geographiques') + (cal && cal.h ? calTxt : ''),
      systemeAlti: hasZ ? (vt.grid ? 'EPSG:10588 (' + vt.grid + ')' : vt.id === '10588-sep' ? 'EPSG:10588 (separation fixe)' : 'Ellipsoidale') + (cal && cal.z ? calTxt : '') : ''
    };
  }
  function fillSystems() {
    Proj.HORIZONTAL.forEach(function (sy) {
      var o = document.createElement('option'); o.value = sy.id; o.textContent = sy.label + (Proj.available(sy) ? '' : ' (grille requise)');
      o.disabled = !Proj.available(sy); $('jHz').appendChild(o);
    });
    Proj.VERTICAL.forEach(function (sy) {
      var o = document.createElement('option'); o.value = sy.id; o.textContent = sy.label + (Proj.available(sy) ? '' : ' (grille requise)');
      o.disabled = !Proj.available(sy); $('jVt').appendChild(o);
    });
  }
  function updateJobUi() {
    var hz = Proj.horizontalById($('jHz').value), vt = Proj.verticalById($('jVt').value);
    if (!Proj.available(hz)) { $('jHz').value = '2949'; hz = Proj.horizontalById('2949'); }
    if (!Proj.available(vt)) { $('jVt').value = '10588-2010'; vt = Proj.verticalById('10588-2010'); }
    var sepMode = vt.id === '10588-sep';
    $('jSepWrap').style.display = sepMode ? '' : 'none';
    $('jSepHint').style.display = sepMode ? '' : 'none';
    var msgs = [];
    if (sepMode && isNaN(numVal('jSep', NaN))) msgs.push('Inscrire la séparation N du chantier pour obtenir les altitudes.');
    if (vt.id === '10588-2010') msgs.push('Modèle HT2_2010v70 (NAD83(SCRS) époque 2010) : standard Arpent-Nord, comme « CGVD28 height » dans Emlid Flow.');
    if (vt.id === '10588-2002') msgs.push('Modèle HT2_2002v70 (NAD83(SCRS)v4, époque 2002) : environ 2 cm d\u2019écart avec HT2_2010v70 dans la région de Québec.');
    if (!Proj.hasGrid('NA83SCRS')) msgs.push('Systèmes NAD83 (32186-32188) : grille de conversion NAD83 ↔ NAD83(SCRS) à installer.');
    if (hz.datum === 'NAD83') msgs.push('NAD83 (1986) : conversion par la grille NTv2 NA83SCRS du MRN (Québec).');
    if (state.lastWarn && /zone/.test(state.lastWarn)) msgs.unshift(state.lastWarn + '.');
    var cal = currentCal(), calSel = settings.jCal ? calibs.filter(function (x) { return x.id === settings.jCal; })[0] : null;
    if (calSel && !cal) msgs.push('Calibration ' + Calib.label(calSel) + ' faite en ' + Proj.horizontalById(calSel.hz).label.split(' — ')[0] + ' : non appliquée à ce système.');
    if (cal && cal.zIgnoree) msgs.push('Calibration ' + Calib.label(cal) + ' : altitudes calculées avec un autre modèle ; seule la partie plane s\u2019applique.');
    var m = $('jobMsg'); m.textContent = msgs.join(' '); m.className = 'msg' + (msgs.length ? ' warn' : ''); m.style.display = msgs.length ? '' : 'none';
    var leve = $('mLeve').value.trim();
    $('jobLine').innerHTML = 'Levé <b>' + esc(leve || '(sans nom)') + '</b> · ' + esc(hz.label.split(' — ')[0]) + ' · ' +
      esc(vt.id === 'ellips' ? 'hauteur ellipsoïdale' : vt.id === '10588-sep' ? 'CGVD28 (N = ' + (isNaN(numVal('jSep', NaN)) ? '?' : numVal('jSep', NaN).toFixed(3)) + ')' : 'CGVD28 ' + vt.grid) +
      (cal ? ' · <b>calibration ' + esc(Calib.label(cal)) + '</b>' : '');
  }
  function updateGhost() {
    var v = $('mLeve').value;
    $('leveGhost').innerHTML = '<span class="typed">' + esc(v) + '</span>' + esc(LEVE_TEMPLATE.slice(v.length));
    var m = $('leveMsg');
    if (!v.trim()) { m.style.display = 'none'; return; }
    var r = Codes.validateLeve(v, ssValue());
    m.style.display = '';
    if (r.ok && r.client) {
      var c = r.client;
      m.className = 'msg ok'; m.textContent = 'Nom ' + c.profil + ' conforme : ' + c.antenne.nom + ' · ' + (c.secteur.description || c.secteur.code) + ' · ' + c.type.description + ' · ' + c.nature.description +
        '. Archivage NDA-001 : ' + c.ndaNom + '.';
    } else if (r.ok) {
      var nat = Codes.nat().filter(function (n) { return n.code === r.parts.nat; })[0], ty = Codes.types().filter(function (t) { return t.code === r.parts.type; })[0];
      m.className = 'msg ok'; m.textContent = 'Nom conforme : ' + (ty ? ty.description : '') + ' · ' + (nat ? nat.description : '') + ' · secteur ' + r.parts.sect + '.';
    } else if (r.client) { m.className = 'msg warn'; m.textContent = r.errors.join(' · ') + '.';
    } else if (v.trim().length < 16) {
      m.className = 'msg'; m.textContent = 'En cours de saisie (' + v.trim().length + ' / 16).';
    } else { m.className = 'msg warn'; m.textContent = r.errors.join(' · ') + '. Le levé serait « À vérifier » au dépôt.'; }
  }

  // ---------- Nomenclature : arpenteur, nom du levé, numéros de points ----------
  function ssValue() { var v = $('jSS').value.trim(); return /^\d{1,2}$/.test(v) && +v > 0 ? ('0' + v).slice(-2) : ''; }
  /* Type de levé (#) lu dans le nom du levé, s'il est conforme. */
  function leveType() { var r = Codes.validateLeve($('mLeve').value); return r.parts ? r.parts.type : ''; }
  function fillNomenclature() {
    var t = $('jType'), n = $('jNat'), tv = t.value || settings.jType, nv = n.value || settings.jNat;
    t.innerHTML = ''; n.innerHTML = '';
    Codes.types().forEach(function (x) { addOpt(t, x.code, x.code + ' – ' + x.description); });
    addOpt(n, '', '— Choisir —');
    Codes.nat().forEach(function (x) { addOpt(n, x.code, x.code + ' – ' + x.description); });
    if (tv) t.value = tv;
    if (nv && Codes.nat().some(function (x) { return x.code === nv; })) n.value = nv;
  }
  function renderSS() {
    var ss = ssValue();
    var yr0 = new Date().getFullYear() % 10 === 0;
    $('jAWrap').style.display = yr0 && $('jNum').value === 'an' ? '' : 'none';
    var h = $('jNumHint');
    if ($('jNum').value === 'libre') h.textContent = 'Le nom suivant reprend le dernier en augmentant son numéro (P9 → P10).';
    else if (!ss) h.textContent = 'Choisir votre code d’arpenteur dans « Créer un travail » pour numéroter les points AJJJSS001.';
    else h.textContent = 'Aujourd’hui : ' + Codes.pointPrefix(new Date(), ss, yr0 ? $('jA').value : null) + '001, ' +
      'A = dernier chiffre de l’année, JJJ = jour de l’année, SS = votre code, NNN = 001 à 799 en levé, 800 à 999 en implantation' + (yr0 ? ' ; année en 0 : A = dernier chiffre de l’année avant le début du contrat' : '') + '.';
  }
  /* 1 · Code d'arpenteur : liste des codes actifs de reference.json, choisi une fois et gardé sur l'appareil.
   * Sans reference.json : 01 à 99 (les noms viennent avec le fichier). */
  function fillSS() {
    var sel = $('jSS'), raw = String(sel.value || settings.jSS || '').trim(), cur = /^\d{1,2}$/.test(raw) && +raw > 0 ? ('0' + raw).slice(-2) : '';
    var list = Codes.arpenteursActifs();
    sel.innerHTML = '';
    addOpt(sel, '', list.length ? '— Choisir votre code —' : '— Choisir (charger reference.json pour les noms) —');
    if (list.length) list.forEach(function (a) { addOpt(sel, a.ss, a.ss + ' – ' + a.nom); });
    else for (var i = 1; i <= 99; i++) addOpt(sel, ('0' + i).slice(-2), ('0' + i).slice(-2));
    if (cur && !Array.prototype.some.call(sel.options, function (o) { return o.value === cur; })) {
      var a = Codes.arpenteur(cur);
      addOpt(sel, cur, cur + (a ? ' – ' + a.nom + ' (inactif)' : ' (absent de reference.json)'));
    }
    sel.value = cur;
    if (settings.jSS !== cur) { settings.jSS = cur; save(STORE_SETTINGS, settings); }
  }
  /* 3 · Date du travail (aujourd'hui par défaut). */
  function newJobDate() {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec($('nDate').value || '');
    return m ? new Date(+m[1], +m[2] - 1, +m[3]) : new Date();
  }
  function showEl(id, on) { $(id).style.display = on ? '' : 'none'; }
  function fillList(id, list, label, cur, fmt) {
    var sel = $(id); sel.innerHTML = ''; addOpt(sel, '', '— ' + label + ' —');
    list.forEach(function (x) { addOpt(sel, x.code, fmt ? fmt(x) : x.code + ' · ' + (x.nom || x.description)); });
    if (list.some(function (x) { return x.code === cur; })) sel.value = cur; else if (list.length === 1) sel.value = list[0].code;
    return sel.value;
  }
  /* Écran « Créer un travail » : tout par listes, dans l'ordre code → contrat → date → secteur → type → nature → nom.
   * Le dernier contrat, antenne, secteur, type et nature restent choisis pour le travail suivant (même chantier). */
  var pendingJob = null;
  function renderNewJob() {
    var ss = ssValue(), d = newJobDate(), hasAff = Codes.hasAffectations();
    // 2 · Mon contrat : contrats auxquels ce code est affecté à cette date ; un seul → choisi d'office.
    var list = hasAff && ss ? Codes.contratsDe(ss, Codes.isoDay(d)) : [], sel = $('jContrat');
    showEl('jContratWrap', hasAff);
    sel.innerHTML = '';
    addOpt(sel, '', !ss ? '— Choisir d’abord votre code —' : list.length ? '— Choisir (' + list.length + ') —' : 'Aucun contrat pour le code ' + ss + ' à cette date');
    list.forEach(function (c) { addOpt(sel, c.numero, c.numero + (c.nom ? ' · ' + c.nom : '') + (c.fin ? ' (jusqu’au ' + c.fin + ')' : '')); });
    if (list.some(function (c) { return c.numero === settings.jContrat; })) sel.value = settings.jContrat;
    else if (list.length === 1) sel.value = list[0].numero;
    sel.disabled = !list.length;
    if (sel.value && sel.value !== settings.jContrat) { settings.jContrat = sel.value; save(STORE_SETTINGS, settings); }
    var c = list.filter(function (x) { return x.numero === sel.value; })[0] || null, prof = c && c.nomenclature;
    renderDocs('btnDocsNew', 'docsNewMsg', c ? c.numero : ''); $('docsNewWrap').style.display = c ? '' : 'none';
    // Sans contrat (pas d'affectation à cette date, ou pas de reference.json) : secteur inscrit, comme avant.
    var libre = !c && (!hasAff || (!!ss && !list.length));
    var secs = c && !prof ? c.secteurs : [];
    showEl('jCAntWrap', !!prof); showEl('jCSectWrap', !!prof);
    showEl('jSectSelWrap', !prof && secs.length > 1); showEl('jSectFixWrap', !prof && secs.length === 1); showEl('jSectFreeWrap', libre);
    showEl('jCTypeWrap', !!prof); showEl('jCNatWrap', !!prof); showEl('jTypeWrap', !prof); showEl('jNatWrap', !prof);
    var p = { date: d, ss: ss };
    if (prof) {
      // 4 · Antenne puis secteur de l'antenne (secteurs « non utilisés » masqués) ; 5-6 · types et natures du client.
      p.antenne = fillList('jCAnt', prof.antennes, 'Antenne', settings.jCAnt, function (a) { return a.code + ' · ' + a.nom; });
      var ant = prof.antennes.filter(function (a) { return a.code === p.antenne; })[0];
      p.secteur = fillList('jCSect', ant ? ant.secteurs.filter(function (x) { return x.utilise; }) : [], ant ? 'Secteur (' + ant.secteurs.filter(function (x) { return x.utilise; }).length + ')' : 'Choisir d’abord l’antenne', settings.jCSect,
        function (x) { return x.code + ' · ' + (x.description || ''); });
      $('jCSect').disabled = !ant;
      p.type = fillList('jCType', prof.types, 'Type', settings.jCType, function (x) { return x.code + ' · ' + x.description; });
      p.nature = fillList('jCNat', prof.natures, 'Nature', settings.jCNat, function (x) { return x.code + ' · ' + x.description; });
    } else {
      if (secs.length > 1) {
        p.sect = fillList('jSectSel', secs, 'Secteur (' + secs.length + ')', $('jSect').value.trim().toUpperCase(),
          function (x) { return x.code + (x.wbs ? ' · ' + x.wbs : '') + (x.description ? ' · ' + x.description : ''); });
      } else if (secs.length === 1) {
        p.sect = secs[0].code;
        $('jSectFix').textContent = secs[0].code + (secs[0].wbs ? ' · ' + secs[0].wbs : '') + (secs[0].description ? ' · ' + secs[0].description : '');
      } else p.sect = libre ? $('jSect').value.trim().toUpperCase() : '';
      if (p.sect && p.sect !== $('jSect').value.trim().toUpperCase()) { $('jSect').value = p.sect; persistFields(); }
      p.type = $('jType').value; p.nat = $('jNat').value;
    }
    var r = hasAff && !c && !libre ? { nom: '', nda: '', manque: [ss ? 'contrat' : 'code d’arpenteur'] } : Codes.nomTravail(c, p);
    // 7 · Nom du levé, composé en direct, en lecture seule.
    var pv = $('nPreview'), m = $('nMsg'), btn = $('btnCreate');
    if (r.nom) {
      pv.className = 'nompreview';
      pv.innerHTML = esc(r.nom) + (r.nda ? '<small>Archivage NDA-001 : ' + esc(r.nda) + '</small>' : '');
    } else { pv.className = 'nompreview vide'; pv.textContent = 'À choisir : ' + r.manque.join(', '); }
    var msgs = [], warn = false, existe = r.nom && (jobs[r.nom] || jobPoints(r.nom).length);
    if (existe) {
      warn = true;
      msgs.push('Ce travail existe déjà sur l’appareil (' + jobPoints(r.nom).length + ' point(s)) : le bouton le rouvre. ' +
        (prof ? 'La nomenclature ' + prof.nom + ' n’a pas de numéro de levé dans la journée ; pour un 2e travail distinct, utiliser « Modifier le nom ».' : 'Pour un 2e travail distinct, changer le type de levé (#) ou utiliser « Modifier le nom ».'));
    }
    if (r.nom && !sameDay(d, new Date())) { warn = true; msgs.push('Date autre qu’aujourd’hui : le travail s’ouvrira en consultation seulement (aucune mesure).'); }
    if (libre && ss && hasAff) msgs.push('Aucun contrat affecté au code ' + ss + ' à cette date (Administration → Contrats) : secteur à inscrire.');
    m.style.display = msgs.length ? '' : 'none'; m.className = 'msg' + (warn ? ' warn' : ''); m.textContent = msgs.join(' ');
    btn.disabled = !r.nom; btn.textContent = existe ? 'Ouvrir le travail existant' : 'Créer le travail';
    pendingJob = r.nom ? { r: r, c: c, date: d } : null;
  }
  /* G : « Documents du contrat » — ouvre l'adresse contrats[].liste_consultation de reference.json (Excel ou navigateur). */
  var DOCS_ABSENT = 'Liste de consultation pas encore publiée — demander au responsable des registres.';
  function renderDocs(btnId, msgId, numero) {
    var b = $(btnId), m = $(msgId), url = numero ? Codes.listeConsultation(numero) : '';
    b.style.display = numero ? '' : 'none'; b.disabled = !url; b.setAttribute('data-url', url); b.setAttribute('data-ctr', numero || '');
    b.textContent = '📄 Documents du contrat' + (numero ? ' ' + numero : '');
    m.style.display = numero && !url ? '' : 'none'; m.textContent = DOCS_ABSENT;
  }
  function openDocs() {
    var url = this.getAttribute('data-url'); if (!url) return;
    if (!navigator.onLine) { alert('Pas de réseau : la liste de consultation s\u2019ouvre en ligne (SharePoint). Réessayer avec le réseau cellulaire ou le Wi-Fi.'); return; }
    if (Native && Native.openUrl) Native.openUrl(url); else window.open(url, '_blank', 'noopener');
  }
  function createJob() {
    var j = pendingJob; if (!j) return;
    var nom = j.r.nom, existait = !!(jobs[nom] || jobPoints(nom).length);
    $('mLeve').value = nom; registerJob(nom);
    if (j.c) jobs[nom].contrat = { numero: j.c.numero, nom: j.c.nom };
    if (j.r.client) jobs[nom].client = { profil: j.r.client, nda: j.r.nda };
    save(STORE_JOBS, jobs);
    $('leveEdit').style.display = 'none'; $('mLeve').readOnly = true;
    persistFields(); updateGhost(); updateJobUi(); renderPoints(); refreshAutoName(); renderNewJob();
    var m = $('leveMsg'); m.style.display = ''; m.className = 'msg ok';
    m.textContent = (existait ? 'Travail rouvert : ' : 'Travail créé : ') + nom + (j.r.nda ? ' (archivage NDA-001 : ' + j.r.nda + ')' : '') + '.';
    window.scrollTo(0, 0);
    setTimeout(function () { askPole('Travail ' + nom + ' : hauteur de canne.'); }, 50);
  }
  function alertLeve(t) { var m = $('leveMsg'); m.style.display = ''; m.className = 'msg warn'; m.textContent = t; }
  /* Prochain numéro AJJJSS### libre (tous les points de l'appareil), ou null si non applicable. */
  function autoPointName() {
    var ss = ssValue(); if ($('jNum').value !== 'an' || !ss) return null;
    var yr0 = new Date().getFullYear() % 10 === 0;
    if (yr0 && !/^\d$/.test($('jA').value)) return null;
    var prefix = Codes.pointPrefix(new Date(), ss, yr0 ? $('jA').value : null);
    return Codes.nextPointNumber(prefix, points.map(function (p) { return p.nom; }), Codes.pointRange(leveType()));
  }
  /* Nomenclature AN : remplace un nom par défaut, ou d'un autre jour / autre code, par le prochain numéro du jour. */
  function refreshAutoName() {
    if ($('jNum').value !== 'an') return;
    var auto = autoPointName(), cur = $('mNom').value.trim();
    var rg = Codes.pointRange(leveType()), nnn = /^\d{9}$/.test(cur) ? +cur.slice(6) : null;
    var horsPlage = nnn !== null && cur.slice(0, 6) === (auto || '').slice(0, 6) && (nnn < rg.min || nnn > rg.max);   // ex. travail d'implantation : 001 → 800
    if (auto && (!cur || /^\d{1,3}$/.test(cur) || (/^\d{9}$/.test(cur) && cur.slice(0, 6) !== auto.slice(0, 6)) || horsPlage)) { $('mNom').value = auto; persistFields(); }
  }

  // ---------- Fichier de référence (reference.json, gardé sur l'appareil) ----------
  function renderRef() {
    var m = $('refMsg'), v = Codes.refVersion();
    $('btnRefClear').style.display = v !== null ? '' : 'none';
    renderNewJob();
    if (typeof renderJobBar === 'function' && $('curJob')) renderJobBar();   // G : bouton « Documents du contrat » du travail ouvert
    if (v === null) { m.className = 'msg'; m.textContent = 'Aucun fichier chargé : natures de la copie publique (' + Codes.nat().length + '), ' + Codes.count() + ' codes de points.'; return; }
    m.className = 'msg ok';
    m.textContent = 'reference.json' + (v ? ' du ' + v : '') + ' : ' + Codes.arpenteurs().length + ' code(s) d\u2019arpenteur, ' + Codes.nat().length + ' nature(s)' +
      (Codes.hasAffectations() ? ', ' + Codes.contrats().length + ' contrat(s) avec affectations.' : '.');
  }
  function loadRefFile(file) {
    var fr = new FileReader();
    fr.onload = function () {
      try {
        var kept = Codes.loadReference(JSON.parse(String(fr.result).replace(/^\uFEFF/, '')));
        save(STORE_REF, kept); Codes.applyReference(kept);
        fillNomenclature(); fillSS(); renderSS(); renderRef(); updateGhost();
      } catch (e) { $('refMsg').className = 'msg bad'; $('refMsg').textContent = 'Fichier refusé : ' + e.message + '.'; }
    };
    fr.onerror = function () { $('refMsg').className = 'msg bad'; $('refMsg').textContent = 'Lecture impossible.'; };
    fr.readAsText(file);
  }

  // ---------- Codes de points (Pcodes) ----------
  var codeBase = '';
  function codeDescription(desc) { var c = Codes.byCode(Codes.parseDesc(desc).base); return c ? c.description : ''; }
  function fillControls() {
    var sel = $('mCtl'); sel.innerHTML = '';
    Codes.CONTROLS.forEach(function (c) { addOpt(sel, c.v, c.label); });
    var box = $('cmdChips'); box.innerHTML = '';
    Codes.commands().forEach(function (c) {
      var b = document.createElement('button'); b.className = 'chip'; b.type = 'button'; b.textContent = c.code; b.title = c.description;
      b.addEventListener('click', function () { $('mCode').value = $('mCode').value.trim() + '_' + c.code; onDescEdit(); });
      box.appendChild(b);
    });
    var u = document.createElement('button'); u.className = 'chip'; u.type = 'button'; u.textContent = '_ liaison';
    u.title = 'Liaison multiple : 526 1.2_2.1 ferme le string 1 et débute le string 2';
    u.addEventListener('click', function () { $('mCode').value = $('mCode').value.trim() + '_'; $('mCode').focus(); });
    box.appendChild(u);
  }
  function renderCodeList() {
    var q = $('codeQ').value, list = Codes.search(q, 8), box = $('codeList');
    box.innerHTML = '';
    list.forEach(function (c) {
      var b = document.createElement('button'); b.type = 'button';
      b.innerHTML = '<span class="c">' + esc(c.code) + '</span><span class="a">' + esc(c.aph) + '</span><span class="d">' + esc(c.description) + '<small>' + esc(c.categorie) + '</small></span>';
      b.addEventListener('click', function () { pickCode(c.code); });
      box.appendChild(b);
    });
    box.classList.toggle('on', list.length > 0 && q.trim().length > 0);
  }
  /* E.1 : état de la recherche de code — vide, résolue (un seul code) ou en attente d'un choix dans la liste. */
  function typedCode() {
    if ((window.LeveCodes && LeveCodes.active())) return { state: 'none' };
    var q = $('codeQ').value.trim(); if (!q) return { state: 'none' };
    var c = Codes.resolveTyped(q);
    if (c && c === codeBase) return { state: 'same', code: c };
    return c ? { state: 'auto', code: c, q: q } : { state: 'pending', q: q };
  }
  function applyTypedCode() { var t = typedCode(); if (t.state === 'auto' || t.state === 'same') pickCode(t.code); return typedCode().state !== 'pending'; }
  function pickCode(code) {
    if (code !== codeBase) { $('mStr').value = nextString(code); $('mCtl').value = '.1'; }
    codeBase = code;
    $('codeQ').value = ''; $('codeList').classList.remove('on');
    buildDesc(); renderCodeSel();
  }
  /* Prochain numéro de ligne libre pour ce code, dans le levé courant. */
  function nextString(code) {
    var leve = $('mLeve').value.trim(), max = 0;
    points.forEach(function (p) {
      if (p.leve !== leve) return;
      String(p.code || '').split('_').forEach(function (part, i) {
        var d = Codes.parseDesc(i ? (/^\d+(\.\d)?$/.test(part.trim()) ? Codes.parseDesc(p.code).base + ' ' + part : part) : part);
        if (d.base === code && d.str) max = Math.max(max, +d.str);
      });
    });
    return String(max + 1);
  }
  function buildDesc() {
    var extra = Codes.parseDesc($('mCode').value).extra;
    $('mCode').value = Codes.compose(codeBase, $('mStr').value, $('mCtl').value, extra);
    persistFields(); renderCodeHint();
  }
  function onDescEdit() {
    var d = Codes.parseDesc($('mCode').value);
    codeBase = d.base; $('mStr').value = d.str; $('mCtl').value = d.ctl;
    persistFields(); renderCodeSel(); renderCodeHint();
  }
  function renderCodeSel() {
    var c = codeBase ? Codes.byCode(codeBase) : null;
    $('codeSel').innerHTML = !codeBase ? '<span class="hint">Aucun code choisi.</span>'
      : c ? 'Code <b>' + esc(c.code) + (c.aph ? ' ' + esc(c.aph) : '') + '</b> · ' + esc(c.description) + ' <span class="hint">(' + esc(c.categorie) + ')</span>'
        : '<span style="color:var(--warn)">Code « ' + esc(codeBase) + ' » absent de la liste des Pcodes.</span>';
    var rec = $('codeRecent'); rec.innerHTML = '';
    (settings.recentCodes || []).forEach(function (code) {
      var k = Codes.byCode(code); if (!k) return;
      var b = document.createElement('button'); b.type = 'button'; b.className = 'chip' + (code === codeBase ? ' sel' : '');
      b.textContent = code + (k.aph ? ' ' + k.aph : ''); b.title = k.description;
      b.addEventListener('click', function () { pickCode(code); });
      rec.appendChild(b);
    });
  }
  function renderCodeHint() {
    var d = Codes.parseDesc($('mCode').value), h = $('codeHint');
    var ctl = Codes.CONTROLS.filter(function (c) { return c.v === d.ctl; })[0];
    h.textContent = !d.base ? 'Description : Pcode String.Contrôle, ex. 526 1.1 (code 526, ligne 1, début de ligne).'
      : 'Ce point : code ' + d.base + (d.str ? ', ligne ' + d.str : ', sans ligne') + (d.ctl && ctl ? ', ' + ctl.label.replace(/^\.\d /, '').toLowerCase() : '') + (d.extra ? ', ' + d.extra : '') + '.';
  }
  function rememberCode(code) {
    if (!code || !Codes.byCode(code)) return;
    var r = (settings.recentCodes || []).filter(function (c) { return c !== code; });
    r.unshift(code); settings.recentCodes = r.slice(0, 8); save(STORE_SETTINGS, settings);
  }
  /* Après un point : le contrôle ne vaut que pour ce point ; une forme fermée (.2) prépare la ligne suivante. */
  function afterPointCode() {
    var d = Codes.parseDesc($('mCode').value);
    codeBase = d.base;
    if (d.extra) { $('mCode').value = Codes.compose(d.base, d.str, '', ''); onDescEdit(); return; }
    if (d.ctl === '.2') { $('mStr').value = String((+d.str || 0) + 1); $('mCtl').value = '.1'; }
    else $('mCtl').value = '';
    buildDesc(); renderCodeSel();
  }
  function newString() {
    if (!codeBase) { $('codeQ').focus(); return; }
    var n = Math.max(+nextString(codeBase), (+$('mStr').value || 0) + 1);
    $('mStr').value = String(n); $('mCtl').value = '.1'; buildDesc();
  }

  // ---------- Points ----------
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function renderPoints() {
    fillBasePoints(); if (window.AppCtx) renderJobBar();
    document.dispatchEvent(new Event('cg:points'));
    var all = $('ptAll').checked, cur = $('mLeve').value.trim();
    var shown = []; points.forEach(function (p, i) { if (all || (p.leve || '') === cur) shown.push({ p: p, i: i }); });
    $('nbPoints').textContent = shown.length ? '(' + shown.length + ')' : '';
    $('ptEmpty').style.display = shown.length ? 'none' : 'block';
    $('ptEmpty').textContent = all ? 'Aucun point sur l\u2019appareil.' : 'Aucun point dans le travail ' + (cur || '(sans nom)') + '.';
    $('ptJobTh').style.display = all ? '' : 'none';
    $('btnExport').textContent = all ? 'Exporter tous les travaux (CSV)' : 'Exporter le travail en cours (CSV)';
    $('btnExportFlow').textContent = all ? 'Exporter tous les travaux pour Flow 360' : 'Exporter pour Flow 360';
    $('ptBody').innerHTML = shown.map(function (x) {
      var p = x.p, i = x.i;
      var f3 = function (v) { return v === null || v === undefined ? '—' : v.toFixed(3); };
      var theo = p.type && p.type !== 'mesure';
      var d = Codes.parseDesc(p.code), k = d.base ? Codes.byCode(d.base) : null, hist = p.codeHist && p.codeHist.length;
      var codeTd = d.base ? esc(d.base) + (k && k.aph ? ' ' + esc(k.aph) : '') : '—';
      var descTd = esc(p.code || '') + (hist ? ' <span class="corr" title="' + esc(p.codeHist.map(function (h) { return h.date.slice(0, 16).replace('T', ' ') + ' : ' + (h.ancien || '(vide)') + ' → ' + h.nouveau; }).join('\n')) + '">corrigé</span>' : '');
      return '<tr><td' + (theo ? ' class="theo" title="' + esc(p.type + (p.formule ? ' : ' + p.formule : '')) + '"' : '') + '>' + esc(p.nom) + '</td><td>' + codeTd + '</td><td>' + descTd + ' <button class="btn edit" data-edit="' + i + '" title="Corriger la description (code) du point">✎</button></td><td class="num">' + f3(p.est) + '</td><td class="num">' + f3(p.nord) +
        '</td><td class="num">' + f3(p.alt) + (theo || p.pole === undefined ? '' : '<br><button class="btn edit pole" data-pole="' + i + '" title="Corriger la hauteur de canne de ce point (altitude recalculée)">canne ' + (+p.pole).toFixed(3) + (p.poleHist && p.poleHist.length ? ' *' : '') + '</button>') + '</td><td class="num">' + fmtCm(p.sigmaH) + '</td><td class="num">' + fmtCm(p.sigmaV) +
        '</td>' + (all ? '<td>' + esc(p.leve || '') + '</td>' : '') + '<td><button class="btn danger" data-del="' + i + '" title="Supprimer">✕</button></td></tr>';
    }).join('');
  }
  /* E.3 : corriger la description (code) d'un point déjà levé ; l'ancienne valeur est gardée (trace). */
  function editPointCode(i) {
    var p = points[i]; if (!p) return;
    var nv = prompt('Description du point ' + p.nom + ' (Pcode String.Contrôle, ex. 652 1.1) :', p.code || '');
    if (nv === null) return;
    nv = nv.trim().replace(/\s+/g, ' ');
    if (nv === (p.code || '')) return;
    var base = Codes.parseDesc(nv).base;
    if (base && !Codes.byCode(base) && !confirm('Le code « ' + base + ' » n\u2019est pas dans la liste des Pcodes. Garder quand même ?')) return;
    p.codeHist = p.codeHist || [];
    p.codeHist.push({ ancien: p.code || '', nouveau: nv, date: new Date().toISOString(), ss: ssValue() || '' });
    p.code = nv; p.codeDesc = codeDescription(nv);
    save(STORE_POINTS, points); renderPoints();
  }
  /* K.8 : corriger après coup la hauteur de canne d'un point (ou de tous les points du travail mesurés avec la même hauteur) ;
   * l'altitude et la hauteur ellipsoïdale sont recalculées, la trace est gardée. */
  function editPointPole(i) {
    var p = points[i]; if (!p || p.pole === undefined) return;
    var jw = jobWritable();
    if ((p.leve || '') !== $('mLeve').value.trim() || !jw.ok) { alert('Le point ' + p.nom + ' appartient à un travail en consultation : il ne peut pas être corrigé.'); return; }
    var t = prompt('Hauteur de canne du point ' + p.nom + ' (m) — mesurée avec ' + (+p.pole).toFixed(3) + ' m :', (+p.pole).toFixed(3));
    if (t === null) return;
    var nv = parseFloat(String(t).replace(',', '.'));
    if (isNaN(nv) || nv < 0 || nv > 10) { alert('Hauteur invalide.'); return; }
    if (nv === +p.pole) return;
    var same = points.filter(function (q) { return q !== p && (q.leve || '') === (p.leve || '') && q.pole !== undefined && +q.pole === +p.pole && (!q.type || q.type === 'mesure'); });
    var list = [p];
    if (same.length && confirm('Appliquer aussi ' + nv.toFixed(3) + ' m aux ' + same.length + ' autres points du travail mesurés avec ' + (+p.pole).toFixed(3) + ' m?')) list = list.concat(same);
    list.forEach(function (q) {
      var d = (+q.pole) - nv;   // canne plus courte → sol plus haut
      q.poleHist = q.poleHist || [];
      q.poleHist.push({ ancien: +q.pole, nouveau: nv, date: new Date().toISOString(), ss: ssValue() || '' });
      if (q.alt !== null && q.alt !== undefined) q.alt += d;
      if (q.hEll !== null && q.hEll !== undefined) q.hEll += d;
      q.pole = nv;
    });
    save(STORE_POINTS, points); renderPoints();
    toast(list.length + ' point(s) : canne ' + nv.toFixed(3) + ' m, altitude recalculée (trace gardée).', '', 4000);
  }
  function exportCsv() {
    var cur = $('mLeve').value.trim(), list = $('ptAll').checked ? points : points.filter(function (p) { return (p.leve || '') === cur; });
    if (!list.length) return;
    var csv = Survey.toCsv(list);
    var d = new Date();
    var stamp = String(d.getFullYear()).slice(2) + ('0' + (d.getMonth() + 1)).slice(-2) + ('0' + d.getDate()).slice(-2);
    var leve = ($('ptAll').checked ? 'tous_travaux' : (cur || 'collecte')).replace(/[^\w#-]+/g, '_');
    var name = leve + '_' + stamp + '.csv';
    if (Native) { Native.saveFile(name, 'text/csv', csv); return; }
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv' }));
    a.download = name; document.body.appendChild(a); a.click(); a.remove();
  }

  /* Export au format « CSV personnalisé » d'Emlid Flow 360 (42 colonnes), pour l'import dans Flow 360. */
  function exportFlow360() {
    var cur = $('mLeve').value.trim(), all = $('ptAll').checked;
    var list = all ? points : points.filter(function (p) { return (p.leve || '') === cur; });
    if (!list.length) return;
    var ss = ssValue(), a = ss ? Codes.arpenteur(ss) : null;
    var csv = Flow360.toCsv(list, { author: a ? a.nom : (ss ? 'Arpenteur ' + ss : ''), convert: Proj.convert });
    var name = (all ? 'tous_travaux' : (cur || 'collecte')).replace(/[^\w#-]+/g, '_') + '_FLOW360.csv';
    // Sans BOM : fichier destiné à Flow 360, pas à Excel.
    if (Native) { Native.saveFile(name, 'text/csv;nobom', csv); return; }
    var el = document.createElement('a');
    el.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    el.download = name; document.body.appendChild(el); el.click(); el.remove();
  }

  // ---------- Position approchée de la tablette (carte sans récepteur ; jamais pour mesurer) ----------
  var devloc = { on: false, fix: null, err: '', watch: null };
  function onDevLoc(ev) {
    if (ev.err) { devloc.err = ev.err; devloc.fix = null; }
    else { devloc.err = ''; devloc.fix = { lat: ev.lat, lon: ev.lon, acc: ev.acc > 0 ? ev.acc : null, prov: ev.prov || '', at: Date.now() }; }
    document.dispatchEvent(new Event('cg:devloc'));
  }
  function startDevLoc() {
    if (devloc.on) return; devloc.on = true;
    if (Native && Native.startDeviceLocation) { Native.startDeviceLocation(); return; }
    if (navigator.geolocation) {   // navigateur (mode simulation)
      devloc.watch = navigator.geolocation.watchPosition(function (p) { onDevLoc({ lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy, prov: 'navigateur' }); },
        function (e) { onDevLoc({ err: e.code === 1 ? 'Autorisation de localisation refusée' : 'Position de l\u2019appareil indisponible' }); }, { enableHighAccuracy: true, maximumAge: 5000 });
    } else onDevLoc({ err: 'Position de l\u2019appareil indisponible' });
  }
  function stopDevLoc() {
    if (!devloc.on) return; devloc.on = false;
    if (Native && Native.stopDeviceLocation) Native.stopDeviceLocation();
    if (devloc.watch !== null && navigator.geolocation) { navigator.geolocation.clearWatch(devloc.watch); devloc.watch = null; }
  }
  /* Position de la tablette dans le système du travail (calibration comprise), si récente (30 s) ; sinon null. */
  function deviceHere() {
    var f = devloc.fix; if (!f || Date.now() - f.at > 30000) return null;
    var c = Proj.convert(f.lat, f.lon, null, job());
    if (!c || c.e === null) return null;
    return { e: c.e, n: c.n, z: null, acc: f.acc, prov: f.prov, device: true };
  }

  // ---------- Événements du module natif ----------
  function b64ToBytes(b64) {
    var bin = atob(b64), out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  window.GnssApp = {
    onNative: function (ev) {
      if (typeof ev === 'string') { try { ev = JSON.parse(ev); } catch (e) { return; } }
      switch (ev.t) {
        case 'devloc': onDevLoc(ev); break;
        case 'data': if (state.decoder) state.decoder.pushBytes(b64ToBytes(ev.b64)); break;
        case 'bt':
          if (ev.state === 'connected') {
            // Page rechargée pendant que le service était relié : recréer le décodeur.
            if (!state.decoder) { state.driver = currentDriver(); state.decoder = state.driver.createDecoder(onSentence); }
            onConnected('Connecté à ' + (ev.msg || 'récepteur') + '.');
          }
          else if (ev.state === 'connecting') setBtMsg('Connexion…');
          else if (ev.state === 'reconnecting') {
            // Coupure du lien : le service réessaie seul ; les corrections NTRIP restent ouvertes.
            if (!state.connected) onConnected('');
            setBtMsg(ev.msg || 'Lien perdu — reconnexion…', 'warn');
          }
          else if (ev.state === 'error') { onDisconnected('Erreur : ' + (ev.msg || ''), 'bad'); if (state.ntripOn) ntripStop(); }
          else { onDisconnected(ev.msg || 'Déconnecté.'); if (state.ntripOn) ntripStop(); }
          break;
        case 'ntrip':
          var cls = ev.state === 'connected' ? 'ok' : (ev.state === 'error' || ev.state === 'retry') ? 'bad' : '';
          var kb = ev.bytes ? ' — ' + (ev.bytes / 1024).toFixed(1) + ' ko reçus' : '';
          setNtripMsg((ev.msg || ev.state) + kb, cls);
          if (ev.state === 'stopped') { state.ntripOn = false; $('btnNtrip').disabled = false; $('btnNtripStop').disabled = true; }
          else if (!state.ntripOn) { state.ntripOn = true; $('btnNtrip').disabled = true; $('btnNtripStop').disabled = false; }
          break;
        case 'base':
          state.base = { id: ev.id, x: ev.x, y: ev.y, z: ev.z, at: Date.now() };
          break;
        case 'sourcetable':
          if (ev.error) { setNtripMsg('Liste impossible : ' + ev.error + ' (vérifier le serveur, le port et la connexion Internet).', 'bad'); break; }
          var pos = state.gga && state.gga.lat !== null ? { lat: state.gga.lat, lon: state.gga.lon } : null;
          var list = Ntrip.mountList(ev.mounts || [], pos), sel = $('nMountSel');
          sel.innerHTML = '';
          if (!list.length) {
            $('mountSelWrap').style.display = 'none';
            setNtripMsg('Le serveur n\u2019a renvoyé aucun point de montage. Vérifier le serveur, le port et les identifiants, ou inscrire le nom à la main.', 'warn');
            break;
          }
          addOpt(sel, '', '— Choisir (' + list.length + ') —');
          list.forEach(function (m) { addOpt(sel, m.name, m.label); });
          if (list.some(function (m) { return m.name === $('nMount').value; })) sel.value = $('nMount').value;
          $('mountSelWrap').style.display = '';
          setNtripMsg(list.length + ' point(s) de montage reçu(s). Les réseaux (VRS) et les flux multi-constellations sont en tête de liste.', 'ok');
          break;
        case 'share': document.dispatchEvent(new CustomEvent('cg:share', { detail: ev })); break;
        case 'file':
          var pm = $('ptMsg'); pm.style.display = 'block';
          pm.className = 'msg ' + (ev.ok ? 'ok' : 'warn');
          pm.textContent = ev.ok ? 'Fichier enregistré.' : ('Enregistrement annulé ou impossible. ' + (ev.msg || ''));
          document.dispatchEvent(new CustomEvent('cg:file', { detail: { ok: !!ev.ok } }));
          break;
      }
    }
  };

  // ---------- Onglets, thème, liaisons ----------
  function showTab(name) {
    document.querySelectorAll('nav.tabs button').forEach(function (b) { b.classList.toggle('active', b.dataset.tab === name); });
    document.querySelectorAll('section.tab').forEach(function (s) { s.classList.toggle('active', s.id === 'tab-' + name); });
  }
  document.querySelectorAll('nav.tabs button').forEach(function (b) { b.addEventListener('click', function () { showTab(b.dataset.tab); }); });

  function applyTheme() { if (settings.theme) document.documentElement.setAttribute('data-theme', settings.theme); }
  $('btnTheme').addEventListener('click', function () {
    var dark = settings.theme ? settings.theme === 'dark' : window.matchMedia('(prefers-color-scheme: dark)').matches;
    settings.theme = dark ? 'light' : 'dark'; save(STORE_SETTINGS, settings); applyTheme();
  });
  $('btnRetour').addEventListener('click', function (e) { if (Native) { e.preventDefault(); Native.openUrl(this.href); } });

  $('selDriver').addEventListener('change', onDriverChange);
  $('btnRefresh').addEventListener('click', refreshDevices);
  $('btnConnect').addEventListener('click', connect);
  $('btnDisconnect').addEventListener('click', disconnect);
  $('btnNtrip').addEventListener('click', ntripStart);
  $('btnNtripStop').addEventListener('click', ntripStop);
  $('btnSource').addEventListener('click', sourcetable);
  $('nProfile').addEventListener('change', function () { switchProfile(parseInt(this.value, 10)); });
  $('btnProfNew').addEventListener('click', newProfile);
  $('nProfName').addEventListener('change', renameProfile);
  $('btnProfDel').addEventListener('click', deleteProfile);
  Object.keys(PROF_FIELDS).forEach(function (k) { $(PROF_FIELDS[k]).addEventListener('change', saveActiveProfile); });
  $('nMountSel').addEventListener('change', function () { if (this.value) { $('nMount').value = this.value; saveActiveProfile(); } });
  $('btnMeasure').addEventListener('click', startMeasure);
  $('btnCancel').addEventListener('click', cancelMeasure);
  $('mLeve').addEventListener('input', function () { updateGhost(); updateJobUi(); renderJobBar(); });
  ['jHz', 'jVt', 'jSep'].forEach(function (id) { $(id).addEventListener('change', function () { updateJobUi(); persistFields(); }); });
  $('mApc').addEventListener('change', function () {
    settings.apcByDriver = settings.apcByDriver || {};
    settings.apcByDriver[currentDriver().id] = numVal('mApc', 0); save(STORE_SETTINGS, settings);
  });
  $('btnKeep').addEventListener('click', keepPoint);
  $('mbPole').addEventListener('click', function () { askPole(''); });
  $('mPole').addEventListener('change', function () {
    var v = numVal('mPole', NaN), prev = parseFloat(String(settings.mPole || '0').replace(',', '.'));
    if (!setPole(v)) $('mPole').value = (isNaN(prev) ? 0 : prev).toFixed(3);
  });
  $('btnDrop').addEventListener('click', dropPoint);
  $('btnRedo').addEventListener('click', redo);
  $('btnExport').addEventListener('click', exportCsv);
  $('btnExportFlow').addEventListener('click', exportFlow360);
  $('ptAll').addEventListener('change', renderPoints);
  $('btnClear').addEventListener('click', function () {
    if (!points.length || !confirm('Effacer les ' + points.length + ' points de cet appareil?')) return;
    points = []; save(STORE_POINTS, points); renderPoints();
  });
  $('ptBody').addEventListener('click', function (e) {
    var ed = e.target.getAttribute('data-edit');
    if (ed !== null) { editPointCode(+ed); return; }
    var pe = e.target.getAttribute('data-pole');
    if (pe !== null) { editPointPole(+pe); return; }
    var i = e.target.getAttribute('data-del'); if (i === null) return;
    var pt = points[i], jw = jobWritable();
    if ((pt.leve || '') !== $('mLeve').value.trim() || !jw.ok) { alert('Le point ' + pt.nom + ' appartient au travail ' + (pt.leve || '(sans nom)') + ', en consultation : il ne peut pas être supprimé.'); return; }
    if (!confirm('Supprimer le point ' + pt.nom + ' du travail ' + (pt.leve || '') + ' ?')) return;
    points.splice(+i, 1); save(STORE_POINTS, points); renderPoints();
  });
  document.querySelectorAll('input').forEach(function (el) { el.addEventListener('change', persistFields); });
  /* B.2 : touches physiques (RS80, TSC5, clavier) — F1 Mesurer, F2 Conserver, F3 Carte, F4 Implantation, Échap Rejeter. */
  document.addEventListener('keydown', function (e) {
    var k = e.key, map = { F1: 1, F2: 1, F3: 1, F4: 1, Escape: 1 };
    if (!map[k]) return;
    var res = $('result').style.display !== 'none';
    if (k === 'Escape' && !res) return;
    e.preventDefault();
    if (k === 'F3') { var bm = $('btnMap'); if (bm) bm.click(); return; }
    if (k === 'F4') { goTabMesure(); var ms = $('mmStake'); if (ms) ms.click(); return; }
    if (k === 'Escape') { $('btnDrop').click(); return; }
    if (k === 'F2') { if (res && !$('btnKeep').disabled) $('btnKeep').click(); return; }
    // F1 : Mesurer (selon le mode : point par point, levé par codes ou implantation)
    goTabMesure();
    var target = (window.Stake && Stake.active()) ? $('stMeasure') : (window.LeveCodes && LeveCodes.active()) ? $('lcMeasure') : $('btnMeasure');
    if (target && !target.disabled) target.click(); else if (res && !$('btnKeep').disabled) $('btnKeep').click();
  });
  function goTabMesure() { if (window.Carte && Carte._st.open) Carte.close(); var t = document.querySelector('nav.tabs button[data-tab="mesure"]'); if (t && !t.classList.contains('on') && !t.classList.contains('active')) t.click(); }
  $('nGga').addEventListener('change', function () { if (Native && Native.ntripGgaEnabled) Native.ntripGgaEnabled(this.checked); });
  $('bScreen').addEventListener('change', applyScreen);
  $('codeQ').addEventListener('input', renderCodeList);
  $('codeQ').addEventListener('change', function () { applyTypedCode(); });   // sortie du champ : code exact appliqué
  $('codeQ').addEventListener('keydown', function (e) { if (e.key === 'Enter') { var r = Codes.search(this.value, 1); if (r.length) pickCode(r[0].code); } });
  $('mStr').addEventListener('input', buildDesc);
  // B.8 : point seul, sans ligne → description = code seul
  $('btnNoStr').addEventListener('click', function (e) { e.preventDefault(); $('mStr').value = ''; $('mCtl').value = ''; buildDesc(); persistFields(); });
  $('mCtl').addEventListener('change', buildDesc);
  $('mCode').addEventListener('input', onDescEdit);
  $('btnNewStr').addEventListener('click', newString);
  $('btnAutoName').addEventListener('click', function () {
    var n = settings.jNum === 'libre' ? null : autoPointName();
    if (n) { $('mNom').value = n; persistFields(); } else if ($('jNum').value === 'an') alertMsg('Inscrire votre code d\u2019arpenteur (SS) dans l\u2019onglet Travail.');
  });
  $('btnCreate').addEventListener('click', createJob);
  $('btnDocsNew').addEventListener('click', openDocs); $('btnDocsJob').addEventListener('click', openDocs);
  $('jContrat').addEventListener('change', function () { settings.jContrat = this.value; save(STORE_SETTINGS, settings); renderNewJob(); });
  $('nDate').addEventListener('change', renderNewJob);
  ['jCAnt', 'jCSect', 'jCType', 'jCNat'].forEach(function (id) {
    $(id).addEventListener('change', function () { settings[id] = this.value; if (id === 'jCAnt') settings.jCSect = ''; save(STORE_SETTINGS, settings); renderNewJob(); });
  });
  $('jSectSel').addEventListener('change', function () { $('jSect').value = this.value; persistFields(); renderNewJob(); });
  ['jType', 'jNat'].forEach(function (id) { $(id).addEventListener('change', function () { persistFields(); renderNewJob(); }); });
  $('jSect').addEventListener('input', renderNewJob);
  $('jSect').addEventListener('change', function () {
    // Sans contrat : un numéro de contrat donne le secteur par défaut (AN-26-005 -> A005, MA-26-0495 -> M495).
    var v = this.value.trim().toUpperCase(), d = Codes.defaultSector(v);
    this.value = d || v.replace(/[^A-Z0-9]/g, '').slice(0, 4);
    persistFields(); renderNewJob();
  });
  ['jSS', 'jNum', 'jA'].forEach(function (id) { $(id).addEventListener('change', function () { persistFields(); renderSS(); renderNewJob(); updateGhost(); refreshAutoName(); renderJobBar(); }); });
  $('btnEditName').addEventListener('click', function () {
    var ed = $('leveEdit'), on = ed.style.display === 'none';
    if (on && !confirm('Modifier le nom du levé à la main ? (cas exceptionnels : le nom composé par les listes est la règle)')) return;
    ed.style.display = on ? '' : 'none'; $('mLeve').readOnly = !on;
    this.textContent = on ? 'Fermer la modification' : 'Modifier le nom';
    if (on) { updateGhost(); $('mLeve').focus(); }
  });
  $('refFile').addEventListener('change', function () { if (this.files && this.files[0]) loadRefFile(this.files[0]); this.value = ''; });
  $('btnRefClear').addEventListener('click', function () {
    if (!confirm('Retirer reference.json de cet appareil ?')) return;
    try { localStorage.removeItem(STORE_REF); } catch (e) { /* rien */ }
    Codes.applyReference(null); fillNomenclature(); fillSS(); renderSS(); renderRef(); updateGhost();
  });
  $('kSrc').addEventListener('change', function () { persistFields(); applySrc(); });
  $('kBasePt').addEventListener('change', takeBasePoint);
  ['kBaseE', 'kBaseN', 'kBaseZ', 'jHz', 'jVt'].forEach(function (id) { $(id).addEventListener('change', renderRadio); });
  $('btnBattery').addEventListener('click', function () { if (Native && Native.requestBatteryExemption) Native.requestBatteryExemption(); });
  document.addEventListener('visibilitychange', function () { if (!document.hidden) renderBackground(); });

  fillDrivers();
  fillSystems();
  var storedRef = load(STORE_REF, null);
  if (storedRef) Codes.applyReference(storedRef);
  fillNomenclature();
  fillControls();
  if (!settings.jHz) settings.jHz = '2949';
  if (!settings.jVt || settings.jVt === '10588-grille') settings.jVt = '10588-2010';
  restoreFields();
  fillSS();
  $('nDate').value = Codes.isoDay(new Date());
  $('mLeve').readOnly = true;
  if (!currentDriver() || !Drivers.byId($('selDriver').value)) $('selDriver').selectedIndex = 0;
  applyTheme();
  onDriverChange();
  refreshDevices();
  initProfiles();
  renderPoints();
  updateGhost();
  updateJobUi();
  applyScreen();
  renderBackground();
  applySrc();
  onDescEdit();
  renderSS();
  renderRef();
  refreshAutoName();
  if ($('mLeve').value.trim()) registerJob($('mLeve').value.trim());
  renderJobBar();
  // Le service de collecte a pu rester relié pendant que l'interface était fermée : on reprend son état.
  if (Native && Native.syncState) {
    var addr = Native.syncState();
    if (addr) { $('selDevice').value = addr; }
  }
  // ---------- Travaux (jobs) : le travail en cours, ouvert ou en consultation ----------
  function sameDay(a, b) { return a && b && a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate(); }
  function registerJob(name) {
    if (!name || jobs[name]) return;
    jobs[name] = { created: new Date().toISOString() }; save(STORE_JOBS, jobs);
  }
  /* Date d'un travail : AAMMJJ du nom (NDA-001), sinon date de création, sinon date du premier point. */
  function jobDate(name) {
    var m = /^(\d{2})(\d{2})(\d{2})/.exec(name || '');
    if (m) { var d = new Date(2000 + +m[1], +m[2] - 1, +m[3]); if (d.getMonth() === +m[2] - 1 && d.getDate() === +m[3]) return d; }
    if (jobs[name] && jobs[name].created) return new Date(jobs[name].created);
    for (var i = 0; i < points.length; i++) if (points[i].leve === name && points[i].start) return new Date(points[i].start);
    return null;
  }
  function jobPoints(name) { name = name === undefined ? $('mLeve').value.trim() : name; return points.filter(function (p) { return (p.leve || '') === name; }); }
  /* Le travail en cours reçoit-il des points ? Critère : sa date est aujourd'hui. */
  function jobWritable() {
    var name = $('mLeve').value.trim();
    if (!name) return { ok: false, why: 'Aucun travail : créer le travail dans l’onglet Travail (Créer un travail).' };
    var d = jobDate(name);
    if (d && !sameDay(d, new Date())) return { ok: false, why: 'Travail ' + name + ' du ' + d.toLocaleDateString('fr-CA') + ' : en consultation seulement. Créer un nouveau travail pour ajouter des points.' };
    return { ok: true, why: '' };
  }
  function allJobs() {
    var map = {};
    Object.keys(jobs).forEach(function (n) { map[n] = 0; });
    points.forEach(function (p) { var n = p.leve || ''; if (n) map[n] = (map[n] || 0) + 1; });
    return Object.keys(map).map(function (n) { return { name: n, count: map[n], date: jobDate(n) }; })
      .sort(function (a, b) { return (b.date ? b.date.getTime() : 0) - (a.date ? a.date.getTime() : 0) || a.name.localeCompare(b.name); });
  }
  function renderJobBar() {
    var name = $('mLeve').value.trim(), bar = $('jobBar'), jw = jobWritable(), d = jobDate(name);
    bar.className = 'jobbar' + (!name ? ' none' : jw.ok ? '' : ' closed');
    var ssMissing = settings.jNum !== 'libre' && !ssValue();
    if (!name) bar.innerHTML = '<b>Aucun travail</b><small>Toucher ici pour créer ou ouvrir un travail.</small>';
    else bar.innerHTML = '<span class="st">' + (jw.ok ? 'Ouvert' : 'Consultation') + '</span>Travail <b>' + esc(name) + '</b>' +
      '<small>' + (jobs[name] && jobs[name].contrat ? esc(jobs[name].contrat.numero + (jobs[name].contrat.nom ? ' ' + jobs[name].contrat.nom : '')) + ' · ' : '') +
      (d ? d.toLocaleDateString('fr-CA') + ' · ' : '') + jobPoints(name).length + ' point(s)' +
      (ssMissing ? ' · <span style="color:var(--bad)">code d’arpenteur manquant : numéros de points non conformes</span>' : '') + '</small>';
    var jm = jobs[name] || {};
    renderDocs('btnDocsJob', 'docsJobMsg', jm.contrat ? jm.contrat.numero : '');
    $('curJob').innerHTML = !name ? '<small>Aucun travail ouvert : le créer ci-dessous (Créer un travail).</small>' :
      esc(name) + '<small>' + (jw.ok ? 'Ouvert' : 'Consultation') + (jm.contrat ? ' · ' + esc(jm.contrat.numero + (jm.contrat.nom ? ' ' + jm.contrat.nom : '')) : '') +
      (jm.client && jm.client.nda ? ' · archivage NDA-001 : ' + esc(jm.client.nda) : '') + ' · ' + jobPoints(name).length + ' point(s)</small>';
    var sel = $('jOpen'), cur = sel.value; sel.innerHTML = '';
    var o0 = document.createElement('option'); o0.value = ''; o0.textContent = '— Choisir (' + allJobs().length + ') —'; sel.appendChild(o0);
    allJobs().forEach(function (j) {
      var o = document.createElement('option'); o.value = j.name;
      o.textContent = j.name + ' · ' + (j.date ? j.date.toLocaleDateString('fr-CA') : 's. d.') + ' · ' + j.count + ' pt' + (j.date && sameDay(j.date, new Date()) ? ' · ouvert' : '');
      sel.appendChild(o);
    });
    sel.value = '';
    document.dispatchEvent(new Event('cg:job'));
  }
  function openJob(name) {
    $('mLeve').value = name; registerJob(name); persistFields();
    updateGhost(); updateJobUi(); renderPoints(); refreshAutoName();
    askPole('Travail ' + name + ' ouvert : vérifier la hauteur de canne.');
  }
  $('jobBar').addEventListener('click', function () { showTab('travail'); });
  $('jOpen').addEventListener('change', function () { if (this.value) openJob(this.value); });
  $('mLeve').addEventListener('change', function () { var n = this.value.trim(); if (n) registerJob(n); renderPoints(); refreshAutoName(); });
  setInterval(renderJobBar, 60000);   // passage à minuit : le travail de la veille devient en consultation

  // ---------- Contexte partagé avec le module Calculs (cogo-ui.js) ----------
  window.AppCtx = {
    points: function () { return points; },
    job: job,
    leve: function () { return $('mLeve').value.trim(); },
    writable: jobWritable, jobPoints: jobPoints, allJobs: allJobs, jobDate: jobDate,
    /* Enregistre la base de points après une correction faite sur place (outils du levé par codes). */
    savePoints: function () { save(STORE_POINTS, points); renderPoints(); },
    jobMeta: function (name) { name = name || $('mLeve').value.trim(); registerJob(name); return jobs[name]; },
    saveJobs: function () { save(STORE_JOBS, jobs); },
    setDesc: function (d) { $('mCode').value = d; onDescEdit(); },
    desc: function () { return $('mCode').value.trim(); },
    pointName: function () { return $('mNom').value.trim(); },
    isNative: !!Native,
    /* Ajoute des points (calculés, inscrits, importés) à la base de l'appareil. */
    addPoints: function (list) {
      list.forEach(function (p) { points.push(p); });
      save(STORE_POINTS, points); renderPoints(); renderJobBar();
      var names = {}; list.forEach(function (p) { names[p.nom] = 1; });
      if (names[$('mNom').value.trim()]) { $('mNom').value = settings.jNum === 'libre' ? Survey.nextPointName($('mNom').value.trim()) : (autoPointName() || Survey.nextPointName($('mNom').value.trim())); persistFields(); }
    },
    replacePoint: function (i, p) { points[i] = p; save(STORE_POINTS, points); renderPoints(); },
    nextName: function () {
      var n = settings.jNum === 'libre' ? null : autoPointName();
      if (n) return n;
      var last = points.length ? points[points.length - 1].nom : $('mNom').value.trim() || '0';
      var c = Survey.nextPointName(last), used = {}; points.forEach(function (p) { used[p.nom] = 1; });
      while (used[c]) c = Survey.nextPointName(c);
      return c;
    },
    codeDescription: codeDescription,
    saveText: function (name, mime, content) {
      if (Native) { Native.saveFile(name, mime, content); return; }
      var a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([(/csv/.test(mime) ? '\uFEFF' : '') + content], { type: mime }));
      a.download = name; document.body.appendChild(a); a.click(); a.remove();
    },
    esc: esc, settings: settings, save: function () { save(STORE_SETTINGS, settings); },
    /* Calibrations de site (calib-ui.js). */
    calibs: function () { return calibs; },
    saveCalibs: function () { save(STORE_CALIB, calibs); },
    currentCal: currentCal,
    systemLabels: function (hasZ) { return sysLabels(Proj.horizontalById($('jHz').value), Proj.verticalById($('jVt').value), hasZ, currentCal()); },
    jobChanged: function () { updateJobUi(); renderJobBar(); renderRadio(); },
    /* Position approchée de la tablette (carte). */
    startDevLoc: startDevLoc, stopDevLoc: stopDevLoc, deviceHere: deviceHere, devLocError: function () { return devloc.err; },
    /* Position actuelle du récepteur dans le système du travail (pour trier les points par proximité), ou null. */
    here: function () {
      var g = state.gga; if (!g || g.lat === null || Date.now() - state.lastGgaAt > 5000) return null;
      var c = Proj.convert(g.lat, g.lon, g.hEll === null ? null : g.hEll - numVal('mPole', 0) - numVal('mApc', 0), job());
      if (!c || c.e === null) return null;
      var gs = state.gst && Date.now() - state.lastGgaAt < 5000 ? state.gst : null;
      return { e: c.e, n: c.n, z: c.z, q: g.quality, qLabel: Nmea.FIX_LABELS[g.quality] || '',
        sh: gs && gs.sigmaLat !== null && gs.sigmaLon !== null ? Math.hypot(gs.sigmaLat, gs.sigmaLon) : null, sv: gs ? gs.sigmaAlt : null };
    },
    /* Prochain numéro d'implantation du jour (800 à 999), ou null sans code d'arpenteur. */
    stakeName: function () {
      var ss = ssValue(); if ($('jNum').value !== 'an' || !ss) return null;
      var yr0 = new Date().getFullYear() % 10 === 0;
      if (yr0 && !/^\d$/.test($('jA').value)) return null;
      var prefix = Codes.pointPrefix(new Date(), ss, yr0 ? $('jA').value : null);
      return Codes.nextPointNumber(prefix, points.map(function (p) { return p.nom; }), Codes.pointRange('2'));
    },
    setPointName: function (n) { $('mNom').value = n; persistFields(); },
    planeOk: planeOk, rxFresh: rxFresh, noPlaneMsg: NO_PLANE,
    refreshAutoName: function () { refreshAutoName(); }
  };

  $('modeInfo').textContent = Native ? 'Application Android — version ' + Native.appVersion() : 'Mode navigateur : simulation seulement (le Bluetooth exige l’application Android).';
})();
