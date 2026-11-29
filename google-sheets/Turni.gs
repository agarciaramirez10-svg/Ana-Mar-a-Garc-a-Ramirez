/**
 * ORARIO CREW – generatore automatico dei turni per Google Sheets.
 *
 * Installazione (una volta sola):
 *   Estensioni → Apps Script → cancella tutto → incolla questo file → Salva → ricarica il foglio.
 *   Al primo uso Google chiede l'autorizzazione: Continua → scegli l'account → Avanzate → Vai a … → Consenti.
 *
 * Menu «Turni»:
 *   Genera orario ............ riempie la settimana seguendo lo Schema turni
 *   Aggiorna lineare ......... ridisegna la scheda Lineare (dopo modifiche a mano)
 *   Nuova settimana .......... archivia la settimana attuale e prepara la successiva
 *   Ricava schema ............ ricostruisce lo Schema turni dalla settimana visualizzata
 */

var DAYS = ["Lunedì", "Martedì", "Mercoledì", "Giovedì", "Venerdì", "Sabato", "Domenica"];
var DSH = ["Lun", "Mar", "Mer", "Gio", "Ven", "Sab", "Dom"];
var H0 = 6, NH = 24;
var ACCEPT = { Cucina: ["Cucina"], Front: ["Front", "Drive", "Sala"], Drive: ["Drive", "Front"], Sala: ["Sala", "Front"] };
var POSORD = { Cucina: 0, Front: 1, Drive: 2, Sala: 3 };

var SH_PERS = "Personale", SH_SCHEMA = "Schema turni", SH_MGR = "Manager", SH_WEEK = "Settimana", SH_LIN = "Lineare", SH_DATI = "_dati";
var WEEK_FIRST = 5; // prima riga dei dipendenti nella scheda Settimana

/* ======================= MENU ======================= */
function onOpen() {
  SpreadsheetApp.getUi().createMenu("Turni")
    .addItem("Genera orario", "menuGenera")
    .addItem("Aggiorna lineare", "menuLineare")
    .addSeparator()
    .addItem("Nuova settimana (archivia e svuota)", "menuNuovaSettimana")
    .addItem("Ricava schema da questa settimana", "menuRicavaSchema")
    .addToUi();
}
function menuGenera() { run(generaOrario); }
function menuLineare() { run(function () { aggiornaLineare(); ss().toast("Lineare aggiornata.", "Turni", 5); }); }
function menuNuovaSettimana() { run(nuovaSettimana); }
function menuRicavaSchema() { run(ricavaSchema); }
function run(fn) {
  try { fn(); }
  catch (err) { SpreadsheetApp.getUi().alert("Errore", "Qualcosa non va: " + (err && err.message ? err.message : err) + "\n\nControlla le schede Personale e Schema turni, poi riprova.", SpreadsheetApp.getUi().ButtonSet.OK); }
}

