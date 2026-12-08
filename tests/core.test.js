// Tests du noyau : node tests/core.test.js
'use strict';
const assert = require('assert');
const path = require('path');
const www = path.join(__dirname, '..', 'app', 'src', 'main', 'assets', 'www', 'js');
const Nmea = require(path.join(www, 'nmea.js'));
global.Nmea = Nmea;
const Drivers = require(path.join(www, 'drivers.js'));
const Survey = require(path.join(www, 'survey.js'));

let passed = 0;
function test(name, fn) { fn(); passed++; console.log('ok -', name); }

test('checksum valide (trame de référence)', () => {
  assert.ok(Nmea.checksumOk('$GPGGA,123519,4807.038,N,01131.000,E,1,08,0.9,545.4,M,46.9,M,,*47'));
  assert.ok(!Nmea.checksumOk('$GPGGA,123519,4807.038,N,01131.000,E,1,08,0.9,545.4,M,46.9,M,,*48'));
});

test('GGA décodée', () => {
  const g = Nmea.parseSentence('$GPGGA,123519,4807.038,N,01131.000,E,1,08,0.9,545.4,M,46.9,M,,*47');
  assert.strictEqual(g.type, 'GGA');
  assert.ok(Math.abs(g.lat - (48 + 7.038 / 60)) < 1e-12);
  assert.ok(Math.abs(g.lon - (11 + 31 / 60)) < 1e-12);
  assert.strictEqual(g.quality, 1);
  assert.strictEqual(g.sats, 8);
  assert.ok(Math.abs(g.hEll - 592.3) < 1e-9);
});

test('hémisphères ouest et sud', () => {
  assert.ok(Math.abs(Nmea.dmToDeg('07112.5', 'W') + (71 + 12.5 / 60)) < 1e-12);
  assert.ok(Math.abs(Nmea.dmToDeg('4649.0', 'S') + (46 + 49 / 60)) < 1e-12);
});

test('GST décodée', () => {
  const s = Nmea.withChecksum('GPGST,172814.0,0.006,0.023,0.020,273.6,0.023,0.020,0.031');
  const g = Nmea.parseSentence(s);
  assert.strictEqual(g.type, 'GST');
  assert.strictEqual(g.sigmaLat, 0.023);
  assert.strictEqual(g.sigmaAlt, 0.031);
});

test('flux mélangé avec du binaire et trames coupées', () => {
  const got = [];
  const st = new Nmea.NmeaStream(s => got.push(s.type));
  const a = Nmea.withChecksum('GNGGA,120000.00,4648.74,N,07112.52,W,4,20,0.6,75.0,M,-29.5,M,1.0,0000');
  const b = Nmea.withChecksum('GNGST,120000.00,0.01,0.01,0.01,0,0.01,0.01,0.02');
  const bytes = Buffer.concat([Buffer.from([0xd3, 0x00, 0x13, 0x3e, 0x00]), Buffer.from(a + '\r\n' + b.slice(0, 10))]);
  st.pushBytes(bytes);
  st.pushBytes(Buffer.from(b.slice(10) + '\r\n$GPGGA,garbage*00\r\n'));
  assert.deepStrictEqual(got, ['GGA', 'GST']);
  assert.strictEqual(st.stats.bad, 1);
});

test('simulateur : trames valides, flottant puis fixe', () => {
  const sim = new Drivers.Simulator(() => {}, { floatSec: 2 });
  sim.t0 = 0;
  const types = [];
  const st = new Nmea.NmeaStream(s => { if (s.type === 'GGA') types.push(s.quality); });
  st.pushText(sim.epoch(500));
  st.pushText(sim.epoch(3000));
  assert.deepStrictEqual(types, [5, 4]);
  assert.strictEqual(st.stats.bad, 0);
});

function runRecorder(opts, floatSec, durationMs) {
  const sim = new Drivers.Simulator(() => {}, { floatSec });
  sim.t0 = 0;
  const rec = new Survey.Recorder(opts);
  let gst = null;
  const st = new Nmea.NmeaStream(s => {
    if (s.type === 'GST') { gst = s; rec.feedGst(s); }
    if (s.type === 'GGA') rec.feed(s, gst, now);
  });
  var now = 0;
  for (now = 0; now <= durationMs && !rec.done; now += 200) st.pushText(sim.epoch(now));
  return rec;
}

test('moyenne en RTK fixe : point accepté, hauteur de canne soustraite', () => {
  const rec = runRecorder({ durationSec: 5, requireFixed: true }, 0, 10000);
  const r = rec.result(2.0, 0.1);
  assert.ok(r.ok, JSON.stringify(r.reasons));
  assert.ok(r.n >= 24);
  assert.ok(Math.abs(r.lat - 46.8123456) * 111132 < 0.01);
  assert.ok(Math.abs(r.hEll - (75.0 - 29.5 - 2.1)) < 0.02, 'hEll ' + r.hEll);
});

test('flottant seulement : époques rejetées et point refusé', () => {
  const rec = runRecorder({ durationSec: 3, requireFixed: true }, 99, 10000);
  const r = rec.result(2, 0);
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.n, 0);
  assert.ok(r.rejected > 10);
});

test('flottant accepté si exigence levée, mais précision insuffisante', () => {
  const rec = runRecorder({ durationSec: 3, requireFixed: false }, 99, 10000);
  const r = rec.result(2, 0);
  assert.strictEqual(r.ok, false);
  assert.ok(r.reasons.some(x => x.indexOf('Précision H') === 0));
});

test('nom de point suivant et export CSV', () => {
  assert.strictEqual(Survey.nextPointName('P009'), 'P010');
  assert.strictEqual(Survey.nextPointName('BORNE'), 'BORNE1');
  const csv = Survey.toCsv([{ leve: 'L1', nom: 'P1', code: 'BO, fer', lat: 46.1, lon: -71.2, hEll: 45.1234567, n: 25 }]);
  const lines = csv.trim().split('\r\n');
  assert.strictEqual(lines.length, 2);
  assert.ok(lines[1].indexOf('"BO, fer"') > 0);
  assert.ok(lines[1].indexOf('46.100000000') > 0);
  assert.ok(lines[1].indexOf('45.1235') > 0);
});



// ---------- Projection MTM (référence : PROJ / pyproj, EPSG 2948-2950) ----------
const Proj = require(path.join(www, 'proj.js'));
const ref = require('./mtm_reference.json');

test('MTM 6-7-8 : écart max < 1 mm avec PROJ (120 points au Québec)', () => {
  let max = 0;
  for (const [z, lat, lon, e, n] of ref.slice(0, -1)) {
    const p = Proj.mtm(z).forward(lat, lon);
    max = Math.max(max, Math.abs(p.e - e), Math.abs(p.n - n));
  }
  assert.ok(max < 0.001, 'écart max ' + max);
});

test('MTM 7 : point d’essai identique à Emlid Flow (199607,532 / 5200299,201)', () => {
  const [z, lat, lon, e, n] = ref[ref.length - 1];
  const p = Proj.mtm(z).forward(lat, lon);
  assert.ok(Math.abs(p.e - e) < 0.002 && Math.abs(p.n - n) < 0.002, JSON.stringify(p));
});

test('MTM aller-retour (inverse) < 0,1 mm', () => {
  let max = 0;
  for (const [z, lat, lon] of ref) {
    const t = Proj.mtm(z), p = t.forward(lat, lon), g = t.inverse(p.e, p.n);
    max = Math.max(max, Math.abs(g.lat - lat) * 111000, Math.abs(g.lon - lon) * 78000);
  }
  assert.ok(max < 0.0001, 'écart ' + max);
});

