/* Desmon — vanilla JS frontend */

const state = {
  tasks: [],
  settings: {},
  email: "",
  view: "today",
  filters: { today: "all", all: "all" },
  searches: { today: "", all: "" },
  editingId: null,
  aiEnabled: false,
  focusIndex: -1,
  navIds: [],
  listFilter: null,
  openNotes: new Set(),
  chordArmed: false,
  chordTimer: null,
  heatmap: null,
  pomo: { taskId: null, running: false, remaining: 25 * 60, timer: null, title: "" },
  shutdownItems: [],
  shutdownIdx: 0,
};

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

let _toastTimer = null;
let _toastCountdown = null;
let _undoFn = null;

function toast(msg, isError = false) {
  const el = $("#toast");
  $("#toast-msg").textContent = msg;
  $("#toast-undo").hidden = true;
  _undoFn = null;
  el.classList.toggle("error", isError);
  el.hidden = false;
  clearTimeout(_toastTimer);
  clearInterval(_toastCountdown);
  _toastTimer = setTimeout(() => (el.hidden = true), 2600);
}

function showUndoToast(msg, undoFn, ms = 5000) {
  const el = $("#toast");
  const btn = $("#toast-undo");
  $("#toast-msg").textContent = msg;
  btn.hidden = false;
  btn.textContent = `Undo (${Math.ceil(ms / 1000)}s)`;
  _undoFn = undoFn;
  el.classList.remove("error");
  el.hidden = false;
  clearTimeout(_toastTimer);
  clearInterval(_toastCountdown);
  const end = Date.now() + ms;
  _toastCountdown = setInterval(() => {
    const left = Math.max(0, Math.ceil((end - Date.now()) / 1000));
    btn.textContent = `Undo (${left}s)`;
  }, 250);
  _toastTimer = setTimeout(() => {
    el.hidden = true;
    clearInterval(_toastCountdown);
    _undoFn = null;
  }, ms);
}