/* ======================= ORARI ======================= */
function pT(s) {
  s = String(s).trim().replace(":", ".");
  var m = s.match(/^(\d{1,2})(?:\.(\d{1,2}))?$/);
  if (!m) return null;
  return +m[1] + (m[2] ? (+m[2]) / 60 : 0);
}
function fH(h) {
  var hh = Math.floor(h + 1e-9), mm = Math.round((h - hh) * 60), lab;
  if (hh === 24 && mm === 0) lab = "24";
  else if (hh >= 24) lab = ("0" + (hh - 24)).slice(-2);
  else lab = String(hh);
  return mm ? lab + "." + ("0" + mm).slice(-2) : lab;
}
function parseCell(t) {
  var out = [];
  if (t === null || t === undefined || t === "" || t instanceof Date) return out;
  var txt = String(t).replace(/\(.*?\)/g, " ");
  var re = /(\d{1,2}(?:[.:]\d{1,2})?)\s*\/\s*(\d{1,2}(?:[.:]\d{1,2})?)/g, m;
  while ((m = re.exec(txt))) {
    var a = pT(m[1]), b = pT(m[2]);
    if (a === null || b === null) continue;
    if (a < H0) a += 24;
    if (b <= a) b += 24;
    if (b - a > 16) continue;
    out.push([a, b]);
  }
  return out;
}
function hoursOf(iv) { var s = 0; iv.forEach(function (x) { s += x[1] - x[0]; }); return s; }
function norm(iv) { return iv.map(function (x) { return fH(x[0]) + "/" + fH(x[1]); }).join(" "); }
function startOf(iv) { return Math.min.apply(null, iv.map(function (x) { return x[0]; })); }
function endOf(iv) { return Math.max.apply(null, iv.map(function (x) { return x[1]; })); }
function parseAvail(t) {
  t = String(t || "").trim().toUpperCase();
  if (!t) return [0, 48];
  if (/^(NO|R|OFF|X|-|\*+)$/.test(t)) return null;
  var m = t.match(/^(\d{1,2}(?:[.:]\d{1,2})?)?\s*-\s*(\d{1,2}(?:[.:]\d{1,2})?)?$/);
  if (!m) return [0, 48];
  var a = m[1] ? pT(m[1]) : 0, b = m[2] ? pT(m[2]) : 48;
  if (m[1] && a < H0) a += 24;
  if (m[2] && b <= a) b += 24;
  return [a, b];
}
function canDo(e, r) { return !r || !e.reparto || e.reparto === "Polivalente" || (ACCEPT[r] || [r]).indexOf(e.reparto) >= 0; }
function dayIndex(v) {
  var s = String(v || "").trim().toLowerCase().slice(0, 3);
  for (var i = 0; i < 7; i++) if (DSH[i].toLowerCase() === s) return i;
  return -1;
}

/* Formula del foglio (non usa funzioni dello script) che somma le ore dei turni scritti in F:L della riga. */
var ORE_FORMULA = "=SUM(MAP(F#:L#,LAMBDA(cel,LET(txt,REGEXREPLACE(cel&\"\",\"\\(.*?\\)\",\" \"),pat,\"(\\d{1,2})(?:[.:](\\d{2}))?\\s*/\\s*(\\d{1,2})(?:[.:](\\d{2}))?\",fh,LAMBDA(ga,gb,gc,gd,LET(ini,VALUE(ga)+IFERROR(VALUE(gb)/60,0),fin,VALUE(gc)+IFERROR(VALUE(gd)/60,0),inix,IF(ini<6,ini+24,ini),finx,IF(fin<=inix,fin+24,fin),IF(finx-inix>16,0,finx-inix))),ma,IFERROR(REGEXEXTRACT(txt,pat),\"\"),xa,IFERROR(fh(INDEX(ma,1,1),INDEX(ma,1,2),INDEX(ma,1,3),INDEX(ma,1,4)),0),mb,IFERROR(REGEXEXTRACT(txt,pat&\".*?\"&pat),\"\"),xb,IFERROR(fh(INDEX(mb,1,5),INDEX(mb,1,6),INDEX(mb,1,7),INDEX(mb,1,8)),0),xa+xb))))";
function oreFormula(r) { return ORE_FORMULA.split("#").join(String(r)); }

/* ======================= LETTURA ======================= */
function ss() { return SpreadsheetApp.getActive(); }
function sheet(name) {
  var sh = ss().getSheetByName(name);
  if (!sh) throw new Error("Manca la scheda «" + name + "».");
  return sh;
}
function keyOf(c, n) { return String(c).trim().toLowerCase() + "|" + String(n).trim().toLowerCase(); }