test('zone MTM suggérée selon la longitude', () => {
  assert.strictEqual(Proj.mtmZoneFor(-71.88), 7);
  assert.strictEqual(Proj.mtmZoneFor(-73.6), 8);
  assert.strictEqual(Proj.mtmZoneFor(-67.0), 6);
});

test('altitude CGVD28 : séparation fixe et grille (interpolation bilinéaire)', () => {
  const r = Proj.convert(46.93384537, -71.88153520, 172.596, { hz: '2949', vt: '10588-sep', sep: -28.192 });
  assert.ok(Math.abs(r.z - 200.788) < 1e-9, String(r.z));
  // grille fictive 2 x 2 : N = -28 au sud, -29 au nord
  const vals = new Int32Array([-28000, -28000, -29000, -29000]);
  Proj.registerGrid({ name: 'HT2_2002v70', lat0: 46, lon0: -72, dlat: 1, dlon: 1, rows: 2, cols: 2, scale: 0.001, values: vals });
  const g = Proj.convert(46.5, -71.5, 100, { hz: 'geo', vt: '10588-2002' });
  assert.ok(Math.abs(g.N + 28.5) < 1e-9 && Math.abs(g.z - 128.5) < 1e-9, JSON.stringify(g));
  const out = Proj.convert(48, -71.5, 100, { hz: 'geo', vt: '10588-2002' });
  assert.strictEqual(out.z, null);
});

test('NAD83 original : refusé tant que la grille de conversion n\u2019est pas chargée', () => {
  const r = Proj.convert(46.9, -71.9, 100, { hz: '32187', vt: 'ellips' });
  assert.strictEqual(r.e, null);
  assert.ok(/NA83SCRS/.test(r.warn));
});
test('flottant puis fixe : la durée part du premier fixe, le flottant est exclu de la moyenne', () => {
  // 3 s de flottant (dispersion 15 cm), puis RTK fixe ; mesure de 3 s
  const rec = runRecorder({ durationSec: 3, requireFixed: true }, 3, 20000);
  const r = rec.result(0, 0);
  assert.ok(rec.done);
  assert.ok(r.ok, JSON.stringify(r.reasons));
  assert.ok(r.rejected >= 14 && r.rejected <= 16, 'rejetées ' + r.rejected);
  assert.ok(r.n >= 15 && r.n <= 17, 'acceptées ' + r.n);
  assert.ok(r.spreadH < 0.02, 'dispersion ' + r.spreadH);
});

test('GST d\u2019une autre époque ignorée ; GST de la même époque utilisée (avant ou après la GGA)', () => {
  const t = { h: 10, m: 0, s: 1.0 }, t0 = { h: 10, m: 0, s: 0.8 };
  const gga = { lat: 46, lon: -71, hEll: 100, alt: 128, geoidSep: -28, quality: 4, time: t };
  const rec = new Survey.Recorder({ durationSec: 99, requireFixed: true });
  rec.feed(gga, { time: t0, sigmaLat: 0.5, sigmaLon: 0.5, sigmaAlt: 0.5 }, 1000);
  assert.strictEqual(rec.samples[0].sLat, null);
  rec.feedGst({ time: t, sigmaLat: 0.01, sigmaLon: 0.01, sigmaAlt: 0.02 });
  assert.strictEqual(rec.samples[0].sLat, 0.01);
  rec.feed(Object.assign({}, gga, { time: { h: 10, m: 0, s: 1.2 } }), { time: { h: 10, m: 0, s: 1.2 }, sigmaLat: 0.011, sigmaLon: 0.01, sigmaAlt: 0.02 }, 1200);
  assert.strictEqual(rec.samples[1].sLat, 0.011);
});

test('CSV : colonnes Est, Nord, Altitude et systèmes', () => {
  const csv = Survey.toCsv([{ nom: 'P1', est: 199607.5321, nord: 5200299.2009, alt: 200.7884, systeme: 'EPSG:2949', systemeAlti: 'EPSG:10588', sep: -28.192 }]);
  const [h, l] = csv.trim().split('\r\n');
  assert.ok(h.startsWith('Leve,Point,Code,Est,Nord,Altitude,Systeme_plan,Systeme_alti'));
  assert.ok(l.indexOf('199607.532,5200299.201,200.788,EPSG:2949,EPSG:10588') > 0, l);
});

// ---------- Références officielles et grille réelle ----------
test('MTM : exemples officiels du Guide MRNF 2010 (LPOC zone 7, VALD et Kuujjuarapik zone 9) < 1 mm', () => {
  const d = (D, M, S) => D + M / 60 + S / 3600;
  const pts = [[d(47, 20, 28.98074), -d(70, 0, 30.79594), 7, 5244792.642, 341934.891],
    [d(47, 20, 28.98054), -d(70, 0, 30.79542), 7, 5244792.636, 341934.902],
    [d(48, 5, 49.37144), -d(77, 33, 50.98064), 9, 5329233.350, 225544.054],
    [d(55, 16, 42.06215), -d(77, 44, 43.54252), 9, 6128312.159, 225662.684]];
  for (const [lat, lon, z, N, E] of pts) {
    const p = Proj.mtm(z).forward(lat, lon);
    assert.ok(Math.abs(p.n - N) < 0.001 && Math.abs(p.e - E) < 0.001, z + ' ' + (p.n - N) + ' ' + (p.e - E));
  }
});

test('grille HT2_2010v70 réelle : identique à PROJ < 1 mm (150 points au Québec), point d\u2019essai N = -28,169', () => {
  const vm = require('vm'), fs = require('fs');
  const ctx = { window: { Proj }, atob: (b) => Buffer.from(b, 'base64').toString('binary') };
  vm.runInNewContext(fs.readFileSync(path.join(www, '..', 'grids', 'ht2_2010v70.js'), 'utf8'), ctx);
  assert.ok(Proj.hasGrid('HT2_2010v70'));
  let max = 0;
  for (const [lat, lon, N] of require('./ht2_2010v70_reference.json')) max = Math.max(max, Math.abs(Proj.gridValue('HT2_2010v70', lat, lon) - N));
  assert.ok(max < 0.001, 'écart max ' + max);
  const r = Proj.convert(46.93384537, -71.88153520, 172.596, { hz: '2949', vt: '10588-2010' });
  assert.ok(Math.abs(r.N + 28.169) < 0.0005 && Math.abs(r.z - 200.765) < 0.001, JSON.stringify([r.N, r.z]));
});

function loadGrid(file) {
  const vm = require('vm'), fs = require('fs');
  const ctx = { window: { Proj }, atob: (b) => Buffer.from(b, 'base64').toString('binary') };
  vm.runInNewContext(fs.readFileSync(path.join(www, '..', 'grids', file), 'utf8'), ctx);
}

test('grille HT2_2002v70 réelle : identique à PROJ < 1 mm ; point d\u2019essai N = -28,192 (comme Emlid Flow)', () => {
  loadGrid('ht2_2002v70.js');
  let max = 0;
  for (const [lat, lon, N] of require('./ht2_2002v70_reference.json')) max = Math.max(max, Math.abs(Proj.gridValue('HT2_2002v70', lat, lon) - N));
  assert.ok(max < 0.001, 'écart max ' + max);
  const r = Proj.convert(46.93384537, -71.88153520, 172.596, { hz: '2949', vt: '10588-2002' });
  assert.ok(Math.abs(r.z - 200.788) < 0.001, 'altitude ' + r.z + ' (Flow : 200,788)');
});

