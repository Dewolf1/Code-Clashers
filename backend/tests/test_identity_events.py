import asyncio
import unittest
from unittest.mock import AsyncMock, patch

from fastapi import HTTPException
from fastapi.security import HTTPAuthorizationCredentials

from app.config import Settings, settings
from app.routers import wars
from app.utils.auth import get_current_user


class IdentityEvents(unittest.IsolatedAsyncioTestCase):
    async def test_missing_verifier_fails_closed(self):
        with patch.object(settings, "DEBUG", False), patch("app.utils.firebase_admin.init_firebase", return_value=None):
            for token in ("dev_warrior_01", "forged"):
                with self.assertRaises(HTTPException) as error:
                    await get_current_user(HTTPAuthorizationCredentials(scheme="Bearer", credentials=token))
                self.assertEqual(error.exception.status_code, 401)
        for key in (" ", "dev-secret-change-me"):
            with self.assertRaises(ValueError):
                Settings(DEBUG=False, SECRET_KEY=key, _env_file=None)

    async def test_war_broadcast_is_scoped(self):
        public, private = wars.WarConnectionManager(), wars.WarConnectionManager()
        ally, other, spectator = AsyncMock(), AsyncMock(), AsyncMock()
        await private.connect("a:one", ally)
        await private.connect("ab:one", other)
        await public.connect("a", spectator)
        queue = asyncio.Queue()
        with patch.object(wars, "ws_manager", public), patch.object(wars, "clan_chat", private), \
                patch.dict(wars._war_event_queues, {"a": [queue]}):
            for event in ({"type": "attack_result", "slot": 1, "stars": 2},
                          {"type": "spell_cast", "spell_type": "freeze", "target_slot": 2},
                          {"type": "demo_reset"}):
                await wars.publish_war_event("a", event)
                self.assertIn(event["type"], queue.get_nowait())
                spectator.send_json.assert_awaited_with(event)
                self.assertEqual(ally.send_json.await_args.args[0]["type"], "event")
        self.assertEqual(ally.send_json.await_count, 3)
        other.send_json.assert_not_awaited()

    async def test_broadcast_stream_drops_private_frames_and_fields(self):
        queue = asyncio.Queue()
        with patch.dict(wars._war_event_queues, {"war": [queue]}):
            await wars.publish_war_event("war", {"type": "spell_cast", "spell_type": "recon"})
            await wars.publish_war_event("war", {"type": "plan_changed", "reservation": "private"})
            await wars.publish_war_event("war", {"type": "attack_presence", "draft": "private"})
            self.assertEqual(queue.get_nowait(), 'data: {"type": "attack_presence"}\n\n')
            await wars.publish_war_event("war", {"type": "attack_result", "stars": 2, "slot": 1,
                                                 "timestamp": {"source_code": "private"}, "integrity": "private"})
            self.assertEqual(queue.get_nowait(), 'data: {"type": "attack_result", "slot": 1, "stars": 2}\n\n')
            self.assertTrue(queue.empty())