function readPersonale() {
  var sh = sheet(SH_PERS), last = sh.getLastRow();
  if (last < 2) return [];
  var v = sh.getRange(2, 1, last - 1, 23).getValues();
  var d = sh.getRange(2, 1, last - 1, 23).getDisplayValues();
  var out = [];
  for (var i = 0; i < v.length; i++) {
    if (!String(v[i][0]).trim()) continue;
    out.push({
      cognome: String(v[i][0]).trim(), nome: String(v[i][1]).trim(), reparto: String(v[i][2]).trim(),
      ore: +v[i][3] || 0, min: +v[i][4] || 3, max: +v[i][5] || 5, giorni: +v[i][6] || 0,
      notte: v[i][7] !== false, attivo: v[i][8] !== false,
      disp: d[i].slice(9, 16), fissi: d[i].slice(16, 23),
      key: keyOf(v[i][0], v[i][1])
    });
  }
  return out;
}
function readSchema() {
  var sch = [];
  for (var d = 0; d < 7; d++) sch.push({ mgr: [], crew: [] });
  var sh = sheet(SH_SCHEMA), last = sh.getLastRow();
  if (last >= 2) sh.getRange(2, 1, last - 1, 4).getDisplayValues().forEach(function (r) {
    var d = dayIndex(r[0]); if (d < 0 || !parseCell(r[1]).length) return;
    sch[d].crew.push({ t: norm(parseCell(r[1])), r: String(r[2]).trim(), n: +r[3] || 0 });
  });
  var sm = ss().getSheetByName(SH_MGR);
  if (sm && sm.getLastRow() >= 2) sm.getRange(2, 1, sm.getLastRow() - 1, 3).getDisplayValues().forEach(function (r) {
    var d = dayIndex(r[0]); if (d < 0) return;
    sch[d].mgr.push({ r: r[1], t: r[2] });
  });
  return sch;
}
function readRules() {
  var sh = sheet(SH_WEEK);
  var rest = +sh.getRange("Q2").getValue(); var days = +sh.getRange("Q3").getValue();
  return { minRest: rest > 0 ? rest : 11, maxDays: days > 0 ? days : 6 };
}
function weekRows() {
  var sh = sheet(SH_WEEK), last = sh.getLastRow(), out = [];
  if (last < WEEK_FIRST) return out;
  var v = sh.getRange(WEEK_FIRST, 1, last - WEEK_FIRST + 1, 12).getDisplayValues();
  for (var i = 0; i < v.length; i++) {
    if (!String(v[i][3]).trim() || /^CONTR/i.test(v[i][0]) || /^Turni/i.test(v[i][0])) break;
    out.push({ row: WEEK_FIRST + i, disp: v[i][2], key: keyOf(v[i][3], v[i][4]), t: v[i].slice(5, 12) });
  }
  return out;
}
function readDati() {
  var sh = ss().getSheetByName(SH_DATI), m = {};
  if (!sh || sh.getLastRow() < 2) return m;
  sh.getRange(2, 1, sh.getLastRow() - 1, 16).getDisplayValues().forEach(function (r) {
    m[r[0]] = { gen: r.slice(1, 8), pos: r.slice(8, 15), prevSun: r[15] };
  });
  return m;
}
function writeDati(m) {
  var sh = ss().getSheetByName(SH_DATI) || ss().insertSheet(SH_DATI);
  sh.clear();
  ensureSize(sh, Object.keys(m).length + 2, 16);
  var rows = [["key", "gen1", "gen2", "gen3", "gen4", "gen5", "gen6", "gen7", "pos1", "pos2", "pos3", "pos4", "pos5", "pos6", "pos7", "domenica prec."]];
  Object.keys(m).forEach(function (k) {
    var x = m[k]; rows.push([k].concat(pad7(x.gen), pad7(x.pos), [x.prevSun || ""]));
  });
  sh.getRange(1, 1, rows.length, 16).setNumberFormat("@").setValues(rows);
  sh.hideSheet();
}
function ensureSize(sh, rows, cols) {
  if (sh.getMaxRows() < rows) sh.insertRowsAfter(sh.getMaxRows(), rows - sh.getMaxRows());
  if (sh.getMaxColumns() < cols) sh.insertColumnsAfter(sh.getMaxColumns(), cols - sh.getMaxColumns());
}
function pad7(a) { a = (a || []).slice(0, 7); while (a.length < 7) a.push(""); return a; }

