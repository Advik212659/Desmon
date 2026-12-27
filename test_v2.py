"""Tests for Desmon v2 endpoints (SQLite backend)."""

import json
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import app as desmon  # noqa: E402


class V2Test(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        fd, cls.db_path = tempfile.mkstemp(suffix=".db")
        os.close(fd)
        desmon.DB_PATH = cls.db_path
        desmon.init_db()
        cls.client = desmon.app.test_client()
        # create account + log in
        cls.client.post(
            "/signup", data={"email": "v2@example.com", "password": "secret1"}
        )

    @classmethod
    def tearDownClass(cls):
        os.unlink(cls.db_path)

    def create_task(self, **kw):
        payload = {"title": "task"}
        payload.update(kw)
        r = self.client.post("/api/tasks", json=payload)
        self.assertEqual(r.status_code, 201, r.data)
        return r.get_json()["task"]

    # 1. reorder
    def test_reorder(self):
        a = self.create_task(title="reorder-a")
        b = self.create_task(title="reorder-b")
        r = self.client.post(
            "/api/tasks/reorder",
            json={"orders": [{"id": a["id"], "position": 5}, {"id": b["id"], "position": 1}]},
        )
        self.assertEqual(r.status_code, 200)
        tasks = self.client.get("/api/bootstrap").get_json()["tasks"]
        by_id = {t["id"]: t for t in tasks}
        self.assertEqual(by_id[a["id"]]["position"], 5)
        self.assertEqual(by_id[b["id"]]["position"], 1)

    # 2. webhook hook
    def test_hook_invalid_token(self):
        r = self.client.post(
            "/api/hooks/bogus", json={"title": "hi"}
        )
        self.assertEqual(r.status_code, 404)

    def test_hook_valid_token(self):
        # set a hook token via settings
        r = self.client.post(
            "/api/settings", json={"hook_token": "testhook123"}
        )
        self.assertEqual(r.status_code, 200)
        r = self.client.post(
            "/api/hooks/testhook123",
            json={"title": "hook task #web 30m", "priority": "high"},
        )
        self.assertEqual(r.status_code, 201, r.data)
        task = r.get_json()["task"]
        self.assertEqual(task["list_name"], "web")
        self.assertEqual(task["duration_min"], 30)

    # 3. heatmap
    def test_heatmap(self):
        t = self.create_task(title="heat")
        self.client.patch(f"/api/tasks/{t['id']}", json={"completed": True})
        r = self.client.get("/api/stats/heatmap")
        self.assertEqual(r.status_code, 200)
        days = r.get_json()["days"]
        self.assertTrue(any(v >= 1 for v in days.values()))

    # 4. templates apply
    def test_template_apply(self):
        r = self.client.post(
            "/api/templates",
            json={
                "name": "Weekly Review",
                "items": [
                    {"title": "Review goals", "priority": "high", "duration_min": 30},
                    {"title": "Plan week", "priority": "medium"},
                ],
            },
        )
        self.assertEqual(r.status_code, 201, r.data)
        tid = r.get_json()["template"]["id"]
        r = self.client.post(f"/api/templates/{tid}/apply")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.get_json()["created"], 2)
        # cleanup
        self.client.delete(f"/api/templates/{tid}")

    # 5. backup + restore
    def test_backup_and_restore(self):
        self.create_task(title="backup-me", notes="n1", list_name="ops")
        r = self.client.get("/api/backup")
        self.assertEqual(r.status_code, 200)
        payload = json.loads(r.data)
        self.assertIn("tasks", payload)
        self.assertIn("filter_presets", payload)
        self.assertIn("templates", payload)

        r2 = self.client.post("/api/backup/restore", json=payload)
        self.assertEqual(r2.status_code, 200)
        self.assertGreaterEqual(r2.get_json()["tasks"], 1)


if __name__ == "__main__":
    unittest.main(verbosity=2)
