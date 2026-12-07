/* ==========================================================================
 * Disciplina · app/logic.js
 * Capa de LÓGICA DE DOMINIO. Funciones puras: sin DOM, sin red, sin `db`,
 * sin estado global mutable. Vanilla ES2017, script clásico.
 * Publica todo en window.AppLogic.
 * Zona horaria de referencia del usuario: America/Lima (UTC-05:00).
 * ========================================================================== */
(function () {
  "use strict";

  /* ---------------------------------------------------------------------
   * Constantes internas
   * ------------------------------------------------------------------- */

  var TZ = "America/Lima";

  // Letras de la semana empezando en LUNES (convención española: X = miércoles)
  var WEEK_LETTERS = ["L", "M", "X", "J", "V", "S", "D"];

  var MONTH_NAMES = [
    "ENERO", "FEBRERO", "MARZO", "ABRIL", "MAYO", "JUNIO",
    "JULIO", "AGOSTO", "SEPTIEMBRE", "OCTUBRE", "NOVIEMBRE", "DICIEMBRE"
  ];

  // 8 colores legibles sobre fondo casi negro y sobre fondo claro.
  // El verde va primero: es el color de "cumplido".
  var PALETTE = Object.freeze([
    "#22c55e", // verde (cumplido)
    "#f59e0b", // ámbar
    "#ef4444", // rojo
    "#3b82f6", // azul
    "#8b5cf6", // violeta
    "#ec4899", // rosa
    "#14b8a6", // turquesa
    "#94a3b8"  // gris azulado
  ]);

  var MONTH_KEY_RE = /^(\d{4})-(\d{2})$/;
  var ISO_DAY_RE = /^(\d{4})-(\d{2})-(\d{2})/;

  /* ---------------------------------------------------------------------
   * Utilidades internas (no públicas)
   * ------------------------------------------------------------------- */

  function isObject(v) {
    return v !== null && typeof v === "object";
  }

  // Convierte a entero o devuelve NaN (nunca lanza)
  function toInt(v) {
    if (typeof v === "number") {
      return isFinite(v) ? Math.trunc(v) : NaN;
    }
    if (typeof v === "string" && /^\s*-?\d+\s*$/.test(v)) {
      return parseInt(v, 10);
    }
    return NaN;
  }

  function pad2(n) {
    return (n < 10 ? "0" : "") + n;
  }

  function clamp(n, lo, hi) {
    if (n < lo) return lo;
    if (n > hi) return hi;
    return n;
  }

  // Porcentaje entero 0..100; división por cero -> 0 (nunca NaN)
  function percentOf(done, total) {
    if (!(total > 0)) return 0;
    var p = Math.round((done / total) * 100);
    if (!isFinite(p)) return 0;
    return clamp(p, 0, 100);
  }

  // Día local de Lima para un instante dado -> { year, month, day, iso }
  var limaFormatter = null;
  function limaParts(date) {
    var d = (date instanceof Date) ? date : new Date();
    if (isNaN(d.getTime())) d = new Date();
    try {
      if (!limaFormatter) {
        limaFormatter = new Intl.DateTimeFormat("en-CA", {
          timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit"
        });
      }
      var s = String(limaFormatter.format(d));
      var m = ISO_DAY_RE.exec(s);
      if (m) {
        return {
          year: parseInt(m[1], 10),
          month: parseInt(m[2], 10),
          day: parseInt(m[3], 10),
          iso: m[1] + "-" + m[2] + "-" + m[3]
        };
      }
      // Respaldo: reconstruir desde las partes
      var parts = limaFormatter.formatToParts(d);
      var acc = {};
      for (var i = 0; i < parts.length; i++) acc[parts[i].type] = parts[i].value;
      var y = parseInt(acc.year, 10), mo = parseInt(acc.month, 10), da = parseInt(acc.day, 10);
      if (isFinite(y) && isFinite(mo) && isFinite(da)) {
        return { year: y, month: mo, day: da, iso: y + "-" + pad2(mo) + "-" + pad2(da) };
      }
    } catch (e) { /* Intl no disponible: se cae al respaldo manual */ }

    // Último respaldo: desplazar 5 horas (offset fijo de Lima) y leer en UTC
    var shifted = new Date(d.getTime() - 5 * 3600 * 1000);
    return {
      year: shifted.getUTCFullYear(),
      month: shifted.getUTCMonth() + 1,
      day: shifted.getUTCDate(),
      iso: shifted.getUTCFullYear() + "-" + pad2(shifted.getUTCMonth() + 1) + "-" + pad2(shifted.getUTCDate())
    };
  }

  // Parseo interno de monthKey -> { year, month } o null
  function parseKey(monthKey) {
    if (typeof monthKey !== "string") return null;
    var m = MONTH_KEY_RE.exec(monthKey.trim());
    if (!m) return null;
    var year = parseInt(m[1], 10);
    var month = parseInt(m[2], 10);
    if (!isFinite(year) || !isFinite(month)) return null;
    if (month < 1 || month > 12) return null;
    return { year: year, month: month };
  }

  // Días del mes sin desfase: se construye en UTC y se leen componentes UTC
  function daysInMonthOf(year, month) {
    return new Date(Date.UTC(year, month, 0)).getUTCDate();
  }

  // weekday 0=lunes … 6=domingo para un día concreto (cálculo en UTC)
  function weekdayOf(year, month, day) {
    var d = new Date(Date.UTC(year, month - 1, day));
    return (d.getUTCDay() + 6) % 7;
  }

  // ¿El día `day` está marcado en un mapa { "1": true, ... }?
  function isMarked(dayMap, day) {
    if (!isObject(dayMap)) return false;
    var v = dayMap[String(day)];
    if (v === undefined) v = dayMap[day];
    return v === true || v === 1 || v === "true" || v === "1";
  }

  // Normaliza una lista de ids de hábito: solo strings no vacíos, sin duplicados
  function normalizeIds(habitIds) {
    var out = [];
    if (!Array.isArray(habitIds)) return out;
    var seen = Object.create(null);
    for (var i = 0; i < habitIds.length; i++) {
      var id = habitIds[i];
      if (typeof id !== "string") continue;
      if (id === "") continue;
      if (seen[id]) continue;
      seen[id] = true;
      out.push(id);
    }
    return out;
  }

  // Mapa de marcas de un hábito dentro de un objeto { habitId: { "1": true } }
  function marksFor(marks, habitId) {
    if (!isObject(marks)) return null;
    var row = marks[habitId];
    return isObject(row) ? row : null;
  }

  // Normaliza daysInMonth recibido como argumento (>= 0)
  function normDays(daysInMonthArg) {
    var n = toInt(daysInMonthArg);
    if (isNaN(n) || n <= 0) return 0;
    return clamp(n, 0, 31);
  }

  // ¿Se pasó upToDay? -> número acotado a 0..dim, o null si no se pasó
  function normUpTo(upToDay, dim) {
    if (upToDay === undefined || upToDay === null || upToDay === "") return null;
    var n = toInt(upToDay);
    if (isNaN(n)) return null;
    return clamp(n, 0, dim);
  }

  /* =====================================================================
   * API pública
   * =================================================================== */

  // Genera un id aleatorio: prefijo + "_" + 8 caracteres base36
  function newId(prefix) {
    var p = (typeof prefix === "string" ? prefix : "").replace(/[^a-zA-Z0-9]/g, "").toLowerCase();
    if (!p) p = "id";
    var chars = "0123456789abcdefghijklmnopqrstuvwxyz";
    var s = "";
    for (var i = 0; i < 8; i++) {
      s += chars.charAt(Math.floor(Math.random() * 36));
    }
    return p + "_" + s;
  }

  // Date (o "YYYY-MM[-DD]") -> "YYYY-MM" interpretado en America/Lima.
  // Una fecha construida a medianoche UTC (p.ej. Date.UTC(y,m-1,d) o
  // new Date("2026-12-01")) se lee con sus componentes UTC para evitar desfase.
  function monthKey(date) {
    if (typeof date === "string") {
      var ms = MONTH_KEY_RE.exec(date.trim()) || ISO_DAY_RE.exec(date.trim());
      if (ms) {
        var mm = parseInt(ms[2], 10);
        if (mm >= 1 && mm <= 12) return ms[1] + "-" + ms[2];
      }
      return "";
    }
    if (!(date instanceof Date) || isNaN(date.getTime())) return "";
    // Fecha "solo día" en UTC: sin conversión de zona
    if (date.getUTCHours() === 0 && date.getUTCMinutes() === 0 &&
        date.getUTCSeconds() === 0 && date.getUTCMilliseconds() === 0) {
      return date.getUTCFullYear() + "-" + pad2(date.getUTCMonth() + 1);
    }
    var p = limaParts(date);
    return p.year + "-" + pad2(p.month);
  }

  // "2026-12" -> { year: 2026, month: 12 }; cadena inválida -> null
  function parseMonthKey(monthKeyStr) {
    return parseKey(monthKeyStr);
  }

  // Desplaza un monthKey n meses (n puede ser negativo); inválido -> ""
  function addMonths(monthKeyStr, n) {
    var k = parseKey(monthKeyStr);
    if (!k) return "";
    var delta = toInt(n);
    if (isNaN(delta)) delta = 0;
    var total = k.year * 12 + (k.month - 1) + delta;
    var year = Math.floor(total / 12);
    var month = total - year * 12 + 1;
    if (!isFinite(year) || year < 0 || year > 9999) return "";
    return year + "-" + pad2(month);
  }

  // 1..12 -> "ENERO".."DICIEMBRE"; fuera de rango -> ""
  function monthName(month) {
    var m = toInt(month);
    if (isNaN(m) || m < 1 || m > 12) return "";
    return MONTH_NAMES[m - 1];
  }

  // "2026-12" -> 31 (0 si el monthKey es inválido)
  function daysInMonth(monthKeyStr) {
    var k = parseKey(monthKeyStr);
    if (!k) return 0;
    return daysInMonthOf(k.year, k.month);
  }

  // Mes actual en America/Lima -> "YYYY-MM"
  function todayKey() {
    var p = limaParts(new Date());
    return p.year + "-" + pad2(p.month);
  }

  // Día de hoy en Lima (1..31). Con monthKey: null si hoy no cae en ese mes.
  function todayDay(monthKeyStr) {
    var p = limaParts(new Date());
    if (monthKeyStr === undefined || monthKeyStr === null) return p.day;
    var k = parseKey(monthKeyStr);
    if (!k) return null;
    if (k.year !== p.year || k.month !== p.month) return null;
    return p.day;
  }

  // ¿(monthKey, day) es hoy en Lima?
  function isToday(monthKeyStr, day) {
    var d = toInt(day);
    if (isNaN(d)) return false;
    var today = todayDay(monthKeyStr);
    if (today === null) return false;
    return today === d;
  }

  // Estructura completa del calendario de un mes para pintar la rejilla.
  // Semana 1 = del día 1 al primer domingo inclusive; luego bloques de 7.
  // No se rellena con días de otros meses.
  function buildCalendar(monthKeyStr) {
    var empty = {
      monthKey: "", year: 0, month: 0, daysInMonth: 0, days: [], weeks: []
    };
    try {
      var k = parseKey(monthKeyStr);
      if (!k) return empty;
      var dim = daysInMonthOf(k.year, k.month);
      var key = k.year + "-" + pad2(k.month);
      var days = [];
      for (var d = 1; d <= dim; d++) {
        var wd = weekdayOf(k.year, k.month, d);
        days.push({
          day: d,
          weekday: wd,
          letter: WEEK_LETTERS[wd],
          isWeekend: wd >= 5,
          iso: key + "-" + pad2(d)
        });
      }
      // Primer domingo del mes (weekday 6)
      var firstWd = days.length ? days[0].weekday : 0;
      var firstSunday = 1 + ((6 - firstWd) % 7);
      var weeks = [];
      var cursor = 0;
      var take = Math.min(firstSunday, dim);
      while (cursor < dim) {
        weeks.push({
          label: "SEMANA " + (weeks.length + 1),
          days: days.slice(cursor, cursor + take)
        });
        cursor += take;
        take = 7;
      }
      return {
        monthKey: key,
        year: k.year,
        month: k.month,
        daysInMonth: dim,
        days: days,
        weeks: weeks
      };
    } catch (e) {
      return empty;
    }
  }

  // Estadísticas de un hábito: { done, total, percent, currentStreak, bestStreak }
  // total = upToDay si se pasa (días transcurridos), si no daysInMonth.
  function habitStats(marksForHabit, daysInMonthArg, upToDay) {
    var zero = { done: 0, total: 0, percent: 0, currentStreak: 0, bestStreak: 0 };
    try {
      var dim = normDays(daysInMonthArg);
      if (dim === 0) return zero;
      var upTo = normUpTo(upToDay, dim);
      var total = (upTo === null) ? dim : upTo;
      var map = isObject(marksForHabit) ? marksForHabit : null;

      // Cumplidos dentro del tramo considerado
      var done = 0;
      for (var d = 1; d <= total; d++) {
        if (isMarked(map, d)) done++;
      }

      // Mejor racha: la secuencia consecutiva más larga de TODO el mes
      var best = 0, run = 0;
      for (var i = 1; i <= dim; i++) {
        if (isMarked(map, i)) {
          run++;
          if (run > best) best = run;
        } else {
          run = 0;
        }
      }

      // Racha actual: días consecutivos que terminan en el último día considerado
      var current = 0;
      var last = (upTo === null) ? dim : upTo;
      if (last >= 1) {
        for (var j = last; j >= 1; j--) {
          if (isMarked(map, j)) current++;
          else break;
        }
      }

      if (total === 0) {
        return { done: 0, total: 0, percent: 0, currentStreak: 0, bestStreak: best };
      }
      return {
        done: done,
        total: total,
        percent: percentOf(done, total),
        currentStreak: current,
        bestStreak: best
      };
    } catch (e) {
      return zero;
    }
  }

  // Progreso diario: SIEMPRE una entrada por cada día del mes
  // -> [ { day, done, total, percent }, ... ]
  function dailyPercents(marks, habitIds, daysInMonthArg) {
    try {
      var dim = normDays(daysInMonthArg);
      if (dim === 0) return [];
      var ids = normalizeIds(habitIds);
      var rows = [];
      for (var i = 0; i < ids.length; i++) rows.push(marksFor(marks, ids[i]));
      var out = [];
      for (var d = 1; d <= dim; d++) {
        var done = 0;
        for (var r = 0; r < rows.length; r++) {
          if (isMarked(rows[r], d)) done++;
        }
        out.push({
          day: d,
          done: done,
          total: ids.length,
          percent: percentOf(done, ids.length)
        });
      }
      return out;
    } catch (e) {
      return [];
    }
  }

  // Resumen global del mes:
  // { done, total, percent, bestHabitId, worstHabitId, perfectDays, currentStreak }
  function overallStats(marks, habitIds, daysInMonthArg, upToDay) {
    var zero = {
      done: 0, total: 0, percent: 0,
      bestHabitId: null, worstHabitId: null,
      perfectDays: 0, currentStreak: 0
    };
    try {
      var dim = normDays(daysInMonthArg);
      if (dim === 0) return zero;
      var upTo = normUpTo(upToDay, dim);
      var limit = (upTo === null) ? dim : upTo;
      var ids = normalizeIds(habitIds);
      if (ids.length === 0 || limit === 0) {
        return zero;
      }

      var rows = [];
      var i, d;
      for (i = 0; i < ids.length; i++) rows.push(marksFor(marks, ids[i]));

      // Cumplidos totales y días perfectos
      var done = 0;
      var perfectFlags = [];   // índice 0 = día 1
      var perfectDays = 0;
      for (d = 1; d <= limit; d++) {
        var dayDone = 0;
        for (i = 0; i < rows.length; i++) {
          if (isMarked(rows[i], d)) dayDone++;
        }
        done += dayDone;
        var perfect = (dayDone === ids.length);
        perfectFlags.push(perfect);
        if (perfect) perfectDays++;
      }

      // Racha de días perfectos consecutivos terminando en el último día considerado
      var currentStreak = 0;
      for (d = limit; d >= 1; d--) {
        if (perfectFlags[d - 1]) currentStreak++;
        else break;
      }

      // Mejor y peor hábito por porcentaje (empate -> el primero de la lista)
      var bestId = null, worstId = null;
      var bestPct = -1, worstPct = 101;
      for (i = 0; i < ids.length; i++) {
        var st = habitStats(rows[i], dim, limit);
        if (st.percent > bestPct) { bestPct = st.percent; bestId = ids[i]; }
        if (st.percent < worstPct) { worstPct = st.percent; worstId = ids[i]; }
      }

      var total = ids.length * limit;
      return {
        done: done,
        total: total,
        percent: percentOf(done, total),
        bestHabitId: bestId,
        worstHabitId: worstId,
        perfectDays: perfectDays,
        currentStreak: currentStreak
      };
    } catch (e) {
      return zero;
    }
  }

  // Recorta extremos, colapsa espacios interiores, máx 80 chars; "" si queda vacío
  function sanitizeHabitName(str) {
    if (typeof str !== "string") return "";
    var s = str.replace(/\s+/g, " ").trim();
    if (s.length > 80) s = s.slice(0, 80).trim();
    return s;
  }

  // Escapa & < > " ' (el & primero para no doble-escapar)
  function escapeHtml(str) {
    if (str === undefined || str === null) return "";
    var s = (typeof str === "string") ? str : String(str);
    return s
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  /* ---------------------------------------------------------------------
   * Exportación
   * ------------------------------------------------------------------- */

  var AppLogic = {
    newId: newId,
    monthKey: monthKey,
    parseMonthKey: parseMonthKey,
    addMonths: addMonths,
    monthName: monthName,
    daysInMonth: daysInMonth,
    todayKey: todayKey,
    todayDay: todayDay,
    isToday: isToday,
    buildCalendar: buildCalendar,
    habitStats: habitStats,
    dailyPercents: dailyPercents,
    overallStats: overallStats,
    sanitizeHabitName: sanitizeHabitName,
    escapeHtml: escapeHtml,
    PALETTE: PALETTE,
    WEEK_LETTERS: Object.freeze(WEEK_LETTERS.slice()),
    TIMEZONE: TZ
  };

  if (typeof window !== "undefined") {
    window.AppLogic = AppLogic;
  }

  /* =====================================================================
   * AUTO-PRUEBAS — solo con ?selftest=1 en la URL
   * =================================================================== */

  function runSelfTests() {
    var pass = 0, fail = 0;

    function ok(name, cond, extra) {
      if (cond) {
        pass++;
        console.log("PASS · " + name);
      } else {
        fail++;
        console.log("FAIL · " + name + (extra !== undefined ? "  -> " + JSON.stringify(extra) : ""));
      }
    }
    function eq(name, actual, expected) {
      ok(name, JSON.stringify(actual) === JSON.stringify(expected), { actual: actual, expected: expected });
    }
    // Construye un mapa de marcas a partir de una lista de días
    function mk(list) {
      var o = {};
      for (var i = 0; i < list.length; i++) o[String(list[i])] = true;
      return o;
    }

    console.log("=== AppLogic · auto-pruebas ===");

    /* --- monthKey / parseMonthKey / addMonths / monthName / daysInMonth --- */
    eq("parseMonthKey valido", AppLogic.parseMonthKey("2026-12"), { year: 2026, month: 12 });
    eq("parseMonthKey mes 00", AppLogic.parseMonthKey("2026-00"), null);
    eq("parseMonthKey mes 13", AppLogic.parseMonthKey("2026-13"), null);
    eq("parseMonthKey basura", AppLogic.parseMonthKey("diciembre"), null);
    eq("parseMonthKey null", AppLogic.parseMonthKey(null), null);
    eq("parseMonthKey sin cero", AppLogic.parseMonthKey("2026-1"), null);

    eq("addMonths +1 cruza anio", AppLogic.addMonths("2026-12", 1), "2027-01");
    eq("addMonths -1 cruza anio", AppLogic.addMonths("2026-01", -1), "2025-12");
    eq("addMonths -13", AppLogic.addMonths("2026-01", -13), "2024-12");
    eq("addMonths +24", AppLogic.addMonths("2026-05", 24), "2028-05");
    eq("addMonths n basura", AppLogic.addMonths("2026-05", "x"), "2026-05");
    eq("addMonths key basura", AppLogic.addMonths("xx", 1), "");
    eq("addMonths undefined", AppLogic.addMonths(undefined, undefined), "");

    eq("monthName 1", AppLogic.monthName(1), "ENERO");
    eq("monthName 8", AppLogic.monthName(8), "AGOSTO");
    eq("monthName 12", AppLogic.monthName(12), "DICIEMBRE");
    eq("monthName 0", AppLogic.monthName(0), "");
    eq("monthName null", AppLogic.monthName(null), "");

    eq("daysInMonth dic", AppLogic.daysInMonth("2026-12"), 31);
    eq("daysInMonth feb normal", AppLogic.daysInMonth("2026-02"), 28);
    eq("daysInMonth feb bisiesto 2024", AppLogic.daysInMonth("2024-02"), 29);
    eq("daysInMonth feb 2000 bisiesto", AppLogic.daysInMonth("2000-02"), 29);
    eq("daysInMonth feb 1900 no bisiesto", AppLogic.daysInMonth("1900-02"), 28);
    eq("daysInMonth abr", AppLogic.daysInMonth("2026-04"), 30);
    eq("daysInMonth basura", AppLogic.daysInMonth("nope"), 0);
    eq("daysInMonth undefined", AppLogic.daysInMonth(undefined), 0);

    eq("monthKey desde Date UTC", AppLogic.monthKey(new Date(Date.UTC(2026, 11, 1))), "2026-12");
    eq("monthKey desde string ISO", AppLogic.monthKey("2026-12-01"), "2026-12");
    eq("monthKey basura", AppLogic.monthKey("hola"), "");
    eq("monthKey null", AppLogic.monthKey(null), "");
    eq("monthKey Date invalido", AppLogic.monthKey(new Date("x")), "");

    /* --- hoy en Lima --- */
    ok("todayKey formato", /^\d{4}-\d{2}$/.test(AppLogic.todayKey()), AppLogic.todayKey());
    var tk = AppLogic.todayKey();
    var td = AppLogic.todayDay();
    ok("todayDay rango", typeof td === "number" && td >= 1 && td <= 31, td);
    eq("todayDay en su mes", AppLogic.todayDay(tk), td);
    eq("todayDay otro mes", AppLogic.todayDay(AppLogic.addMonths(tk, 1)), null);
    eq("todayDay monthKey basura", AppLogic.todayDay("basura"), null);
    eq("isToday en su mes", AppLogic.isToday(tk, td), true);
    eq("isToday otro dia", AppLogic.isToday(tk, td === 1 ? 2 : 1), false);
    eq("isToday otro mes", AppLogic.isToday(AppLogic.addMonths(tk, -1), td), false);
    eq("isToday args basura", AppLogic.isToday(null, null), false);
    // Coherencia Lima: el día local debe ser el del instante actual desplazado -5 h
    var limaShift = new Date(Date.now() - 5 * 3600 * 1000);
    eq("todayDay = dia UTC-5h", td, limaShift.getUTCDate());
    eq("todayKey = mes UTC-5h", tk, limaShift.getUTCFullYear() + "-" + (limaShift.getUTCMonth() + 1 < 10 ? "0" : "") + (limaShift.getUTCMonth() + 1));

    /* --- buildCalendar: mes que empieza en DOMINGO (2026-02) --- */
    var febCal = AppLogic.buildCalendar("2026-02");
    eq("feb2026 empieza domingo (weekday 6)", febCal.days[0].weekday, 6);
    eq("feb2026 letra dia 1", febCal.days[0].letter, "D");
    eq("feb2026 dias", febCal.daysInMonth, 28);
    eq("feb2026 iso dia 1", febCal.days[0].iso, "2026-02-01");
    eq("feb2026 semana 1 solo el dia 1", febCal.weeks[0].days.map(function (x) { return x.day; }), [1]);
    eq("feb2026 label semana 1", febCal.weeks[0].label, "SEMANA 1");
    eq("feb2026 semana 2 = 2..8", febCal.weeks[1].days.map(function (x) { return x.day; }), [2, 3, 4, 5, 6, 7, 8]);
    eq("feb2026 nº semanas", febCal.weeks.length, 5);
    eq("feb2026 ultima semana = 23..28", febCal.weeks[4].days.map(function (x) { return x.day; }), [23, 24, 25, 26, 27, 28]);
    eq("feb2026 dia 1 es fin de semana", febCal.days[0].isWeekend, true);
    eq("feb2026 dia 2 es lunes", febCal.days[1].weekday, 0);
    eq("feb2026 dia 2 letra L", febCal.days[1].letter, "L");
    eq("feb2026 dia 2 no fin de semana", febCal.days[1].isWeekend, false);

    /* --- buildCalendar: mes que empieza en LUNES (2026-06) --- */
    var junCal = AppLogic.buildCalendar("2026-06");
    eq("jun2026 empieza lunes", junCal.days[0].weekday, 0);
    eq("jun2026 letra L", junCal.days[0].letter, "L");
    eq("jun2026 semana 1 = 1..7", junCal.weeks[0].days.map(function (x) { return x.day; }), [1, 2, 3, 4, 5, 6, 7]);
    eq("jun2026 nº semanas", junCal.weeks.length, 5);
    eq("jun2026 ultima semana = 29..30", junCal.weeks[4].days.map(function (x) { return x.day; }), [29, 30]);
    eq("jun2026 semana 1 acaba en domingo", junCal.weeks[0].days[junCal.weeks[0].days.length - 1].weekday, 6);
    eq("jun2026 letras semana 1", junCal.weeks[0].days.map(function (x) { return x.letter; }), ["L", "M", "X", "J", "V", "S", "D"]);

    /* --- buildCalendar: febrero bisiesto (2024-02, empieza jueves) --- */
    var feb24 = AppLogic.buildCalendar("2024-02");
    eq("feb2024 dias", feb24.daysInMonth, 29);
    eq("feb2024 dia 1 jueves (weekday 3)", feb24.days[0].weekday, 3);
    eq("feb2024 semana 1 = 1..4", feb24.weeks[0].days.map(function (x) { return x.day; }), [1, 2, 3, 4]);
    eq("feb2024 ultima semana = 26..29", feb24.weeks[feb24.weeks.length - 1].days.map(function (x) { return x.day; }), [26, 27, 28, 29]);
    eq("feb2024 iso dia 29", feb24.days[28].iso, "2024-02-29");

    /* --- buildCalendar: febrero no bisiesto (2023-02, empieza miercoles) --- */
    var feb23 = AppLogic.buildCalendar("2023-02");
    eq("feb2023 dias", feb23.daysInMonth, 28);
    eq("feb2023 dia 1 letra X", feb23.days[0].letter, "X");
    eq("feb2023 semana 1 = 1..5", feb23.weeks[0].days.map(function (x) { return x.day; }), [1, 2, 3, 4, 5]);

    /* --- buildCalendar: invariantes generales sobre 48 meses --- */
    var invariantOk = true, detail = null;
    for (var yy = 2023; yy <= 2026 && invariantOk; yy++) {
      for (var mm = 1; mm <= 12 && invariantOk; mm++) {
        var key = yy + "-" + (mm < 10 ? "0" + mm : mm);
        var cal = AppLogic.buildCalendar(key);
        var flat = [];
        for (var w = 0; w < cal.weeks.length; w++) {
          var wd = cal.weeks[w].days;
          if (wd.length === 0 || wd.length > 7) { invariantOk = false; detail = { key: key, w: w, len: wd.length }; break; }
          // todas las semanas salvo la ultima terminan en domingo
          if (w < cal.weeks.length - 1 && wd[wd.length - 1].weekday !== 6) {
            invariantOk = false; detail = { key: key, w: w, endsWeekday: wd[wd.length - 1].weekday }; break;
          }
          // todas las semanas salvo la primera empiezan en lunes
          if (w > 0 && wd[0].weekday !== 0) {
            invariantOk = false; detail = { key: key, w: w, startsWeekday: wd[0].weekday }; break;
          }
          for (var q = 0; q < wd.length; q++) flat.push(wd[q].day);
        }
        if (!invariantOk) break;
        if (flat.length !== cal.daysInMonth) { invariantOk = false; detail = { key: key, flat: flat.length, dim: cal.daysInMonth }; break; }
        for (var z = 0; z < flat.length; z++) {
          if (flat[z] !== z + 1) { invariantOk = false; detail = { key: key, at: z, got: flat[z] }; break; }
        }
      }
    }
    ok("invariantes de semanas en 2023-2026", invariantOk, detail);

    eq("buildCalendar basura", AppLogic.buildCalendar("xxx"),
      { monthKey: "", year: 0, month: 0, daysInMonth: 0, days: [], weeks: [] });
    eq("buildCalendar undefined", AppLogic.buildCalendar(undefined).weeks, []);
    eq("buildCalendar objeto", AppLogic.buildCalendar({}).days, []);

    /* --- habitStats --- */
    eq("habitStats mes vacio", AppLogic.habitStats({}, 31),
      { done: 0, total: 31, percent: 0, currentStreak: 0, bestStreak: 0 });
    eq("habitStats total 0", AppLogic.habitStats({ "1": true }, 0),
      { done: 0, total: 0, percent: 0, currentStreak: 0, bestStreak: 0 });
    eq("habitStats upToDay 0", AppLogic.habitStats({ "1": true }, 31, 0).total, 0);
    eq("habitStats upToDay 0 percent", AppLogic.habitStats({ "1": true }, 31, 0).percent, 0);
    eq("habitStats null null", AppLogic.habitStats(null, null),
      { done: 0, total: 0, percent: 0, currentStreak: 0, bestStreak: 0 });
    eq("habitStats args basura", AppLogic.habitStats("hola", "mundo", []),
      { done: 0, total: 0, percent: 0, currentStreak: 0, bestStreak: 0 });

    var h1 = mk([1, 2, 3, 10, 11, 29, 30, 31]);
    var s1 = AppLogic.habitStats(h1, 31);
    eq("habitStats done", s1.done, 8);
    eq("habitStats total", s1.total, 31);
    eq("habitStats percent (8/31=26)", s1.percent, 26);
    eq("habitStats racha actual borde final", s1.currentStreak, 3);
    eq("habitStats mejor racha", s1.bestStreak, 3);

    // Borde: solo el dia 1 marcado
    var hFirst = mk([1]);
    eq("borde dia 1 · racha actual upTo=1", AppLogic.habitStats(hFirst, 31, 1).currentStreak, 1);
    eq("borde dia 1 · percent upTo=1", AppLogic.habitStats(hFirst, 31, 1).percent, 100);
    eq("borde dia 1 · racha actual upTo=2 (dia 2 sin marcar)", AppLogic.habitStats(hFirst, 31, 2).currentStreak, 0);
    eq("borde dia 1 · mejor racha", AppLogic.habitStats(hFirst, 31, 2).bestStreak, 1);

    // Borde: solo el ultimo dia marcado
    var hLast = mk([31]);
    eq("borde dia 31 · racha actual sin upTo", AppLogic.habitStats(hLast, 31).currentStreak, 1);
    eq("borde dia 31 · racha actual upTo=30", AppLogic.habitStats(hLast, 31, 30).currentStreak, 0);
    eq("borde dia 31 · done upTo=30", AppLogic.habitStats(hLast, 31, 30).done, 0);
    eq("borde dia 31 · mejor racha upTo=30 (mira todo el mes)", AppLogic.habitStats(hLast, 31, 30).bestStreak, 1);

    // Mes entero marcado
    var hAll = {};
    for (var a = 1; a <= 30; a++) hAll[String(a)] = true;
    eq("mes completo percent", AppLogic.habitStats(hAll, 30).percent, 100);
    eq("mes completo racha actual", AppLogic.habitStats(hAll, 30).currentStreak, 30);
    eq("mes completo mejor racha", AppLogic.habitStats(hAll, 30).bestStreak, 30);

    // Redondeo y acotado
    eq("percent 1/3 = 33", AppLogic.habitStats(mk([1]), 3).percent, 33);
    eq("percent 2/3 = 67", AppLogic.habitStats(mk([1, 2]), 3).percent, 67);
    eq("upToDay > dim se acota", AppLogic.habitStats(hAll, 30, 99).total, 30);
    eq("upToDay negativo se acota a 0", AppLogic.habitStats(hAll, 30, -5).total, 0);
    // Valores no booleanos en days
    eq("marca con valor false", AppLogic.habitStats({ "1": false }, 5).done, 0);
    eq("marca con objeto __delete__", AppLogic.habitStats({ "1": { "__delete__": true } }, 5).done, 0);
    eq("marca con clave numerica", AppLogic.habitStats({ 1: true }, 5).done, 1);

    /* --- dailyPercents --- */
    var dp0 = AppLogic.dailyPercents({}, [], 31);
    eq("dailyPercents 0 habitos · longitud", dp0.length, 31);
    eq("dailyPercents 0 habitos · entrada", dp0[0], { day: 1, done: 0, total: 0, percent: 0 });
    eq("dailyPercents 0 habitos · ultimo dia", dp0[30].day, 31);
    var marks2 = { a: mk([1, 2]), b: mk([2]), c: {} };
    var dp = AppLogic.dailyPercents(marks2, ["a", "b", "c"], 28);
    eq("dailyPercents longitud feb", dp.length, 28);
    eq("dailyPercents dia 1", dp[0], { day: 1, done: 1, total: 3, percent: 33 });
    eq("dailyPercents dia 2", dp[1], { day: 2, done: 2, total: 3, percent: 67 });
    eq("dailyPercents dia 3", dp[2], { day: 3, done: 0, total: 3, percent: 0 });
    eq("dailyPercents habito inexistente cuenta en total", AppLogic.dailyPercents(marks2, ["a", "zzz"], 2)[0],
      { day: 1, done: 1, total: 2, percent: 50 });
    eq("dailyPercents basura", AppLogic.dailyPercents(null, null, null), []);
    eq("dailyPercents ids no array", AppLogic.dailyPercents({}, "abc", 2).length, 2);
    eq("dailyPercents ids no array total 0", AppLogic.dailyPercents({}, "abc", 2)[0].total, 0);
    eq("dailyPercents dim 0", AppLogic.dailyPercents({}, ["a"], 0), []);

    /* --- overallStats --- */
    eq("overallStats sin habitos", AppLogic.overallStats({}, [], 31, 10),
      { done: 0, total: 0, percent: 0, bestHabitId: null, worstHabitId: null, perfectDays: 0, currentStreak: 0 });
    eq("overallStats basura", AppLogic.overallStats(null, null, null, null),
      { done: 0, total: 0, percent: 0, bestHabitId: null, worstHabitId: null, perfectDays: 0, currentStreak: 0 });

    var m3 = { a: mk([1, 2, 3, 4]), b: mk([1, 2, 4]) };
    var os = AppLogic.overallStats(m3, ["a", "b"], 30, 4);
    eq("overallStats done", os.done, 7);
    eq("overallStats total", os.total, 8);
    eq("overallStats percent", os.percent, 88);
    eq("overallStats dias perfectos", os.perfectDays, 3);
    eq("overallStats racha perfecta termina en upToDay", os.currentStreak, 1);
    eq("overallStats mejor habito", os.bestHabitId, "a");
    eq("overallStats peor habito", os.worstHabitId, "b");

    // Empate -> gana el primero de la lista
    var mTie = { x: mk([1]), y: mk([2]) };
    eq("empate mejor = primero", AppLogic.overallStats(mTie, ["x", "y"], 10, 10).bestHabitId, "x");
    eq("empate peor = primero", AppLogic.overallStats(mTie, ["x", "y"], 10, 10).worstHabitId, "x");

    // Racha perfecta en el borde final
    var mPerfect = { a: mk([28, 29, 30]), b: mk([28, 29, 30]) };
    eq("racha perfecta borde final", AppLogic.overallStats(mPerfect, ["a", "b"], 30).currentStreak, 3);
    eq("racha perfecta rota upTo=27", AppLogic.overallStats(mPerfect, ["a", "b"], 30, 27).currentStreak, 0);
    eq("perfectDays upTo=27", AppLogic.overallStats(mPerfect, ["a", "b"], 30, 27).perfectDays, 0);
    // Racha perfecta en el borde inicial
    var mStart = { a: mk([1, 2]), b: mk([1, 2]) };
    eq("racha perfecta borde inicial upTo=2", AppLogic.overallStats(mStart, ["a", "b"], 31, 2).currentStreak, 2);
    eq("racha perfecta borde inicial upTo=1", AppLogic.overallStats(mStart, ["a", "b"], 31, 1).currentStreak, 1);
    eq("overallStats upTo 0", AppLogic.overallStats(mStart, ["a", "b"], 31, 0).total, 0);
    eq("overallStats mes vacio", AppLogic.overallStats({}, ["a", "b"], 31).perfectDays, 0);
    eq("overallStats mes vacio percent", AppLogic.overallStats({}, ["a", "b"], 31).percent, 0);
    eq("overallStats mes vacio peor habito", AppLogic.overallStats({}, ["a", "b"], 31).worstHabitId, "a");

    /* --- sanitizeHabitName --- */
    eq("sanitize recorta", AppLogic.sanitizeHabitName("  Gym  "), "Gym");
    eq("sanitize colapsa espacios", AppLogic.sanitizeHabitName("Tomar    agua   fria"), "Tomar agua fria");
    eq("sanitize saltos de linea", AppLogic.sanitizeHabitName("Correr\n\t5 km"), "Correr 5 km");
    eq("sanitize vacio", AppLogic.sanitizeHabitName("   "), "");
    eq("sanitize null", AppLogic.sanitizeHabitName(null), "");
    eq("sanitize numero", AppLogic.sanitizeHabitName(123), "");
    ok("sanitize corta a 80", AppLogic.sanitizeHabitName(new Array(200).join("a")).length === 80,
      AppLogic.sanitizeHabitName(new Array(200).join("a")).length);
    eq("sanitize emoji se conserva", AppLogic.sanitizeHabitName(" Gym 💪 "), "Gym 💪");

    /* --- escapeHtml --- */
    eq("escapeHtml completo", AppLogic.escapeHtml("<b class=\"x\">a & 'b'</b>"),
      "&lt;b class=&quot;x&quot;&gt;a &amp; &#39;b&#39;&lt;/b&gt;");
    eq("escapeHtml & primero", AppLogic.escapeHtml("&lt;"), "&amp;lt;");
    eq("escapeHtml null", AppLogic.escapeHtml(null), "");
    eq("escapeHtml undefined", AppLogic.escapeHtml(undefined), "");
    eq("escapeHtml numero", AppLogic.escapeHtml(5), "5");
    eq("escapeHtml script", AppLogic.escapeHtml("<script>alert(1)</script>"),
      "&lt;script&gt;alert(1)&lt;/script&gt;");

    /* --- newId --- */
    ok("newId por defecto", /^id_[0-9a-z]{8}$/.test(AppLogic.newId()), AppLogic.newId());
    ok("newId con prefijo", /^h_[0-9a-z]{8}$/.test(AppLogic.newId("h")), AppLogic.newId("h"));
    ok("newId prefijo sucio", /^h_[0-9a-z]{8}$/.test(AppLogic.newId("h-!")), AppLogic.newId("h-!"));
    ok("newId prefijo null", /^id_[0-9a-z]{8}$/.test(AppLogic.newId(null)), AppLogic.newId(null));
    ok("newId unico (100)", (function () {
      var seen = {}, dup = 0;
      for (var i = 0; i < 100; i++) {
        var id = AppLogic.newId("h");
        if (seen[id]) dup++;
        seen[id] = true;
      }
      return dup === 0;
    })(), "duplicados");

    /* --- PALETTE --- */
    eq("PALETTE tiene 8 colores", AppLogic.PALETTE.length, 8);
    eq("PALETTE empieza en verde", AppLogic.PALETTE[0], "#22c55e");
    ok("PALETTE son hex validos", AppLogic.PALETTE.every(function (c) { return /^#[0-9a-f]{6}$/.test(c); }), AppLogic.PALETTE);
    ok("PALETTE sin duplicados", (function () {
      var s = {};
      for (var i = 0; i < AppLogic.PALETTE.length; i++) {
        if (s[AppLogic.PALETTE[i]]) return false;
        s[AppLogic.PALETTE[i]] = true;
      }
      return true;
    })(), AppLogic.PALETTE);

    /* --- pureza: las funciones no mutan sus argumentos --- */
    var original = { a: { "1": true } };
    var snapshot = JSON.stringify(original);
    AppLogic.habitStats(original.a, 31, 10);
    AppLogic.dailyPercents(original, ["a"], 31);
    AppLogic.overallStats(original, ["a"], 31, 10);
    eq("no muta los argumentos", JSON.stringify(original), snapshot);

    console.log("=== RESUMEN: " + pass + " PASS, " + fail + " FAIL, total " + (pass + fail) + " ===");
    return { pass: pass, fail: fail };
  }

  // Exponer el runner para poder invocarlo manualmente (p.ej. desde Node)
  AppLogic._runSelfTests = runSelfTests;

  try {
    if (typeof location !== "undefined" && location && typeof location.search === "string" &&
        location.search.indexOf("selftest=1") !== -1) {
      runSelfTests();
    }
  } catch (e) { /* nunca romper la carga por las auto-pruebas */ }

}());
