/* ui.js — capa de integración.
   Une AppLogic (cálculos puros) con AppData (base de datos remota) y el DOM.
   Es el único archivo que toca el DOM y el único que registra eventos de usuario.

   Las clases y los ganchos siguen exactamente el maquetado de index.html. */
(function () {
  "use strict";

  var L = window.AppLogic;
  var D = window.AppData;

  /* ---------- estado en memoria ---------- */
  var state = {
    monthKey: null,
    habits: [],          // [{id, name, emoji, color, order, archived}]
    marks: {},           // { habitId: { "3": true } }
    meta: { notes: "", goals: [] },
    canWrite: true,
    theme: "dark",
    editingHabitId: null,
    notesTimer: null,
    lastNotesSent: null
  };

  var DEFAULT_COLOR = "#22c55e";

  /* ---------- utilidades DOM ---------- */
  function $(id) { return document.getElementById(id); }

  // Crea un elemento. El texto SIEMPRE entra como textContent: los nombres de
  // hábitos, los objetivos y las notas son datos no confiables.
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null && text !== "") n.textContent = String(text);
    return n;
  }

  function clear(node) { while (node && node.firstChild) node.removeChild(node.firstChild); }

  function setText(id, value) {
    var n = $(id);
    if (n) n.textContent = String(value);
  }

  // Dentro de una <ul>/<ol> los hijos deben ser <li>; en un <div>, <div>.
  function childTag(host) {
    var t = host && host.tagName;
    return (t === "UL" || t === "OL") ? "li" : "div";
  }

  // Estado vacío con la estructura que espera el CSS.
  function emptyState(tag, icon, title, text, extraClass) {
    var n = el(tag, "empty-state" + (extraClass ? " " + extraClass : ""));
    var i = el("span", "empty-state__icon", icon);
    i.setAttribute("aria-hidden", "true");
    n.appendChild(i);
    n.appendChild(el("span", "empty-state__title", title));
    n.appendChild(el("span", "empty-state__text", text));
    return n;
  }

  var toastTimer = null;
  function toast(msg) {
    var t = $("toast");
    if (!t) return;
    t.textContent = msg;
    t.classList.add("is-visible");
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove("is-visible"); }, 2800);
  }

  /* ---------- barra de estado ---------- */
  function renderStatus(st) {
    var bar = $("status-bar");
    if (!bar) return;
    bar.classList.remove("is-error", "is-warn");

    if (!st || st.state === "ready") { bar.hidden = true; return; }

    var msg = st.message || "";
    if (st.state === "loading") {
      msg = msg || "Cargando tus datos…";
    } else if (st.state === "slow") {
      msg = msg || "Los datos tardan en llegar. Sigo intentando; lo que ves puede estar desactualizado.";
      bar.classList.add("is-warn");
    } else if (st.state === "readonly") {
      msg = msg || "Modo solo lectura: no se pueden guardar cambios desde esta vista.";
      bar.classList.add("is-warn");
      state.canWrite = false;
      applyWritePermission();
    } else if (st.state === "error") {
      msg = msg || "No se pudo conectar con la base de datos.";
      bar.classList.add("is-error");
    }

    bar.textContent = msg;
    bar.hidden = false;
  }

  // Desactiva los controles de escritura cuando la vista es de solo lectura.
  function applyWritePermission() {
    var ids = ["btn-add-habit", "btn-add-goal", "goal-input", "notes-input"];
    for (var i = 0; i < ids.length; i++) {
      var n = $(ids[i]);
      if (n) n.disabled = !state.canWrite;
    }
  }

  /* ---------- cabecera de mes ---------- */
  function renderMonthHeader() {
    var p = L.parseMonthKey(state.monthKey);
    setText("month-title", p ? L.monthName(p.month) : "—");
    setText("month-year", p ? p.year : "—");
  }

  function activeHabits() {
    return state.habits.filter(function (h) { return !h.archived; });
  }

  function habitColor(h) { return (h && h.color) || DEFAULT_COLOR; }

  // Día hasta el que tiene sentido medir: hoy si estamos en el mes actual, el
  // mes completo si ya pasó, y 0 si todavía no ha empezado.
  function upToDay(cal) {
    var today = L.todayDay(state.monthKey);
    if (today) return today;
    return state.monthKey < L.todayKey() ? cal.daysInMonth : 0;
  }

  /* ---------- resumen y anillo ---------- */
  function renderSummary(cal) {
    var ids = activeHabits().map(function (h) { return h.id; });
    var o = L.overallStats(state.marks, ids, cal.daysInMonth, upToDay(cal));

    setText("stat-percent", o.percent + "%");
    setText("stat-done", o.done);
    setText("stat-total", o.total);
    setText("stat-streak", o.currentStreak);
    setText("stat-perfect", o.perfectDays);

    // El anillo tiene r=50; la circunferencia se deduce del radio real del SVG
    // para no depender de una constante acordada de antemano.
    var ring = $("ring-value");
    if (ring) {
      var r = parseFloat(ring.getAttribute("r") || "0");
      if (r > 0) {
        var c = 2 * Math.PI * r;
        ring.setAttribute("stroke-dasharray", String(c));
        ring.setAttribute("stroke-dashoffset", String(c * (1 - o.percent / 100)));
      }
    }
  }

  /* ---------- gráfico de progreso diario ---------- */
  function renderDailyChart(cal) {
    var host = $("daily-chart");
    if (!host) return;
    clear(host);

    var ids = activeHabits().map(function (h) { return h.id; });
    var rows = L.dailyPercents(state.marks, ids, cal.daysInMonth);
    var today = L.todayDay(state.monthKey);

    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      var col = el("div", "chart-col");

      var bar = el("div", "chart-bar");
      bar.style.setProperty("--h", r.percent + "%");
      bar.setAttribute("title", "Día " + r.day + ": " + r.percent + "% (" + r.done + "/" + r.total + ")");
      if (L.isToday(state.monthKey, r.day)) bar.classList.add("is-today");
      if (today && r.day > today) bar.classList.add("is-future");
      col.appendChild(bar);

      // Etiqueta cada 5 días para no saturar el eje.
      col.appendChild(el("span", "chart-bar__label", (r.day === 1 || r.day % 5 === 0) ? r.day : ""));
      host.appendChild(col);
    }
  }

  /* ---------- rejilla hábitos × días ---------- */
  function renderGrid(cal) {
    var habits = activeHabits();

    renderGridHead(cal);

    // El maquetado puede traer el estado vacío como elemento propio fuera del
    // scroll (#grid-empty) o esperarlo dentro de #grid-body. Se admiten ambos.
    var ghost = $("grid-empty");
    if (ghost) ghost.hidden = habits.length > 0;

    var body = $("grid-body");
    if (!body) return;
    clear(body);

    if (!habits.length && !ghost) {
      body.appendChild(emptyState(
        "p", "🗓️",
        "Tu mes está en blanco",
        "Crea tu primer hábito con «Nuevo hábito» y empieza a llenar casillas.",
        "empty-state--grid"
      ));
      return;
    }

    var today = L.todayDay(state.monthKey);
    for (var i = 0; i < habits.length; i++) {
      body.appendChild(buildHabitRow(habits[i], i, habits.length, cal, today));
    }
  }

  function renderGridHead(cal) {
    var head = $("grid-head");
    if (!head) return;
    clear(head);

    var w, d;

    // Fila 1: un bloque por semana, con su número de días en --span.
    var rowW = el("div", "grid-head__row grid-head__row--weeks");
    var spacerW = el("div", "grid-row__label grid-head__spacer");
    spacerW.setAttribute("aria-hidden", "true");
    rowW.appendChild(spacerW);

    var trackW = el("div", "grid-track");
    for (w = 0; w < cal.weeks.length; w++) {
      var group = el("div", "grid-head__week", cal.weeks[w].label);
      group.style.setProperty("--span", cal.weeks[w].days.length);
      group.style.setProperty("--days", cal.weeks[w].days.length); // alias admitido por el CSS
      trackW.appendChild(group);
    }
    rowW.appendChild(trackW);
    head.appendChild(rowW);

    // Fila 2: inicial del día sobre el número.
    var rowD = el("div", "grid-head__row grid-head__row--days");
    var spacerD = el("div", "grid-row__label grid-head__spacer", "Hábito / Día");
    spacerD.setAttribute("aria-hidden", "true");
    rowD.appendChild(spacerD);

    var trackD = el("div", "grid-track");
    for (w = 0; w < cal.weeks.length; w++) {
      var week = cal.weeks[w];
      for (d = 0; d < week.days.length; d++) {
        var day = week.days[d];
        var cellD = el("div", "grid-head__day");
        if (d === 0) cellD.classList.add("is-week-start");
        if (day.isWeekend) cellD.classList.add("is-weekend");
        if (L.isToday(state.monthKey, day.day)) cellD.classList.add("is-today");
        cellD.appendChild(el("span", "grid-head__letter", day.letter));
        cellD.appendChild(el("span", "grid-head__num", day.day));
        trackD.appendChild(cellD);
      }
    }
    rowD.appendChild(trackD);
    head.appendChild(rowD);
  }

  function buildHabitRow(habit, index, total, cal, today) {
    var color = habitColor(habit);

    var row = el("div", "grid-row");
    row.setAttribute("data-habit-id", habit.id);

    /* --- columna fija: número, nombre y flechas de orden --- */
    var label = el("div", "grid-row__label");
    label.style.setProperty("--habit-color", color);
    label.appendChild(el("span", "grid-row__num", index + 1));

    var nameBtn = el("button", "grid-row__name");
    nameBtn.type = "button";
    nameBtn.setAttribute("data-action", "edit-habit");
    nameBtn.setAttribute("data-habit-id", habit.id);
    nameBtn.setAttribute("title", "Editar hábito");
    if (habit.emoji) {
      var em = el("span", "grid-row__emoji", habit.emoji);
      em.setAttribute("aria-hidden", "true");
      nameBtn.appendChild(em);
    }
    nameBtn.appendChild(el("span", "grid-row__text", habit.name));
    label.appendChild(nameBtn);

    var moves = el("div", "grid-row__moves");
    moves.appendChild(moveButton("up", habit.id, index === 0));
    moves.appendChild(moveButton("down", habit.id, index === total - 1));
    label.appendChild(moves);

    row.appendChild(label);

    /* --- celdas de los días --- */
    var track = el("div", "grid-track");
    var hm = state.marks[habit.id] || {};
    for (var w = 0; w < cal.weeks.length; w++) {
      var week = cal.weeks[w];
      for (var d = 0; d < week.days.length; d++) {
        track.appendChild(buildCell(habit, color, week.days[d], hm, d === 0, today));
      }
    }
    row.appendChild(track);
    return row;
  }

  function moveButton(dir, habitId, disabled) {
    var b = el("button", "grid-row__move", dir === "up" ? "▲" : "▼");
    b.type = "button";
    b.disabled = !!disabled || !state.canWrite;
    b.setAttribute("data-action", "move-" + dir);
    b.setAttribute("data-habit-id", habitId);
    b.setAttribute("aria-label", dir === "up" ? "Subir hábito" : "Bajar hábito");
    return b;
  }

  function buildCell(habit, color, day, habitMarks, isWeekStart, today) {
    var done = habitMarks[String(day.day)] === true;
    var c = el("button", "cell");
    c.type = "button";
    c.style.setProperty("--habit-color", color);
    c.setAttribute("data-action", "toggle");
    c.setAttribute("data-habit-id", habit.id);
    c.setAttribute("data-day", String(day.day));
    c.setAttribute("aria-pressed", done ? "true" : "false");
    c.setAttribute("aria-label", habit.name + ", día " + day.day + (done ? ", cumplido" : ", sin marcar"));
    if (done) c.classList.add("is-done");
    if (isWeekStart) c.classList.add("is-week-start");
    if (day.isWeekend) c.classList.add("is-weekend");
    if (L.isToday(state.monthKey, day.day)) c.classList.add("is-today");
    if (today && day.day > today) c.classList.add("is-future");
    c.disabled = !state.canWrite;
    return c;
  }

  /* ---------- progreso por hábito ---------- */
  function renderHabitProgress(cal) {
    var host = $("habit-progress");
    if (!host) return;
    clear(host);

    var habits = activeHabits();
    if (!habits.length) {
      host.appendChild(emptyState(
        childTag(host), "📊",
        "Nada que medir todavía",
        "Cuando tengas hábitos, aquí verás el porcentaje y los días cumplidos de cada uno."
      ));
      return;
    }

    var upto = upToDay(cal);
    for (var i = 0; i < habits.length; i++) {
      var h = habits[i];
      var s = L.habitStats(state.marks[h.id] || {}, cal.daysInMonth, upto);

      var row = el(childTag(host), "progress-row");

      var name = el("div", "progress-row__name");
      if (h.emoji) {
        var em = el("span", "progress-row__emoji", h.emoji);
        em.setAttribute("aria-hidden", "true");
        name.appendChild(em);
      }
      name.appendChild(el("span", "progress-row__text", h.name));
      row.appendChild(name);

      var bar = el("div", "bar");
      var fill = el("div", "bar__fill");
      fill.style.setProperty("--w", s.percent + "%");
      fill.style.setProperty("--habit-color", habitColor(h));
      bar.appendChild(fill);
      row.appendChild(bar);

      row.appendChild(el("div", "progress-row__pct", s.percent + "%"));
      row.appendChild(el("div", "progress-row__count", s.done + " / " + s.total));

      var streak = el("div", "progress-row__streak", "🔥 " + s.currentStreak);
      streak.setAttribute("title", "Racha actual: " + s.currentStreak + " días · Mejor racha del mes: " + s.bestStreak);
      row.appendChild(streak);

      host.appendChild(row);
    }
  }

  /* ---------- objetivos del mes ---------- */
  function renderGoals() {
    var host = $("goals-list");
    if (!host) return;
    clear(host);

    var goals = Array.isArray(state.meta.goals) ? state.meta.goals : [];
    if (!goals.length) {
      host.appendChild(emptyState(
        childTag(host), "🎯",
        "Sin objetivos este mes",
        "Escribe abajo lo que quieres lograr y pulsa «Añadir»."
      ));
      return;
    }

    for (var i = 0; i < goals.length; i++) {
      var g = goals[i];
      var li = el("li", "goal" + (g.done ? " is-done" : ""));
      li.setAttribute("data-goal-id", g.id);

      var cb = document.createElement("input");
      cb.type = "checkbox";
      cb.className = "goal__check";
      cb.checked = !!g.done;
      cb.id = "goal-cb-" + g.id;
      cb.disabled = !state.canWrite;
      cb.setAttribute("data-action", "toggle-goal");
      cb.setAttribute("data-goal-id", g.id);
      li.appendChild(cb);

      var lab = el("label", "goal__text", g.text);
      lab.setAttribute("for", cb.id);
      li.appendChild(lab);

      var del = el("button", "goal__delete", "✕");
      del.type = "button";
      del.disabled = !state.canWrite;
      del.setAttribute("data-action", "delete-goal");
      del.setAttribute("data-goal-id", g.id);
      del.setAttribute("aria-label", "Eliminar objetivo");
      li.appendChild(del);

      host.appendChild(li);
    }
  }

  /* ---------- notas ---------- */
  function renderNotes() {
    var ta = $("notes-input");
    if (!ta) return;
    // No pisar lo que el usuario está escribiendo ahora mismo.
    if (document.activeElement === ta) return;
    var incoming = state.meta.notes || "";
    if (ta.value !== incoming) ta.value = incoming;
  }

  /* ---------- repintado completo ---------- */
  var renderQueued = false;
  function render() {
    if (renderQueued) return;
    renderQueued = true;
    // Agrupa varias llegadas de snapshot en un solo repintado.
    requestAnimationFrame(function () {
      renderQueued = false;
      if (!state.monthKey) return;
      var cal = L.buildCalendar(state.monthKey);
      if (!cal || !cal.weeks || !cal.weeks.length) return;
      renderMonthHeader();
      renderSummary(cal);
      renderDailyChart(cal);
      renderGrid(cal);
      renderHabitProgress(cal);
      renderGoals();
      renderNotes();
      applyWritePermission();
    });
  }

  /* ---------- navegación de mes ---------- */
  function goToMonth(key) {
    if (!key || key === state.monthKey) return;
    state.monthKey = key;
    state.marks = {};
    state.meta = { notes: "", goals: [] };
    state.lastNotesSent = null;
    D.setMonth(key);
    render();
  }

  /* ---------- diálogo de hábito ---------- */
  function openHabitDialog(habitId) {
    var dlg = $("habit-dialog");
    if (!dlg) return;
    state.editingHabitId = habitId || null;

    var habit = null;
    if (habitId) {
      for (var i = 0; i < state.habits.length; i++) {
        if (state.habits[i].id === habitId) { habit = state.habits[i]; break; }
      }
    }

    var nameInput = $("habit-name");
    var emojiInput = $("habit-emoji");
    if (nameInput) nameInput.value = habit ? habit.name : "";
    if (emojiInput) emojiInput.value = habit ? (habit.emoji || "") : "";
    setColorValue(habit ? habitColor(habit) : ((L.PALETTE && L.PALETTE[0]) || DEFAULT_COLOR));

    // El botón de borrar vuelve siempre a su estado inicial.
    var del = $("habit-delete");
    if (del) {
      del.hidden = !habit;
      del.removeAttribute("data-confirm");
      del.textContent = "Eliminar";
    }

    var title = $("habit-dialog-title");
    if (title) title.textContent = habit ? "Editar hábito" : "Nuevo hábito";

    if (typeof dlg.showModal === "function") { if (!dlg.open) dlg.showModal(); }
    else dlg.setAttribute("open", "");
    if (nameInput) nameInput.focus();
  }

  function closeHabitDialog() {
    var dlg = $("habit-dialog");
    if (!dlg) return;
    if (typeof dlg.close === "function") { if (dlg.open) dlg.close(); }
    else dlg.removeAttribute("open");
    state.editingHabitId = null;
  }

  // El color se elige con un grupo de radios; se admite un input simple de respaldo.
  function getColorValue() {
    var checked = document.querySelector('#habit-dialog input[name="habit-color"]:checked');
    if (checked && checked.value) return checked.value;
    var single = $("habit-color");
    if (single && single.value) return single.value;
    return (L.PALETTE && L.PALETTE[0]) || DEFAULT_COLOR;
  }

  function setColorValue(color) {
    var radios = document.querySelectorAll('#habit-dialog input[name="habit-color"]');
    if (radios.length) {
      var matched = false, i;
      for (i = 0; i < radios.length; i++) {
        var on = String(radios[i].value).toLowerCase() === String(color || "").toLowerCase();
        radios[i].checked = on;
        if (on) matched = true;
      }
      if (!matched && radios[0]) radios[0].checked = true;
      return;
    }
    var single = $("habit-color");
    if (single) single.value = color || DEFAULT_COLOR;
  }

  function saveHabit() {
    var nameInput = $("habit-name");
    var emojiInput = $("habit-emoji");
    var name = L.sanitizeHabitName(nameInput ? nameInput.value : "");
    if (!name) {
      toast("Ponle un nombre al hábito.");
      if (nameInput) nameInput.focus();
      return;
    }

    var payload = {
      name: name,
      emoji: String(emojiInput ? emojiInput.value : "").slice(0, 4),
      color: getColorValue()
    };
    var editing = state.editingHabitId;

    // AppData nunca rechaza: informa del fallo con el valor devuelto.
    Promise.resolve(editing ? D.updateHabit(editing, payload) : D.createHabit(payload))
      .then(function (res) {
        var ok = editing ? res !== false : !!res;
        if (ok) {
          toast(editing ? "Hábito actualizado." : "Hábito creado.");
          closeHabitDialog();
        } else {
          toast("No se pudo guardar el hábito.");
        }
      });
  }

  function deleteHabit() {
    if (!state.editingHabitId) return;
    var id = state.editingHabitId;
    var btn = $("habit-delete");

    // Confirmación en dos pasos en el propio botón, sin confirm() del navegador.
    if (btn && btn.getAttribute("data-confirm") !== id) {
      btn.setAttribute("data-confirm", id);
      btn.textContent = "Pulsa otra vez para eliminar";
      return;
    }

    Promise.resolve(D.deleteHabit(id)).then(function (ok) {
      toast(ok === false ? "No se pudo eliminar." : "Hábito eliminado.");
      closeHabitDialog();
    });
  }

  /* ---------- reordenar ---------- */
  function moveHabit(habitId, dir) {
    var list = activeHabits();
    var idx = -1, i;
    for (i = 0; i < list.length; i++) if (list[i].id === habitId) { idx = i; break; }
    if (idx < 0) return;

    var target = dir === "up" ? idx - 1 : idx + 1;
    if (target < 0 || target >= list.length) return;

    var ids = list.map(function (h) { return h.id; });
    var tmp = ids[idx]; ids[idx] = ids[target]; ids[target] = tmp;

    Promise.resolve(D.reorderHabits(ids)).then(function (ok) {
      if (ok === false) toast("No se pudo reordenar.");
    });
  }

  /* ---------- objetivos ---------- */
  function currentGoals() {
    return Array.isArray(state.meta.goals) ? state.meta.goals : [];
  }

  function saveGoals(goals, failMsg) {
    Promise.resolve(D.setGoals(state.monthKey, goals)).then(function (ok) {
      if (ok === false) toast(failMsg);
    });
  }

  function addGoal() {
    var input = $("goal-input");
    if (!input) return;
    var text = String(input.value || "").trim().slice(0, 140);
    if (!text) return;
    var goals = currentGoals().slice();
    goals.push({ id: L.newId("g"), text: text, done: false });
    input.value = "";
    saveGoals(goals, "No se pudo guardar el objetivo.");
  }

  function toggleGoal(goalId, done) {
    var goals = currentGoals().map(function (g) {
      return g.id === goalId ? { id: g.id, text: g.text, done: !!done } : g;
    });
    saveGoals(goals, "No se pudo guardar el objetivo.");
  }

  function deleteGoal(goalId) {
    var goals = currentGoals().filter(function (g) { return g.id !== goalId; });
    saveGoals(goals, "No se pudo eliminar el objetivo.");
  }

  /* ---------- tema ---------- */
  function applyTheme(theme) {
    state.theme = theme === "light" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", state.theme);
    var b = $("btn-theme");
    if (b) {
      // Si el maquetado trae sus propios iconos, el CSS decide cuál se ve y no
      // hay que tocar el contenido; si no, se escribe el emoji que toca.
      if (!b.querySelector(".btn__icon")) {
        b.textContent = state.theme === "dark" ? "☀️" : "🌙";
      }
      b.setAttribute("aria-label", state.theme === "dark" ? "Cambiar a tema claro" : "Cambiar a tema oscuro");
      b.setAttribute("aria-pressed", state.theme === "light" ? "true" : "false");
    }
  }

  /* ---------- eventos ---------- */
  function wireEvents() {
    // Delegación: un solo listener cubre la rejilla entera y los paneles.
    document.addEventListener("click", function (ev) {
      var t = ev.target;
      if (!t || !t.closest) return;
      var node = t.closest("[data-action]");
      if (!node || node.disabled) return;
      var action = node.getAttribute("data-action");

      if (action === "toggle") {
        ev.preventDefault();
        if (!state.canWrite) return;
        var habitId = node.getAttribute("data-habit-id");
        var day = parseInt(node.getAttribute("data-day"), 10);
        var nowDone = !node.classList.contains("is-done");
        // Respuesta inmediata en pantalla; el snapshot confirma o revierte.
        node.classList.toggle("is-done", nowDone);
        node.setAttribute("aria-pressed", nowDone ? "true" : "false");
        D.toggleMark(state.monthKey, habitId, day, nowDone);
      } else if (action === "edit-habit") {
        openHabitDialog(node.getAttribute("data-habit-id"));
      } else if (action === "move-up") {
        moveHabit(node.getAttribute("data-habit-id"), "up");
      } else if (action === "move-down") {
        moveHabit(node.getAttribute("data-habit-id"), "down");
      } else if (action === "delete-goal") {
        deleteGoal(node.getAttribute("data-goal-id"));
      }
    });

    document.addEventListener("change", function (ev) {
      var t = ev.target;
      if (t && t.getAttribute && t.getAttribute("data-action") === "toggle-goal") {
        toggleGoal(t.getAttribute("data-goal-id"), t.checked);
      }
    });

    bind("btn-prev-month", "click", function () { goToMonth(L.addMonths(state.monthKey, -1)); });
    bind("btn-next-month", "click", function () { goToMonth(L.addMonths(state.monthKey, 1)); });
    bind("btn-today", "click", function () { goToMonth(L.todayKey()); });
    bind("btn-add-habit", "click", function () { openHabitDialog(null); });
    bind("habit-delete", "click", function (ev) { ev.preventDefault(); deleteHabit(); });
    bind("habit-cancel", "click", function (ev) { ev.preventDefault(); closeHabitDialog(); });
    bind("btn-add-goal", "click", function (ev) { ev.preventDefault(); addGoal(); });

    // Guardar es el único submit del formulario del <dialog>.
    var form = $("habit-form");
    if (form) form.addEventListener("submit", function (ev) { ev.preventDefault(); saveHabit(); });

    var dlg = $("habit-dialog");
    if (dlg) dlg.addEventListener("close", function () { state.editingHabitId = null; });

    var goalInput = $("goal-input");
    if (goalInput) goalInput.addEventListener("keydown", function (ev) {
      if (ev.key === "Enter") { ev.preventDefault(); addGoal(); }
    });

    bind("btn-theme", "click", function () {
      var next = state.theme === "dark" ? "light" : "dark";
      applyTheme(next);
      D.setTheme(next);
    });

    // Notas: se guardan 700 ms después de dejar de escribir.
    var notes = $("notes-input");
    if (notes) {
      notes.addEventListener("input", function () {
        if (state.notesTimer) clearTimeout(state.notesTimer);
        state.notesTimer = setTimeout(function () {
          var value = notes.value;
          if (value === state.lastNotesSent) return;
          state.lastNotesSent = value;
          Promise.resolve(D.setNotes(state.monthKey, value)).then(function (ok) {
            if (ok === false) toast("No se pudieron guardar las notas.");
          });
        }, 700);
      });
      notes.addEventListener("blur", function () { renderNotes(); });
    }

    // Atajos: ← → cambian de mes cuando el foco no está en un campo de texto.
    document.addEventListener("keydown", function (ev) {
      var tag = (ev.target && ev.target.tagName) || "";
      if (tag === "INPUT" || tag === "TEXTAREA" || ev.metaKey || ev.ctrlKey || ev.altKey) return;
      if (ev.key === "ArrowLeft") goToMonth(L.addMonths(state.monthKey, -1));
      else if (ev.key === "ArrowRight") goToMonth(L.addMonths(state.monthKey, 1));
    });
  }

  function bind(id, type, fn) {
    var n = $(id);
    if (n) n.addEventListener(type, fn);
  }

  /* ---------- arranque ---------- */
  function boot() {
    if (!L || !D) {
      renderStatus({ state: "error", message: "No se pudo cargar la aplicación." });
      return;
    }

    applyTheme(document.documentElement.getAttribute("data-theme") || "dark");
    state.monthKey = L.todayKey();
    wireEvents();
    renderMonthHeader();
    renderStatus({ state: "loading" });

    D.onStatus(renderStatus);
    D.onHabits(function (habits) {
      state.habits = Array.isArray(habits) ? habits : [];
      render();
    });
    D.onMarks(function (marks) {
      state.marks = (marks && typeof marks === "object") ? marks : {};
      render();
    });
    D.onMonthMeta(function (meta) {
      var m = (meta && typeof meta === "object") ? meta : {};
      state.meta = {
        notes: typeof m.notes === "string" ? m.notes : "",
        goals: Array.isArray(m.goals) ? m.goals : []
      };
      render();
    });

    Promise.resolve(D.init()).then(function (res) {
      if (!res || !res.ok) {
        // Si la capa de datos ya explicó qué pasa (falta configuración, no hay
        // sesión…), se respeta su mensaje; solo se pone uno genérico si calló.
        var bar = $("status-bar");
        var alreadyExplained = bar && !bar.hidden && String(bar.textContent || "").trim();
        if (!alreadyExplained) {
          renderStatus({
            state: "error",
            message: "Sin conexión con la base de datos. No se pueden cargar ni guardar tus hábitos."
          });
        }
        state.canWrite = false;
        applyWritePermission();
        render();
        return;
      }
      state.canWrite = res.canWrite !== false;
      D.setMonth(state.monthKey);
      Promise.resolve(D.getTheme()).then(function (t) { if (t) applyTheme(t); });
      render();
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }

  window.AppUI = { render: render, goToMonth: goToMonth, state: state };
})();