/* ======================= GENERATORE ======================= */
function generaOrario() {
  var lock = LockService.getDocumentLock(); lock.waitLock(20000);
  try {
    var people = readPersonale(), schema = readSchema(), R = readRules(), dati = readDati();
    if (!people.length) throw new Error("La scheda Personale è vuota.");
    var old = {}; weekRows().forEach(function (w) { old[w.key] = w; });

    // celle bloccate = richieste scritte a mano (tutto ciò che non ha scritto il programma) + turni fissi
    var cells = {}, locked = {}, target = {};
    people.forEach(function (e) {
      var w = old[e.key], g = dati[e.key] ? dati[e.key].gen : null;
      cells[e.key] = []; locked[e.key] = [];
      for (var d = 0; d < 7; d++) {
        var v = w ? String(w.t[d] || "").trim() : "";
        var isGen = g && v !== "" && v === String(g[d] || "").trim();
        var lk = v !== "" && !isGen;
        if (!lk && e.attivo === false) { v = "***"; lk = true; }
        if (!lk && String(e.fissi[d] || "").trim()) { v = String(e.fissi[d]).trim(); lk = true; }
        cells[e.key].push(lk ? v : ""); locked[e.key].push(lk);
      }
      var dv = w ? parseFloat(String(w.disp).replace(",", ".")) : NaN;
      target[e.key] = isNaN(dv) ? e.ore : dv;
    });

    var res = solve(people, schema, R, cells, locked, target, dati);

    // scrittura
    var newDati = {};
    people.forEach(function (e) {
      var pos = [];
      for (var d = 0; d < 7; d++) pos.push(res.pos[e.key][d] || "");
      newDati[e.key] = { gen: res.cells[e.key].map(function (v, d) { return locked[e.key][d] ? "" : v; }), pos: pos, prevSun: dati[e.key] ? dati[e.key].prevSun : "" };
    });
    writeWeek(people, res.cells, target, res.miss);
    writeDati(newDati);
    aggiornaLineare();
    ss().toast(res.miss.length ? res.miss.length + " turni senza persona: vedi la riga in fondo alla Settimana." : "Tutti i turni dello schema sono coperti.", "Orario generato", 8);
  } finally { lock.releaseLock(); }
}

