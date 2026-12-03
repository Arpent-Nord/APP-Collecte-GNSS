/* Collecte GNSS — Arpent-Nord
 * calib.js : calibration de site (localisation), même modèle qu'Emlid Flow.
 *
 * Plan (similitude à 4 paramètres, autour d'une origine) :
 *   x = E − oE, y = N − oN
 *   E' = oE + dE + s·(cos θ·x − sin θ·y)
 *   N' = oN + dN + s·(sin θ·x + cos θ·y)
 * Altitude (décalage ou plan incliné) :
 *   Z' = Z + dZ + pE·(E − oEz) + pN·(N − oNz)        (E, N de la grille, avant l'ajustement ; pentes sans unité)
 * E, N = projection du travail (MTM), Z = altitude du modèle de géoïde (ou hauteur ellipsoïdale).
 * Validé le 2026-12-03 contre une calibration Flow réelle : ≤ 1 mm en plan (arrondis du fichier), ≤ 0,4 mm en altitude.
 *
 * Calcul à partir de paires (point connu ↔ point mesuré) : moindres carrés.
 *   1 paire en plan : translation seule (s = 1, θ = 0) ; 2 et plus : 4 paramètres.
 *   1 ou 2 paires en altitude : décalage seul ; 3 et plus : plan incliné (sauf si refusé).
 * Aucune donnée de chantier dans ce fichier : les calibrations restent sur l'appareil.
 */