test('grille NTv2 NA83SCRS (14 sous-grilles) : aller et retour identiques à PROJ < 1 mm (201 points)', () => {
  loadGrid('na83scrs.js');
  let maxF = 0, maxI = 0;
  for (const p of require('./na83scrs_reference.json')) {
    const f = Proj.nad83ToCsrs(p.lat, p.lon), i = Proj.csrsToNad83(p.lat, p.lon);
    maxF = Math.max(maxF, Math.abs(f.lat - p.fwd[0]) * 111000, Math.abs(f.lon - p.fwd[1]) * 76000);
    maxI = Math.max(maxI, Math.abs(i.lat - p.inv[0]) * 111000, Math.abs(i.lon - p.inv[1]) * 76000);
  }
  assert.ok(maxF < 0.001 && maxI < 0.001, 'écarts ' + maxF + ' / ' + maxI);
});

test('NAD83 / MTM 7 (EPSG 32187) au point d\u2019essai : identique à PROJ < 1 mm', () => {
  const ref = require('./na83_mtm7_point.json');
  const r = Proj.convert(46.93384537, -71.88153520, 172.596, { hz: '32187', vt: 'ellips' });
  assert.ok(Math.abs(r.e - ref.e) < 0.001 && Math.abs(r.n - ref.n) < 0.001, JSON.stringify([r.e, r.n, ref]));
});

test('table des sources NTRIP : décodage STR et tri (réseau, constellations, distance)', () => {
  const Ntrip = require(path.join(www, 'ntrip.js'));
  const lines = [
    'STR;RTCM3_ViRS;ViRS;RTCM 3.1;1004(1),1012(1);2;GPS+GLO;SmartNet;CAN;46.67;-72.03;1;0;sNTRIP;none;B;N;5000;',
    'STR;MSM_iMAX;iMAX;RTCM 3.2;1077(1),1087(1),1097(1),1127(1);2;GPS+GLO+GAL+BDS;SmartNet;CAN;0.00;0.00;1;1;sNTRIP;none;B;N;5000;',
    'STR;QCSTN;Station;RTCM 3.2;1077(1);2;GPS;SmartNet;CAN;46.95;-71.90;0;0;sNTRIP;none;B;N;5000;'
  ];
  const l = Ntrip.mountList(lines.map((x) => ({ name: x.split(';')[1], info: x })), { lat: 46.9338, lon: -71.8813 });
  assert.deepStrictEqual(l.map((m) => m.name), ['MSM_iMAX', 'RTCM3_ViRS', 'QCSTN']);
  assert.ok(l[0].network && l[0].galileo && l[0].beidou && l[0].msm && /réseau/.test(l[0].label));
  assert.ok(l[1].network && l[1].distKm === null && /position requise/.test(l[1].label), l[1].label);
  assert.ok(Math.abs(l[2].distKm - 2.1) < 0.5 && /base à 2 km/.test(l[2].label), l[2].label);
});

test('ligne de base : station 3601 (message 1005) à 31,7 km du trépied, comme Emlid Flow', () => {
  const Ntrip = require(path.join(www, 'ntrip.js'));
  const km = Ntrip.baselineKm(46.93376176, -71.88125931, 172.466 + 0.145, 1352930.0368, -4170769.2850, 4616433.5744);
  assert.ok(Math.abs(km - 31.718) < 0.01, 'ligne de base ' + km + ' km (Flow : 31,718)');
});

test('radio : base inscrite en MTM 7 à 1 km du mobile -> ligne de base 1,000 km', () => {
  const Ntrip = require(path.join(www, 'ntrip.js'));
  const m7 = Proj.mtm(7), lat = 46.93376176, lon = -71.88125931, h = 172.6;
  const p = m7.forward(lat, lon);
  const g = m7.inverse(p.e + 1000, p.n); // base 1 km à l'est (comme radioBase() dans app.js)
  const b = Ntrip.geoToEcef(g.lat, g.lon, h);
  const km = Ntrip.baselineKm(lat, lon, h, b.x, b.y, b.z);
  assert.ok(Math.abs(km - 1.0) < 0.002, 'ligne de base ' + km + ' km');
});

test('CSV : source et âge des corrections en fin de ligne ; nom de base avec virgule protégé', () => {
  const cols = Survey.CSV_COLUMNS.map((c) => c[1]);
  assert.deepStrictEqual(cols.slice(-8), ['Note', 'Source_corrections', 'Age_corr_max_s', 'Description_code', 'Type_point', 'Formule', 'Leve_origine', 'Point_origine']);
  assert.strictEqual(cols.indexOf('Station_base'), 18); // ordre historique conservé
  const csv = Survey.toCsv([{ nom: 'P1', baseId: 'BASE 1, repère', corrSrc: 'Radio (recepteur)', ageMax: 1.23 }]);
  const row = csv.split('\r\n')[1];
  assert.ok(row.includes('"BASE 1, repère"'), row);
  assert.ok(row.endsWith(',Radio (recepteur),1.2,,,,,'), row);
});

test('pilote Leica (NMEA) disponible et décodeur fonctionnel', () => {
  const d = Drivers.byId('leica-nmea');
  assert.ok(d && d.brand === 'Leica' && /Captivate/.test(d.setup));
  const got = [];
  const dec = d.createDecoder((e) => got.push(e));
  dec.pushText(Nmea.withChecksum('GNGGA,123519,4807.038,N,01131.000,E,4,08,0.9,545.4,M,46.9,M,1.0,0001') + '\r\n');
  const gga = got.find((e) => e.type === 'GGA');
  assert.ok(gga && gga.quality === 4 && gga.ageCorr === 1.0, JSON.stringify(got));
});

const Codes = require(path.join(www, 'codes.js'));

test('Pcodes : liste publique chargée ; recherche par numéro, abréviation et mot', () => {
  assert.ok(Codes.count() >= 400);
  assert.strictEqual(Codes.search('4')[0].code, '4');               // numéro exact d'abord
  assert.ok(Codes.search('40').every((c, i, l) => i === 0 || !(c.code.startsWith('40') && !l[i - 1].code.startsWith('40'))));
  const clu = Codes.search('clu');
  assert.strictEqual(clu[0].aph, 'CLU');                              // abréviation exacte en tête
  assert.ok(Codes.search('controle photo').length >= 3);              // mots, sans accents
  assert.strictEqual(Codes.byCode('1').aph, 'CPV');
});

test('Pcodes : description « Pcode String.Contrôle » décomposée et recomposée', () => {
  assert.deepStrictEqual(Codes.parseDesc('526 1.1'), { base: '526', str: '1', ctl: '.1', extra: '' });
  assert.deepStrictEqual(Codes.parseDesc('526 1.2_2.1'), { base: '526', str: '1', ctl: '.2', extra: '_2.1' });
  assert.deepStrictEqual(Codes.parseDesc('526 1_2PD_1.00'), { base: '526', str: '1', ctl: '', extra: '_2PD_1.00' });
  assert.deepStrictEqual(Codes.parseDesc('4'), { base: '4', str: '', ctl: '', extra: '' });
  assert.strictEqual(Codes.compose('526', '1', '.1'), '526 1.1');
  assert.strictEqual(Codes.compose('526', '', '.1'), '526');
  assert.strictEqual(Codes.compose('231', '1', '.6', '_3C'), '231 1.6_3C');
  assert.ok(Codes.commands().some((c) => c.code === '2PD') && Codes.CONTROLS.length === 8);
});