function solve(people, schema, R, cells, locked, target, dati) {
  var act = people.filter(function (e) { return e.attivo !== false; });
  var all = [];
  schema.forEach(function (day, d) {
    day.crew.forEach(function (s) {
      var iv = parseCell(s.t); if (!iv.length) return;
      for (var i = 0; i < s.n; i++) all.push({ d: d, iv: iv, t: norm(iv), r: s.r || "", L: hoursOf(iv), st: startOf(iv), en: endOf(iv) });
    });
  });
  var open = all.slice();
  people.forEach(function (e) {
    for (var d = 0; d < 7; d++) {
      if (!locked[e.key][d]) continue;
      var iv = parseCell(cells[e.key][d]); if (!iv.length) continue;
      var t = norm(iv), i = -1;
      for (var k = 0; k < open.length && i < 0; k++) if (open[k].d === d && open[k].t === t && open[k].r && open[k].r === e.reparto) i = k;
      for (k = 0; k < open.length && i < 0; k++) if (open[k].d === d && open[k].t === t && canDo(e, open[k].r)) i = k;
      for (k = 0; k < open.length && i < 0; k++) if (open[k].d === d && open[k].t === t) i = k;
      for (k = 0; k < open.length && i < 0; k++) if (open[k].d === d && Math.abs(open[k].st - startOf(iv)) < 0.01) i = k;
      if (i >= 0) open.splice(i, 1);
    }
  });

  var best = null;
  for (var run = 0; run < 300; run++) {
    var st = act.map(function (e) {
      var day = [], used = 0, lh = 0, clo = 0;
      for (var d = 0; d < 7; d++) {
        if (locked[e.key][d]) {
          var iv = parseCell(cells[e.key][d]);
          day.push({ iv: iv, lock: true }); lh += hoursOf(iv);
          if (iv.length) { used++; if (endOf(iv) >= 24) clo++; }
        } else day.push(null);
      }
      var pe = null, ps = dati[e.key] && dati[e.key].prevSun ? parseCell(dati[e.key].prevSun) : [];
      if (ps.length) pe = endOf(ps) - 24;
      return { e: e, day: day, rem: target[e.key] - lh, tg: target[e.key], used: used, clo: clo, pe: pe };
    });
    var order = open.map(function (s) { return { s: s, k: (s.L >= 7 ? 0 : 1) * 1000 + (s.en >= 26 ? 0 : s.en >= 24 ? 1 : 2) * 100 + Math.random() * 100 }; })
      .sort(function (a, b) { return a.k - b.k; }).map(function (o) { return o.s; });

    var elig = function (x, s) {
      var e = x.e;
      if (x.day[s.d]) return false;
      if (!canDo(e, s.r)) return false;
      if (x.used >= (e.giorni || R.maxDays)) return false;
      if (x.rem < s.L - 1 + 1e-9) return false;
      if (s.L > e.max + 1e-9 || s.L < e.min - 1e-9) return false;
      var av = parseAvail(e.disp[s.d]); if (!av || s.st < av[0] - 1e-9 || s.en > av[1] + 1e-9) return false;
      if (e.notte === false && s.en > 24) return false;
      var pv = s.d > 0 ? (x.day[s.d - 1] && x.day[s.d - 1].iv.length ? endOf(x.day[s.d - 1].iv) - 24 : null) : x.pe;
      if (pv !== null && s.st - pv < R.minRest) return false;
      var nx = s.d < 6 && x.day[s.d + 1] && x.day[s.d + 1].iv.length ? startOf(x.day[s.d + 1].iv) + 24 : null;
      if (nx !== null && nx - s.en < R.minRest) return false;
      return true;
    };
    var put = function (x, s) { x.day[s.d] = { iv: s.iv, s: s }; x.rem -= s.L; x.used++; if (s.en >= 24) x.clo++; };
    var take = function (x, d) { var v = x.day[d]; x.day[d] = null; x.rem += v.s.L; x.used--; if (v.s.en >= 24) x.clo--; return v.s; };

    var miss = [];
    order.forEach(function (s) {
      var pick = null, pscore = -1e9;
      st.forEach(function (x) {
        if (!elig(x, s)) return;
        var e = x.e, sc = 4 * (x.rem / Math.max(1, x.tg)), after = x.rem - s.L;
        if (after < 0) sc -= 2.5 * (-after); else if (after > 0.01 && after < e.min - 0.01) sc -= 2;
        if (s.en >= 24) sc -= 1.3 * x.clo;
        if (s.r) { if (e.reparto === s.r) sc += 1.5; else if (!e.reparto || e.reparto === "Polivalente") sc -= 0.4; }
        sc += Math.random() * 1.1;
        if (sc > pscore) { pscore = sc; pick = x; }
      });
      if (pick) put(pick, s); else miss.push(s);
    });
    // riparazione: scambi per coprire i turni rimasti
    for (var pass = 0; pass < 4 && miss.length; pass++) {
      var still = [];
      miss.forEach(function (s) {
        var done = false;
        var xs = st.slice().sort(function (a, b) { return b.rem / Math.max(1, b.tg) - a.rem / Math.max(1, a.tg); });
        for (var i = 0; i < xs.length && !done; i++) if (elig(xs[i], s)) { put(xs[i], s); done = true; }
        for (i = 0; i < xs.length && !done; i++) {
          var x = xs[i];
          for (var d2 = 0; d2 < 7 && !done; d2++) {
            var v = x.day[d2]; if (!v || v.lock || !v.s) continue;
            var s2 = take(x, d2);
            if (elig(x, s)) {
              var y = null; for (var j = 0; j < xs.length; j++) if (xs[j] !== x && elig(xs[j], s2)) { y = xs[j]; break; }
              if (y) { put(x, s); put(y, s2); done = true; break; }
            }
            put(x, s2);
          }
        }
        if (!done) still.push(s);
      });
      miss = still;
    }
    var dev = 0; st.forEach(function (x) { dev += x.rem > 0 ? x.rem : -x.rem * 2; });
    var clo = st.map(function (x) { return x.clo; }), mean = clo.reduce(function (a, b) { return a + b; }, 0) / Math.max(1, clo.length);
    var cv = clo.reduce(function (a, b) { return a + (b - mean) * (b - mean); }, 0);
    var score = miss.reduce(function (a, s) { return a + 20 + s.L * 5; }, 0) + dev * 3 + cv * 0.4;
    if (!best || score < best.score) best = { score: score, st: st, miss: miss };
  }

  var outCells = {}, outPos = {};
  people.forEach(function (e) { outCells[e.key] = cells[e.key].slice(); outPos[e.key] = ["", "", "", "", "", "", ""]; });
  best.st.forEach(function (x) {
    var k = x.e.key;
    for (var d = 0; d < 7; d++) {
      if (locked[k][d]) { if (parseCell(outCells[k][d]).length) outPos[k][d] = x.e.reparto || ""; continue; }
      var v = x.day[d];
      if (v && v.iv.length) { outCells[k][d] = norm(v.iv); outPos[k][d] = (v.s && v.s.r) || x.e.reparto || ""; }
      else outCells[k][d] = parseAvail(x.e.disp[d]) ? "R" : "***";
    }
  });
  people.forEach(function (e) { if (e.attivo === false) for (var d = 0; d < 7; d++) if (!outCells[e.key][d]) outCells[e.key][d] = "***"; });
  best.miss.sort(function (a, b) { return a.d - b.d || a.st - b.st; });
  return { cells: outCells, pos: outPos, miss: best.miss };
}