(function (root) {
  'use strict';
  var SEC = Math.PI / 180 / 3600;
  function fin(v) { return v !== null && v !== undefined && v !== '' && isFinite(v); }

  /* Applique une calibration { h, z } à une position de la grille. z peut être null. */
  function apply(cal, e, n, z) {
    var out = { e: e, n: n, z: z };
    if (!cal) return out;
    var h = cal.h;
    if (h && fin(e) && fin(n)) {
      var x = e - h.oE, y = n - h.oN, t = (h.rotSec || 0) * SEC, c = Math.cos(t), s = Math.sin(t), k = fin(h.s) ? h.s : 1;
      out.e = h.oE + h.dE + k * (c * x - s * y);
      out.n = h.oN + h.dN + k * (s * x + c * y);
    }
    var v = cal.z;
    if (v && fin(z) && fin(e) && fin(n)) out.z = z + v.dz + (v.pE || 0) * (e - v.oE) + (v.pN || 0) * (n - v.oN);
    return out;
  }
  /* Inverse exacte : position calibrée → grille (base radio, points calculés, implantation). */
  function inverse(cal, e, n, z) {
    var out = { e: e, n: n, z: z };
    if (!cal) return out;
    var h = cal.h;
    if (h && fin(e) && fin(n)) {
      var X = e - h.oE - h.dE, Y = n - h.oN - h.dN, t = (h.rotSec || 0) * SEC, c = Math.cos(t), s = Math.sin(t), k = fin(h.s) ? h.s : 1;
      out.e = h.oE + (c * X + s * Y) / k;
      out.n = h.oN + (-s * X + c * Y) / k;
    }
    var v = cal.z;
    if (v && fin(z) && fin(out.e) && fin(out.n)) out.z = z - v.dz - (v.pE || 0) * (out.e - v.oE) - (v.pN || 0) * (out.n - v.oN);
    return out;
  }

  /* Calcul à partir de paires : [{ nom, connu: {e,n,z}, grille: {e,n,z}, plan: bool, alti: bool }].
   * opts.planIncline (défaut true). Retour : { h, z, residus: [...], stats } ; h ou z null si aucune paire. */
  function solve(paires, opts) {
    opts = opts || {};
    var ph = paires.filter(function (p) { return p.plan !== false && fin(p.connu.e) && fin(p.connu.n) && fin(p.grille.e) && fin(p.grille.n); });
    var pv = paires.filter(function (p) { return p.alti !== false && fin(p.connu.z) && fin(p.grille.z) && fin(p.grille.e) && fin(p.grille.n); });
    var h = null, z = null;
    if (ph.length) {
      var oE = mean(ph, function (p) { return p.grille.e; }), oN = mean(ph, function (p) { return p.grille.n; });
      var mX = mean(ph, function (p) { return p.connu.e - oE; }), mY = mean(ph, function (p) { return p.connu.n - oN; });
      var a = 1, b = 0;
      if (ph.length >= 2) {
        var sxx = 0, sa = 0, sb = 0;
        ph.forEach(function (p) {
          var x = p.grille.e - oE, y = p.grille.n - oN, X = p.connu.e - oE - mX, Y = p.connu.n - oN - mY;
          sxx += x * x + y * y; sa += x * X + y * Y; sb += x * Y - y * X;
        });
        if (sxx > 1e-6) { a = sa / sxx; b = sb / sxx; }
      }
      h = { oE: oE, oN: oN, dE: mX, dN: mY, rotSec: Math.atan2(b, a) / SEC, s: Math.sqrt(a * a + b * b) };
    }
    if (pv.length) {
      var zE = mean(pv, function (p) { return p.grille.e; }), zN = mean(pv, function (p) { return p.grille.n; });
      var dz = mean(pv, function (p) { return p.connu.z - p.grille.z; }), pE = 0, pN = 0;
      if (pv.length >= 3 && opts.planIncline !== false) {
        var a11 = 0, a12 = 0, a22 = 0, b1 = 0, b2 = 0;
        pv.forEach(function (p) {
          var x = p.grille.e - zE, y = p.grille.n - zN, r = p.connu.z - p.grille.z - dz;
          a11 += x * x; a12 += x * y; a22 += y * y; b1 += x * r; b2 += y * r;
        });
        var det = a11 * a22 - a12 * a12;
        if (Math.abs(det) > 1e-6 * Math.max(1, a11 * a22)) { pE = (a22 * b1 - a12 * b2) / det; pN = (a11 * b2 - a12 * b1) / det; }
      }
      z = { oE: zE, oN: zN, dz: dz, pE: pE, pN: pN };
    }
    var cal = { h: h, z: z };
    var res = residus(cal, paires);
    return { h: h, z: z, residus: res.list, stats: res.stats, nPlan: ph.length, nAlti: pv.length };
  }
  /* Résidus = connu − calculé, pour chaque paire (même exclue du calcul : on voit l'écart). */
  function residus(cal, paires) {
    var sH = 0, nH = 0, sV = 0, nV = 0, maxH = 0, maxV = 0;
    var list = paires.map(function (p) {
      var c = apply(cal, p.grille.e, p.grille.n, p.grille.z), r = { nom: p.nom, dE: null, dN: null, dH: null, dZ: null };
      if (fin(p.connu.e) && fin(c.e)) { r.dE = p.connu.e - c.e; r.dN = p.connu.n - c.n; r.dH = Math.sqrt(r.dE * r.dE + r.dN * r.dN); }
      if (fin(p.connu.z) && fin(c.z)) r.dZ = p.connu.z - c.z;
      if (p.plan !== false && r.dH !== null) { sH += r.dH * r.dH; nH++; maxH = Math.max(maxH, r.dH); }
      if (p.alti !== false && r.dZ !== null) { sV += r.dZ * r.dZ; nV++; maxV = Math.max(maxV, Math.abs(r.dZ)); }
      return r;
    });
    return { list: list, stats: { rmsH: nH ? Math.sqrt(sH / nH) : null, rmsV: nV ? Math.sqrt(sV / nV) : null, maxH: nH ? maxH : null, maxV: nV ? maxV : null } };
  }
  function mean(a, f) { var s = 0; a.forEach(function (x) { s += f(x); }); return s / a.length; }

  /* Paramètres inscrits à la Flow (écran « Paramètres » de la localisation) → calibration.
   * f = { dE, dN, oE, oN, rotSec, s, dz, pEppm, pNppm, zoE, zoN } ; un bloc vide est ignoré. */
  function fromFlow(f) {
    var h = fin(f.oE) && fin(f.oN) ? { oE: +f.oE, oN: +f.oN, dE: +(f.dE || 0), dN: +(f.dN || 0), rotSec: +(f.rotSec || 0), s: fin(f.s) ? +f.s : 1 } : null;
    var z = fin(f.dz) ? { oE: fin(f.zoE) ? +f.zoE : (h ? h.oE : 0), oN: fin(f.zoN) ? +f.zoN : (h ? h.oN : 0), dz: +f.dz, pE: (+(f.pEppm || 0)) * 1e-6, pN: (+(f.pNppm || 0)) * 1e-6 } : null;
    return { h: h, z: z };
  }
  /* Résumé lisible (comme l'écran Flow). */
  function describe(cal) {
    var out = [];
    if (cal.h) out.push('Plan : décalage E ' + cal.h.dE.toFixed(4) + ' m, N ' + cal.h.dN.toFixed(4) + ' m · rotation ' + cal.h.rotSec.toFixed(4) + '″ · échelle ' + cal.h.s.toFixed(10));
    else out.push('Plan : aucun ajustement');
    if (cal.z) out.push('Altitude : décalage ' + cal.z.dz.toFixed(4) + ' m' + (cal.z.pE || cal.z.pN ? ' · pente E ' + (cal.z.pE * 1e6).toFixed(4) + ' ppm, N ' + (cal.z.pN * 1e6).toFixed(4) + ' ppm' : ''));
    else out.push('Altitude : aucun ajustement');
    return out;
  }
  /* Ce qui suit un point mesuré pour refaire ses coordonnées : identité et paramètres de la calibration. */
  function snapshot(cal) { return cal ? { id: cal.id, nom: cal.nom, version: cal.version, h: cal.h, z: cal.z } : null; }
  function label(cal) { return cal ? cal.nom + ' (' + cal.version + ')' : ''; }

  var api = { apply: apply, inverse: inverse, solve: solve, residus: residus, fromFlow: fromFlow, describe: describe, snapshot: snapshot, label: label };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.Calib = api;
})(typeof window !== 'undefined' ? window : globalThis);
