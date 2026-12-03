"""Unit tests for portable paths, zip-slip protection, graceful missing-models API, and static dist serving."""

from __future__ import annotations

import os
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from services.neurosynth import launcher, models_manager, paths, phonemizer, server


class NeuroSynthServerTests(unittest.TestCase):
    def test_safe_extract_zip_blocks_path_traversal(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            evil_zip = tmp_path / "evil.zip"
            out_dir = tmp_path / "out"
            with zipfile.ZipFile(evil_zip, "w") as zf:
                zf.writestr("../../outside.txt", "pwned")

            with self.assertRaises(ValueError):
                models_manager.safe_extract_zip(evil_zip, out_dir)

            self.assertFalse((tmp_path / "outside.txt").exists())

    def test_safe_extract_zip_extracts_valid_entries(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            good_zip = tmp_path / "good.zip"
            out_dir = tmp_path / "out"
            with zipfile.ZipFile(good_zip, "w") as zf:
                zf.writestr("sub/hello.txt", "world")

            models_manager.safe_extract_zip(good_zip, out_dir)
            self.assertEqual((out_dir / "sub" / "hello.txt").read_text(encoding="utf-8"), "world")

    def test_missing_models_health_and_static_dist_serving(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            fake_dist = tmp_path / "dist"
            fake_dist.mkdir()
            (fake_dist / "index.html").write_text("<html><body>Neuro-Strudel OK</body></html>", encoding="utf-8")

            env_patch = {
                "NEUROSYNTH_MODELS_ROOT": str(tmp_path / "models"),
                "NEUROSYNTH_MODEL_DIR": str(tmp_path / "models" / "neurosynth" / "NeuroSynth-1.1-nano"),
                "NEUROSYNTH_VOCODER_PATH": str(tmp_path / "models" / "vocoder" / paths.VOCODER_FILENAME),
                "NEUROSYNTH_CACHE_DIR": str(tmp_path / "cache"),
                "NEURO_STRUDEL_DIST_DIR": str(fake_dist),
            }

            with patch.dict(os.environ, env_patch, clear=False):
                app = server.create_app()
                with TestClient(app) as client:
                    # Both bare /health and /api/neurosynth/health respond cleanly without crashing
                    for endpoint in ("/health", "/api/neurosynth/health"):
                        resp = client.get(endpoint)
                        self.assertEqual(resp.status_code, 200, resp.text)
                        body = resp.json()
                        self.assertEqual(body["status"], "models_missing")
                        self.assertFalse(body["models_ready"])
                        self.assertIsNone(body["provider"])
                        self.assertEqual(body["download"]["state"], "idle")

                    # Render returns 503 with helpful message until models are downloaded
                    render_resp = client.post(
                        "/api/neurosynth/render",
                        json={"lyrics": "hel lo", "notes": "c4 e4", "bpm": 120},
                    )
                    self.assertEqual(render_resp.status_code, 503)

                    # Bundled frontend static index is served from /
                    root_resp = client.get("/")
                    self.assertEqual(root_resp.status_code, 200)
                    self.assertIn("Neuro-Strudel OK", root_resp.text)

    def test_launcher_version_and_self_test(self) -> None:
        self.assertEqual(launcher.main(["--version"]), 0)
        self.assertEqual(launcher.main(["--self-test"]), 0)

        phonemizer._disable_typeguard_for_frozen()
        g2p = phonemizer._get_g2p()
        phs = g2p("hello")
        self.assertTrue(len(phs) > 0)


if __name__ == "__main__":
    unittest.main()