test('nom du levé AAMMJJSECT#NATSS : composition et vérification (NDA-001)', () => {
  const d = new Date(2026, 10, 2);
  const n = Codes.leveName({ date: d, sect: 'a005', type: '1', nat: 'exc', ss: '12' });
  assert.strictEqual(n, '261102A0051EXC12');
  assert.ok(Codes.validateLeve(n, '12').ok);
  assert.ok(!Codes.validateLeve(n, '07').ok);                         // pas votre code
  assert.ok(/16 caractères/.test(Codes.validateLeve('261102A0051EXC1').errors[0]));
  assert.ok(Codes.validateLeve('261102A0051ZZZ12').errors.some((e) => /Nature/.test(e)));
  assert.ok(Codes.validateLeve('261102A0059EXC12').errors.some((e) => /Type/.test(e)));
});

test('numéro de point AJJJSS001 : jour de l\u2019année et prochain numéro libre', () => {
  const d = new Date(2026, 10, 2);                                    // 2 novembre 2026 = jour 306
  assert.strictEqual(Codes.dayOfYear(d), 306);
  const pre = Codes.pointPrefix(d, '7');
  assert.strictEqual(pre, '630607');
  assert.strictEqual(Codes.nextPointNumber(pre, []), '630607001');
  assert.strictEqual(Codes.nextPointNumber(pre, ['630607001', '630607004', '630512009', 'P1']), '630607005');
  assert.strictEqual(Codes.pointPrefix(new Date(2030, 0, 5), '12', '9'), '900512'); // année en 0 : A fourni
});

test('reference.json : arpenteurs, natures, contrats et affectations retenus, rien d\u2019autre ; retour à la copie publique', () => {
  const kept = Codes.loadReference({ version: '2026-10-26', arpenteurs: [{ ss: 7, nom: 'Test', entite: 'AN', actif: true }],
    nat: [{ code: 'EXC', description: 'Déblai' }, { code: 'xx', description: 'mauvais' }], sharepoint: { AN: 'https://exemple' } });
  assert.deepStrictEqual(kept, { version: '2026-10-26', arpenteurs: [{ ss: '07', nom: 'Test', actif: true }], nat: [{ code: 'EXC', description: 'Déblai' }], contrats: [], affectations: [] });
  Codes.applyReference(kept);
  assert.strictEqual(Codes.arpenteur('7').nom, 'Test');
  assert.strictEqual(Codes.nat().length, 1);
  Codes.applyReference(null);
  assert.ok(Codes.nat().length >= 40 && Codes.arpenteurs().length === 0);
  assert.throws(() => Codes.loadReference({ autre: 1 }), /reference\.json/);
});

test('NDA-001 V03 : exemples officiels (605957001, 260804LOT41UTI63), plages NNN (001-799, 800-999), SS 00, secteur par défaut', () => {
  assert.strictEqual(Codes.pointPrefix(new Date(2026, 1, 28), '57') + '001', '605957001');   // 10.3
  assert.ok(Codes.validateLeve('260804LOT41UTI63').ok);                                      // 10.2
  assert.ok(Codes.validateLeve('260804LOT41UTI00').errors.some((e) => /00/.test(e)));       // section 9 : 01 à 99
  const pre = '630657', jour = ['630657001', '630657002', '630657800'];
  assert.strictEqual(Codes.nextPointNumber(pre, jour, Codes.pointRange('1')), '630657003'); // levé : 001 à 799
  assert.strictEqual(Codes.nextPointNumber(pre, jour, Codes.pointRange('2')), '630657801'); // implantation : 800 à 999
  assert.strictEqual(Codes.nextPointNumber(pre, ['630657001'], Codes.pointRange('2')), '630657800');
  assert.strictEqual(Codes.nextPointNumber(pre, ['630657250'], Codes.pointRange('1')), '630657251'); // plus de saut à 200
  assert.strictEqual(Codes.nextPointNumber(pre, ['630657799'], Codes.pointRange('1')), '630657800'); // plage pleine
  assert.strictEqual(Codes.defaultSector('AN-26-005'), 'A005');                              // 5.3
  assert.strictEqual(Codes.defaultSector('MA-26-552'), 'M552');
  assert.strictEqual(Codes.defaultSector('MA-26-0495'), 'M495');
  assert.strictEqual(Codes.defaultSector('CANP'), null);
  const nat = Codes.nat().map((n) => n.code);                                                // section 8
  assert.ok(!nat.includes('TQC') && !nat.includes('TEX') && ['SIG', 'MON', 'DEC', 'ROC', 'GRF', 'GRS'].every((c) => nat.includes(c)));
});

const Cogo = require(path.join(www, 'cogo.js'));
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, (msg || '') + ' ' + a + ' ≠ ' + b);

test('COGO angles : DD.MMSS, degrés décimaux, D°M\'S", affichage', () => {
  near(Cogo.parseAngle('45.1230'), 45 + 12 / 60 + 30 / 3600, 1e-12);
  near(Cogo.parseAngle('45.123045'), 45 + 12 / 60 + 30.45 / 3600, 1e-12);
  near(Cogo.parseAngle('45.1'), 45 + 10 / 60, 1e-12);                // 45°10'
  near(Cogo.parseAngle('45,5', 'deg'), 45.5, 1e-12);
  near(Cogo.parseAngle('45°12\'30"'), 45 + 12 / 60 + 30 / 3600, 1e-12);
  near(Cogo.parseAngle('45 12 30'), 45 + 12 / 60 + 30 / 3600, 1e-12);
  assert.ok(isNaN(Cogo.parseAngle('45.6100')));                     // 61 minutes : refusé
  assert.strictEqual(Cogo.formatDMS(45 + 12 / 60 + 30 / 3600), '45°12′30″');
  assert.strictEqual(Cogo.formatDMS(359.99999999), '360°00′00″');
  assert.strictEqual(Cogo.formatDDMMSS(45 + 12 / 60 + 30.45 / 3600, 2), '45.123045');
});

test('4 Inverse : azimut, distance, dénivelé, pente ; suite et rayonnement', () => {
  const r = Cogo.inverse({ e: 1000, n: 1000, z: 100 }, { e: 1100, n: 1100, z: 102 });
  near(r.az, 45, 1e-12); near(r.dist, 141.4213562, 1e-6); near(r.dz, 2, 1e-12); near(r.slopePct, 1.41421356, 1e-6);
  near(r.azBack, 225, 1e-12);
  near(Cogo.inverse({ e: 0, n: 0 }, { e: -10, n: -10 }).az, 225, 1e-12);
  near(Cogo.inverse({ e: 0, n: 0 }, { e: -10, n: 0 }).az, 270, 1e-12);
  const pts = [{ name: '1', e: 0, n: 0 }, { name: '2', e: 0, n: 10 }, { name: '3', e: 10, n: 10 }, { name: '4', e: 10, n: 0 }];
  const ch = Cogo.inverseSeries(pts, 'chain'), ra = Cogo.inverseSeries(pts, 'radial');
  near(ch.total, 30, 1e-9); assert.deepStrictEqual(ch.legs.map((l) => l.from + '-' + l.to), ['1-2', '2-3', '3-4']);
  assert.deepStrictEqual(ra.legs.map((l) => l.from + '-' + l.to), ['1-2', '1-3', '1-4']); near(ra.legs[1].dist, Math.sqrt(200), 1e-9);
});

