/* data-supabase.js — capa de datos contra Supabase.

   Publica exactamente la misma API que window.AppData tenía en la versión
   alojada en Claude, así que logic.js y ui.js funcionan sin tocar una línea.
   Lo único que cambia es dónde viven los datos.

   Responsabilidades:
     · crear el cliente de Supabase y gestionar la sesión (enlace mágico)
     · leer hábitos, marcas y metadatos del mes, y mantenerlos al día
       en tiempo real entre dispositivos
     · escribir sin ráfagas: una escritura en vuelo por documento, con el
       último estado pendiente coalescido

   Script clásico, vanilla ES2017, sin módulos. */
(function (global) {
  "use strict";

  /* ---------- configuración ---------- */
  var CFG = global.APP_CONFIG || {};
  var URL_ = String(CFG.SUPABASE_URL || "").replace(/\/+$/, "");
  var KEY_ = String(CFG.SUPABASE_ANON_KEY || "");

  var client = null;
  var uid = null;
  var monthKey = null;
  var channel = null;

  /* ---------- caché en memoria ---------- */
  var cache = {
    habits: [],
    marks: {},                      // { habitId: { "3": true } }
    meta: { notes: "", goals: [] }
  };

  /* ---------- suscriptores ---------- */
  var subs = { status: [], habits: [], marks: [], meta: [] };
  var lastStatus = { state: "loading", message: "" };

  function emit(which, value) {
    var list = subs[which];
    for (var i = 0; i < list.length; i++) {
      try { list[i](value); } catch (e) { /* un suscriptor roto no tumba al resto */ }
    }
  }

  function setStatus(stateName, message) {
    lastStatus = { state: stateName, message: message || "" };
    emit("status", lastStatus);
  }

  function on(which, cb, currentValue) {
    if (typeof cb !== "function") return function () {};
    subs[which].push(cb);
    try { cb(currentValue()); } catch (e) {}
    return function () {
      var i = subs[which].indexOf(cb);
      if (i >= 0) subs[which].splice(i, 1);
    };
  }

  /* ---------- utilidades ---------- */

  function newId(prefix) {
    if (global.AppLogic && typeof global.AppLogic.newId === "function") {
      return global.AppLogic.newId(prefix);
    }
    var s = "";
    while (s.length < 8) s += Math.random().toString(36).slice(2);
    return (prefix || "id") + "_" + s.slice(0, 8);
  }

  function cleanName(value) {
    if (global.AppLogic && typeof global.AppLogic.sanitizeHabitName === "function") {
      return global.AppLogic.sanitizeHabitName(value);
    }
    return String(value == null ? "" : value).trim().replace(/\s+/g, " ").slice(0, 80);
  }

  // Traduce un fallo de red o de Postgres a un estado que entienda la interfaz.
  function reportError(error, what) {
    if (!error) return;
    var msg = String((error && error.message) || error);
    if (/JWT|not authenticated|row-level security/i.test(msg)) {
      setStatus("readonly", "Tu sesión caducó. Vuelve a entrar para poder guardar.");
    } else if (/Failed to fetch|NetworkError|load failed/i.test(msg)) {
      setStatus("error", "Sin conexión con la base de datos. Los cambios no se están guardando.");
    } else {
      setStatus("error", "No se pudo " + what + ".");
    }
  }

  /* ---------- sesión ---------- */

  function overlay() { return document.getElementById("auth-overlay"); }

  function showAuth(visible) {
    var node = overlay();
    if (node) node.hidden = !visible;
    document.documentElement.classList.toggle("is-signed-out", !!visible);
  }

  function authMessage(text, isError) {
    var node = document.getElementById("auth-message");
    if (!node) return;
    node.textContent = text || "";
    node.classList.toggle("is-error", !!isError);
  }

  // Traduce los mensajes de error de Supabase, que llegan siempre en inglés.
  function authError(message) {
    var m = String(message || "");
    if (/Invalid login credentials/i.test(m)) {
      return "Correo o contraseña incorrectos. Si es tu primera vez, pulsa «Crear cuenta».";
    }
    if (/User already registered/i.test(m)) {
      return "Esa cuenta ya existe. Pulsa «Entrar».";
    }
    if (/email rate limit exceeded|over_email_send_rate_limit/i.test(m)) {
      return "Supabase limita los correos de prueba a unos pocos por hora. Entra con contraseña en vez del enlace.";
    }
    if (/Password should be at least/i.test(m)) {
      return "La contraseña necesita al menos 8 caracteres.";
    }
    if (/Email not confirmed/i.test(m)) {
      return "Falta confirmar el correo. Desactiva «Confirm email» en Supabase (Authentication → Providers → Email).";
    }
    return m;
  }

  function credentials() {
    var email = document.getElementById("auth-email");
    var pass = document.getElementById("auth-password");
    return {
      email: String((email && email.value) || "").trim(),
      password: String((pass && pass.value) || "")
    };
  }

  function wireAuthForm() {
    var form = document.getElementById("auth-form");
    var email = document.getElementById("auth-email");
    var out = document.getElementById("btn-signout");
    var signup = document.getElementById("auth-signup");
    var magic = document.getElementById("auth-magic");

    // Entrar con correo y contraseña: no envía ningún correo, así que no
    // depende del servidor de pruebas de Supabase ni de su límite por hora.
    if (form && !form.getAttribute("data-wired")) {
      form.setAttribute("data-wired", "1");
      form.addEventListener("submit", function (ev) {
        ev.preventDefault();
        var c = credentials();
        if (!c.email || !c.password) { authMessage("Escribe tu correo y tu contraseña.", true); return; }
        authMessage("Entrando…", false);
        client.auth.signInWithPassword({ email: c.email, password: c.password })
          .then(function (res) {
            if (res && res.error) authMessage(authError(res.error.message), true);
            else location.reload();
          });
      });
    }

    // Crear la cuenta la primera vez. Si "Confirm email" está desactivado en
    // Supabase, la sesión llega en el acto y entramos directo.
    if (signup && !signup.getAttribute("data-wired")) {
      signup.setAttribute("data-wired", "1");
      signup.addEventListener("click", function () {
        var c = credentials();
        if (!c.email || c.password.length < 8) {
          authMessage("Escribe tu correo y una contraseña de 8 caracteres o más.", true);
          return;
        }
        authMessage("Creando la cuenta…", false);
        client.auth.signUp({
          email: c.email,
          password: c.password,
          options: { emailRedirectTo: location.href.split("#")[0] }
        }).then(function (res) {
          if (res && res.error) { authMessage(authError(res.error.message), true); return; }
          if (res.data && res.data.session) location.reload();
          else authMessage("Cuenta creada. Revisa tu correo para confirmarla y luego pulsa «Entrar».", false);
        });
      });
    }

    // Enlace mágico, como alternativa.
    if (magic && !magic.getAttribute("data-wired")) {
      magic.setAttribute("data-wired", "1");
      magic.addEventListener("click", function () {
        var value = String((email && email.value) || "").trim();
        if (!value) { authMessage("Escribe tu correo.", true); return; }
        authMessage("Enviando el enlace…", false);
        client.auth.signInWithOtp({
          email: value,
          options: { emailRedirectTo: location.href.split("#")[0] }
        }).then(function (res) {
          if (res && res.error) authMessage(authError(res.error.message), true);
          else authMessage("Listo. Te llegó un enlace a " + value + ". Ábrelo en este dispositivo.", false);
        });
      });
    }

    if (out && !out.getAttribute("data-wired")) {
      out.setAttribute("data-wired", "1");
      out.addEventListener("click", function () {
        client.auth.signOut().then(function () { location.reload(); });
      });
    }
  }

  /* ---------- lectura ---------- */

  function mapHabit(row) {
    return {
      id: row.id,
      name: row.name,
      emoji: row.emoji || "",
      color: row.color || "#22c55e",
      order: typeof row.order === "number" ? row.order : 0,
      archived: !!row.archived
    };
  }

  function fetchHabits() {
    return client.from("habits").select("*").order("order", { ascending: true })
      .then(function (res) {
        if (res.error) { reportError(res.error, "cargar los hábitos"); return; }
        cache.habits = (res.data || []).map(mapHabit);
        emit("habits", cache.habits);
      });
  }

  function fetchMarks() {
    var asked = monthKey;
    return client.from("marks").select("habit_id,days").eq("month", asked)
      .then(function (res) {
        if (asked !== monthKey) return;              // el usuario cambió de mes mientras tanto
        if (res.error) { reportError(res.error, "cargar las marcas"); return; }
        var out = {};
        (res.data || []).forEach(function (row) {
          var days = row.days && typeof row.days === "object" ? row.days : {};
          var keep = {};
          Object.keys(days).forEach(function (d) { if (days[d] === true) keep[d] = true; });
          out[row.habit_id] = keep;
        });
        // Conserva lo que esté pendiente de confirmar para no hacer parpadear la casilla.
        Object.keys(pendingMarks).forEach(function (k) {
          var parts = k.split("|");
          if (parts[0] !== asked) return;
          out[parts[1]] = pendingMarks[k];
        });
        cache.marks = out;
        emit("marks", cache.marks);
      });
  }

  function fetchMonthMeta() {
    var asked = monthKey;
    return client.from("months").select("notes,goals").eq("month", asked).maybeSingle()
      .then(function (res) {
        if (asked !== monthKey) return;
        if (res.error) { reportError(res.error, "cargar las notas del mes"); return; }
        var row = res.data || {};
        cache.meta = {
          notes: typeof row.notes === "string" ? row.notes : "",
          goals: Array.isArray(row.goals) ? row.goals : []
        };
        emit("meta", cache.meta);
      });
  }

  // Un refresco agrupado: varios eventos seguidos de realtime provocan una sola lectura.
  var refreshTimer = null;
  function scheduleRefresh() {
    if (refreshTimer) clearTimeout(refreshTimer);
    refreshTimer = setTimeout(function () {
      refreshTimer = null;
      Promise.all([fetchHabits(), fetchMarks(), fetchMonthMeta()])
        .then(function () { if (lastStatus.state !== "readonly") setStatus("ready"); });
    }, 250);
  }

  /* ---------- tiempo real ---------- */

  function subscribeRealtime() {
    if (channel) { try { client.removeChannel(channel); } catch (e) {} channel = null; }
    var filter = "user_id=eq." + uid;
    channel = client.channel("disciplina-" + uid)
      .on("postgres_changes", { event: "*", schema: "public", table: "habits", filter: filter }, scheduleRefresh)
      .on("postgres_changes", { event: "*", schema: "public", table: "marks",  filter: filter }, scheduleRefresh)
      .on("postgres_changes", { event: "*", schema: "public", table: "months", filter: filter }, scheduleRefresh)
      .subscribe();
  }

  /* ---------- escrituras con cola por documento ---------- */

  // Una escritura en vuelo por clave; si llegan más, solo se conserva la última.
  var inFlight = {};
  var queued = {};

  function writeQueued(key, run) {
    if (inFlight[key]) { queued[key] = run; return inFlight[key]; }
    inFlight[key] = Promise.resolve()
      .then(run)
      .then(function () {
        delete inFlight[key];
        var next = queued[key];
        if (next) { delete queued[key]; return writeQueued(key, next); }
      })
      ["catch"](function (e) {
        delete inFlight[key];
        delete queued[key];
        reportError(e, "guardar");
      });
    return inFlight[key];
  }

  /* ---------- API pública ---------- */

  function init() {
    if (!URL_ || !KEY_) {
      setStatus("error", "Falta configurar Supabase en app/config.js (Project URL y anon key).");
      showAuth(false);
      return Promise.resolve({ ok: false, reason: "sin-configurar" });
    }
    if (!global.supabase || typeof global.supabase.createClient !== "function") {
      setStatus("error", "No se pudo cargar la librería de Supabase.");
      return Promise.resolve({ ok: false, reason: "sin-libreria" });
    }

    client = global.supabase.createClient(URL_, KEY_, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
    });
    global.AppData.client = client;

    wireAuthForm();
    setStatus("loading");

    return client.auth.getSession().then(function (res) {
      var session = res && res.data && res.data.session;

      // Si la sesión aparece más tarde (vuelta del enlace mágico), recargamos:
      // es la forma más simple y fiable de arrancar con todo en su sitio.
      client.auth.onAuthStateChange(function (event) {
        if (event === "SIGNED_IN" && !uid) location.reload();
        if (event === "SIGNED_OUT") location.reload();
      });

      if (!session || !session.user) {
        showAuth(true);
        setStatus("error", "Inicia sesión con tu correo para ver y guardar tus hábitos.");
        return { ok: false, reason: "sin-sesion" };
      }

      uid = session.user.id;
      showAuth(false);

      var who = document.getElementById("auth-who");
      if (who) who.textContent = session.user.email || "";

      subscribeRealtime();

      // Aviso si en 10 s no ha llegado nada; nunca recargamos por nuestra cuenta.
      var slow = setTimeout(function () {
        if (lastStatus.state === "loading") {
          setStatus("slow", "Los datos tardan en llegar. Si el proyecto de Supabase estaba pausado, puede tardar un minuto en despertar.");
        }
      }, 10000);

      return Promise.all([fetchHabits(), fetchMarks(), fetchMonthMeta()]).then(function () {
        clearTimeout(slow);
        setStatus("ready");
        return { ok: true, canWrite: true, uid: uid };
      });
    })["catch"](function (e) {
      reportError(e, "conectar");
      return { ok: false, reason: "error" };
    });
  }

  function setMonth(key) {
    if (!key || key === monthKey) {
      if (key && key === monthKey) { emit("marks", cache.marks); emit("meta", cache.meta); }
      return;
    }
    monthKey = key;
    cache.marks = {};
    cache.meta = { notes: "", goals: [] };
    emit("marks", cache.marks);
    emit("meta", cache.meta);
    if (!client || !uid) return;
    fetchMarks();
    fetchMonthMeta();
  }

  function createHabit(data) {
    if (!client || !uid) return Promise.resolve(null);
    var name = cleanName(data && data.name);
    if (!name) return Promise.resolve(null);

    var id = newId("h");
    var maxOrder = -1;
    cache.habits.forEach(function (h) { if (h.order > maxOrder) maxOrder = h.order; });

    var row = {
      user_id: uid,
      id: id,
      name: name,
      emoji: String((data && data.emoji) || "").slice(0, 4),
      color: String((data && data.color) || "#22c55e"),
      order: maxOrder + 1,
      archived: false
    };

    // Pintado optimista: la fila aparece al instante.
    cache.habits = cache.habits.concat([mapHabit(row)]);
    emit("habits", cache.habits);

    return client.from("habits").insert(row).then(function (res) {
      if (res.error) {
        cache.habits = cache.habits.filter(function (h) { return h.id !== id; });
        emit("habits", cache.habits);
        reportError(res.error, "crear el hábito");
        return null;
      }
      return id;
    });
  }

  function updateHabit(habitId, patch) {
    if (!client || !uid || !habitId) return Promise.resolve(false);
    var fields = {};
    if (patch && patch.name !== undefined) {
      var n = cleanName(patch.name);
      if (!n) return Promise.resolve(false);
      fields.name = n;
    }
    if (patch && patch.emoji !== undefined) fields.emoji = String(patch.emoji).slice(0, 4);
    if (patch && patch.color !== undefined) fields.color = String(patch.color);
    if (patch && patch.order !== undefined) fields.order = patch.order;
    if (patch && patch.archived !== undefined) fields.archived = !!patch.archived;
    if (!Object.keys(fields).length) return Promise.resolve(true);

    cache.habits = cache.habits.map(function (h) {
      if (h.id !== habitId) return h;
      var copy = {};
      Object.keys(h).forEach(function (k) { copy[k] = h[k]; });
      Object.keys(fields).forEach(function (k) { copy[k] = fields[k]; });
      return copy;
    });
    emit("habits", cache.habits);

    return client.from("habits").update(fields).eq("id", habitId).eq("user_id", uid)
      .then(function (res) {
        if (res.error) { reportError(res.error, "guardar el hábito"); fetchHabits(); return false; }
        return true;
      });
  }

  function deleteHabit(habitId) {
    if (!client || !uid || !habitId) return Promise.resolve(false);

    cache.habits = cache.habits.filter(function (h) { return h.id !== habitId; });
    emit("habits", cache.habits);

    // Primero las marcas de todos los meses, luego el hábito.
    return client.from("marks").delete().eq("habit_id", habitId).eq("user_id", uid)
      .then(function () {
        return client.from("habits").delete().eq("id", habitId).eq("user_id", uid);
      })
      .then(function (res) {
        if (res && res.error) { reportError(res.error, "eliminar el hábito"); fetchHabits(); return false; }
        delete cache.marks[habitId];
        emit("marks", cache.marks);
        return true;
      });
  }

  function reorderHabits(ids) {
    if (!client || !uid || !Array.isArray(ids) || !ids.length) return Promise.resolve(false);

    var position = {};
    ids.forEach(function (id, i) { position[id] = i; });
    cache.habits = cache.habits.map(function (h) {
      if (!(h.id in position)) return h;
      var copy = {};
      Object.keys(h).forEach(function (k) { copy[k] = h[k]; });
      copy.order = position[h.id];
      return copy;
    }).sort(function (a, b) { return a.order - b.order; });
    emit("habits", cache.habits);

    var jobs = ids.map(function (id, i) {
      return client.from("habits").update({ order: i }).eq("id", id).eq("user_id", uid);
    });
    return Promise.all(jobs).then(function (results) {
      var bad = results.filter(function (r) { return r && r.error; });
      if (bad.length) { reportError(bad[0].error, "reordenar"); fetchHabits(); return false; }
      return true;
    });
  }

  // Estado deseado de cada fila de marcas mientras viaja a la base de datos.
  var pendingMarks = {};

  function toggleMark(month, habitId, day, value) {
    if (!client || !uid || !month || !habitId || !day) return Promise.resolve();

    var key = month + "|" + habitId;
    var current = pendingMarks[key] || cache.marks[habitId] || {};
    var next = {};
    Object.keys(current).forEach(function (d) { if (current[d] === true) next[d] = true; });
    if (value) next[String(day)] = true; else delete next[String(day)];

    pendingMarks[key] = next;
    if (month === monthKey) {
      cache.marks[habitId] = next;
      emit("marks", cache.marks);
    }

    return writeQueued(key, function () {
      var send = pendingMarks[key];
      return client.from("marks")
        .upsert({ user_id: uid, month: month, habit_id: habitId, days: send },
                { onConflict: "user_id,month,habit_id" })
        .then(function (res) {
          if (res.error) throw res.error;
          // Si nadie volvió a tocarla mientras viajaba, deja de estar pendiente.
          if (pendingMarks[key] === send) delete pendingMarks[key];
        });
    });
  }

  function saveMonth(month, fields, what) {
    if (!client || !uid || !month) return Promise.resolve(false);
    var key = "month|" + month;
    var ok = true;
    return writeQueued(key, function () {
      var row = { user_id: uid, month: month };
      Object.keys(fields).forEach(function (k) { row[k] = fields[k]; });
      return client.from("months").upsert(row, { onConflict: "user_id,month" })
        .then(function (res) {
          if (res.error) { ok = false; throw res.error; }
        });
    }).then(function () { return ok; }, function () { return false; });
  }

  function setNotes(month, text) {
    var value = String(text == null ? "" : text);
    if (month === monthKey) {
      cache.meta = { notes: value, goals: cache.meta.goals };
      emit("meta", cache.meta);
    }
    return saveMonth(month, { notes: value, goals: cache.meta.goals }, "las notas");
  }

  function setGoals(month, goals) {
    var clean = (Array.isArray(goals) ? goals : [])
      .map(function (g) {
        var text = String((g && g.text) || "").trim().slice(0, 140);
        if (!text) return null;
        return { id: String((g && g.id) || newId("g")), text: text, done: !!(g && g.done) };
      })
      .filter(Boolean);

    if (month === monthKey) {
      cache.meta = { notes: cache.meta.notes, goals: clean };
      emit("meta", cache.meta);
    }
    return saveMonth(month, { notes: cache.meta.notes, goals: clean }, "los objetivos");
  }

  function getTheme() {
    var local = null;
    try { local = localStorage.getItem("disciplina:theme"); } catch (e) {}
    if (!client || !uid) return Promise.resolve(local);
    return client.from("prefs").select("theme").maybeSingle().then(function (res) {
      if (res.error || !res.data) return local;
      return res.data.theme || local;
    })["catch"](function () { return local; });
  }

  function setTheme(theme) {
    var value = theme === "light" ? "light" : "dark";
    try { localStorage.setItem("disciplina:theme", value); } catch (e) {}
    if (!client || !uid) return Promise.resolve(value);
    return client.from("prefs").upsert({ user_id: uid, theme: value }, { onConflict: "user_id" })
      .then(function () { return value; })["catch"](function () { return value; });
  }

  /* ---------- exportación ---------- */
  global.AppData = {
    init: init,
    onStatus: function (cb) { return on("status", cb, function () { return lastStatus; }); },
    onHabits: function (cb) { return on("habits", cb, function () { return cache.habits; }); },
    onMarks: function (cb) { return on("marks", cb, function () { return cache.marks; }); },
    onMonthMeta: function (cb) { return on("meta", cb, function () { return cache.meta; }); },
    setMonth: setMonth,
    createHabit: createHabit,
    updateHabit: updateHabit,
    deleteHabit: deleteHabit,
    reorderHabits: reorderHabits,
    toggleMark: toggleMark,
    setNotes: setNotes,
    setGoals: setGoals,
    getTheme: getTheme,
    setTheme: setTheme,
    // extras de lectura, útiles para depurar desde la consola
    getStatus: function () { return lastStatus; },
    getMonth: function () { return monthKey; },
    client: null
  };
})(window);
