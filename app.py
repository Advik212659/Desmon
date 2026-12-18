import os
import sqlite3
from datetime import datetime
from functools import wraps

from flask import (
    Flask,
    g,
    jsonify,
    redirect,
    render_template,
    request,
    send_file,
    session,
    url_for,
)
from werkzeug.security import check_password_hash, generate_password_hash

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.path.join(BASE_DIR, "desmon.db")

app = Flask(__name__)
app.secret_key = os.environ.get("SECRET_KEY", "dev-only-insecure-secret-change-me")

PRIORITIES = ("low", "medium", "high")


def get_db():
    if "db" not in g:
        g.db = sqlite3.connect(DB_PATH)
        g.db.row_factory = sqlite3.Row
        g.db.execute("PRAGMA foreign_keys = ON")
    return g.db


@app.teardown_appcontext
def close_db(exc):
    db = g.pop("db", None)
    if db is not None:
        db.close()


def init_db():
    db = sqlite3.connect(DB_PATH)
    db.executescript(
        """
        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            email TEXT UNIQUE NOT NULL,
            password_hash TEXT NOT NULL,
            created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS tasks (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            title TEXT NOT NULL,
            priority TEXT NOT NULL DEFAULT 'medium',
            due_date TEXT,
            due_time TEXT,
            remind_at TEXT,
            completed INTEGER NOT NULL DEFAULT 0,
            completed_at TEXT,
            created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS settings (
            user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
            default_priority TEXT NOT NULL DEFAULT 'medium',
            show_completed INTEGER NOT NULL DEFAULT 1,
            keyboard_shortcuts INTEGER NOT NULL DEFAULT 1,
            reminder_alerts INTEGER NOT NULL DEFAULT 1,
            default_snooze_minutes INTEGER NOT NULL DEFAULT 15
        );
        """
    )
    db.commit()
    db.close()


def now_iso():
    return datetime.now().isoformat(timespec="seconds")


def login_required(f):
    @wraps(f)
    def wrapper(*args, **kwargs):
        if "user_id" not in session:
            if request.path.startswith("/api/"):
                return jsonify({"error": "unauthorized"}), 401
            return redirect(url_for("login"))
        return f(*args, **kwargs)

    return wrapper


def get_settings(user_id):
    db = get_db()
    row = db.execute("SELECT * FROM settings WHERE user_id = ?", (user_id,)).fetchone()
    if row is None:
        db.execute(
            "INSERT INTO settings (user_id) VALUES (?)", (user_id,)
        )
        db.commit()
        row = db.execute(
            "SELECT * FROM settings WHERE user_id = ?", (user_id,)
        ).fetchone()
    return dict(row)


def serialize_task(row):
    return {
        "id": row["id"],
        "title": row["title"],
        "priority": row["priority"],
        "due_date": row["due_date"],
        "due_time": row["due_time"],
        "remind_at": row["remind_at"],
        "completed": bool(row["completed"]),
        "completed_at": row["completed_at"],
        "created_at": row["created_at"],
    }


def own_task_or_404(task_id):
    row = get_db().execute(
        "SELECT * FROM tasks WHERE id = ? AND user_id = ?",
        (task_id, session["user_id"]),
    ).fetchone()
    if row is None:
        return None
    return row


# ---------- Auth pages ----------

@app.route("/")
def index():
    if "user_id" not in session:
        return render_template("landing.html")
    return render_template("index.html")


@app.route("/login", methods=["GET", "POST"])
def login():
    error = None
    if request.method == "POST":
        email = (request.form.get("email") or "").strip().lower()
        password = request.form.get("password") or ""
        user = get_db().execute(
            "SELECT * FROM users WHERE email = ?", (email,)
        ).fetchone()
        if user and check_password_hash(user["password_hash"], password):
            session.clear()
            session["user_id"] = user["id"]
            session["email"] = user["email"]
            return redirect(url_for("index"))
        error = "Invalid email or password."
    return render_template("login.html", error=error)


@app.route("/signup", methods=["GET", "POST"])
def signup():
    error = None
    if request.method == "POST":
        email = (request.form.get("email") or "").strip().lower()
        password = request.form.get("password") or ""
        if not email or "@" not in email:
            error = "Please enter a valid email address."
        elif len(password) < 6:
            error = "Password must be at least 6 characters."
        else:
            db = get_db()
            try:
                cur = db.execute(
                    "INSERT INTO users (email, password_hash, created_at) VALUES (?, ?, ?)",
                    (email, generate_password_hash(password), now_iso()),
                )
                db.execute(
                    "INSERT INTO settings (user_id) VALUES (?)", (cur.lastrowid,)
                )
                db.commit()
                session.clear()
                session["user_id"] = cur.lastrowid
                session["email"] = email
                return redirect(url_for("index"))
            except sqlite3.IntegrityError:
                error = "An account with that email already exists."
    return render_template("signup.html", error=error)


@app.route("/logout")
def logout():
    session.clear()
    return redirect(url_for("login"))


# ---------- API ----------

