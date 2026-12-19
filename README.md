# Desmon

A pure-black, keyboard-first task management system. Flask + SQLite/PostgreSQL
backend, vanilla HTML/CSS/JS frontend — no build step, no frameworks.

## Run it

```bash
pip install -r requirements.txt
python app.py
```

Then open http://localhost:5000 — logged-out visitors see the landing page;
`/login` and `/signup` lead into the dashboard.

## Configuration

| Variable            | Purpose                                                                 |
| ------------------- | ----------------------------------------------------------------------- |
| `SECRET_KEY`        | Flask session signing key. **Set this in production.** Dev fallback is insecure. |
| `DATABASE_URL`      | Optional. If set (e.g. `postgres://...` on Render), uses PostgreSQL via `psycopg2`. Otherwise local `desmon.db` SQLite is used. |
| `OPENROUTER_API_KEY`| Optional. Enables the ✨ AI parse and Break down features. Without it those buttons stay hidden. |

For public deployment, run behind a production WSGI server and set `SECRET_KEY`:

```bash
SECRET_KEY=$(python -c "import secrets; print(secrets.token_hex(32))") gunicorn app:app
```

Copy `.env.example`-style vars into `.env` (already gitignored) or export them in
your environment — `python-dotenv` loads `.env` automatically.

## Features

- Multi-user accounts with hashed passwords; sessions persist 30 days
- Today / All Tasks / Reminders / Completed views, fully scoped per user
- Task priorities, due dates/times, reminders with snooze & dismiss
- Inline editing, instant search (`/`), quick-add (`N`), undo toasts (5s)
- Daily progress bar, per-user settings, JSON export
- Optional AI helpers via OpenRouter: natural-language parse in quick-add and
  one-click task breakdown (rate-limited to 15 req/hour per user, 10s timeout)
- Pure-JS quick-add tokens: `!high`, `!med`/`!medium`, `!low`, `today`, `tomorrow`
- PWA manifest, robots.txt, sitemap.xml, Open Graph tags

## Keyboard shortcuts

| Key                    | Action                              |
| ---------------------- | ----------------------------------- |
| `/`                    | Focus search                        |
| `N`                    | Focus quick-add                     |
| `J` / `↓`              | Next task                           |
| `K` / `↑`              | Previous task                       |
| `Enter`                | Edit highlighted task               |
| `X` / `Space`          | Toggle complete                     |
| `Esc`                  | Cancel edit / close modal / blur    |
| `?`                    | Shortcut cheatsheet                 |

## Structure

```
app.py               Flask app, DB layer (SQLite/Postgres), auth, JSON API, AI endpoints
templates/           landing, login, signup, dashboard shell
static/              style.css, app.js, auth.css, landing.css, manifest.json, icon.svg
requirements.txt
.env                 local secrets (gitignored)
desmon.db            created automatically on first run (gitignored)
```

## API (all require a session cookie)

| Method | Path                         | Purpose                        |
| ------ | ---------------------------- | ------------------------------ |
| GET    | `/api/bootstrap`             | tasks + settings + email       |
| POST   | `/api/tasks`                 | create task                    |
| PATCH  | `/api/tasks/<id>`            | update fields / complete       |
| DELETE | `/api/tasks/<id>`            | delete task                    |
| POST   | `/api/tasks/clear-completed` | delete all completed           |
| POST   | `/api/settings`              | update preferences             |
| GET    | `/api/export`                | download tasks as JSON         |
| GET    | `/api/ai/status`             | `{enabled}` for AI features    |
| POST   | `/api/ai/parse`              | NL text → structured task JSON |
| POST   | `/api/ai/breakdown`          | title → 3–4 subtasks           |