async function api(path, opts = {}) {
  const res = await fetch(path, {
    headers: { "Content-Type": "application/json" },
    ...opts,
  });
  if (res.status === 401) {
    window.location.href = "/login";
    return null;
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

function patchTask(id, body) {
  return api(`/api/tasks/${id}`, { method: "PATCH", body: JSON.stringify(body) });
}

function replaceTask(updated) {
  const i = state.tasks.findIndex((t) => t.id === updated.id);
  if (i >= 0) state.tasks[i] = updated;
  else state.tasks.unshift(updated);
}

function removeTask(id) {
  state.tasks = state.tasks.filter((t) => t.id !== id);
}

/* ---------- Date helpers ---------- */

function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function nowIso() {
  return new Date().toISOString().slice(0, 19);
}

function dueGroup(t) {
  if (!t.due_date) return "backlog";
  if (t.due_date <= todayStr()) return "today";
  return "upcoming";
}

function fmtDue(t) {
  if (!t.due_date) return "";
  const today = todayStr();
  const tomorrow = new Date(Date.now() + 86400000);
  const tmr = `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, "0")}-${String(tomorrow.getDate()).padStart(2, "0")}`;
  const overdue = !t.completed && t.due_date < today;
  let label;
  if (t.due_date === today) label = "Today";
  else if (t.due_date === tmr) label = "Tomorrow";
  else label = new Date(t.due_date + "T00:00").toLocaleDateString(undefined, { month: "short", day: "numeric" });
  if (t.due_time) label += ` · ${t.due_time}`;
  return `<span class="${overdue ? "overdue" : ""}">${esc(label)}${overdue ? " (overdue)" : ""}</span>`;
}

function fmtRemind(iso) {
  const d = new Date(iso.length === 16 ? iso + ":00" : iso);
  return d.toLocaleString(undefined, {
    month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
  });
}

const PRIO_LABEL = { high: "HIGH", medium: "MED", low: "LOW" };

function prioDot(p) {
  const label = PRIO_LABEL[p] || p.toUpperCase();
  return `<span class="prio-badge prio-${esc(p)}" title="${esc(p)} priority">${esc(label)}</span>`;
}

function fmtDur(min) {
  if (!min || min <= 0) return "";
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h ? (m ? `${h}h ${m}m` : `${h}h`) : `${m}m`;
}

const LIST_COLORS = ["#22C55E", "#F59E0B", "#F87171", "#777777"];

function listColor(name) {
  let h = 0;
  for (const c of String(name)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return LIST_COLORS[h % LIST_COLORS.length];
}

function inList(t) {
  return !state.listFilter || t.list_name === state.listFilter;
}

function ageDays(t) {
  const ref = t.updated_at || t.created_at;
  if (!ref) return 0;
  return Math.floor((Date.now() - new Date(ref).getTime()) / 86400000);
}

function parseInlineClient(raw) {
  let title = raw;
  let listName = null;
  let durationMin = null;
  const hm = title.match(/#([\w-]+)/);
  if (hm) {
    listName = hm[1].toLowerCase();
    title = title.replace(hm[0], " ");
  }
  const dm = title.match(/\b(\d+(?:\.\d+)?)(min|mins|m|hrs|hr|h)\b/i);
  if (dm) {
    const v = parseFloat(dm[1]);
    durationMin = Math.round(v * (dm[2].toLowerCase().startsWith("h") ? 60 : 1));
    title = title.replace(dm[0], " ");
  }
  return {
    title: title.replace(/\s{2,}/g, " ").trim(),
    list_name: listName,
    duration_min: durationMin,
  };
}

/* ---------- Task row rendering ---------- */

function normDateTime(v) {
  if (!v) return null;
  return v.length === 16 ? v + ":00" : v;
}

function taskEditForm(t) {
  return `
    <form class="task-edit" data-id="${t.id}">
      <input type="text" name="title" value="${esc(t.title)}" required autocomplete="off" />
      <select name="priority">
        <option value="low" ${t.priority === "low" ? "selected" : ""}>Low</option>
        <option value="medium" ${t.priority === "medium" ? "selected" : ""}>Medium</option>
        <option value="high" ${t.priority === "high" ? "selected" : ""}>High</option>
      </select>
      <input type="date" name="due_date" value="${esc(t.due_date || "")}" title="Due date" />
      <input type="time" name="due_time" value="${esc(t.due_time || "")}" title="Due time" />
      <input type="datetime-local" name="remind_at" value="${esc((t.remind_at || "").slice(0, 16))}" title="Remind at" />
      <input type="text" name="list_name" value="${esc(t.list_name || "")}" placeholder="#list" title="List name" />
      <input type="number" name="duration_min" value="${t.duration_min || ""}" placeholder="min" title="Duration (minutes)" min="0" step="5" />
      <div class="edit-chips">
        <button type="button" class="chip" data-chip="today">Today</button>
        <button type="button" class="chip" data-chip="tomorrow">Tomorrow</button>
        <button type="button" class="chip" data-chip="nextweek">Next Week</button>
        ${state.aiEnabled ? `<button type="button" class="chip ai" data-action="breakdown" data-id="${t.id}">✨ Break down</button>` : ""}
      </div>
      <div class="task-actions">
        <button type="submit" class="btn-mini save">Save</button>
        <button type="button" class="btn-mini" data-action="edit-cancel" data-id="${t.id}">Cancel</button>
      </div>
    </form>`;
}

function taskRow(t, opts = {}) {
  if (state.editingId === t.id) return taskEditForm(t);
  const meta = [];
  const due = fmtDue(t);
  if (due) meta.push(due);
  if (t.remind_at && !t.completed) meta.push(`<span>🔔 ${esc(fmtRemind(t.remind_at))}</span>`);
  if (t.duration_min) meta.push(`<span class="dur">${esc(fmtDur(t.duration_min))}</span>`);
  if (t.list_name) meta.push(`<span class="list-tag"><span class="list-dot" style="background:${listColor(t.list_name)}"></span>${esc(t.list_name)}</span>`);
  if (!t.completed && !t.due_date) {
    const age = ageDays(t);
    if (age > 14) meta.push(`<span class="age-badge${age > 30 ? " old" : ""}">${age}d old</span>`);
  }
  if (t.completed && t.completed_at) {
    const d = new Date(t.completed_at);
    meta.push(`<span>Done ${d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</span>`);
  }

  let actions = `<button class="btn-mini" data-action="edit" data-id="${t.id}">Edit</button>`;
  const notesOpen = state.openNotes.has(t.id);
  actions += `<button class="btn-mini btn-icon" data-action="notes" data-id="${t.id}" title="Notes">${notesOpen ? "−" : "+"}</button>`;
  if (t.completed) {
    actions += `<button class="btn-mini" data-action="restore" data-id="${t.id}">Restore</button>`;
  } else {
    actions += `
      <button class="btn-mini" data-action="snooze" data-id="${t.id}">Snooze</button>
      <button class="btn-mini" data-action="dismiss" data-id="${t.id}">Dismiss</button>
      <button class="btn-mini danger" data-action="delete" data-id="${t.id}">Delete</button>`;
  }

  const notesDrawer = notesOpen
    ? `<div class="task-notes"><textarea data-id="${t.id}" placeholder="Notes (markdown ok)…">${esc(t.notes || "")}</textarea></div>`
    : "";

  return `
    <div class="task-item">
      <div class="task-row ${t.completed ? "completed" : ""} ${state.pomo.taskId === t.id ? "focus-row" : ""}" data-id="${t.id}" draggable="true">
        <button class="checkbox ${t.completed ? "checked" : ""}" data-action="toggle" data-id="${t.id}" aria-label="Toggle complete"></button>
        ${prioDot(t.priority)}
        <div class="task-body">
          <div class="task-title">${esc(t.title)}</div>
          ${meta.length ? `<div class="task-meta">${meta.join("")}</div>` : ""}
        </div>
        <div class="task-actions">${actions}</div>
      </div>
      ${notesDrawer}
    </div>`;
}

function passesFilters(t, filter, search) {
  if (search && !t.title.toLowerCase().includes(search)) return false;
  switch (filter) {
    case "high": return t.priority === "high";
    case "active": return !t.completed;
    case "completed": return t.completed;
    default: return true;
  }
}

function posSort(a, b) {
  return (a.position || 0) - (b.position || 0) || b.id - a.id;
}

function todayTasksOpen() {
  const today = todayStr();
  return activeTasks().filter((t) => !t.due_date || t.due_date <= today);
}

/* ---------- Views ---------- */

function activeTasks() {
  return state.tasks.filter((t) => !t.completed);
}

function renderToday() {
  const q = state.searches.today.toLowerCase();
  const filter = state.filters.today;
  const tasks = todayTasksOpen()
    .filter((t) => inList(t))
    .filter((t) => passesFilters(t, filter, q))
    .sort(posSort);
  $("#list-today").innerHTML = tasks.map((t) => taskRow(t)).join("");
  $("#empty-today").hidden = tasks.length > 0;
}

function renderAll() {
  const q = state.searches.all.toLowerCase();
  const filter = state.filters.all;
  const showCompleted = state.settings.show_completed || filter === "completed";
  const groups = { today: [], upcoming: [], backlog: [] };
  for (const t of state.tasks) {
    if (t.completed && !showCompleted) continue;
    if (!inList(t)) continue;
    if (!passesFilters(t, filter, q)) continue;
    groups[dueGroup(t)].push(t);
  }
  Object.values(groups).forEach((g) => g.sort(posSort));

  const names = { today: "TODAY", upcoming: "UPCOMING", backlog: "BACKLOG" };
  $("#groups-all").innerHTML = Object.entries(groups)
    .map(([key, list]) => `
      <h2 class="group-title">${names[key]}</h2>
      <div class="task-list">${list.map((t) => taskRow(t)).join("")}</div>
      ${list.length === 0 ? `<div class="empty">No tasks.</div>` : ""}`)
    .join("");
}

function renderReminders() {
  const now = nowIso();
  const rem = activeTasks()
    .filter((t) => t.remind_at && inList(t))
    .sort((a, b) => a.remind_at.localeCompare(b.remind_at));
  const overdue = rem.filter((t) => (t.remind_at + ":00").slice(0, 19) < now || t.remind_at < now);
  const upcoming = rem.filter((t) => !overdue.includes(t));

  const row = (t) => `
    <div class="task-row" data-id="${t.id}">
      <span class="reminder-bell">🔔</span>
      ${prioDot(t.priority)}
      <div class="task-body">
        <div class="task-title">${esc(t.title)}</div>
        <div class="task-meta"><span class="${overdue.includes(t) ? "overdue" : ""}">${esc(fmtRemind(t.remind_at))}</span></div>
      </div>
      <div class="task-actions">
        <button class="btn-mini" data-action="snooze" data-id="${t.id}">Snooze</button>
        <button class="btn-mini" data-action="dismiss" data-id="${t.id}">Dismiss</button>
        <button class="btn-mini danger" data-action="delete" data-id="${t.id}">Delete</button>
      </div>
    </div>`;

  $("#list-overdue").innerHTML = overdue.map(row).join("");
  $("#list-upcoming").innerHTML = upcoming.map(row).join("");
  $("#empty-overdue").hidden = overdue.length > 0;
  $("#empty-upcoming").hidden = upcoming.length > 0;
}

function renderCompleted() {
  const list = state.tasks
    .filter((t) => t.completed && inList(t))
    .sort((a, b) => (b.completed_at || "").localeCompare(a.completed_at || ""));
  $("#list-completed").innerHTML = list.map((t) => taskRow(t)).join("");
  $("#empty-completed").hidden = list.length > 0;
  $("#completed-sub").textContent = `${list.length} completed task${list.length === 1 ? "" : "s"}.`;
  renderHeatmap();
}

function renderHeatmap() {
  const el = $("#heatmap");
  if (!el || !state.heatmap) return;
  const days = state.heatmap;
  const cells = [];
  const end = new Date();
  end.setHours(0, 0, 0, 0);
  const start = new Date(end.getTime() - 111 * 86400000);
  // align start to Sunday (GitHub-style columns = weeks)
  start.setDate(start.getDate() - start.getDay());
  for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const c = days[iso] || 0;
    const lvl = c === 0 ? 0 : c === 1 ? 1 : c <= 3 ? 2 : 3;
    cells.push(`<span class="hm-cell lvl-${lvl}" title="${iso}: ${c} completion${c === 1 ? "" : "s"}"></span>`);
  }
  el.innerHTML = `<div class="hm-label">Last 16 weeks</div><div class="hm-grid">${cells.join("")}</div>`;
}

function renderSidebar() {
  const active = activeTasks();
  const todayCount = active.filter((t) => !t.due_date || t.due_date <= todayStr()).length;
  const reminders = active.filter((t) => t.remind_at).length;
  const completed = state.tasks.filter((t) => t.completed);
  const completedToday = completed.filter((t) => t.completed_at && t.completed_at.slice(0, 10) === todayStr());
  const dueToday = active.filter((t) => t.due_date === todayStr()).length;

  $("#count-today").textContent = todayCount;
  $("#count-all").textContent = active.length;
  $("#count-reminders").textContent = reminders;
  $("#count-completed").textContent = completed.length;

  const denom = dueToday + completedToday.length;
  $("#progress-text").textContent = `${completedToday.length} / ${denom} completed`;
  $("#progress-fill").style.width = denom ? `${Math.round((completedToday.length / denom) * 100)}%` : "0%";

  const d = new Date();
  $("#today-date").textContent = d.toLocaleDateString(undefined, {
    weekday: "long", month: "long", day: "numeric",
  });
  const mins = todayTasksOpen().reduce((s, t) => s + (t.duration_min || 0), 0);
  const durTxt = mins ? ` · ${fmtDur(mins)} left` : "";
  $("#today-sub").textContent = `${active.length} active task${active.length === 1 ? "" : "s"}${durTxt} · ${reminders} reminder${reminders === 1 ? "" : "s"}`;
  $("#all-sub").textContent = `${active.length} active · ${completed.length} completed`;

  // LISTS section
  const counts = {};
  for (const t of activeTasks()) {
    if (t.list_name) counts[t.list_name] = (counts[t.list_name] || 0) + 1;
  }
  $("#lists-nav").innerHTML = Object.entries(counts)
    .sort((a, b) => b[1] - a[1])
    .map(([name, n]) => `
      <button class="nav-item list-nav ${state.listFilter === name ? "active" : ""}" data-list="${esc(name)}">
        <span class="nav-label"><span class="list-dot" style="background:${listColor(name)}"></span>${esc(name)}</span>
        <span class="nav-count">${n}</span>
      </button>`)
    .join("");
}

const NAV_VIEWS = ["today", "all", "completed"];

function paintFocus() {
  $$("#view-" + state.view + " .task-row").forEach((el, i) =>
    el.classList.toggle("focused", i === state.focusIndex));
}

function updateNav() {
  if (!NAV_VIEWS.includes(state.view) || state.editingId !== null) {
    state.navIds = [];
    state.focusIndex = -1;
    return;
  }
  state.navIds = $$("#view-" + state.view + " .task-row[data-id]")
    .map((el) => Number(el.dataset.id));
  if (state.focusIndex >= state.navIds.length) state.focusIndex = state.navIds.length - 1;
  if (state.focusIndex < -1) state.focusIndex = -1;
  paintFocus();
}

function render() {
  renderSidebar();
  if (state.view === "today") renderToday();
  else if (state.view === "all") renderAll();
  else if (state.view === "reminders") renderReminders();
  else if (state.view === "completed") renderCompleted();
  else if (state.view === "settings") renderTemplatesSettings();
  renderPresets();
  updateListChips();
  updateNav();
}

/* ---------- v2 helpers ---------- */

function renderPresets() {
  const presets = state.settings.filter_presets || [];
  for (const v of ["today", "all"]) {
    const el = $(`#presets-${v}`);
    if (!el) continue;
    el.innerHTML = presets
      .map((p) => `<button class="pill preset" data-preset="${esc(p.name)}" title="${esc(p.query || "")}">${esc(p.name)}</button>`)
      .join("");
  }
}

function applyPreset(name) {
  const p = (state.settings.filter_presets || []).find((x) => x.name === name);
  if (!p) return;
  const v = state.view === "all" ? "all" : "today";
  state.searches[v] = p.query || "";
  state.filters[v] = p.filter || "all";
  const s = $(`#search-${v}`);
  if (s) s.value = state.searches[v];
  $$("#pills-" + v + " .pill").forEach((el) =>
    el.classList.toggle("active", el.dataset.filter === state.filters[v]));
  render();
}

async function savePreset(view) {
  const name = (prompt("Preset name:") || "").trim();
  if (!name) return;
  const presets = (state.settings.filter_presets || []).filter((p) => p.name !== name);
  presets.push({
    name,
    query: state.searches[view] || "",
    filter: state.filters[view] || "all",
  });
  try {
    const data = await api("/api/settings", {
      method: "POST",
      body: JSON.stringify({ filter_presets: presets }),
    });
    state.settings = data.settings;
    renderPresets();
    toast(`Preset "${name}" saved`);
  } catch (e) {
    toast(e.message, true);
  }
}

async function deletePreset(name) {
  const presets = (state.settings.filter_presets || []).filter((p) => p.name !== name);
  try {
    const data = await api("/api/settings", {
      method: "POST",
      body: JSON.stringify({ filter_presets: presets }),
    });
    state.settings = data.settings;
    renderPresets();
  } catch (e) {
    toast(e.message, true);
  }
}

function updateListChips() {
  for (const v of ["today", "all"]) {
    const el = $(`#list-chip-${v}`);
    if (!el) continue;
    if (state.listFilter && (v === state.view || true)) {
      el.hidden = false;
      el.innerHTML = `LIST: <strong>${esc(state.listFilter)}</strong> <button class="chip" data-clear-list>×</button>`;
    } else {
      el.hidden = true;
    }
  }
}

function clearListFilter() {
  state.listFilter = null;
  render();
}

/* ---------- Reorder ---------- */

function persistOrder(ids) {
  const orders = ids.map((id, i) => ({ id, position: i }));
  api("/api/tasks/reorder", {
    method: "POST",
    body: JSON.stringify({ orders }),
  })
    .then(() => {
      ids.forEach((id, i) => {
        const t = state.tasks.find((x) => x.id === id);
        if (t) t.position = i;
      });
      render();
    })
    .catch((e) => toast(e.message, true));
}

function reorderListFromKeyboard(id, dir) {
  const rowEl = document.querySelector(`.task-row[data-id="${id}"]`);
  const listEl = rowEl && rowEl.closest(".task-list");
  if (!listEl) return;
  const ids = Array.from(listEl.querySelectorAll(".task-row[data-id]"))
    .map((r) => Number(r.dataset.id));
  const i = ids.indexOf(id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= ids.length) return;
  [ids[i], ids[j]] = [ids[j], ids[i]];
  persistOrder(ids);
}

/* ---------- Drag & drop ---------- */

function initDnD() {
  let dragId = null;
  document.addEventListener("dragstart", (e) => {
    const row = e.target.closest(".task-row");
    if (!row || state.editingId !== null) return;
    dragId = Number(row.dataset.id);
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", String(dragId));
  });
  document.addEventListener("dragover", (e) => {
    const row = e.target.closest(".task-row");
    if (!row || dragId === null) return;
    e.preventDefault();
    const rect = row.getBoundingClientRect();
    const before = e.clientY < rect.top + rect.height / 2;
    row.classList.toggle("drop-before", before);
    row.classList.toggle("drop-after", !before);
    row.dataset.dropBefore = before ? "1" : "";
  });
  document.addEventListener("dragleave", (e) => {
    const row = e.target.closest(".task-row");
    if (row) {
      row.classList.remove("drop-before", "drop-after");
      delete row.dataset.dropBefore;
    }
  });
  document.addEventListener("drop", (e) => {
    const row = e.target.closest(".task-row");
    const listEl = e.target.closest(".task-list");
    if (dragId === null || !listEl) return;
    e.preventDefault();
    const scope = listEl;
    let ids = Array.from(scope.querySelectorAll(".task-row[data-id]"))
      .map((r) => Number(r.dataset.id))
      .filter((id) => state.tasks.some((t) => t.id === id));
    ids = ids.filter((id) => id !== dragId);
    let idx = ids.length;
    if (row) {
      const targetId = Number(row.dataset.id);
      const ti = ids.indexOf(targetId);
      idx = ti < 0 ? ids.length : ti + (row.dataset.dropBefore === "1" ? 0 : 1);
    }
    ids.splice(idx, 0, dragId);
    document.querySelectorAll(".drop-before,.drop-after").forEach((el) =>
      el.classList.remove("drop-before", "drop-after"));
    dragId = null;
    persistOrder(ids);
  });
  document.addEventListener("dragend", () => {
    dragId = null;
    document.querySelectorAll(".drop-before,.drop-after").forEach((el) =>
      el.classList.remove("drop-before", "drop-after"));
  });
}

/* ---------- Notes drawer ---------- */

function toggleNotes(id) {
  if (state.openNotes.has(id)) state.openNotes.delete(id);
  else state.openNotes.add(id);
  render();
  const ta = document.querySelector(`.task-notes textarea[data-id="${id}"]`);
  if (ta) ta.focus();
}

function saveNote(textarea) {
  const id = Number(textarea.dataset.id);
  const value = textarea.value;
  const t = state.tasks.find((x) => x.id === id);
  if (t && (t.notes || "") === value) return;
  patchTask(id, { notes: value })
    .then((data) => {
      replaceTask(data.task);
      if (t) t.notes = data.task.notes;
    })
    .catch((e) => toast(e.message, true));
}

/* ---------- Pomodoro / focus ---------- */

function fmtClock(sec) {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function pomoTick() {
  const p = state.pomo;
  if (!p.running) return;
  p.remaining -= 1;
  $("#pomo-time").textContent = fmtClock(Math.max(0, p.remaining));
  const t = state.tasks.find((x) => x.id === p.taskId);
  document.title = `${fmtClock(Math.max(0, p.remaining))} · ${t ? t.title : "Focus"}`;
  if (p.remaining <= 0) {
    stopPomo();
    toast("Focus session complete");
  }
}

function startPomo() {
  const p = state.pomo;
  p.running = true;
  $("#pomo-toggle").textContent = "Pause";
  p.timer = setInterval(pomoTick, 1000);
  pomoTick();
}

function pausePomo() {
  const p = state.pomo;
  p.running = false;
  clearInterval(p.timer);
  $("#pomo-toggle").textContent = "Start";
  document.title = document.title.replace(/^\d{2}:\d{2} · /, "");
}

function stopPomo() {
  const p = state.pomo;
  p.running = false;
  clearInterval(p.timer);
  p.taskId = null;
  p.remaining = 25 * 60;
  document.body.classList.remove("focus-mode");
  $("#pomodoro").hidden = true;
  $("#pomo-time").textContent = "25:00";
  $("#pomo-toggle").textContent = "Start";
  document.title = document.title.replace(/^\d{2}:\d{2} · /, "");
  render();
}

function toggleFocus(id) {
  if (state.pomo.taskId === id && !$("#pomodoro").hidden) {
    stopPomo();
    return;
  }
  const t = state.tasks.find((x) => x.id === id);
  if (!t) return;
  state.pomo.taskId = id;
  state.pomo.remaining = 25 * 60;
  state.pomo.running = false;
  clearInterval(state.pomo.timer);
  document.body.classList.add("focus-mode");
  $("#pomodoro").hidden = false;
  $("#pomo-time").textContent = "25:00";
  $("#pomo-task").textContent = t.title;
  $("#pomo-toggle").textContent = "Start";
  document.title = `Focus · ${t.title}`;
  render();
}

/* ---------- Shutdown ritual ---------- */

function openShutdown() {
  state.shutdownItems = todayTasksOpen().slice();
  state.shutdownIdx = 0;
  renderShutdownList();
  $("#shutdown-modal").hidden = false;
  sessionStorage.setItem("shutdown-dismissed-" + todayStr(), "1");
}

function renderShutdownList() {
  const items = state.shutdownItems;
  $("#shutdown-empty").hidden = items.length > 0;
  $("#shutdown-list").innerHTML = items
    .map((t, i) => `
      <div class="shutdown-row ${i === state.shutdownIdx ? "current" : ""}" data-id="${t.id}">
        <span class="task-title">${esc(t.title)}</span>
        <span class="task-meta">${esc(fmtDue(t) || "no date")}</span>
      </div>`)
    .join("");
}

async function shutdownAction(kind) {
  const t = state.shutdownItems[state.shutdownIdx];
  if (!t) return;
  try {
    if (kind === "m") {
      const d = new Date(Date.now() + 86400000);
      const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      const data = await patchTask(t.id, { due_date: iso });
      replaceTask(data.task);
    } else if (kind === "b") {
      const data = await patchTask(t.id, { due_date: null });
      replaceTask(data.task);
    } else if (kind === "x") {
      const data = await patchTask(t.id, { completed: true });
      replaceTask(data.task);
    }
    state.shutdownItems.splice(state.shutdownIdx, 1);
    if (state.shutdownIdx >= state.shutdownItems.length) state.shutdownIdx = 0;
    renderShutdownList();
    render();
  } catch (e) {
    toast(e.message, true);
  }
}

function handleShutdownKey(e) {
  if ($("#shutdown-modal").hidden) return false;
  const k = (e.key || "").toLowerCase();
  if (k === "escape") {
    $("#shutdown-modal").hidden = true;
    return true;
  }
  if (k === "m" || k === "b" || k === "x") {
    e.preventDefault();
    shutdownAction(k);
    return true;
  }
  return true; // swallow all keys while modal open
}

function maybeShowShutdownBanner() {
  const banner = $("#shutdown-banner");
  if (!banner) return;
  const hour = Number(state.settings.shutdown_hour ?? 18);
  const open = todayTasksOpen().length;
  const dismissed = sessionStorage.getItem("shutdown-dismissed-" + todayStr());
  if (new Date().getHours() >= hour && open > 0 && !dismissed) {
    $("#shutdown-banner-text").textContent =
      `Past ${hour}:00 — ${open} task${open === 1 ? "" : "s"} still open today.`;
    banner.hidden = false;
  } else {
    banner.hidden = true;
  }
}

/* ---------- Templates ---------- */

function parseTemplateLines(text) {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const parts = line.split("|").map((s) => s.trim());
      const title = parts[0] || "";
      const priority = ["low", "medium", "high"].includes((parts[1] || "").toLowerCase())
        ? parts[1].toLowerCase()
        : "medium";
      const dm = (parts[2] || "").match(/(\d+(?:\.\d+)?)/);
      const inline = parseInlineClient(title);
      return {
        title: inline.title || title,
        priority,
        duration_min: dm ? Math.round(parseFloat(dm[1])) : inline.duration_min,
      };
    })
    .filter((it) => it.title);
}

function templateCard(t, inSettings) {
  const items = (t.items || []).map((it) => esc(it.title)).join(" · ");
  return `
    <div class="tpl-card">
      <div class="tpl-head">
        <strong>${esc(t.name)}</strong>
        <span class="task-meta">${(t.items || []).length} tasks</span>
      </div>
      <div class="tpl-items">${items}</div>
      <div class="tpl-actions">
        <button class="btn-mini" data-tpl-apply="${esc(t.id)}">Apply</button>
        ${inSettings ? `<button class="btn-mini danger" data-tpl-del="${esc(t.id)}">Delete</button>` : ""}
      </div>
    </div>`;
}

function renderTemplatesSettings() {
  const el = $("#templates-list");
  if (!el) return;
  const tpls = state.settings.templates || [];
  el.innerHTML = tpls.length
    ? tpls.map((t) => templateCard(t, true)).join("")
    : `<div class="empty" style="padding:12px 0">No templates yet.</div>`;
}

function openTemplatesModal() {
  const body = $("#templates-modal-body");
  const tpls = state.settings.templates || [];
  body.innerHTML = tpls.length
    ? tpls.map((t) => templateCard(t, false)).join("")
    : `<div class="empty">No templates yet — create one in Settings.</div>`;
  $("#templates-modal").hidden = false;
}

async function applyTemplate(id) {
  try {
    const data = await api(`/api/templates/${id}/apply`, { method: "POST" });
    toast(`Added ${data.created} tasks for today`);
    const boot = await api("/api/bootstrap");
    state.tasks = boot.tasks;
    state.settings = boot.settings;
    $("#templates-modal").hidden = true;
    render();
  } catch (e) {
    toast(e.message, true);
  }
}

async function createTemplate() {
  const name = ($("#tpl-name").value || "").trim();
  const items = parseTemplateLines($("#tpl-items").value);
  if (!name || !items.length) {
    toast("Need a name and at least one task line.", true);
    return;
  }
  try {
    await api("/api/templates", {
      method: "POST",
      body: JSON.stringify({ name, items }),
    });
    const boot = await api("/api/bootstrap");
    state.settings = boot.settings;
    $("#tpl-name").value = "";
    $("#tpl-items").value = "";
    renderTemplatesSettings();
    toast("Template saved");
  } catch (e) {
    toast(e.message, true);
  }
}

async function deleteTemplate(id) {
  try {
    await api(`/api/templates/${id}`, { method: "DELETE" });
    const boot = await api("/api/bootstrap");
    state.settings = boot.settings;
    renderTemplatesSettings();
  } catch (e) {
    toast(e.message, true);
  }
}

/* ---------- Digest ---------- */

async function runDigest() {
  $("#digest-body").innerHTML = `<div class="empty">Thinking…</div>`;
  $("#digest-modal").hidden = false;
  try {
    const data = await api("/api/ai/digest", { method: "POST", body: "{}" });
    const col = (title, items, cls) => `
      <div class="digest-col">
        <div class="digest-title ${cls}">${title}</div>
        ${(items || []).map((t) => `<div class="digest-item">${esc(t)}</div>`).join("") || `<div class="task-meta">—</div>`}
      </div>`;
    $("#digest-body").innerHTML =
      col("Must do", data.must_do, "must") +
      col("Defer", data.defer, "defer") +
      col("Drop", data.drop, "drop");
  } catch (e) {
    $("#digest-modal").hidden = true;
    toast(e.message, true);
  }
}

/* ---------- Webhook UI ---------- */

function renderHookUI() {
  const token = state.settings.hook_token || "";
  $("#hook-token").textContent = token ? token.slice(0, 8) + "…" + token.slice(-4) : "not set";
  const base = `${location.origin}/api/hooks/`;
  $("#hook-url").textContent = token ? base + token : "";
  $("#hook-curl").textContent = token
    ? `curl -X POST ${base}${token} \\\n  -H "Content-Type: application/json" \\\n  -d '{"title":"Buy milk","priority":"high","list_name":"groceries","duration_min":15}'`
    : "Generate a token to see the curl example.";
}

async function regenHook() {
  const arr = new Uint8Array(16);
  crypto.getRandomValues(arr);
  const token = Array.from(arr, (b) => b.toString(16).padStart(2, "0")).join("");
  try {
    const data = await api("/api/settings", {
      method: "POST",
      body: JSON.stringify({ hook_token: token }),
    });
    state.settings = data.settings;
    renderHookUI();
    toast("Hook token regenerated — old links stop working");
  } catch (e) {
    toast(e.message, true);
  }
}

/* ---------- Backup / restore ---------- */

async function restoreBackup(file) {
  try {
    const text = await file.text();
    const payload = JSON.parse(text);
    if (!payload || !Array.isArray(payload.tasks)) {
      toast("Not a Desmon backup file.", true);
      return;
    }
    const data = await api("/api/backup/restore", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    toast(`Restored ${data.tasks} tasks`);
    const boot = await api("/api/bootstrap");
    state.tasks = boot.tasks;
    state.settings = boot.settings;
    render();
  } catch (e) {
    toast(e.message || "Restore failed.", true);
  }
}

function switchView(view) {
  state.view = view;
  state.focusIndex = -1;
  document.body.classList.remove("sidebar-open");
  const overlay = $("#drawer-overlay");
  if (overlay) overlay.hidden = true;
  $$(".nav-item").forEach((b) => b.classList.toggle("active", b.dataset.view === view));
  $$(".view").forEach((s) => (s.hidden = s.id !== `view-${view}`));
  render();
}

/* ---------- Settings ---------- */

function applySettingsToUI() {
  const s = state.settings;
  $("#set-default-priority").value = s.default_priority || "medium";
  $("#set-show-completed").checked = !!s.show_completed;
  $("#set-keyboard").checked = !!s.keyboard_shortcuts;
  $("#set-reminder-alerts").checked = !!s.reminder_alerts;
  $("#set-snooze").value = String(s.default_snooze_minutes || 15);
  $("#set-shutdown-hour").value = String(s.shutdown_hour ?? 18);
}

async function saveSetting(key, value) {
  try {
    const data = await api("/api/settings", {
      method: "POST",
      body: JSON.stringify({ [key]: value }),
    });
    state.settings = data.settings;
  } catch (e) {
    toast(e.message, true);
  }
}

/* ---------- Actions ---------- */

function parseQuickTitle(raw) {
  const out = { title: raw.trim(), priority: null, due_date: null };
  const prio = out.title.match(/!high|!med|!medium|!low/i);
  if (prio) {
    const tok = prio[0].toLowerCase();
    out.priority = tok === "!high" ? "high" : tok === "!low" ? "low" : "medium";
    out.title = out.title.replace(prio[0], "").replace(/\s{2,}/g, " ").trim();
  }
  const dayWords = [[/\btoday\b/i, 0], [/\btomorrow\b/i, 1]];
  for (const [re, offset] of dayWords) {
    if (re.test(out.title)) {
      const d = new Date(Date.now() + offset * 86400000);
      out.due_date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      out.title = out.title.replace(re, "").replace(/\s{2,}/g, " ").trim();
      break;
    }
  }
  return out;
}

async function addTask(form) {
  const fd = new FormData(form);
  const rawTitle = (fd.get("title") || "").trim();
  if (!rawTitle) return;
  const parsed = parseQuickTitle(rawTitle);
  const inline = parseInlineClient(parsed.title || rawTitle);
  const title = inline.title || parsed.title || rawTitle;
  const remind = fd.get("remind_at");
  const payload = {
    title,
    priority: parsed.priority || fd.get("priority") || "medium",
    due_date: parsed.due_date || fd.get("due_date") || null,
    due_time: fd.get("due_time") || null,
    remind_at: normDateTime(remind),
    list_name: inline.list_name,
    duration_min: inline.duration_min,
  };
  try {
    const data = await api("/api/tasks", { method: "POST", body: JSON.stringify(payload) });
    replaceTask(data.task);
    form.reset();
    form.querySelector("select").value = state.settings.default_priority || "medium";
    render();
  } catch (e) {
    toast(e.message, true);
  }
}

async function handleRowAction(btn) {
  const id = Number(btn.dataset.id);
  const action = btn.dataset.action;
  const task = state.tasks.find((t) => t.id === id);
  try {
    if (action === "toggle") {
      const wasCompleted = task.completed;
      const data = await patchTask(id, { completed: !wasCompleted });
      replaceTask(data.task);
      if (!wasCompleted) {
        showUndoToast("Task completed", async () => {
          if (!state.tasks.some((t) => t.id === id)) return;
          const d = await patchTask(id, { completed: false });
          replaceTask(d.task);
          render();
        });
      }
    } else if (action === "restore") {
      const data = await patchTask(id, { completed: false });
      replaceTask(data.task);
    } else if (action === "delete") {
      const snapshot = { ...task };
      await api(`/api/tasks/${id}`, { method: "DELETE" });
      removeTask(id);
      showUndoToast("Task deleted", async () => {
        const d = await api("/api/tasks", {
          method: "POST",
          body: JSON.stringify({
            title: snapshot.title,
            priority: snapshot.priority,
            due_date: snapshot.due_date,
            due_time: snapshot.due_time,
            remind_at: snapshot.remind_at,
          }),
        });
        replaceTask(d.task);
        render();
      });
    } else if (action === "snooze") {
      const mins = Number(state.settings.default_snooze_minutes || 15);
      const until = new Date(Date.now() + mins * 60000);
      const iso = until.toISOString().slice(0, 19);
      const data = await patchTask(id, { remind_at: iso });
      replaceTask(data.task);
      toast(`Snoozed ${mins} min`);
    } else if (action === "dismiss") {
      const data = await patchTask(id, { remind_at: null });
      replaceTask(data.task);
    }
    render();
    if (action === "toggle") {
      api("/api/stats/heatmap")
        .then((d) => { state.heatmap = d.days || {}; if (state.view === "completed") renderHeatmap(); })
        .catch(() => {});
    }
  } catch (e) {
    toast(e.message, true);
  }
}

/* ---------- AI helpers ---------- */

async function aiParseIntoForm(btn) {
  const form = btn.closest(".quick-add");
  const titleInput = form.querySelector('input[name="title"]');
  const text = (titleInput.value || "").trim();
  if (!text) {
    titleInput.focus();
    return;
  }
  btn.disabled = true;
  btn.textContent = "…";
  try {
    const parsed = await api("/api/ai/parse", {
      method: "POST",
      body: JSON.stringify({ text }),
    });
    titleInput.value = parsed.title || text;
    if (parsed.priority) form.querySelector('select[name="priority"]').value = parsed.priority;
    if (parsed.due_date) form.querySelector('input[name="due_date"]').value = parsed.due_date;
    if (parsed.due_time) {
      const t = form.querySelector('input[name="due_time"]');
      if (t) t.value = parsed.due_time;
    }
    if (parsed.remind_at) {
      form.querySelector('input[name="remind_at"]').value = parsed.remind_at.slice(0, 16);
    }
    toast("Parsed with AI — review and press Add");
  } catch (e) {
    toast(e.message, true);
  } finally {
    btn.disabled = false;
    btn.textContent = "✨ AI";
  }
}

async function breakdownTask(btn) {
  const id = Number(btn.dataset.id);
  const task = state.tasks.find((t) => t.id === id);
  if (!task) return;
  btn.disabled = true;
  btn.textContent = "…";
  try {
    const data = await api("/api/ai/breakdown", {
      method: "POST",
      body: JSON.stringify({ title: task.title }),
    });
    for (const sub of data.subtasks) {
      const d = await api("/api/tasks", {
        method: "POST",
        body: JSON.stringify({
          title: sub,
          priority: task.priority,
          due_date: task.due_date,
          due_time: task.due_time,
        }),
      });
      replaceTask(d.task);
    }
    toast(`Added ${data.subtasks.length} subtasks`);
    render();
  } catch (e) {
    toast(e.message, true);
  } finally {
    btn.disabled = false;
    btn.textContent = "✨ Break down";
  }
}

/* ---------- Init ---------- */

async function init() {
  let data;
  try {
    data = await api("/api/bootstrap");
  } catch (e) {
    window.location.href = "/login";
    return;
  }
  state.tasks = data.tasks;
  state.settings = data.settings;
  state.email = data.email;
  $("#user-email").textContent = data.email;
  applySettingsToUI();

  // quick-add default priority
  $$(".quick-add select").forEach((sel) => {
    sel.value = state.settings.default_priority || "medium";
  });

  // nav
  $$(".nav-item").forEach((b) =>
    b.addEventListener("click", () => switchView(b.dataset.view))
  );

  // search + pills
  ["today", "all"].forEach((v) => {
    $(`#search-${v}`).addEventListener("input", (e) => {
      state.searches[v] = e.target.value;
      render();
    });
    $(`#pills-${v}`).addEventListener("click", (e) => {
      const pill = e.target.closest(".pill");
      if (!pill) return;
      state.filters[v] = pill.dataset.filter;
      $$("#pills-" + v + " .pill").forEach((p) => p.classList.toggle("active", p === pill));
      render();
    });
    $(`#quick-add-${v}`).addEventListener("submit", (e) => {
      e.preventDefault();
      addTask(e.target);
    });
  });

  // reminders view
  $("#btn-new-reminder").addEventListener("click", () => {
    const form = $("#reminder-form");
    form.hidden = !form.hidden;
    if (!form.hidden) form.querySelector("input[name=title]").focus();
  });
  $("#btn-cancel-reminder").addEventListener("click", () => {
    $("#reminder-form").hidden = true;
    $("#reminder-form").reset();
  });
  $("#reminder-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const title = (fd.get("title") || "").trim();
    const remind = fd.get("remind_at");
    if (!title || !remind) return;
    try {
      const data = await api("/api/tasks", {
        method: "POST",
        body: JSON.stringify({
          title,
          priority: fd.get("priority") || "medium",
          remind_at: normDateTime(remind),
        }),
      });
      replaceTask(data.task);
      e.target.reset();
      e.target.hidden = true;
      render();
    } catch (err) {
      toast(err.message, true);
    }
  });

  // completed view
  const clearCompleted = async () => {
    try {
      await api("/api/tasks/clear-completed", { method: "POST" });
      state.tasks = state.tasks.filter((t) => !t.completed);
      render();
      toast("Completed tasks cleared");
    } catch (e) {
      toast(e.message, true);
    }
  };
  $("#btn-clear-completed").addEventListener("click", clearCompleted);
  $("#btn-clear-completed-settings").addEventListener("click", clearCompleted);

  // export
  $("#btn-export").addEventListener("click", async () => {
    try {
      const res = await fetch("/api/export");
      if (!res.ok) throw new Error("Export failed");
      const blob = await res.blob();
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "desmon-tasks.json";
      a.click();
      URL.revokeObjectURL(a.href);
    } catch (e) {
      toast(e.message, true);
    }
  });

  // settings inputs
  $("#set-default-priority").addEventListener("change", (e) =>
    saveSetting("default_priority", e.target.value));
  $("#set-show-completed").addEventListener("change", (e) =>
    saveSetting("show_completed", e.target.checked));
  $("#set-keyboard").addEventListener("change", (e) =>
    saveSetting("keyboard_shortcuts", e.target.checked));
  $("#set-reminder-alerts").addEventListener("change", (e) =>
    saveSetting("reminder_alerts", e.target.checked));
  $("#set-snooze").addEventListener("change", (e) =>
    saveSetting("default_snooze_minutes", Number(e.target.value)));
  $("#set-shutdown-hour").addEventListener("change", (e) => {
    saveSetting("shutdown_hour", Number(e.target.value));
    state.settings.shutdown_hour = Number(e.target.value);
    maybeShowShutdownBanner();
  });

  // v2: header actions, presets, templates, shutdown, pomodoro, backup
  $("#btn-templates").addEventListener("click", openTemplatesModal);
  $("#btn-digest").addEventListener("click", runDigest);
  $("#btn-shutdown").addEventListener("click", openShutdown);
  $("#btn-shutdown-banner").addEventListener("click", openShutdown);
  $("#pomo-toggle").addEventListener("click", () => {
    if (state.pomo.running) pausePomo(); else startPomo();
  });
  $("#pomo-reset").addEventListener("click", () => {
    pausePomo();
    state.pomo.remaining = 25 * 60;
    $("#pomo-time").textContent = "25:00";
  });
  $("#btn-tpl-add").addEventListener("click", createTemplate);
  $("#btn-hook-gen").addEventListener("click", regenHook);
  ["today", "all"].forEach((v) => {
    $(`#save-preset-${v}`).addEventListener("click", () => savePreset(v));
    $(`#presets-${v}`).addEventListener("contextmenu", (e) => {
      const p = e.target.closest(".preset");
      if (p && confirm(`Delete preset "${p.dataset.preset}"?`)) {
        e.preventDefault();
        deletePreset(p.dataset.preset);
      }
    });
  });

  // backup restore: click + drag/drop
  const drop = $("#restore-drop");
  const fileInput = $("#restore-file");
  drop.addEventListener("click", () => fileInput.click());
  drop.addEventListener("keydown", (e) => { if (e.key === "Enter") fileInput.click(); });
  fileInput.addEventListener("change", () => {
    if (fileInput.files[0]) restoreBackup(fileInput.files[0]);
    fileInput.value = "";
  });
  ["dragover", "dragenter"].forEach((ev) =>
    drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add("over"); }));
  ["dragleave", "drop"].forEach((ev) =>
    drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove("over"); }));
  drop.addEventListener("drop", (e) => {
    const f = e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) restoreBackup(f);
  });

  initDnD();
  renderHookUI();
  api("/api/stats/heatmap")
    .then((d) => { state.heatmap = d.days || {}; if (state.view === "completed") renderHeatmap(); })
    .catch(() => {});
  maybeShowShutdownBanner();

  // reschedule chips inside the edit form
  document.addEventListener("click", (e) => {
    const chip = e.target.closest("[data-chip]");
    if (!chip) return;
    const form = chip.closest(".task-edit");
    if (!form) return;
    const offsets = { today: 0, tomorrow: 1, nextweek: 7 };
    const d = new Date(Date.now() + offsets[chip.dataset.chip] * 86400000);
    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    form.querySelector('input[name="due_date"]').value = iso;
  });

  // delegated row actions
  document.addEventListener("click", (e) => {
    const preset = e.target.closest(".preset");
    if (preset) {
      e.preventDefault();
      applyPreset(preset.dataset.preset);
      return;
    }
    const listNav = e.target.closest(".list-nav");
    if (listNav) {
      state.listFilter = state.listFilter === listNav.dataset.list ? null : listNav.dataset.list;
      if (state.listFilter) switchView("all");
      else render();
      return;
    }
    if (e.target.closest("[data-clear-list]")) {
      clearListFilter();
      return;
    }
    if (e.target.closest("[data-close-modal]")) {
      const modal = e.target.closest(".modal-overlay");
      if (modal) modal.hidden = true;
      return;
    }
    const tplApply = e.target.closest("[data-tpl-apply]");
    if (tplApply) {
      applyTemplate(tplApply.dataset.tplApply);
      return;
    }
    const tplDel = e.target.closest("[data-tpl-del]");
    if (tplDel) {
      deleteTemplate(tplDel.dataset.tplDel);
      return;
    }
    const btn = e.target.closest("[data-action]");
    if (!btn) return;
    const id = Number(btn.dataset.id);
    if (btn.dataset.action === "notes") {
      toggleNotes(id);
      return;
    }
    if (btn.dataset.action === "edit") {
      state.editingId = id;
      render();
      const input = document.querySelector(`.task-edit[data-id="${id}"] input[name=title]`);
      if (input) { input.focus(); input.select(); }
      return;
    }
    if (btn.dataset.action === "edit-cancel") {
      state.editingId = null;
      render();
      return;
    }
    if (btn.dataset.action === "breakdown") {
      breakdownTask(btn);
      return;
    }
    handleRowAction(btn);
  });

  // inline edit submit
  document.addEventListener("submit", async (e) => {
    const form = e.target.closest(".task-edit");
    if (!form) return;
    e.preventDefault();
    const id = Number(form.dataset.id);
    const fd = new FormData(form);
    const title = (fd.get("title") || "").trim();
    if (!title) return;
    try {
      const data = await patchTask(id, {
        title,
        priority: fd.get("priority"),
        due_date: fd.get("due_date") || null,
        due_time: fd.get("due_time") || null,
        remind_at: normDateTime(fd.get("remind_at")),
        list_name: fd.get("list_name") || null,
        duration_min: fd.get("duration_min") ? Number(fd.get("duration_min")) : null,
      });
      replaceTask(data.task);
      state.editingId = null;
      render();
    } catch (err) {
      toast(err.message, true);
    }
  });

  // keyboard shortcuts
  document.addEventListener("keydown", (e) => {
    const tag = document.activeElement?.tagName;
    const typing = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
    const modal = $("#help-modal");

    if (handleShutdownKey(e)) return;

    if (e.key === "Escape") {
      if (modal && !modal.hidden) { modal.hidden = true; return; }
      if (state.editingId !== null) { state.editingId = null; render(); return; }
      if (typing) { document.activeElement.blur(); return; }
    }
    if (e.metaKey || e.ctrlKey || e.altKey) {
      // Alt+Arrow reorder is handled below; swallow other modified keys
      if (!(e.altKey && !e.metaKey && !e.ctrlKey &&
            (e.key === "ArrowUp" || e.key === "ArrowDown") && !typing &&
            NAV_VIEWS.includes(state.view) && state.editingId === null &&
            state.navIds.length)) return;
    }
    if (e.key === "?" && !typing && !e.metaKey && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      if (modal) modal.hidden = !modal.hidden;
      return;
    }
    if ($$(".modal-overlay:not([hidden])").length) return;
    if (!state.settings.keyboard_shortcuts) return;

    // Alt + ArrowUp/Down: reorder focused task within its list
    if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      const id = state.navIds[state.focusIndex];
      if (id !== undefined) {
        e.preventDefault();
        reorderListFromKeyboard(id, e.key === "ArrowUp" ? -1 : 1);
      }
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return;

    // Two-key chords: g then t/a/r/c/s
    if (state.chordArmed) {
      state.chordArmed = false;
      clearTimeout(state.chordTimer);
      const map = { t: "today", a: "all", r: "reminders", c: "completed", s: "settings" };
      const v = map[(e.key || "").toLowerCase()];
      e.preventDefault();
      if (v) switchView(v);
      return;
    }
    if ((e.key === "g" || e.key === "G") && !typing) {
      e.preventDefault();
      state.chordArmed = true;
      state.chordTimer = setTimeout(() => { state.chordArmed = false; }, 800);
      return;
    }

    if (e.key === "/" && !typing) {
      e.preventDefault();
      const input = $(`#search-${state.view}`) || $("#search-today");
      if (input) input.focus();
    } else if ((e.key === "n" || e.key === "N") && !typing) {
      const input = $(`#quick-add-${state.view} input[name=title]`) || $("#quick-add-today input[name=title]");
      if (input) {
        e.preventDefault();
        input.focus();
      }
    } else if (!typing && NAV_VIEWS.includes(state.view) && state.navIds.length) {
      const last = state.navIds.length - 1;
      const focusedId = state.navIds[state.focusIndex];
      const focusedTask = state.tasks.find((t) => t.id === focusedId);
      if (e.key === "j" || e.key === "ArrowDown") {
        e.preventDefault();
        state.focusIndex = Math.min(state.focusIndex + 1, last);
        paintFocus();
      } else if (e.key === "k" || e.key === "ArrowUp") {
        e.preventDefault();
        state.focusIndex = Math.max(state.focusIndex - 1, -1);
        paintFocus();
      } else if (e.key === "Enter") {
        const id = state.navIds[state.focusIndex];
        if (id !== undefined) {
          e.preventDefault();
          state.editingId = id;
          render();
          const input = document.querySelector(`.task-edit[data-id="${id}"] input[name=title]`);
          if (input) { input.focus(); input.select(); }
        }
      } else if (e.key === "x" || e.key === " ") {
        const id = state.navIds[state.focusIndex];
        if (id !== undefined) {
          e.preventDefault();
          handleRowAction({ dataset: { action: "toggle", id: String(id) } });
        }
      } else if ((e.key === "1" || e.key === "2" || e.key === "3") && focusedTask) {
        e.preventDefault();
        const offsets = { "1": 0, "2": 1, "3": 7 };
        const d = new Date(Date.now() + offsets[e.key] * 86400000);
        const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
        const prev = focusedTask.due_date;
        patchTask(focusedTask.id, { due_date: iso }).then((data) => {
          replaceTask(data.task);
          render();
          showUndoToast(`Due ${e.key === "1" ? "today" : e.key === "2" ? "tomorrow" : "next week"}`, async () => {
            const d2 = await patchTask(focusedTask.id, { due_date: prev });
            replaceTask(d2.task);
            render();
          });
        }).catch((err) => toast(err.message, true));
      } else if ((e.key === "p" || e.key === "P") && focusedTask) {
        e.preventDefault();
        const cycle = { low: "medium", medium: "high", high: "low" };
        const prev = focusedTask.priority;
        patchTask(focusedTask.id, { priority: cycle[prev] || "medium" }).then((data) => {
          replaceTask(data.task);
          render();
          showUndoToast(`Priority → ${data.task.priority}`, async () => {
            const d2 = await patchTask(focusedTask.id, { priority: prev });
            replaceTask(d2.task);
            render();
          });
        }).catch((err) => toast(err.message, true));
      } else if ((e.key === "e" || e.key === "E") && focusedTask) {
        e.preventDefault();
        toggleNotes(focusedTask.id);
      } else if ((e.key === "f" || e.key === "F") && focusedTask) {
        e.preventDefault();
        toggleFocus(focusedTask.id);
      }
    }
  });

  // notes textarea: Cmd/Ctrl+Enter saves, blur autosaves
  document.addEventListener("keydown", (e) => {
    if (e.target.matches && e.target.matches(".task-notes textarea") &&
        (e.metaKey || e.ctrlKey) && e.key === "Enter") {
      e.preventDefault();
      e.target.blur();
    }
  });
  document.addEventListener("focusout", (e) => {
    if (e.target.matches && e.target.matches(".task-notes textarea")) {
      saveNote(e.target);
    }
  });

  // undo toast
  $("#toast-undo").addEventListener("click", async () => {
    const fn = _undoFn;
    _undoFn = null;
    $("#toast").hidden = true;
    clearTimeout(_toastTimer);
    clearInterval(_toastCountdown);
    if (fn) {
      try { await fn(); } catch (err) { toast(err.message, true); }
    }
  });

  // help modal
  const helpModal = $("#help-modal");
  $("#btn-shortcuts").addEventListener("click", () => { helpModal.hidden = false; });
  $("#btn-close-help").addEventListener("click", () => { helpModal.hidden = true; });
  helpModal.addEventListener("click", (e) => {
    if (e.target === helpModal) helpModal.hidden = true;
  });

  // mobile drawer
  $("#btn-menu").addEventListener("click", () => {
    document.body.classList.add("sidebar-open");
    $("#drawer-overlay").hidden = false;
  });
  $("#drawer-overlay").addEventListener("click", () => {
    document.body.classList.remove("sidebar-open");
    $("#drawer-overlay").hidden = true;
  });

  // AI status → reveal buttons
  api("/api/ai/status")
    .then((d) => {
      state.aiEnabled = !!d.enabled;
      if (state.aiEnabled) {
        ["today", "all"].forEach((v) => {
          const b = $(`#ai-parse-${v}`);
          if (b) {
            b.hidden = false;
            b.addEventListener("click", () => aiParseIntoForm(b));
          }
        });
        const digestBtn = $("#btn-digest");
        if (digestBtn) digestBtn.hidden = false;
        render();
      }
    })
    .catch(() => {});

  render();
}

init();
