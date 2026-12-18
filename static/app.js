/* Desmon — vanilla JS frontend */

const state = {
  tasks: [],
  settings: {},
  email: "",
  view: "today",
  filters: { today: "all", all: "all" },
  searches: { today: "", all: "" },
  editingId: null,
};

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

function toast(msg, isError = false) {
  const el = $("#toast");
  el.textContent = msg;
  el.classList.toggle("error", isError);
  el.hidden = false;
  clearTimeout(el._t);
  el._t = setTimeout(() => (el.hidden = true), 2600);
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

function prioDot(p) {
  return `<span class="prio-dot prio-${esc(p)}" title="${esc(p)} priority"></span>`;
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
  if (t.completed && t.completed_at) {
    const d = new Date(t.completed_at);
    meta.push(`<span>Done ${d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</span>`);
  }

  let actions = `<button class="btn-mini" data-action="edit" data-id="${t.id}">Edit</button>`;
  if (t.completed) {
    actions += `<button class="btn-mini" data-action="restore" data-id="${t.id}">Restore</button>`;
  } else {
    actions += `
      <button class="btn-mini" data-action="snooze" data-id="${t.id}">Snooze</button>
      <button class="btn-mini" data-action="dismiss" data-id="${t.id}">Dismiss</button>
      <button class="btn-mini danger" data-action="delete" data-id="${t.id}">Delete</button>`;
  }

  return `
    <div class="task-row ${t.completed ? "completed" : ""}" data-id="${t.id}">
      <button class="checkbox ${t.completed ? "checked" : ""}" data-action="toggle" data-id="${t.id}" aria-label="Toggle complete"></button>
      ${prioDot(t.priority)}
      <div class="task-body">
        <div class="task-title">${esc(t.title)}</div>
        ${meta.length ? `<div class="task-meta">${meta.join("")}</div>` : ""}
      </div>
      <div class="task-actions">${actions}</div>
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

/* ---------- Views ---------- */

function activeTasks() {
  return state.tasks.filter((t) => !t.completed);
}

function renderToday() {
  const q = state.searches.today.toLowerCase();
  const filter = state.filters.today;
  const tasks = activeTasks()
    .filter((t) => !t.due_date || t.due_date <= todayStr())
    .filter((t) => passesFilters(t, filter, q))
    .sort((a, b) => (a.due_date || "9999").localeCompare(b.due_date || "9999"));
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
    if (!passesFilters(t, filter, q)) continue;
    groups[dueGroup(t)].push(t);
  }
  const sorter = (a, b) =>
    (a.due_date || "9999").localeCompare(b.due_date || "9999") ||
    (a.due_time || "").localeCompare(b.due_time || "") ||
    a.created_at.localeCompare(b.created_at);
  Object.values(groups).forEach((g) => g.sort(sorter));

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
    .filter((t) => t.remind_at)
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
    .filter((t) => t.completed)
    .sort((a, b) => (b.completed_at || "").localeCompare(a.completed_at || ""));
  $("#list-completed").innerHTML = list.map((t) => taskRow(t)).join("");
  $("#empty-completed").hidden = list.length > 0;
  $("#completed-sub").textContent = `${list.length} completed task${list.length === 1 ? "" : "s"}.`;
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
  $("#today-sub").textContent = `${active.length} active task${active.length === 1 ? "" : "s"} · ${reminders} reminder${reminders === 1 ? "" : "s"}`;
  $("#all-sub").textContent = `${active.length} active · ${completed.length} completed`;
}

function render() {
  renderSidebar();
  if (state.view === "today") renderToday();
  else if (state.view === "all") renderAll();
  else if (state.view === "reminders") renderReminders();
  else if (state.view === "completed") renderCompleted();
}

function switchView(view) {
  state.view = view;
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

async function addTask(form) {
  const fd = new FormData(form);
  const title = (fd.get("title") || "").trim();
  if (!title) return;
  const remind = fd.get("remind_at");
  const payload = {
    title,
    priority: fd.get("priority") || "medium",
    due_date: fd.get("due_date") || null,
    remind_at: normDateTime(fd.get("remind_at")),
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
      const data = await patchTask(id, { completed: !task.completed });
      replaceTask(data.task);
    } else if (action === "restore") {
      const data = await patchTask(id, { completed: false });
      replaceTask(data.task);
    } else if (action === "delete") {
      await api(`/api/tasks/${id}`, { method: "DELETE" });
      removeTask(id);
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
  } catch (e) {
    toast(e.message, true);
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

  // delegated row actions
  document.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-action]");
    if (!btn) return;
    const id = Number(btn.dataset.id);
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
    if (e.key === "Escape" && state.editingId !== null) {
      state.editingId = null;
      render();
      return;
    }
    if (!state.settings.keyboard_shortcuts) return;
    const tag = document.activeElement?.tagName;
    const typing = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
    if (e.key === "/" && !typing) {
      e.preventDefault();
      const input = $(`#search-${state.view}`) || $("#search-today");
      if (input) input.focus();
    } else if ((e.key === "n" || e.key === "N") && !typing && !e.metaKey && !e.ctrlKey) {
      const input = $(`#quick-add-${state.view} input[name=title]`) || $("#quick-add-today input[name=title]");
      if (input) {
        e.preventDefault();
        input.focus();
      }
    }
  });

  render();
}

init();