test('3 Loc Az : azimut-distance, angle-distance, intersections (aller-retour avec l’inverse)', () => {
  const a = { e: 250000, n: 5180000, z: 50 };
  const p = Cogo.locAz(a, Cogo.parseAngle('123.4521'), 87.654, { dz: -1.25 });
  const r = Cogo.inverse(a, p);
  near(r.az, Cogo.parseAngle('123.4521'), 1e-9); near(r.dist, 87.654, 1e-9); near(p.z, 48.75, 1e-12);
  // angle à droite de 90° depuis une référence arrière au nord : azimut 90°
  const q = Cogo.locAngle({ e: 0, n: 0 }, { e: 0, n: 50 }, 90, 10);
  near(q.e, 10, 1e-9); near(q.n, 0, 1e-9); near(q.az, 90, 1e-12);
  // azimut-azimut
  const x = Cogo.intersectAzAz({ e: 0, n: 0 }, 45, { e: 10, n: 0 }, 315);
  near(x.e, 5, 1e-9); near(x.n, 5, 1e-9);
  assert.strictEqual(Cogo.intersectAzAz({ e: 0, n: 0 }, 10, { e: 5, n: 0 }, 190), null); // parallèles
  // distance-distance : gauche / droite de A -> B
  const dd = Cogo.intersectDistDist({ e: 0, n: 0 }, 5, { e: 8, n: 0 }, 5);
  near(dd.left.e, 4, 1e-9); near(dd.left.n, 3, 1e-9); near(dd.right.n, -3, 1e-9);
  assert.strictEqual(Cogo.intersectDistDist({ e: 0, n: 0 }, 1, { e: 10, n: 0 }, 1), null);
  // azimut-distance : deux solutions le long de l'azimut
  const ad = Cogo.intersectAzDist({ e: 0, n: 0 }, 90, { e: 10, n: 3 }, 5);
  assert.strictEqual(ad.length, 2); near(ad[0].e, 6, 1e-9); near(ad[1].e, 14, 1e-9);
});

test('15 Prolonge ligne (2PD), perpendiculaire (3PP), chaînage-écart d’un point à une ligne', () => {
  const a = { e: 0, n: 0, z: 10 }, b = { e: 0, n: 100, z: 20 };
  const p = Cogo.alongLine(a, b, 120, 2);                       // prolongé au-delà de B, 2 m à droite (est)
  near(p.e, 2, 1e-9); near(p.n, 120, 1e-9); near(p.z, 22, 1e-9);
  const so = Cogo.stationOffset(a, b, { e: -3, n: 40, z: 15 });
  near(so.chainage, 40, 1e-9); near(so.offset, -3, 1e-9); near(so.dz, 1, 1e-9);  // gauche = négatif
  const f = Cogo.perpendicular(a, b, { e: 7, n: 55 });
  near(f.e, 0, 1e-9); near(f.n, 55, 1e-9); near(f.offset, 7, 1e-9);
});

test('commandes de description 2P, 2PD, 2D, 3PP, 4P, 3C, RECT (règles de Validation de levé)', () => {
  const A = { e: 0, n: 0, z: 10 }, B = { e: 0, n: 100, z: 20 };
  const m = Cogo.midpoint(A, B); near(m.n, 50, 1e-12); near(m.z, 15, 1e-12);
  const p1 = Cogo.pointAtDistance(A, B, 1, 1, 0); near(p1.n, 1, 1e-12); near(p1.z, 10.1, 1e-12);
  const p2 = Cogo.pointAtDistance(A, B, 1, 2, 0); near(p2.n, 101, 1e-12); near(p2.z, 20.1, 1e-12);
  const p3 = Cogo.pointAtDistance(A, B, -2, 2, 0.5); near(p3.n, 98, 1e-12); near(p3.e, 0.5, 1e-12);
  const D = Cogo.twoDistances({ e: 0, n: 0 }, { e: 0, n: 8 }, 5, 5);
  near(D.e, 3, 1e-9); near(D.n, 4, 1e-9);
  near(Cogo.twoDistances({ e: 0, n: 0 }, { e: 0, n: 8 }, -5, 5).e, -3, 1e-9);
  assert.strictEqual(Cogo.twoDistances({ e: 0, n: 0 }, { e: 0, n: 8 }, 1, 1), null);
  const f = Cogo.perpendicular(A, B, { e: 4, n: 30 }); near(f.n, 30, 1e-12); near(f.z, 13, 1e-12);
  const x = Cogo.intersectLines({ e: 0, n: 0 }, { e: 10, n: 10 }, { e: 0, n: 10 }, { e: 10, n: 0 });
  near(x.e, 5, 1e-12); near(x.n, 5, 1e-12);
  assert.strictEqual(Cogo.intersectLines({ e: 0, n: 0 }, { e: 1, n: 1 }, { e: 0, n: 1 }, { e: 1, n: 2 }), null);
  const c = Cogo.circleCenter({ e: 5, n: 0 }, { e: 0, n: 5 }, { e: -5, n: 0 }); near(c.e, 0, 1e-12); near(c.n, 0, 1e-12); near(c.r, 5, 1e-12);
  assert.strictEqual(Cogo.circleCenter({ e: 0, n: 0 }, { e: 1, n: 1 }, { e: 2, n: 2 }), null);
  const r = Cogo.rectCorner({ e: 0, n: 10, z: 1 }, { e: 0, n: 0, z: 2 }, { e: 20, n: 0, z: 4 });
  near(r.e, 20, 1e-12); near(r.n, 10, 1e-12); near(r.z, 3, 1e-12);
});

test('7 Superficie : carré, triangle, unités, sens de parcours indifférent', () => {
  const sq = Cogo.area([{ e: 0, n: 0 }, { e: 0, n: 100 }, { e: 100, n: 100 }, { e: 100, n: 0 }]);
  near(sq.area, 10000, 1e-9); near(sq.hectares, 1, 1e-12); near(sq.perimeter, 400, 1e-9); near(sq.sqft, 107639.104, 1e-3);
  assert.ok(sq.clockwise);
  near(Cogo.area([{ e: 0, n: 0 }, { e: 4, n: 0 }, { e: 0, n: 3 }]).area, 6, 1e-12);
  assert.strictEqual(Cogo.area([{ e: 0, n: 0 }, { e: 1, n: 1 }]), null);
});

test('facteur d’échelle MTM identique à PROJ (< 0,05 ppm) ; facteur d’altitude', () => {
  // [Est MTM 7, latitude, facteur PROJ (pyproj, EPSG:2949)]
  [[199628.3750, 46.93376176, 1.000035906465], [93795.5932, 45.5, 1.000447267507],
   [409263.9739, 48.0, 1.000034050275], [304800.0, 47.0, 0.999899999989]].forEach(([e, lat, k]) =>
    near(Cogo.mtmScale(e, lat), k, 5e-8, 'k à E=' + e));
  near(Cogo.elevationFactor(0, 47), 1, 1e-15);
  near((1 - Cogo.elevationFactor(200, 47)) * 1e6, 31.4, 0.2);          // 200 m : environ 31 ppm
});

test('COGO grades et degrés décimaux : saisie et affichage ; angle négatif = antihoraire', () => {
  near(Cogo.parseAngle('50.2315', 'gon'), 50.2315 * 0.9, 1e-12);
  near(Cogo.parseAngle('100', 'gon'), 90, 1e-12);
  assert.strictEqual(Cogo.formatAngle(90, 'gon'), '100.0000 gon');
  assert.strictEqual(Cogo.formatAngle(45.2083333, 'deg', 4), '45.2083°');
  assert.strictEqual(Cogo.formatAngle(45 + 12 / 60 + 30 / 3600, 'dms'), '45°12′30.0″');
  near(Cogo.parseAngle('-30.0000'), -30, 1e-12);
  const q = Cogo.locAngle({ e: 0, n: 0 }, { e: 0, n: 50 }, Cogo.parseAngle('-90'), 10);   // antihoraire : vers l'ouest
  near(q.e, -10, 1e-9); near(q.az, 270, 1e-12);
});