/* ======================= SCRITTURA SETTIMANA ======================= */
function writeWeek(people, cells, target, miss) {
  var sh = sheet(SH_WEEK);
  ensureSize(sh, WEEK_FIRST + people.length + 3, 17);
  var last = Math.max(sh.getLastRow(), WEEK_FIRST);
  sh.getRange(WEEK_FIRST, 1, last - WEEK_FIRST + 1, 14).clearContent();
  var rows = [], formulas = [];
  people.forEach(function (e, i) {
    var r = WEEK_FIRST + i;
    rows.push([i + 1, e.ore, target[e.key], e.cognome, e.nome].concat(cells[e.key]));
    formulas.push([oreFormula(r), "=MAX(0,M" + r + "-C" + r + ")"]);
  });
  var n = people.length;
  sh.getRange(WEEK_FIRST, 6, n, 7).setNumberFormat("@");
  sh.getRange(WEEK_FIRST, 1, n, 12).setValues(rows);
  sh.getRange(WEEK_FIRST, 13, n, 2).setFormulas(formulas);
  var tr = WEEK_FIRST + n, lr = tr - 1;
  sh.getRange(tr, 1, 1, 14).setValues([["CONTR. / DISP.", "", "", "", "", "", "", "", "", "", "", "", "", ""]]);
  sh.getRange(tr, 2).setFormula("=SUM(B" + WEEK_FIRST + ":B" + lr + ")");
  sh.getRange(tr, 3).setFormula("=SUM(C" + WEEK_FIRST + ":C" + lr + ")");
  sh.getRange(tr, 13).setFormula("=SUM(M" + WEEK_FIRST + ":M" + lr + ")");
  sh.getRange(tr, 14).setFormula("=SUM(N" + WEEK_FIRST + ":N" + lr + ")");
  sh.getRange(tr, 1, 1, 14).setFontWeight("bold");
  sh.getRange(tr + 1, 1, 1, 14).clearContent();
  sh.getRange(tr + 1, 1).setValue(miss.length
    ? "Turni senza persona: " + miss.map(function (s) { return DSH[s.d] + " " + s.t + (s.r ? " " + s.r : ""); }).join(" · ")
    : "Turni senza persona: nessuno").setFontColor(miss.length ? "#c93a2b" : "#2f8a55").setFontWeight("bold");
}

