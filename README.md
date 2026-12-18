# Desmon

A pure-black, keyboard-first task management system. Flask + SQLite backend,
vanilla HTML/CSS/JS frontend — no build step, no frameworks.

## Run it

```bash
pip install -r requirements.txt
python app.py
```

Then open http://localhost:5000 — logged-out visitors see the landing page;
`/login` and `/signup` lead into the dashboard.

## Configuration

| Variable      | Purpose                                            |
| ------------- | -------------------------------------------------- |
| `SECRET_KEY`  | Flask session signing key. **Set this in production.** Falls back to an insecure dev value if unset. |
| `PORT`        | Not wired — edit `app.run(...)` or use a WSGI server. |

For public deployment, run behind a proper WSGI server (e.g. gunicorn) and set
`SECRET_KEY` to a long random value:

```bash
SECRET_KEY=$(python -c "import secrets; print(secrets.token_hex(32))") gunicorn app:app
```

## Features

- Multi-user accounts with hashed passwords (email + password)
- Today / All Tasks / Reminders / Completed views, fully scoped per user
- Task priorities, due dates/times, reminders with snooze & dismiss
- Inline editing, instant search (`/`), quick-add (`N`)
- Daily progress bar, per-user settings, JSON export

## Structure

```
app.py               Flask app, SQLite schema, auth, JSON API
templates/           landing, login, signup, dashboard shell
static/              style.css, app.js, auth.css, landing.css
requirements.txt
desmon.db            created automatically on first run (gitignored)
```

## API (all require a session cookie)

| Method | Path                        | Purpose                     |
| ------ | --------------------------- | --------------------------- |
| GET    | `/api/bootstrap`            | tasks + settings + email    |
| POST   | `/api/tasks`                | create task                 |
| PATCH  | `/api/tasks/<id>`           | update fields / complete    |
| DELETE | `/api/tasks/<id>`           | delete task                 |
| POST   | `/api/tasks/clear-completed`| delete all completed        |
| POST   | `/api/settings`             | update preferences          |
| GET    | `/api/export`               | download tasks as JSON      |