test('facteur combiné du secteur (Menarp) : moyenne des échelles × facteur de l’altitude moyenne', () => {
  const pts = [{ e: 199628.375, lat: 46.93376176, hEll: 172.6 }, { e: 199728.375, lat: 46.9346, hEll: 174.6 }, { e: 199528.375, lat: 46.933, hEll: null }];
  const s = Cogo.sectorFactor(pts);
  near(s.k, (Cogo.mtmScale(199628.375, 46.93376176) + Cogo.mtmScale(199728.375, 46.9346) + Cogo.mtmScale(199528.375, 46.933)) / 3, 1e-15);
  near(s.hMean, 173.6, 1e-9); assert.strictEqual(s.n, 3); assert.strictEqual(s.nh, 2);
  near(s.cf, s.k * Cogo.elevationFactor(173.6, (46.93376176 + 46.9346 + 46.933) / 3), 1e-15);
  near((s.cf - 1) * 1e6, 8.7, 0.3);                                   // environ +9 ppm au point d'essai (MTM 7, h ≈ 174 m)
  assert.strictEqual(Cogo.sectorFactor([]), null);
});

test('séquences de points : plages, liste, zéros conservés', () => {
  assert.deepStrictEqual(Cogo.parseSequence('1-3, 8'), ['1', '2', '3', '8']);
  assert.deepStrictEqual(Cogo.parseSequence('630663001-630663003'), ['630663001', '630663002', '630663003']);
  assert.deepStrictEqual(Cogo.parseSequence('P1-P3'), ['P1', 'P2', 'P3']);
  assert.deepStrictEqual(Cogo.parseSequence('5-3'), ['5', '4', '3']);
  assert.deepStrictEqual(Cogo.parseSequence('B1 CENT'), ['B1', 'CENT']);
});

test('moteur de Validation de levé : strings, fermeture, anomalie, liaison multiple', () => {
  const vm = require('vm'), fs = require('fs'), sb = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(www, 'moteur-leve.js'), 'utf8'), sb);
  const M = sb.window.MoteurLeve;
  const rows = [['526 1.1', 0, 0], ['526 1', 10, 0], ['526 1', 10, 10], ['526 1.2_526 2.1', 0, 10], ['526 2', 0, 20], ['185 1.1', 5, 5]]
    .map((a, i) => ({ i, name: String(i + 1), e: a[1], n: a[2], z: 0, desc: a[0], xyz: [] }));
  const A = M.analyze(rows, M.CODES, { dup: 0.005, maxSeg: 60 });
  assert.strictEqual(A.lines.map(L => L.key + (L.closed ? ' f' : '') + ':' + L.pts.join('-')).join(' ; '), '526|1 f:0-1-2-3 ; 526|2:3-4');
  assert.ok(A.issues.some(x => x.kind === 'single' && x.row === 5));
  assert.strictEqual(M.addLinkDesc('526 1', { pcode: '185', str: '2', ctrl: '1' }), '526 1_185 2.1');
  assert.strictEqual(M.patchLinkDesc('526 1.2', '526|1', x => { x.ctrl = null; }), '526 1');
  assert.strictEqual(M.layerOf('526') !== undefined, true);
});

test('poursuite : ligne la plus près dans le prolongement, ambiguïté, courbe, marge anti-saut', () => {
  const P = require(path.join(www, 'poursuite.js'));
  const c = [{ key: '185|1', pts: [[0, 0], [10, 0]] }, { key: '185|2', pts: [[0, 10], [10, 10]] }, { key: '526|1', pts: [[0, 30]] }];
  assert.strictEqual(P.rank(c, [15, 9.6]).best.key, '185|2');
  assert.strictEqual(P.rank(c, [15, 0.4]).best.key, '185|1');
  assert.strictEqual(P.rank(c, [14, 5]).ambiguous, true);                     // à mi-chemin : on ne choisit pas
  assert.strictEqual(P.rank(c, [2, 29]).best.key, '526|1');                  // string d'un seul point : la distance
  // courbe : cercle de rayon 20 centré à l'origine, parcouru en sens antihoraire ; on se tient sur l'arc plus loin
  const arc = a => [20 * Math.cos(a), 20 * Math.sin(a)];
  const r = P.evalOne({ key: 'x', curve: true, pts: [arc(0), arc(0.2), arc(0.4)] }, arc(0.7));
  assert.strictEqual(r.mode, 'courbe'); near(r.lat, 0, 1e-9); near(r.along, 6, 1e-9);
  // marge : la suggestion précédente est gardée tant qu'elle reste à 0,3 m près
  const c2 = [{ key: 'a', pts: [[0, 0], [10, 0]] }, { key: 'b', pts: [[0, 0.5], [10, 0.5]] }];
  assert.strictEqual(P.rank(c2, [12, 0.15]).best.key, 'a');
  assert.strictEqual(P.rank(c2, [12, 0.3], 'a').best.key, 'a');
  assert.strictEqual(P.describe({ d: 3.24, lat: 0.2, along: 3, mode: 'ligne' }), '3,2 m · dans l’axe');
});

test('implantation : écarts à la cible, avancer / droite, ligne (chaînage, déport + droite), déblai / remblai', () => {
  const I = require(path.join(www, 'implantation.js'));
  const r = I.toTarget({ e: 0, n: 0, z: 10.2 }, { e: 3, n: 4, z: 10 }, 0);          // marche vers le nord
  near(r.d, 5, 1e-12); near(r.fwd, 4, 1e-12); near(r.right, 3, 1e-12); near(r.dZ, 0.2, 1e-12);   // déblai 0,2
  const w = I.toTarget({ e: 0, n: 0 }, { e: 3, n: 4 }, Math.PI / 2);                 // marche vers l'est
  near(w.fwd, 3, 1e-12); near(w.right, -4, 1e-12);                                  // la cible est à gauche
  const A = { e: 100, n: 100, z: 10 }, B = { e: 100, n: 200, z: 20 };                // ligne vers le nord
  const o = I.onLine(A, B, { e: 101.5, n: 130 });
  near(o.ch, 30, 1e-12); near(o.off, 1.5, 1e-12); near(o.z, 13, 1e-12);            // à l'est d'une ligne vers le nord = droite
  const q = I.linePoint(A, B, 25, -2);
  near(q.e, 98, 1e-12); near(q.n, 125, 1e-12); near(q.z, 12.5, 1e-12);
  assert.strictEqual(I.headingFrom([{ e: 0, n: 0 }, { e: 0.1, n: 0.1 }]), null);
  near(I.headingFrom([{ e: 0, n: 0 }, { e: 1, n: 0 }]), Math.PI / 2, 1e-12);
});