/* ======================= LINEARE ======================= */
function aggiornaLineare() {
  var sh = ss().getSheetByName(SH_LIN) || ss().insertSheet(SH_LIN);
  var people = readPersonale(), byKey = {}; people.forEach(function (e) { byKey[e.key] = e; });
  var schema = readSchema(), dati = readDati(), wk = weekRows();
  var mon = sheet(SH_WEEK).getRange("C2").getValue();
  var W = 4 + NH, grid = [], bg = [], bold = [], titles = [];
  var BLUE = "#c9daf8", GREEN = "#d9ead3", HEAD = "#4a6572", GREY = "#d9d9d9", WHITE = "#ffffff";
  var blank = function () { var a = []; for (var i = 0; i < W; i++) a.push(""); return a; };
  var fill = function (c) { var a = []; for (var i = 0; i < W; i++) a.push(c); return a; };
  var hourHead = []; for (var h = 0; h < NH; h++) hourHead.push(fH(H0 + h));
  var marks = function (iv) {
    var m = [], any = [];
    for (var h = 0; h < NH; h++) {
      var a = H0 + h, full = false, part = false;
      iv.forEach(function (x) { if (x[0] <= a && x[1] >= a + 1) full = true; else if (x[0] < a + 1 && x[1] > a) part = true; });
      m.push(full ? "—" : part ? "-" : ""); any.push(full || part);
    }
    return { m: m, any: any };
  };
  for (var d = 0; d < 7; d++) {
    var date = mon instanceof Date ? new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + d) : null;
    var lab = "GIORNO: " + DAYS[d].toUpperCase() + (date ? " - " + ("0" + date.getDate()).slice(-2) + "/" + ("0" + (date.getMonth() + 1)).slice(-2) : "");
    titles.push(grid.length + 1);
    var t = blank(); t[0] = lab; grid.push(t); bg.push(fill(HEAD)); bold.push(fill("bold"));
    grid.push(["", "MANAGER", "", ""].concat(hourHead)); bg.push(fill(GREY)); bold.push(fill("bold"));
    schema[d].mgr.forEach(function (m, i) {
      var k = marks(parseCell(m.t));
      grid.push([i + 1, m.r, "", m.t].concat(k.m));
      bg.push(["", "", "", ""].map(function () { return WHITE; }).concat(k.any.map(function (a) { return a ? GREEN : WHITE; })));
      bold.push(fill("normal"));
    });
    grid.push(["", "CREW", "Posizione", "Turno"].concat(hourHead)); bg.push(fill(GREY)); bold.push(fill("bold"));
    var list = [];
    wk.forEach(function (w) {
      var iv = parseCell(w.t[d]); if (!iv.length) return;
      var e = byKey[w.key], dt = dati[w.key];
      var pos = (dt && dt.pos[d]) || (e ? e.reparto : "") || "";
      var nm = e ? e.cognome + " " + e.nome : w.key;
      list.push({ nm: nm, iv: iv, t: w.t[d], pos: pos });
    });
    list.sort(function (a, b) { return startOf(a.iv) - startOf(b.iv) || endOf(a.iv) - endOf(b.iv) || ((POSORD[a.pos] === undefined ? 9 : POSORD[a.pos]) - (POSORD[b.pos] === undefined ? 9 : POSORD[b.pos])); });
    list.forEach(function (it, i) {
      var k = marks(it.iv);
      grid.push([i + 1, it.nm, it.pos, it.t].concat(k.m));
      bg.push([WHITE, WHITE, WHITE, WHITE].concat(k.any.map(function (a) { return a ? BLUE : WHITE; })));
      bold.push(fill("normal"));
    });
    // conteggio persone per ora
    var cnt = ["", "Crew presenti", "", ""];
    for (var h2 = 0; h2 < NH; h2++) { var c = 0; list.forEach(function (it) { if (it.iv.some(function (x) { return x[0] < H0 + h2 + 1 && x[1] > H0 + h2; })) c++; }); cnt.push(c || ""); }
    grid.push(cnt); bg.push(fill(WHITE)); bold.push(fill("bold"));
    grid.push(blank()); bg.push(fill(WHITE)); bold.push(fill("normal"));
  }
  sh.clear();
  ensureSize(sh, grid.length + 2, W);
  sh.getRange(1, 1, grid.length, W).setNumberFormat("@").setValues(grid).setBackgrounds(bg).setFontWeights(bold)
    .setHorizontalAlignment("center").setVerticalAlignment("middle").setFontSize(9);
  sh.getRange(1, 2, grid.length, 1).setHorizontalAlignment("left");
  titles.forEach(function (r) { sh.getRange(r, 1, 1, W).setFontColor("#ffffff").setHorizontalAlignment("left"); });
  sh.getRange(1, 1, grid.length, W).setBorder(true, true, true, true, true, true, "#b7b7b7", SpreadsheetApp.BorderStyle.SOLID);
  sh.setColumnWidth(1, 28); sh.setColumnWidth(2, 190); sh.setColumnWidth(3, 70); sh.setColumnWidth(4, 110);
  sh.setColumnWidths(5, NH, 30);
}

