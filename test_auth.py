"""Quick auth-flow tests for Desmon (SQLite backend)."""

import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import app as desmon  # noqa: E402


class AuthFlowTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        fd, cls.db_path = tempfile.mkstemp(suffix=".db")
        os.close(fd)
        desmon.DB_PATH = cls.db_path
        desmon.init_db()
        cls.client = desmon.app.test_client()

    @classmethod
    def tearDownClass(cls):
        os.unlink(cls.db_path)

    def signup(self, email, password="secret1"):
        return self.client.post(
            "/signup", data={"email": email, "password": password}
        )

    def login(self, email, password="secret1"):
        return self.client.post(
            "/login", data={"email": email, "password": password}
        )

    def test_signup_fresh_email_succeeds(self):
        r = self.signup("fresh@example.com")
        self.assertEqual(r.status_code, 302)
        self.assertEqual(r.headers["Location"], "/")

    def test_signup_duplicate_case_whitespace_rejected(self):
        self.signup("dup@example.com")
        r = self.signup("  DUP@example.com  ")
        self.assertEqual(r.status_code, 200)
        self.assertIn(b"already exists", r.data)
        self.assertNotIn(b"Something went wrong", r.data)

    def test_login_valid_credentials_succeeds(self):
        self.signup("login@example.com")
        r = self.login("  LOGIN@example.com ")
        self.assertEqual(r.status_code, 302)
        self.assertEqual(r.headers["Location"], "/")

    def test_login_wrong_password_invalid_credentials(self):
        self.signup("wrong@example.com")
        r = self.login("wrong@example.com", "wrong-password")
        self.assertEqual(r.status_code, 200)
        self.assertIn(b"Invalid email or password", r.data)
        self.assertNotIn(b"already exists", r.data.lower())

    def test_login_unknown_email_invalid_credentials(self):
        r = self.login("nobody@example.com")
        self.assertEqual(r.status_code, 200)
        self.assertIn(b"Invalid email or password", r.data)


if __name__ == "__main__":
    unittest.main(verbosity=2)