test('export Flow 360 : 42 colonnes, Pcode en Description, Global / Local, antenne, dates, base, système', () => {
  const F = require(path.join(www, 'flow360.js')), Ntrip = require(path.join(www, 'ntrip.js'));
  assert.strictEqual(F.COLUMNS.length, 42);
  assert.strictEqual(F.COLUMNS[0], 'Name'); assert.strictEqual(F.COLUMNS[41], 'Author');
  // Base (station) reconstituée depuis l'ECEF des corrections.
  const bx = Ntrip.geoToEcef(46.95, -71.25, 80.0);
  const g = F.ecefToGeo(bx.x, bx.y, bx.z);
  assert.ok(Math.abs(g.lat - 46.95) < 1e-9 && Math.abs(g.lon + 71.25) < 1e-9 && Math.abs(g.h - 80) < 1e-4);
  const p = { leve: '261015SIMRC163', nom: '628810001', code: '296 1.1', type: 'mesure', est: 199628.352, nord: 5200289.558, alt: 200.581,
    lat: 46.9471234567, lon: -71.2612345678, hEll: 172.412, sigmaH: 0.0141, sigmaV: 0.02, n: 25, quality: 4,
    pole: 1.8, apc: 0.145, start: '2026-10-15T18:20:49.600Z', end: '2026-10-15T18:20:54.600Z', baseKm: 12.3456,
    corrSrc: 'NTRIP qcvrsrtcm32', systeme: 'EPSG:2949', systemeAlti: 'EPSG:10588 (HT2_2010v70)', recepteur: 'Emlid Reach RX', baseEcef: bx };
  const csv = F.toCsv([p, { nom: 'C1', code: '299 PCT', type: 'calcule', est: 1, nord: 2, alt: 3, systeme: 'EPSG:2949', systemeAlti: 'EPSG:10588 (HT2_2010v70)' }],
    { offMin: -300, author: 'René Langevin', convert: Proj.convert });
  const lines = csv.trim().split('\r\n'), col = (l, c) => l.split(',')[F.COLUMNS.indexOf(c)];
  assert.strictEqual(lines.length, 3);
  lines.forEach(l => assert.strictEqual(l.split(',').length, 42));
  const r = lines[1];
  assert.strictEqual(col(r, 'Code'), ''); assert.strictEqual(col(r, 'Description'), '296 1.1');
  assert.strictEqual(col(r, 'Origin'), 'Global'); assert.strictEqual(col(r, 'Antenna height'), '1.945');
  assert.strictEqual(col(r, 'Antenna height units'), 'm'); assert.strictEqual(col(r, 'Solution status'), 'FIX');
  assert.strictEqual(col(r, 'Averaging start'), '2026-10-15 13:20:49.6 UTC-05:00');
  assert.strictEqual(col(r, 'Baseline'), '12345.600'); assert.strictEqual(col(r, 'Mount point'), 'qcvrsrtcm32');
  assert.strictEqual(col(r, 'CS name'), 'NAD83(CSRS) / MTM zone 7 + CGVD28 height');
  assert.strictEqual(col(r, 'Lateral RMS'), '0.014'); assert.strictEqual(col(r, 'Samples'), '25');
  assert.strictEqual(col(r, 'Base latitude'), '46.950000000');
  const be = Proj.convert(46.95, -71.25, 80, { hz: '2949', vt: '10588-2010' });
  assert.strictEqual(col(r, 'Base easting'), be.e.toFixed(3));
  const c = lines[2];
  assert.strictEqual(col(c, 'Origin'), 'Local'); assert.strictEqual(col(c, 'Antenna height'), ''); assert.strictEqual(col(c, 'Solution status'), '');
  assert.strictEqual(col(c, 'Author'), 'René Langevin');
  // Anciens points sans code de qualité : statut tiré du libellé.
  assert.strictEqual(F.solution({ qualityLabel: 'RTK flottant (hors critères)' }), 'FLOAT');
  assert.strictEqual(F.flowDate('2026-07-01T12:00:00.000Z', -240), '2026-07-01 08:00:00.0 UTC-04:00');
});

test('reference.json : contrats et affectations (Administration), contrats actifs d’un arpenteur à une date', () => {
  const kept = Codes.loadReference({ version: '2026-12-02', arpenteurs: [{ ss: 63, nom: 'Arpenteur 63' }],
    contrats: [{ numero: 'AN-26-005', nom: 'PONT', statut: 'actif' }, { numero: 'MA-26-461', nom: 'REM', secteur: 'R461' }, { numero: 'AN-26-999', nom: 'Fermé', statut: 'fermé' }],
    affectations: [
      { contrat: 'AN-26-005', ss: '63', debut: '2026-11-01', fin: null },
      { contrat: 'MA-26-461', ss: 63, debut: '2026-11-20', fin: '2026-11-30' },     // rotation 1
      { contrat: 'MA-26-461', ss: 63, debut: '2026-12-10', fin: '2026-12-20' },     // rotation 2 (fly-in / fly-out)
      { contrat: 'AN-26-999', ss: '63', debut: '2026-01-01' },
      { contrat: 'AN-26-005', ss: '12', debut: '2026-11-01' },
      { contrat: 'X', ss: '63' } ] });                                                // sans date : ignorée
  Codes.applyReference(kept);
  assert.strictEqual(kept.affectations.length, 5);
  assert.strictEqual(Codes.contratsDe('63', '2026-11-25').map(c => c.numero + ':' + c.secteur).join(' '), 'AN-26-005:A005 MA-26-461:R461');
  assert.strictEqual(Codes.contratsDe('63', '2026-12-05').map(c => c.numero).join(' '), 'AN-26-005');   // entre deux rotations
  assert.strictEqual(Codes.contratsDe('63', '2026-12-15').map(c => c.numero).join(' '), 'AN-26-005 MA-26-461');
  assert.strictEqual(Codes.contratsDe('12', '2026-10-01').length, 0);
  Codes.applyReference(null);
  assert.strictEqual(Codes.hasAffectations(), false);
});

test('contrat en mode WBS : seuls les secteurs déclarés (préfixe + secteur du client = 4 car.), avec le WBS du client', () => {
  Codes.applyReference(Codes.loadReference({ arpenteurs: [{ ss: 63, nom: 'A' }],
    contrats: [{ numero: 'MA-26-461', nom: 'NOUVLR - REM', mode_secteur: 'wbs', secteurs: [{ code: 'rdsj', wbs: 'DSJ', description: 'Deux-Montagnes SJ' }, { code: 'RSIM', wbs: 'SIM' }, { code: 'TROPLONG' }] },
      { numero: 'AN-26-005', nom: 'PONT', secteurs: ['CANP'] }],
    affectations: [{ contrat: 'MA-26-461', ss: '63', debut: '2026-12-01' }, { contrat: 'AN-26-005', ss: '63', debut: '2026-12-01' }] }));
  const [an, ma] = Codes.contratsDe('63', '2026-12-03');
  assert.strictEqual(ma.secteurs.map(x => x.code + ':' + x.wbs).join(' '), 'RDSJ:DSJ RSIM:SIM');            // pas de M461 en mode WBS
  assert.strictEqual(an.secteurs.map(x => x.code).join(' '), 'A005 CANP');                                  // mode contrat : défaut + déclarés
  assert.strictEqual(Codes.validateLeve(Codes.leveName({ date: new Date(2026, 3, 30), sect: 'RDSJ', type: '5', nat: 'TOP', ss: '63' })).parts.sect, 'RDSJ');
  Codes.applyReference(null);
});

test('nomenclature du client (REM) : nom des opérations, équivalent NDA pour l’archivage et les plages de numéros', () => {
  const rem = JSON.parse(require('fs').readFileSync(path.join(__dirname, 'exemple_nomenclature_client.json'), 'utf8'));
  Codes.applyReference(Codes.loadReference({ arpenteurs: [{ ss: 63, nom: 'A' }],
    contrats: [{ numero: 'MA-26-999', nom: 'CLIENT FICTIF', nomenclature: rem }],
    affectations: [{ contrat: 'MA-26-999', ss: '63', debut: '2026-01-01' }] }));
  const c = Codes.contratsDe('63', '2026-12-03')[0];
  const nom = Codes.clientName(c.nomenclature, { date: new Date(2026, 3, 30), antenne: 'D', secteur: 'SJ', type: '5', nature: 'RC1', ss: '63' });
  assert.strictEqual(nom, '260430DSJ5RC163');                                // nom du client : 15 car., inchangé
  const v = Codes.validateLeve(nom, '63');
  assert.ok(v.ok, v.errors.join());
  assert.strictEqual(v.client.ndaNom, '260430RDSJ2INF63');                   // archivage : R + DSJ, 5 → 2, RC1 → INF
  assert.strictEqual(v.parts.type, '2');                                     // plages de numéros : implantation
  assert.deepStrictEqual(Codes.pointRange(v.parts.type), { min: 800, max: 999 });
  assert.ok(!Codes.validateLeve('260430DZZ5RC163').ok);                       // secteur inconnu de l'antenne
  assert.ok(!Codes.validateLeve('260430DSJ4RC163').ok);                       // type 4 non offert
  assert.ok(Codes.validateLeve('260430RDSJ2INF63').ok);                       // le nom NDA reste valide
  Codes.applyReference(null);
  assert.strictEqual(Codes.clientLeve('260430DSJ5RC163'), null);
});

