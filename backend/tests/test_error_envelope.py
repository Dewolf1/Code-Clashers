"""Tests for the API error format and fail-fast configuration validation."""

import asyncio
import json
import os
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient
from pydantic import ValidationError
from starlette.requests import Request

from app.config import Settings
from app.main import app, unhandled_exception_handler


class TestErrorEnvelope(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.client = TestClient(app)

    def test_http_errors_use_envelope(self):
        response = self.client.get("/api/route-that-does-not-exist")

        self.assertEqual(response.status_code, 404)
        body = response.json()
        self.assertEqual(body["status"], 404)
        self.assertEqual(body["code"], "not_found")
        self.assertEqual(body["message"], "Not Found")
        self.assertIn("timestamp", body)

    def test_validation_errors_use_envelope(self):
        response = self.client.post("/api/submissions/custom-run", json={})

        self.assertEqual(response.status_code, 422)
        body = response.json()
        self.assertEqual(body["status"], 422)
        self.assertEqual(body["code"], "validation_error")
        self.assertEqual(body["message"], "Request validation failed")
        self.assertTrue(body["details"])

    def test_unhandled_errors_use_safe_envelope(self):
        scope = {
            "type": "http",
            "asgi": {"version": "3.0"},
            "http_version": "1.1",
            "method": "GET",
            "scheme": "http",
            "path": "/test",
            "raw_path": b"/test",
            "query_string": b"",
            "root_path": "",
            "headers": [],
            "client": ("testclient", 123),
            "server": ("testserver", 80),
        }
        request = Request(scope)
        response = asyncio.run(
            unhandled_exception_handler(request, RuntimeError("private detail"))
        )

        self.assertEqual(response.status_code, 500)
        body = json.loads(response.body)
        self.assertEqual(body["status"], 500)
        self.assertEqual(body["code"], "internal_server_error")
        self.assertEqual(body["message"], "An unexpected error occurred")
        self.assertIn("timestamp", body)
        self.assertNotIn("private detail", response.body.decode())


class TestSettingsValidation(unittest.TestCase):
    def test_legacy_fastapi_environment_names_are_supported(self):
        with patch.dict(
            os.environ,
            {
                "FASTAPI_SECRET_KEY": "configured-secret",
                "FASTAPI_DEBUG": "false",
                "FASTAPI_PORT": "8123",
                "CORS_ORIGINS": "https://one.example, https://two.example",
            },
            clear=False,
        ):
            configured = Settings(_env_file=None)

        self.assertEqual(configured.SECRET_KEY, "configured-secret")
        self.assertFalse(configured.DEBUG)
        self.assertEqual(configured.PORT, 8123)
        self.assertEqual(
            configured.CORS_ORIGINS,
            ["https://one.example", "https://two.example"],
        )

    def test_production_rejects_default_secret(self):
        with patch.dict(
            os.environ,
            {"FASTAPI_SECRET_KEY": "dev-secret-change-me", "FASTAPI_DEBUG": "false"},
            clear=False,
        ), self.assertRaises(ValidationError):
            Settings(_env_file=None)

    def test_port_must_be_in_valid_range(self):
        with patch.dict(
            os.environ,
            {"FASTAPI_PORT": "70000"},
            clear=False,
        ), self.assertRaises(ValidationError):
            Settings(_env_file=None)


if __name__ == "__main__":
    unittest.main()
