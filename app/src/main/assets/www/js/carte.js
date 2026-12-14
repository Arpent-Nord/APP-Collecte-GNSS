/* Collecte GNSS — Arpent-Nord
 * carte.js : carte plein écran du travail (bouton « Carte » du bandeau), ouverte par-dessus n'importe quel onglet.
 *  - affiche les points du travail (lignes des codes, couleurs des calques), les références liées visibles
 *    (fichiers de points, autres travaux) et la position du récepteur, dans le système du travail (calibration comprise) ;
 *  - zoom à deux doigts (ou molette), déplacement au doigt, « Centrer sur moi », « Tout voir », étiquettes, recherche par nom ;
 *  - toucher un point : fiche (coordonnées, inverse depuis ma position) et actions : implanter, contrôler,
 *    point connu de la calibration, copier dans le levé ;
 *  - toucher un 2e point : ligne A→B (gisement, distances, pente) et « Implanter la ligne ».
 * Rien n'est modifié par la carte elle-même : les actions passent par les écrans existants.
 */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var Ctx = window.AppCtx, M = window.MoteurLeve;
  if (!Ctx || !$('mapOv')) return;
  var S = Ctx.settings, esc = Ctx.esc;
  var st = { open: false, view: null, lbl: S.mapLbl !== false, refs: S.mapRefs !== false, pts: [], lines: [], sel: [], timer: null, follow: false };
  function f3(v) { return v === null || v === undefined || isNaN(v) ? '—' : (+v).toFixed(3); }
  function fin(v) { return v !== null && v !== undefined && isFinite(v); }
  function angMode() { var a = $('cgAng'); return a ? a.value : 'dms'; }
  /* Ma position : le récepteur (RTK) d'abord ; sinon la position approchée de la tablette (marquée device). */
  function where() {
    var me = Ctx.here();
    if (me) { if (st.dev) { st.dev = false; Ctx.stopDevLoc(); } return me; }
    // I.1 : récepteur branché (même sans système plan) → jamais le GPS de la tablette
    if (Ctx.rxFresh && Ctx.rxFresh()) { if (st.dev) { st.dev = false; Ctx.stopDevLoc(); } return null; }
    if (!st.dev && st.open) { st.dev = true; Ctx.startDevLoc(); }
    return Ctx.deviceHere ? Ctx.deviceHere() : null;
  }

  // ---------- Données ----------
  function load() {
    var job = Ctx.leve(), pts = [], rows = [], usable = {};
    Ctx.points().forEach(function (p) {
      if ((p.leve || '') !== job || p.del || !fin(p.est) || !fin(p.nord)) return;
      pts.push({ name: p.nom, key: p.nom, e: p.est, n: p.nord, z: fin(p.alt) ? p.alt : null, code: p.code || '', own: true, theo: !!(p.type && p.type !== 'mesure'), src: 'Travail ' + job, p: p });
      var z = fin(p.alt) ? p.alt : 0;
      rows.push({ i: rows.length, name: p.nom, e: p.est, n: p.nord, z: z, desc: p.code || '', xyz: [p.est.toFixed(3), p.nord.toFixed(3), z.toFixed(3)] });
    });
    if (window.Refs && job) {
      Refs.linked(job, 2).forEach(function (s) { usable[s.id] = 1; });
      Refs.visible(job).forEach(function (p) {
        if (!fin(p.est) || !fin(p.nord)) return;
        pts.push({ name: p.nom, key: p.q, e: p.est, n: p.nord, z: fin(p.alt) ? p.alt : null, code: p.code || '', own: false, usable: !!usable[p.ref], src: p.refLabel, p: p });
      });
    }
    var lines = [];
    if (M && rows.length) {
      try {
        var A = M.analyze(rows, M.CODES, { dup: 0.005, maxSeg: 60 });
        A.lines.forEach(function (L) { try { lines.push({ col: M.colorOf(L.pcode), L: L }); } catch (e) { /* ligne illisible */ } });
        st.rows = rows;
      } catch (e) { st.rows = rows; }
    }
    st.pts = pts; st.lines = lines;
    // la sélection suit les points (rechargés) par leur clé
    st.sel = st.sel.map(function (s) { return pts.filter(function (p) { return p.key === s.key; })[0]; }).filter(Boolean);
  }

  // ---------- Vue ----------
  var cv = $('mapCv'), ctx = cv.getContext('2d');
  function size() { var r = cv.getBoundingClientRect(), d = window.devicePixelRatio || 1; if (cv.width !== Math.round(r.width * d) || cv.height !== Math.round(r.height * d)) { cv.width = Math.round(r.width * d); cv.height = Math.round(r.height * d); } return { w: r.width, h: r.height, d: d }; }
  /* Cadrage : le travail et ma position (défaut), ou tout, références comprises (all). */
  function fit(all) {
    var s = size(), me = where(), own = st.pts.filter(function (p) { return p.own; });
    var src = all || (!own.length && !me) ? st.pts.filter(function (p) { return p.own || st.refs; }) : own;
    var P = src.map(function (p) { return [p.e, p.n]; });
    if (me) P.push([me.e, me.n]);
    if (!P.length) { st.view = { cx: me ? me.e : 0, cy: me ? me.n : 0, k: 5 }; return; }
    var x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    P.forEach(function (p) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); });
    var w = Math.max(x1 - x0, 10), h = Math.max(y1 - y0, 10);
    st.view = { cx: (x0 + x1) / 2 + 30 / Math.min((s.w - 130) / w, (s.h - 90) / h), cy: (y0 + y1) / 2, k: Math.min((s.w - 130) / w, (s.h - 90) / h) };   // marge pour les boutons de droite
  }
  function toScr(e, n) { var s = size(); return [s.w / 2 + (e - st.view.cx) * st.view.k, s.h / 2 - (n - st.view.cy) * st.view.k]; }
  function toW(x, y) { var s = size(); return [st.view.cx + (x - s.w / 2) / st.view.k, st.view.cy - (y - s.h / 2) / st.view.k]; }
  function shortName(n) { return n.length > 8 ? n.slice(-5) : n; }

  function draw() {
    if (!st.open || !st.view) return;
    var s = size(); ctx.setTransform(s.d, 0, 0, s.d, 0, 0); ctx.clearRect(0, 0, s.w, s.h);
    ctx.fillStyle = '#11181a'; ctx.fillRect(0, 0, s.w, s.h);
    function inView(q, m) { m = m || 12; return q[0] > -m && q[1] > -m && q[0] < s.w + m && q[1] < s.h + m; }
    // références liées : croix (cyan pâle si utilisables, grises si seulement visibles)
    var nLbl = 0;
    if (st.refs) {
      ctx.lineWidth = 1.5; ctx.font = '10px Barlow, sans-serif';
      st.pts.forEach(function (p) {
        if (p.own) return;
        var q = toScr(p.e, p.n); if (!inView(q)) return;
        ctx.strokeStyle = p.usable ? '#7fb8c2' : '#6f7d7b';
        ctx.beginPath(); ctx.moveTo(q[0] - 4, q[1] - 4); ctx.lineTo(q[0] + 4, q[1] + 4); ctx.moveTo(q[0] + 4, q[1] - 4); ctx.lineTo(q[0] - 4, q[1] + 4); ctx.stroke();
      });
    }
    // lignes des codes du travail
    var step = Math.max(0.05, 2 / st.view.k);
    st.lines.forEach(function (o) {
      var vv; try { vv = M.lineVerts(o.L, st.rows, step).verts; } catch (e) { return; }
      ctx.strokeStyle = o.col; ctx.lineWidth = 2; ctx.beginPath();
      vv.forEach(function (v, k) { var q = toScr(v[0], v[1]); if (k) ctx.lineTo(q[0], q[1]); else ctx.moveTo(q[0], q[1]); });
      ctx.stroke();
    });
    // points du travail
    st.pts.forEach(function (p) {
      if (!p.own) return;
      var q = toScr(p.e, p.n); if (!inView(q)) return;
      ctx.fillStyle = p.theo ? '#7fd3cd' : '#f2f4f4'; ctx.beginPath();
      if (p.theo) { ctx.moveTo(q[0], q[1] - 4); ctx.lineTo(q[0] + 4, q[1]); ctx.lineTo(q[0], q[1] + 4); ctx.lineTo(q[0] - 4, q[1]); } else ctx.arc(q[0], q[1], 3, 0, 7);
      ctx.fill();
    });
    // étiquettes (limitées pour rester lisible)
    if (st.lbl) {
      ctx.font = '11px Barlow, sans-serif';
      var vis = st.pts.filter(function (p) { return (p.own || st.refs) && inView(toScr(p.e, p.n), 0); });
      if (vis.length <= 250) vis.forEach(function (p) {
        var q = toScr(p.e, p.n); ctx.fillStyle = p.own ? '#c9d6d4' : '#8fa3a6'; ctx.fillText(shortName(p.name), q[0] + 5, q[1] - 5); nLbl++;
      });
    }
    // sélection : A, B et la ligne A→B
    var me = where();
    if (st.sel.length === 2) {
      var a = toScr(st.sel[0].e, st.sel[0].n), b = toScr(st.sel[1].e, st.sel[1].n);
      ctx.strokeStyle = '#f2c94c'; ctx.lineWidth = 2.5; ctx.setLineDash([8, 5]); ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke(); ctx.setLineDash([]);
    }
    st.sel.forEach(function (p, i) {
      var q = toScr(p.e, p.n);
      ctx.fillStyle = '#f2c94c'; ctx.beginPath(); ctx.arc(q[0], q[1], 10, 0, 7); ctx.fill();
      ctx.fillStyle = '#1b1b1b'; ctx.font = 'bold 12px Barlow, sans-serif'; ctx.fillText(st.sel.length === 2 ? (i ? 'B' : 'A') : '●', q[0] - 4, q[1] + 4);
    });
    // position du récepteur, et trait vers le point choisi
    if (me) {
      var m = toScr(me.e, me.n);
      if (st.sel.length === 1) { var t = toScr(st.sel[0].e, st.sel[0].n); ctx.strokeStyle = 'rgba(77,208,225,.6)'; ctx.lineWidth = 1.5; ctx.setLineDash([4, 4]); ctx.beginPath(); ctx.moveTo(m[0], m[1]); ctx.lineTo(t[0], t[1]); ctx.stroke(); ctx.setLineDash([]); }
      if (me.device) {
        // tablette : point gris et cercle de précision (position approchée)
        if (me.acc) { ctx.fillStyle = 'rgba(170,180,182,.16)'; ctx.strokeStyle = 'rgba(170,180,182,.6)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(m[0], m[1], Math.max(me.acc * st.view.k, 10), 0, 7); ctx.fill(); ctx.stroke(); }
        ctx.fillStyle = '#c4cccd'; ctx.strokeStyle = '#11181a'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(m[0], m[1], 6, 0, 7); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#c4cccd'; ctx.font = '11px Barlow, sans-serif'; ctx.fillText('Tablette' + (me.acc ? ' ±' + Math.round(me.acc) + ' m' : ''), m[0] + 10, m[1] + 16);
      } else {
        if (me.sh && me.sh * st.view.k > 6) { ctx.strokeStyle = 'rgba(77,208,225,.35)'; ctx.beginPath(); ctx.arc(m[0], m[1], me.sh * st.view.k, 0, 7); ctx.stroke(); }
        ctx.strokeStyle = '#4dd0e1'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(m[0], m[1], 8, 0, 7); ctx.moveTo(m[0] - 13, m[1]); ctx.lineTo(m[0] + 13, m[1]); ctx.moveTo(m[0], m[1] - 13); ctx.lineTo(m[0], m[1] + 13); ctx.stroke();
      }
    }
    // échelle et nord
    var mm = Math.pow(10, Math.floor(Math.log10(80 / st.view.k))), len = [1, 2, 5, 10].map(function (f) { return f * mm; }).filter(function (v) { return v * st.view.k < 120; }).pop() || mm;
    ctx.strokeStyle = '#9aaba9'; ctx.fillStyle = '#9aaba9'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(12, s.h - 12); ctx.lineTo(12 + len * st.view.k, s.h - 12); ctx.stroke();
    ctx.font = '11px Barlow, sans-serif'; ctx.fillText((len >= 1 ? len : len.toFixed(2)) + ' m', 14, s.h - 16);
    ctx.beginPath(); ctx.moveTo(s.w - 22, 46); ctx.lineTo(s.w - 16, 30); ctx.lineTo(s.w - 10, 46); ctx.closePath(); ctx.fill(); ctx.fillText('N', s.w - 20, 26);
    if (!st.pts.length && !me) { ctx.fillStyle = '#9aaba9'; ctx.font = '14px Barlow, sans-serif'; ctx.fillText('Aucun point : mesurer, ou lier un fichier de points (Références liées).', 14, 70); }
    var cnt = st.pts.filter(function (p) { return p.own; }).length, nr = st.pts.length - cnt;
    $('mapCount').textContent = cnt + ' point(s) du travail' + (nr ? ' · ' + nr + ' de référence' + (st.refs ? '' : ' (masqués)') : '') + (st.lbl && nLbl === 0 && st.pts.length ? ' · zoomer pour les noms' : '');
  }

  // ---------- Déplacement, zoom, toucher ----------
  var ptrs = {}, drag = null, pinch = null;
  function zoomAt(f, x, y) { var w = toW(x, y); st.view.k = Math.max(0.002, Math.min(st.view.k * f, 2000)); var w2 = toW(x, y); st.view.cx += w[0] - w2[0]; st.view.cy += w[1] - w2[1]; st.follow = false; draw(); }
  cv.addEventListener('pointerdown', function (e) {
    cv.setPointerCapture(e.pointerId); ptrs[e.pointerId] = [e.offsetX, e.offsetY];
    var ids = Object.keys(ptrs);
    if (ids.length === 2) { var p1 = ptrs[ids[0]], p2 = ptrs[ids[1]]; pinch = { d: Math.hypot(p1[0] - p2[0], p1[1] - p2[1]), k: st.view.k }; drag = null; }
    else drag = { x: e.offsetX, y: e.offsetY, cx: st.view.cx, cy: st.view.cy, moved: false };
  });
  cv.addEventListener('pointermove', function (e) {
    if (!ptrs[e.pointerId]) return;
    ptrs[e.pointerId] = [e.offsetX, e.offsetY];
    var ids = Object.keys(ptrs);
    if (ids.length === 2 && pinch) {
      var p1 = ptrs[ids[0]], p2 = ptrs[ids[1]], d = Math.hypot(p1[0] - p2[0], p1[1] - p2[1]), mx = (p1[0] + p2[0]) / 2, my = (p1[1] + p2[1]) / 2;
      if (pinch.d > 10) zoomAt((pinch.k * d / pinch.d) / st.view.k, mx, my);
      return;
    }
    if (!drag) return;
    var dx = e.offsetX - drag.x, dy = e.offsetY - drag.y;
    if (Math.abs(dx) + Math.abs(dy) > 6) drag.moved = true;
    if (drag.moved) { st.view.cx = drag.cx - dx / st.view.k; st.view.cy = drag.cy + dy / st.view.k; st.follow = false; draw(); }
  });
  function up(e) {
    var wasTap = drag && !drag.moved && Object.keys(ptrs).length === 1;
    delete ptrs[e.pointerId];
    if (Object.keys(ptrs).length < 2) pinch = null;
    if (wasTap) tap(e.offsetX, e.offsetY);
    if (!Object.keys(ptrs).length) drag = null;
  }
  cv.addEventListener('pointerup', up);
  cv.addEventListener('pointercancel', function (e) { delete ptrs[e.pointerId]; pinch = null; drag = null; });
  cv.addEventListener('wheel', function (e) { e.preventDefault(); zoomAt(e.deltaY < 0 ? 1.25 : 0.8, e.offsetX, e.offsetY); }, { passive: false });

  /* Toucher : le point le plus proche (22 px) ; 1er = point choisi, 2e = ligne A→B, 3e = nouveau départ. */
  function tap(x, y) {
    var best = null, bd = 22;
    st.pts.forEach(function (p) {
      if (!p.own && !st.refs) return;
      var q = toScr(p.e, p.n), d = Math.hypot(q[0] - x, q[1] - y) - (p.own ? 2 : 0);
      if (d < bd) { bd = d; best = p; }
    });
    if (!best) { if (st.sel.length) { st.sel = []; sheet(); draw(); } return; }
    select(best);
  }
  function select(p, center) {
    var i = st.sel.indexOf(p);
    if (i >= 0) st.sel.splice(i, 1);
    else if (st.sel.length === 1) st.sel.push(p);
    else st.sel = [p];
    if (center) { st.view.cx = p.e; st.view.cy = p.n; if (st.view.k < 8) st.view.k = 8; }
    sheet(); draw();
  }

  // ---------- Fiche de la sélection ----------
  function sheet() {
    var box = $('mapSheet'), me = where();
    if (!st.sel.length) { box.hidden = true; return; }
    box.hidden = false;
    var h = '';
    if (st.sel.length === 1) {
      var p = st.sel[0], inv = me ? Cogo.inverse(me, p) : null;
      h += '<div class="mshead"><b>Point ' + esc(p.name) + '</b>' + (p.code ? ' · code ' + esc(p.code) : '') + '<small>' + esc(p.src) + (p.own ? '' : p.usable ? ' · utilisable' : ' · visible seulement') + '</small></div>' +
        '<div class="msgrid"><div><small>Est</small>' + f3(p.e) + '</div><div><small>Nord</small>' + f3(p.n) + '</div><div><small>Alt.</small>' + f3(p.z) + '</div></div>' +
        (inv ? '<div class="msgrid me">' + meRow(inv, me) + '</div>' : '<p class="hint me-none" style="margin:6px 0 0">' + esc(noPosMsg()) + '</p>') +
        '<div class="msbtns"><button class="btn primary" data-a="stake">Implanter</button>' +
        (p.own ? '' : '<button class="btn" data-a="ctl">Contrôler</button>') +
        '<button class="btn" data-a="cal">Point connu (calibration)</button>' +
        (p.own ? '' : '<button class="btn" data-a="copy">Copier dans le levé</button>') + '</div>' +
        '<p class="hint" style="margin:6px 0 0">Toucher un 2e point pour une ligne A→B.</p>';
    } else {
      var A = st.sel[0], B = st.sel[1], v = Cogo.inverse(A, B);
      h += '<div class="mshead"><b>' + esc(A.key) + ' → ' + esc(B.key) + '</b><small>Ligne A→B</small></div>' +
        '<div class="msgrid"><div><small>Gisement</small>' + esc(Cogo.formatAngle(v.az, angMode())) + '</div><div><small>Distance H</small>' + v.dist.toFixed(3) + ' m</div><div><small>ΔZ</small>' + (v.dz === null ? '—' : (v.dz >= 0 ? '+' : '') + v.dz.toFixed(3)) + '</div></div>' +
        (v.dz !== null ? '<div class="msgrid"><div><small>Pente</small>' + v.slopePct.toFixed(2) + ' %</div><div><small>Dist. inclinée</small>' + v.slopeDist.toFixed(3) + ' m</div><div><small>ΔE / ΔN</small>' + v.de.toFixed(3) + ' / ' + v.dn.toFixed(3) + '</div></div>' : '') +
        '<div class="msbtns"><button class="btn primary" data-a="stakeline">Implanter la ligne</button><button class="btn" data-a="swap">Inverser A↔B</button><button class="btn" data-a="clear">Effacer</button></div>';
    }
    box.innerHTML = h + '<div class="msg" id="mapMsg" style="display:none"></div>';
  }
  /* Ligne « De moi » : précise au récepteur ; approchée (m entiers, degrés) avec la tablette. */
  function meRow(inv, me) {
    if (me.device) return '<div><small>De moi ≈ (tablette)</small>' + (inv.dist < 10 ? inv.dist.toFixed(1) : Math.round(inv.dist)) + ' m</div><div><small>Direction</small>' + Math.round(inv.az) + '°</div><div><small>Précision</small>' + (me.acc ? '±' + Math.round(me.acc) + ' m' : '?') + '</div>';
    return '<div><small>De moi</small>' + inv.dist.toFixed(3) + ' m</div><div><small>Gisement</small>' + esc(Cogo.formatAngle(inv.az, angMode())) + '</div><div><small>ΔZ</small>' + (inv.dz === null ? '—' : (inv.dz >= 0 ? '+' : '') + inv.dz.toFixed(3)) + '</div>';
  }
  function noPosMsg() {
    if (Ctx.rxFresh && Ctx.rxFresh()) return Ctx.planeOk() ? 'Récepteur branché, position incomplète (altitude ou trame GST manquante).' : 'Récepteur branché, mais ' + Ctx.noPlaneMsg.charAt(0).toLowerCase() + Ctx.noPlaneMsg.slice(1);
    var e = Ctx.devLocError ? Ctx.devLocError() : '';
    return e ? 'Position inconnue : ' + e + '. Brancher le récepteur pour une position précise.' : 'Position en attente (tablette)… Brancher le récepteur pour une position précise.';
  }
  function say(t, cls) { var m = $('mapMsg'); if (!m) return; m.style.display = t ? '' : 'none'; m.className = 'msg' + (cls ? ' ' + cls : ''); m.textContent = t; }
  $('mapSheet').addEventListener('click', function (e) {
    var b = e.target.closest('button[data-a]'); if (!b) return;
    var a = b.getAttribute('data-a'), p = st.sel[0];
    if (a === 'clear') { st.sel = []; sheet(); draw(); return; }
    if (a === 'swap') { st.sel.reverse(); sheet(); draw(); return; }
    if (a === 'stake') { ensure(p); goTab('mesure'); stakeMode(); click('stTPoint'); setVal('stP', p.key); close(); return; }
    if (a === 'stakeline') { st.sel.forEach(ensure); goTab('mesure'); stakeMode(); click('stTLine'); setVal('stA', st.sel[0].key); setVal('stB', st.sel[1].key); close(); return; }
    if (a === 'ctl') {
      ensure(p); goTab('mesure');
      if (window.Stake && Stake.active() && $('mmPoint')) click('mmPoint');
      setVal('ctlRef', p.key); close(); return;
    }
    if (a === 'cal') {
      if (!p.own) ensure(p);
      else { say('La calibration demande un point connu d’une référence liée (fichier du client, « Saisis au terrain ») : un point du travail est un point mesuré.', 'warn'); return; }
      goTab('travail');
      var ed = $('calEdit');
      if (ed.style.display === 'none' || $('calPairsBox').style.display === 'none') click('calNewPairs');
      setTimeout(function () {
        var sel = $('calKnown'); if (!sel) return;
        if (![].some.call(sel.options, function (o) { return o.value === p.key; })) document.dispatchEvent(new Event('cg:refs'));
        sel.value = p.key; $('calCard').scrollIntoView({ block: 'start' }); $('calMeas').focus();
      }, 50);
      close(); return;
    }
    if (a === 'copy') {
      if (!window.CogoUi || !CogoUi.copyIn) return;
      var n = CogoUi.copyIn(p.p);
      if (n) { say('Point ' + n + ' copié dans le levé (trace d’origine conservée).', 'ok'); load(); draw(); }
      else say(($('pkSeq') && $('pkSeq').textContent) || 'Copie impossible.', 'warn');
    }
  });
  function ensure(p) { if (p && !p.own && window.Refs && p.p && p.p.ref) Refs.ensure(p.p.ref); }
  function click(id) { var el = $(id); if (el) el.click(); }
  function setVal(id, v) { var el = $(id); if (!el) return; el.value = v; el.dispatchEvent(new Event('input')); el.dispatchEvent(new Event('change')); }
  function goTab(t) { var b = document.querySelector('nav.tabs button[data-tab="' + t + '"]'); if (b) b.click(); }
  function stakeMode() { if (!(window.Stake && document.body.classList.contains('stake-mode'))) click('mmStake'); }

  // ---------- Recherche ----------
  $('mapQ').addEventListener('input', function () {
    var q = this.value.trim().toUpperCase(), box = $('mapRes');
    if (!q) { box.hidden = true; return; }
    var res = st.pts.filter(function (p) { return p.key.toUpperCase().indexOf(q) >= 0 || (p.code && p.code.toUpperCase().indexOf(q) >= 0); });
    res.sort(function (a, b) { return (a.own ? 0 : 1) - (b.own ? 0 : 1) || (a.name.toUpperCase().indexOf(q) === 0 ? 0 : 1) - (b.name.toUpperCase().indexOf(q) === 0 ? 0 : 1); });
    box.hidden = false;
    box.innerHTML = res.length ? res.slice(0, 40).map(function (p, i) {
      return '<button type="button" data-i="' + st.pts.indexOf(p) + '"><b>' + esc(p.key) + '</b>' + (p.code ? ' · ' + esc(p.code) : '') + '<small>' + esc(p.own ? 'travail' : p.src) + '</small></button>';
    }).join('') + (res.length > 40 ? '<p class="hint">' + (res.length - 40) + ' autre(s) : préciser.</p>' : '') : '<p class="hint">Aucun point.</p>';
  });
  $('mapRes').addEventListener('click', function (e) {
    var b = e.target.closest('button[data-i]'); if (!b) return;
    var p = st.pts[+b.getAttribute('data-i')]; if (!p) return;
    if (!p.own && !st.refs) { st.refs = true; S.mapRefs = true; Ctx.save(); renderToggles(); }
    $('mapRes').hidden = true; $('mapQ').value = ''; $('mapQ').blur();
    if (st.sel.indexOf(p) < 0) select(p, true); else { st.view.cx = p.e; st.view.cy = p.n; draw(); }
  });

  // ---------- Boutons ----------
  function renderToggles() { $('mapLbl').classList.toggle('on', st.lbl); $('mapRefs').classList.toggle('on', st.refs); $('mapMe').classList.toggle('on', st.follow); }
  $('mapLbl').addEventListener('click', function () { st.lbl = !st.lbl; S.mapLbl = st.lbl; Ctx.save(); renderToggles(); draw(); });
  $('mapRefs').addEventListener('click', function () { st.refs = !st.refs; S.mapRefs = st.refs; Ctx.save(); if (!st.refs) st.sel = st.sel.filter(function (p) { return p.own; }); renderToggles(); sheet(); draw(); });
  // ⤢ : le travail (et moi), puis tout (références comprises), en alternance
  $('mapFit').addEventListener('click', function () { st.follow = false; st.fitAll = !st.fitAll; fit(st.fitAll && st.refs); renderToggles(); draw(); });
  $('mapMe').addEventListener('click', function () {
    var me = where();
    if (!me) { $('mapCount').textContent = noPosMsg(); return; }
    st.follow = !st.follow; st.view.cx = me.e; st.view.cy = me.n; if (st.view.k < 5) st.view.k = 20; renderToggles(); draw();
  });
  $('mapClose').addEventListener('click', close);
  function open() {
    st.open = true; $('mapOv').hidden = false; document.body.classList.add('map-open');
    load(); $('mapTitle').textContent = Ctx.leve() || 'Aucun travail';
    if (!st.view || st.lastJob !== Ctx.leve()) { st.fitAll = false; fit(false); }
    st.lastJob = Ctx.leve();
    renderToggles(); sheet(); draw();
    clearInterval(st.timer);
    st.timer = setInterval(function () {
      var me = where();
      if (st.follow && me) { st.view.cx = me.e; st.view.cy = me.n; }
      if (st.sel.length === 1) refreshMe();
      draw();
    }, 1000);
  }
  // met à jour seulement la ligne « De moi » de la fiche (sans reconstruire les boutons)
  function refreshMe() {
    var row = document.querySelector('#mapSheet .msgrid.me'), me = where(), p = st.sel[0];
    if (!row || !me || !p) { if (me && !row && p) sheet(); return; }
    row.innerHTML = meRow(Cogo.inverse(me, p), me);
  }
  function close() { if (st.dev) { st.dev = false; Ctx.stopDevLoc(); } st.open = false; $('mapOv').hidden = true; document.body.classList.remove('map-open'); clearInterval(st.timer); $('mapRes').hidden = true; }
  $('btnMap').addEventListener('click', function () { if (st.open) close(); else open(); });
  window.addEventListener('resize', function () { if (st.open) draw(); });
  document.addEventListener('cg:devloc', function () {
    if (!st.open) return;
    var first = !st.hadDev && Ctx.deviceHere && Ctx.deviceHere();
    if (first) { st.hadDev = true; if (!st.pts.some(function (p) { return p.own; })) { var d = Ctx.deviceHere(); st.view = { cx: d.e, cy: d.n, k: Math.max(st.view ? st.view.k : 1, 1.5) }; } }
    if (st.sel.length === 1) refreshMe(); else if (!st.sel.length) { /* rien */ }
    draw();
  });
  ['cg:points', 'cg:refs', 'cg:job'].forEach(function (ev) { document.addEventListener(ev, function () { if (st.open) { load(); sheet(); draw(); } }); });

  window.Carte = { open: open, close: close, _st: st };
})();