test('créer un travail : nom composé par les listes (client REM et NDA), codes d’arpenteurs actifs', () => {
  const rem = JSON.parse(require('fs').readFileSync(path.join(__dirname, 'exemple_nomenclature_client.json'), 'utf8'));
  Codes.applyReference(Codes.loadReference({ arpenteurs: [{ ss: 63, nom: 'B' }, { ss: 7, nom: 'A' }, { ss: 12, nom: 'C', actif: false }],
    nat: [{ code: 'INF', description: 'Infrastructure' }],
    contrats: [{ numero: 'MA-26-999', nom: 'CLIENT FICTIF', nomenclature: rem }, { numero: 'AN-26-005', nom: 'PONT' }],
    affectations: [{ contrat: 'MA-26-999', ss: '63', debut: '2026-01-01' }, { contrat: 'AN-26-005', ss: '63', debut: '2026-01-01' }] }));
  assert.strictEqual(Codes.arpenteursActifs().map(a => a.ss).join(' '), '07 63');            // inactifs exclus, triés
  const [an, cl] = Codes.contratsDe('63', '2026-12-03');
  const d = new Date(2026, 11, 3);
  const r = Codes.nomTravail(cl, { date: d, ss: '63', antenne: 'D', secteur: 'SJ', type: '1', nature: 'RC1' });
  assert.strictEqual(r.nom, '261203DSJ1RC163');                                             // exemple de la fiche
  assert.strictEqual(r.nda, '261203RDSJ1INF63');
  assert.strictEqual(r.nda, Codes.clientLeve(r.nom).ndaNom);                                 // même conversion qu'à la validation
  assert.deepStrictEqual(Codes.nomTravail(cl, { date: d, ss: '63', antenne: 'D' }).manque, ['secteur', 'type', 'nature']);
  assert.deepStrictEqual(Codes.nomTravail(cl, { date: d, ss: '', antenne: 'D', secteur: 'SJ', type: '1', nature: 'RC1' }).manque, ['code d\u2019arpenteur']);
  const n = Codes.nomTravail(an, { date: d, ss: '63', sect: an.secteurs[0].code, type: '1', nat: 'INF' });
  assert.strictEqual(n.nom, '261203A0051INF63');
  assert.strictEqual(n.nda, '');
  assert.ok(Codes.validateLeve(n.nom, '63').ok);
  assert.deepStrictEqual(Codes.nomTravail(an, { date: d, ss: '63', sect: 'SSIM', type: '1', nat: '' }).manque, ['nature']);
  assert.strictEqual(Codes.isoDay(d), '2026-12-03');
  Codes.applyReference(null);
});

test('calibration de site : modèle Flow (plan + plan incliné), inverse exacte, calcul par paires', () => {
  const Calib = require(path.join(www, 'calib.js'));
  // Paramètres fictifs (aucune donnée de chantier dans le dépôt).
  const flow = Calib.fromFlow({ dE: 0.05, dN: -0.12, oE: 300000, oN: 5040000, rotSec: 12.5, s: 1.0000123, dz: 0.031, pEppm: -10, pNppm: 20, zoE: 300010, zoN: 5040020 });
  const g = { e: 300250.123, n: 5039800.456, z: 45.678 };
  const c = Calib.apply(flow, g.e, g.n, g.z), i = Calib.inverse(flow, c.e, c.n, c.z);
  assert.ok(Math.abs(i.e - g.e) < 1e-7 && Math.abs(i.n - g.n) < 1e-7 && Math.abs(i.z - g.z) < 1e-9);      // aller-retour exact
  const t = 12.5 * Math.PI / 180 / 3600, x = g.e - 300000, y = g.n - 5040000;
  assert.ok(Math.abs(c.e - (300000.05 + 1.0000123 * (Math.cos(t) * x - Math.sin(t) * y))) < 1e-7);
  assert.ok(Math.abs(c.z - (g.z + 0.031 - 10e-6 * (g.e - 300010) + 20e-6 * (g.n - 5040020))) < 1e-9);
  // Paires générées par cette calibration : le calcul la retrouve (mêmes coordonnées partout).
  const pairs = [[0, 0], [400, 50], [-300, 350], [120, -420], [-250, -200]].map(([de, dn], k) => {
    const gg = { e: 300100 + de, n: 5040100 + dn, z: 40 + k }, kk = Calib.apply(flow, gg.e, gg.n, gg.z);
    return { nom: 'P' + k, grille: gg, connu: { e: kk.e, n: kk.n, z: kk.z } };
  });
  const sol = Calib.solve(pairs);
  assert.ok(sol.stats.rmsH < 1e-6 && sol.stats.rmsV < 1e-6);
  assert.ok(Math.abs(sol.h.rotSec - 12.5) < 1e-4 && Math.abs(sol.h.s - 1.0000123) < 1e-9);
  assert.ok(Math.abs(sol.z.pE + 10e-6) < 1e-9 && Math.abs(sol.z.pN - 20e-6) < 1e-9);
  const far = { e: 302000, n: 5038000, z: 10 }, a = Calib.apply(flow, far.e, far.n, far.z), b = Calib.apply(sol, far.e, far.n, far.z);
  assert.ok(Math.abs(a.e - b.e) < 1e-5 && Math.abs(a.n - b.n) < 1e-5 && Math.abs(a.z - b.z) < 1e-6);
  // Une paire : translation seule ; deux paires en altitude : décalage seul ; paire exclue : résidu affiché, hors calcul.
  const one = Calib.solve([pairs[0]]);
  assert.strictEqual(one.h.s, 1); assert.strictEqual(one.h.rotSec, 0); assert.strictEqual(one.z.pE, 0);
  const two = Calib.solve(pairs.slice(0, 2).map(p => Object.assign({}, p, { plan: false })));
  assert.strictEqual(two.h, null); assert.strictEqual(two.z.pN, 0);
  const bad = pairs.map(p => ({ ...p, connu: { ...p.connu } })); bad[4].connu.e += 0.05; bad[4].plan = false;
  const ex = Calib.solve(bad);
  assert.ok(ex.stats.rmsH < 1e-6 && Math.abs(ex.residus[4].dE - 0.05) < 1e-6);
  assert.ok(Calib.solve(pairs, { planIncline: false }).z.pE === 0);
});

test('E.1 : code tapé appliqué seulement sans ambiguïté (numéro exact, abréviation exacte, résultat unique)', () => {
  assert.strictEqual(Codes.resolveTyped('211'), '211');            // numéro exact, même si 2110… existaient
  assert.strictEqual(Codes.resolveTyped('poe'), '211');            // abréviation exacte
  assert.strictEqual(Codes.resolveTyped(' 430 '), '430');
  assert.strictEqual(Codes.resolveTyped('garde'), null);           // plusieurs résultats : choisir dans la liste
  assert.strictEqual(Codes.resolveTyped(''), null);
  assert.strictEqual(Codes.resolveTyped('zzzz'), null);
});

console.log(`\n${passed} tests réussis`);
