"""Unit tests for portable paths, zip-slip protection, graceful missing-models API, and static dist serving."""

from __future__ import annotations

import json
import os
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

import numpy as np
from fastapi.testclient import TestClient

from services.neurosynth import launcher, models_manager, paths, phonemizer, server


def _create_mini_model_dir(root: Path) -> Path:
    (root / "dsmain").mkdir(parents=True, exist_ok=True)
    (root / "dsdur").mkdir(parents=True, exist_ok=True)
    (root / "dsmain" / "languages.json").write_text(json.dumps({"en": 1, "ja": 2}), encoding="utf-8")
    phonemes = {
        "AP": 1, "EP": 2, "SP": 3, "en/aa": 4, "en/ae": 5, "en/ah": 6, "en/ao": 7,
        "en/aw": 8, "en/ax": 9, "en/ay": 10, "en/b": 11, "en/ch": 12, "en/d": 13,
        "en/dh": 14, "en/dx": 16, "en/eh": 17, "en/en": 18, "en/er": 19, "en/ey": 20,
        "en/f": 21, "en/g": 22, "en/hh": 23, "en/ih": 24, "en/iy": 25, "en/jh": 26,
        "en/k": 27, "en/l": 28, "en/m": 29, "en/n": 30, "en/ng": 31, "en/oh": 32,
        "en/ow": 33, "en/oy": 34, "en/p": 35, "en/r": 36, "en/s": 38, "en/sh": 39,
        "en/t": 40, "en/th": 41, "en/uh": 43, "en/uw": 44, "en/v": 45, "en/w": 47,
        "en/y": 48, "en/z": 49, "en/zh": 50, "ja/N": 51, "ja/a": 52, "ja/e": 54,
        "ja/i": 59, "ja/k": 27, "ja/n": 30, "ja/o": 64, "ja/u": 69, "q": 72,
    }
    (root / "dsdur" / "phonemes.json").write_text(json.dumps(phonemes), encoding="utf-8")
    return root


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

    def test_vowel_anchored_word_div_and_nearest_rest_midi(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            ph = phonemizer.NeuroSynthPhonemizer(_create_mini_model_dir(Path(tmp)))
            seq = ph.prepare(
                lyrics="hel-lo chat ~ make",
                notes="e5 g5 ~ b5",
                durations="0.5 0.5 1 2",
                bpm=120.0,
                lang="en",
            )

            # word_div & word_dur must partition tokens and frames exactly
            self.assertEqual(int(np.sum(seq.word_div)), int(seq.tokens.shape[1]))
            self.assertEqual(int(np.sum(seq.word_dur)), int(np.sum(seq.note_dur)))
            # Leading onset 'en/hh' of "hello" groups into Group 0 alongside SP_head -> word_div[0] == 2
            self.assertEqual(int(seq.word_div[0][0]), 2)
            self.assertEqual(int(seq.word_div[0][-1]), 1)

            # Rests must interpolate nearest neighbor MIDI (76 / 79 / 83), never 60.0 or 0
            for val in seq.note_midi[0]:
                self.assertGreaterEqual(float(val), 76.0)
            for p_midi in seq.ph_midi[0]:
                self.assertGreaterEqual(int(p_midi), 76)

            # Proportional duration fit preserves head_frames & exact total frames
            pred = np.full((1, int(seq.tokens.shape[1])), 8.0, dtype=np.float32)
            ph_dur = phonemizer.fit_phoneme_durations(
                pred, seq.word_div, seq.word_dur, seq.word_is_vowel, seq.head_frames, seq.tail_frames
            )
            self.assertEqual(int(ph_dur[0][0]), seq.head_frames)
            self.assertEqual(int(np.sum(ph_dur)), int(np.sum(seq.note_dur)))
            final_word_dur = phonemizer.compute_word_dur_from_ph_dur(seq.word_div, ph_dur)
            self.assertEqual(int(np.sum(final_word_dur)), int(np.sum(ph_dur)))

    def test_whole_word_english_g2p_splits_cleanly(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            ph = phonemizer.NeuroSynthPhonemizer(_create_mini_model_dir(Path(tmp)))

            seq_hyphen = ph.prepare(
                lyrics="neu-ro sin-ging",
                notes="e4 g4 a4 b4",
                durations="1 1 1 1",
                bpm=120.0,
                lang="en",
            )
            seq_plus = ph.prepare(
                lyrics="neuro + singing +",
                notes="e4 g4 a4 b4",
                durations="1 1 1 1",
                bpm=120.0,
                lang="en",
            )
            self.assertEqual(seq_hyphen.normalized_events[0]["phonemes"], ["en/n", "en/uh", "en/r"])
            self.assertEqual(seq_hyphen.normalized_events[1]["phonemes"], ["en/ow"])
            self.assertEqual(seq_hyphen.normalized_events[2]["phonemes"], ["en/s", "en/ih", "en/ng"])
            self.assertEqual(seq_hyphen.normalized_events[3]["phonemes"], ["en/ih", "en/ng"])
            self.assertEqual(seq_hyphen.tokens.tolist(), seq_plus.tokens.tolist())


if __name__ == "__main__":
    unittest.main()