/* ======================= NUOVA SETTIMANA ======================= */
function nuovaSettimana() {
  var ui = SpreadsheetApp.getUi();
  var ok = ui.alert("Nuova settimana", "Archivio la settimana attuale in una scheda a parte e preparo la settimana successiva vuota. Continuo?", ui.ButtonSet.OK_CANCEL);
  if (ok !== ui.Button.OK) return;
  var sh = sheet(SH_WEEK), mon = sh.getRange("C2").getValue();
  var name = "Sett. " + (mon instanceof Date ? Utilities.formatDate(mon, ss().getSpreadsheetTimeZone(), "dd-MM-yyyy") : "precedente");
  var old = ss().getSheetByName(name); if (old) ss().deleteSheet(old);
  var copy = sh.copyTo(ss()).setName(name);
  var lr = copy.getLastRow(); if (lr >= WEEK_FIRST) copy.getRange(WEEK_FIRST, 1, lr - WEEK_FIRST + 1, 14).copyTo(copy.getRange(WEEK_FIRST, 1), { contentsOnly: true });
  ss().setActiveSheet(sh);

  var dati = readDati(), people = readPersonale(), wk = weekRows(), nd = {};
  var byKey = {}; wk.forEach(function (w) { byKey[w.key] = w; });
  people.forEach(function (e) { var w = byKey[e.key]; nd[e.key] = { gen: [], pos: [], prevSun: w ? w.t[6] : "" }; });
  writeDati(nd);
  if (mon instanceof Date) sh.getRange("C2").setValue(new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + 7));
  var cells = {}, tg = {};
  people.forEach(function (e) { cells[e.key] = ["", "", "", "", "", "", ""]; tg[e.key] = e.ore; });
  writeWeek(people, cells, tg, []);
  sh.getRange(WEEK_FIRST + people.length + 1, 1).setValue("Scrivi le richieste (R, ***, CORSO…) e cambia DISPONIBILE se serve, poi Turni → Genera orario.").setFontColor("#5d6b64");
  aggiornaLineare();
  ss().toast("Settimana archiviata in «" + name + "». Inserisci le richieste e poi Genera orario.", "Nuova settimana", 8);
}

/* ======================= RICAVA SCHEMA ======================= */
function ricavaSchema() {
  var ui = SpreadsheetApp.getUi();
  if (ui.alert("Ricava schema", "Sostituisco lo Schema turni con i turni della settimana visualizzata. Continuo?", ui.ButtonSet.OK_CANCEL) !== ui.Button.OK) return;
  var people = readPersonale(), byKey = {}; people.forEach(function (e) { byKey[e.key] = e; });
  var dati = readDati(), rows = [];
  for (var d = 0; d < 7; d++) {
    var cnt = {};
    weekRows().forEach(function (w) {
      var iv = parseCell(w.t[d]); if (!iv.length) return;
      var e = byKey[w.key], pos = (dati[w.key] && dati[w.key].pos[d]) || (e ? e.reparto : "");
      if (pos === "Polivalente") pos = "";
      var k = norm(iv) + "|" + pos; cnt[k] = (cnt[k] || 0) + 1;
    });
    Object.keys(cnt).map(function (k) { var p = k.split("|"); return { t: p[0], r: p[1], n: cnt[k] }; })
      .sort(function (a, b) {
        var x = parseCell(a.t), y = parseCell(b.t);
        return startOf(x) - startOf(y) || endOf(x) - endOf(y) || ((POSORD[a.r] === undefined ? 9 : POSORD[a.r]) - (POSORD[b.r] === undefined ? 9 : POSORD[b.r]));
      })
      .forEach(function (s) { rows.push([DAYS[d], s.t, s.r, s.n]); });
  }
  var sh = sheet(SH_SCHEMA), last = sh.getLastRow();
  if (last >= 2) sh.getRange(2, 1, last - 1, 4).clearContent();
  sh.getRange(2, 2, rows.length, 1).setNumberFormat("@");
  sh.getRange(2, 1, rows.length, 4).setValues(rows);
  ss().toast(rows.length + " righe di schema ricavate dalla settimana.", "Schema turni", 6);
}
