"""ONNX Runtime GPU inference engine for NeuroSynth DiffSinger + PC-NSF-HiFiGAN."""

from __future__ import annotations

import hashlib
import json
import threading
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Dict, List, Optional

import numpy as np
import onnxruntime as ort
import soundfile as sf

from .phonemizer import (
    HOP_SIZE,
    SAMPLE_RATE,
    NeuroSynthPhonemizer,
    compute_word_dur_from_ph_dur,
    fit_phoneme_durations,
)


@dataclass
class RenderResult:
    file_id: str
    wav_path: Path
    bpm: float
    cycles: int
    duration_sec: float
    sample_rate: int
    render_ms: float
    cached: bool
    provider: str
    phoneme_count: int


def _choose_providers() -> List[str]:
    available = ort.get_available_providers()
    if "CUDAExecutionProvider" in available and hasattr(ort, "preload_dlls"):
        try:
            ort.preload_dlls()
        except Exception:
            pass
    providers: List[str] = []
    for preferred in ("CUDAExecutionProvider", "DmlExecutionProvider", "CPUExecutionProvider"):
        if preferred in available:
            providers.append(preferred)
    return providers or available


def _postprocess_waveform(
    raw_waveform: np.ndarray,
    head_frames: int,
    body_frames: int,
    target_samples: int,
) -> np.ndarray:
    """Trim boundary rests, fit exact BPM-locked cycle length, apply fades and -1.5 dBFS normalization."""
    audio = np.asarray(raw_waveform, dtype=np.float32).reshape(-1)
    audio = np.nan_to_num(audio, nan=0.0, posinf=0.0, neginf=0.0)

    start_idx = head_frames * HOP_SIZE
    end_idx = (head_frames + body_frames) * HOP_SIZE
    if end_idx <= len(audio):
        body = audio[start_idx:end_idx]
    elif start_idx < len(audio):
        body = audio[start_idx:]
    else:
        body = audio

    if len(body) >= target_samples:
        out = body[:target_samples].copy()
    else:
        out = np.zeros(target_samples, dtype=np.float32)
        out[: len(body)] = body

    peak = float(np.max(np.abs(out))) if len(out) else 0.0
    target_peak = 0.84  # ~ -1.5 dBFS
    if peak > 0.02:
        scale = min(4.0, target_peak / peak)
        out = (out * scale).astype(np.float32)
    elif peak > target_peak:
        out = (out * (target_peak / peak)).astype(np.float32)

    fade_samples = min(int(0.005 * SAMPLE_RATE), len(out) // 4)
    if fade_samples > 1:
        ramp = 0.5 * (1.0 - np.cos(np.linspace(0.0, np.pi, fade_samples, dtype=np.float32)))
        out[:fade_samples] *= ramp
        out[-fade_samples:] *= ramp[::-1]

    return np.clip(out, -0.98, 0.98).astype(np.float32)


class NeuroSynthEngine:
    """Thread-safe GPU DiffSinger synthesis engine with content-addressed WAV disk cache."""

    def __init__(
        self,
        model_dir: Path,
        vocoder_path: Path,
        cache_dir: Path,
    ) -> None:
        self.model_dir = Path(model_dir)
        self.vocoder_path = Path(vocoder_path)
        self.cache_dir = Path(cache_dir)
        self.cache_dir.mkdir(parents=True, exist_ok=True)

        self._lock = threading.Lock()
        self.phonemizer = NeuroSynthPhonemizer(self.model_dir)

        providers = _choose_providers()
        sess_opts = ort.SessionOptions()
        sess_opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL

        self.linguistic_sess = ort.InferenceSession(
            str(self.model_dir / "dsmain" / "linguistic.onnx"),
            sess_options=sess_opts,
            providers=providers,
        )
        self.dur_sess = ort.InferenceSession(
            str(self.model_dir / "dsdur" / "dur.onnx"),
            sess_options=sess_opts,
            providers=providers,
        )
        self.pitch_sess = ort.InferenceSession(
            str(self.model_dir / "dspitch" / "pitch.onnx"),
            sess_options=sess_opts,
            providers=providers,
        )
        self.variance_sess = ort.InferenceSession(
            str(self.model_dir / "dsvariance" / "variance.onnx"),
            sess_options=sess_opts,
            providers=providers,
        )
        self.acoustic_sess = ort.InferenceSession(
            str(self.model_dir / "dsmain" / "acoustic.onnx"),
            sess_options=sess_opts,
            providers=providers,
        )
        self.vocoder_sess = ort.InferenceSession(
            str(self.vocoder_path),
            sess_options=sess_opts,
            providers=providers,
        )

        active = self.acoustic_sess.get_providers()
        self.active_provider = active[0] if active else "CPUExecutionProvider"

    def health_info(self) -> Dict[str, Any]:
        cached_wavs = len(list(self.cache_dir.glob("*.wav")))
        return {
            "status": "ok",
            "model": self.model_dir.name,
            "vocoder": self.vocoder_path.name,
            "provider": self.active_provider,
            "providers": self.acoustic_sess.get_providers(),
            "sample_rate": SAMPLE_RATE,
            "cached_phrases": cached_wavs,
        }

    def _cache_key(
        self,
        lyrics: str,
        notes: str,
        durations: str,
        bpm: float,
        lang: str,
        cycles: Optional[int],
        expressiveness: float,
        gender: float,
        steps: int,
    ) -> str:
        payload = json.dumps(
            {
                "v": 3,
                "lyrics": lyrics.strip(),
                "notes": notes.strip(),
                "durations": durations.strip(),
                "bpm": round(float(bpm), 4),
                "lang": lang.lower().strip(),
                "cycles": cycles,
                "expr": round(float(expressiveness), 4),
                "gender": round(float(gender), 4),
                "steps": int(steps),
            },
            sort_keys=True,
        )
        return hashlib.sha256(payload.encode("utf-8")).hexdigest()[:24]

    def render(
        self,
        lyrics: str,
        notes: str,
        durations: str = "1",
        bpm: float = 120.0,
        lang: str = "en",
        cycles: Optional[int] = None,
        expressiveness: float = 1.0,
        gender: float = 0.0,
        steps: int = 12,
    ) -> RenderResult:
        """Synthesize a BPM-locked vocal phrase, using disk cache when identical."""
        steps = max(2, min(50, int(steps)))
        expressiveness = max(0.0, min(1.5, float(expressiveness)))
        gender = max(-1.0, min(1.0, float(gender)))

        file_id = self._cache_key(
            lyrics=lyrics,
            notes=notes,
            durations=durations,
            bpm=bpm,
            lang=lang,
            cycles=cycles,
            expressiveness=expressiveness,
            gender=gender,
            steps=steps,
        )
        wav_path = self.cache_dir / f"{file_id}.wav"
        meta_path = self.cache_dir / f"{file_id}.json"

        t0 = time.perf_counter()
        if wav_path.is_file() and meta_path.is_file():
            meta = json.loads(meta_path.read_text(encoding="utf-8"))
            return RenderResult(
                file_id=file_id,
                wav_path=wav_path,
                bpm=float(meta["bpm"]),
                cycles=int(meta["cycles"]),
                duration_sec=float(meta["duration_sec"]),
                sample_rate=SAMPLE_RATE,
                render_ms=round((time.perf_counter() - t0) * 1000.0, 2),
                cached=True,
                provider=self.active_provider,
                phoneme_count=int(meta["phoneme_count"]),
            )

        prep = self.phonemizer.prepare(
            lyrics=lyrics,
            notes=notes,
            durations=durations,
            bpm=bpm,
            lang=lang,
            cycles=cycles,
        )

        with self._lock:
            # Double-check cache inside lock in case another request rendered the same phrase
            if wav_path.is_file() and meta_path.is_file():
                meta = json.loads(meta_path.read_text(encoding="utf-8"))
                return RenderResult(
                    file_id=file_id,
                    wav_path=wav_path,
                    bpm=float(meta["bpm"]),
                    cycles=int(meta["cycles"]),
                    duration_sec=float(meta["duration_sec"]),
                    sample_rate=SAMPLE_RATE,
                    render_ms=round((time.perf_counter() - t0) * 1000.0, 2),
                    cached=True,
                    provider=self.active_provider,
                    phoneme_count=int(meta["phoneme_count"]),
                )

            # 1. Linguistic encoder
            encoder_out, x_masks = self.linguistic_sess.run(
                ["encoder_out", "x_masks"],
                {
                    "tokens": prep.tokens,
                    "languages": prep.languages,
                    "word_div": prep.word_div,
                    "word_dur": prep.word_dur,
                },
            )

            # 2. Duration predictor + OpenUtau proportional vowel-anchored alignment
            (ph_dur_pred,) = self.dur_sess.run(
                ["ph_dur_pred"],
                {
                    "encoder_out": encoder_out,
                    "x_masks": x_masks,
                    "ph_midi": prep.ph_midi,
                },
            )
            ph_dur = fit_phoneme_durations(
                ph_dur_pred=ph_dur_pred,
                word_div=prep.word_div,
                word_dur=prep.word_dur,
                word_is_vowel=prep.word_is_vowel,
                head_frames=prep.head_frames,
                tail_frames=prep.tail_frames,
            )
            n_frames = int(np.sum(ph_dur))

            # Second linguistic pass with exact post-duration word_dur for pitch/variance predictors
            final_word_dur = compute_word_dur_from_ph_dur(prep.word_div, ph_dur)
            if not np.array_equal(final_word_dur, prep.word_dur):
                encoder_out, x_masks = self.linguistic_sess.run(
                    ["encoder_out", "x_masks"],
                    {
                        "tokens": prep.tokens,
                        "languages": prep.languages,
                        "word_div": prep.word_div,
                        "word_dur": final_word_dur,
                    },
                )

            # 3. Pitch contour diffusion
            init_pitch = np.full((1, n_frames), 60.0, dtype=np.float32)
            expr_curve = np.full((1, n_frames), expressiveness, dtype=np.float32)
            retake_pitch = np.ones((1, n_frames), dtype=bool)
            aux_steps_scalar = np.array(min(steps, 8), dtype=np.int64)
            steps_scalar = np.array(steps, dtype=np.int64)

            (pitch_pred,) = self.pitch_sess.run(
                ["pitch_pred"],
                {
                    "encoder_out": encoder_out,
                    "ph_dur": ph_dur,
                    "note_midi": prep.note_midi,
                    "note_rest": prep.note_rest,
                    "note_dur": prep.note_dur,
                    "pitch": init_pitch,
                    "expr": expr_curve,
                    "retake": retake_pitch,
                    "steps": aux_steps_scalar,
                },
            )

            # 4. Variance parameters diffusion (breathiness, voicing, tension)
            zeros_f = np.zeros((1, n_frames), dtype=np.float32)
            retake_var = np.ones((1, n_frames, 3), dtype=bool)
            breathiness_pred, voicing_pred, tension_pred = self.variance_sess.run(
                ["breathiness_pred", "voicing_pred", "tension_pred"],
                {
                    "encoder_out": encoder_out,
                    "ph_dur": ph_dur,
                    "pitch": pitch_pred.astype(np.float32),
                    "breathiness": zeros_f,
                    "voicing": zeros_f,
                    "tension": zeros_f,
                    "retake": retake_var,
                    "steps": aux_steps_scalar,
                },
            )

            # Clamp variance curves to OpenUtau DiffSinger acoustic bounds
            breathiness_clamped = np.clip(breathiness_pred.astype(np.float32), -96.0, 0.0)
            voicing_clamped = np.clip(voicing_pred.astype(np.float32), -96.0, 0.0)
            tension_clamped = np.clip(tension_pred.astype(np.float32), -10.0, 10.0)

            # 5. Acoustic mel diffusion
            f0_hz = (440.0 * np.power(2.0, (pitch_pred.astype(np.float32) - 69.0) / 12.0)).astype(np.float32)
            gender_curve = np.full((1, n_frames), gender, dtype=np.float32)
            velocity_curve = np.ones((1, n_frames), dtype=np.float32)
            depth_scalar = np.array(0.6, dtype=np.float32)

            (mel,) = self.acoustic_sess.run(
                ["mel"],
                {
                    "tokens": prep.tokens,
                    "languages": prep.languages,
                    "durations": ph_dur,
                    "f0": f0_hz,
                    "breathiness": breathiness_clamped,
                    "voicing": voicing_clamped,
                    "tension": tension_clamped,
                    "gender": gender_curve,
                    "velocity": velocity_curve,
                    "depth": depth_scalar,
                    "steps": steps_scalar,
                },
            )

            # 6. PC-NSF-HiFiGAN neural vocoder
            (waveform,) = self.vocoder_sess.run(
                ["waveform"],
                {
                    "mel": mel.astype(np.float32),
                    "f0": f0_hz,
                },
            )

            audio = _postprocess_waveform(
                raw_waveform=waveform,
                head_frames=prep.head_frames,
                body_frames=prep.body_frames,
                target_samples=prep.target_samples,
            )

            sf.write(str(wav_path), audio, SAMPLE_RATE, subtype="PCM_16")
            duration_sec = round(len(audio) / SAMPLE_RATE, 4)
            phoneme_count = int(prep.tokens.shape[1])
            meta_path.write_text(
                json.dumps(
                    {
                        "file_id": file_id,
                        "bpm": prep.bpm,
                        "cycles": prep.cycles,
                        "duration_sec": duration_sec,
                        "sample_rate": SAMPLE_RATE,
                        "phoneme_count": phoneme_count,
                    }
                ),
                encoding="utf-8",
            )

        render_ms = round((time.perf_counter() - t0) * 1000.0, 2)
        return RenderResult(
            file_id=file_id,
            wav_path=wav_path,
            bpm=prep.bpm,
            cycles=prep.cycles,
            duration_sec=duration_sec,
            sample_rate=SAMPLE_RATE,
            render_ms=render_ms,
            cached=False,
            provider=self.active_provider,
            phoneme_count=phoneme_count,
        )