@app.route("/api/bootstrap")
@login_required
def api_bootstrap():
    db = get_db()
    rows = db.execute(
        "SELECT * FROM tasks WHERE user_id = ? ORDER BY created_at DESC",
        (session["user_id"],),
    ).fetchall()
    user = db.execute(
        "SELECT email FROM users WHERE id = ?", (session["user_id"],)
    ).fetchone()
    return jsonify(
        {
            "tasks": [serialize_task(r) for r in rows],
            "settings": get_settings(session["user_id"]),
            "email": user["email"] if user else "",
        }
    )


@app.route("/api/tasks", methods=["POST"])
@login_required
def api_create_task():
    data = request.get_json(force=True) or {}
    title = (data.get("title") or "").strip()
    if not title:
        return jsonify({"error": "Title is required."}), 400
    priority = data.get("priority") if data.get("priority") in PRIORITIES else "medium"
    db = get_db()
    cur = db.execute(
        """INSERT INTO tasks
           (user_id, title, priority, due_date, due_time, remind_at, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)""",
        (
            session["user_id"],
            title,
            priority,
            data.get("due_date") or None,
            data.get("due_time") or None,
            data.get("remind_at") or None,
            now_iso(),
        ),
    )
    db.commit()
    row = db.execute("SELECT * FROM tasks WHERE id = ?", (cur.lastrowid,)).fetchone()
    return jsonify({"task": serialize_task(row)}), 201


@app.route("/api/tasks/<int:task_id>", methods=["PATCH"])
@login_required
def api_update_task(task_id):
    row = own_task_or_404(task_id)
    if row is None:
        return jsonify({"error": "Not found."}), 404
    data = request.get_json(force=True) or {}
    db = get_db()
    sets, vals = [], []
    if "title" in data:
        title = (data.get("title") or "").strip()
        if not title:
            return jsonify({"error": "Title is required."}), 400
        sets.append("title = ?")
        vals.append(title)
    if "priority" in data and data["priority"] in PRIORITIES:
        sets.append("priority = ?")
        vals.append(data["priority"])
    for field in ("due_date", "due_time"):
        if field in data:
            sets.append(f"{field} = ?")
            vals.append(data[field] or None)
    if "remind_at" in data:
        sets.append("remind_at = ?")
        vals.append(data["remind_at"] or None)
    if "completed" in data:
        sets.append("completed = ?")
        vals.append(1 if data["completed"] else 0)
        if data["completed"]:
            sets.append("completed_at = ?")
            vals.append(now_iso())
        else:
            sets.append("completed_at = NULL")
    if not sets:
        return jsonify({"error": "Nothing to update."}), 400
    vals.append(task_id)
    db.execute(f"UPDATE tasks SET {', '.join(sets)} WHERE id = ?", vals)
    db.commit()
    row = db.execute("SELECT * FROM tasks WHERE id = ?", (task_id,)).fetchone()
    return jsonify({"task": serialize_task(row)})


@app.route("/api/tasks/<int:task_id>", methods=["DELETE"])
@login_required
def api_delete_task(task_id):
    db = get_db()
    cur = db.execute(
        "DELETE FROM tasks WHERE id = ? AND user_id = ?",
        (task_id, session["user_id"]),
    )
    db.commit()
    if cur.rowcount == 0:
        return jsonify({"error": "Not found."}), 404
    return jsonify({"ok": True})


@app.route("/api/tasks/clear-completed", methods=["POST"])
@login_required
def api_clear_completed():
    db = get_db()
    db.execute(
        "DELETE FROM tasks WHERE user_id = ? AND completed = 1",
        (session["user_id"],),
    )
    db.commit()
    return jsonify({"ok": True})


@app.route("/api/settings", methods=["POST"])
@login_required
def api_update_settings():
    data = request.get_json(force=True) or {}
    db = get_db()
    allowed = {
        "default_priority": lambda v: v if v in PRIORITIES else None,
        "show_completed": lambda v: 1 if v else 0,
        "keyboard_shortcuts": lambda v: 1 if v else 0,
        "reminder_alerts": lambda v: 1 if v else 0,
        "default_snooze_minutes": lambda v: int(v)
        if str(v).isdigit() and 1 <= int(v) <= 1440
        else None,
    }
    sets, vals = [], []
    for key, coerce in allowed.items():
        if key in data:
            value = coerce(data[key])
            if value is not None:
                sets.append(f"{key} = ?")
                vals.append(value)
    if not sets:
        return jsonify({"error": "Nothing to update."}), 400
    vals.append(session["user_id"])
    db.execute(
        f"UPDATE settings SET {', '.join(sets)} WHERE user_id = ?", vals
    )
    db.commit()
    return jsonify({"settings": get_settings(session["user_id"])})


@app.route("/api/export")
@login_required
def api_export():
    db = get_db()
    rows = db.execute(
        "SELECT * FROM tasks WHERE user_id = ? ORDER BY created_at",
        (session["user_id"],),
    ).fetchall()
    payload = {
        "exported_at": now_iso(),
        "tasks": [serialize_task(r) for r in rows],
    }
    return send_file(
        __import__("io").BytesIO(
            __import__("json").dumps(payload, indent=2).encode("utf-8")
        ),
        mimetype="application/json",
        as_attachment=True,
        download_name="desmon-tasks.json",
    )


init_db()

if __name__ == "__main__":
    app.run(debug=True, port=5000)
