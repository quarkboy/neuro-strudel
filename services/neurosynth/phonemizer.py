"""Text, note, and beat phonemizer/aligner for NeuroSynth DiffSinger ONNX models."""

from __future__ import annotations

import json
import math
import os
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import numpy as np
import yaml

SAMPLE_RATE = 44100
HOP_SIZE = 512
FRAME_SECONDS = HOP_SIZE / SAMPLE_RATE

# Minimum / maximum comfortable singing range for NeuroSynth (B2 .. G6)
MIN_MIDI = 47
MAX_MIDI = 91
DEFAULT_MIDI = 64  # E4

_NOTE_OFFSETS = {
    "c": 0,
    "d": 2,
    "e": 4,
    "f": 5,
    "g": 7,
    "a": 9,
    "b": 11,
}

_ARPABET_TO_EN = {
    "AA": "en/aa",
    "AE": "en/ae",
    "AH": "en/ah",
    "AO": "en/ao",
    "AW": "en/aw",
    "AX": "en/ax",
    "AY": "en/ay",
    "B": "en/b",
    "CH": "en/ch",
    "D": "en/d",
    "DH": "en/dh",
    "DX": "en/dx",
    "EH": "en/eh",
    "EL": "en/l",
    "EM": "en/m",
    "EN": "en/en",
    "ER": "en/er",
    "EY": "en/ey",
    "F": "en/f",
    "G": "en/g",
    "HH": "en/hh",
    "IH": "en/ih",
    "IY": "en/iy",
    "JH": "en/jh",
    "K": "en/k",
    "L": "en/l",
    "M": "en/m",
    "N": "en/n",
    "NG": "en/ng",
    "OW": "en/ow",
    "OY": "en/oy",
    "P": "en/p",
    "R": "en/r",
    "S": "en/s",
    "SH": "en/sh",
    "T": "en/t",
    "TH": "en/th",
    "UH": "en/uh",
    "UW": "en/uw",
    "V": "en/v",
    "W": "en/w",
    "Y": "en/y",
    "Z": "en/z",
    "ZH": "en/zh",
}

_REST_TOKENS = {"~", "r", "R", "rest", "REST", "SP", "sp"}
_BREATH_TOKENS = {"br", "BR", "AP", "ap"}

_VOWEL_PHONEMES = {
    "en/aa",
    "en/ae",
    "en/ah",
    "en/ao",
    "en/aw",
    "en/ax",
    "en/ay",
    "en/eh",
    "en/er",
    "en/ey",
    "en/ih",
    "en/iy",
    "en/oh",
    "en/ow",
    "en/oy",
    "en/uh",
    "en/uw",
    "ja/a",
    "ja/e",
    "ja/i",
    "ja/o",
    "ja/u",
}

# Fallback decompositions when a dictionary phoneme is absent from phonemes.json
_JA_DECOMPOSITION = {
    "ja/ty": ["ja/t", "ja/y"],
    "ja/dy": ["ja/d", "ja/y"],
    "ja/vy": ["ja/b", "ja/y"],
    "ja/fy": ["ja/f", "ja/y"],
    "ja/ng": ["ja/N"],
    "ja/l": ["ja/r"],
    "vf": ["en/vf"],
    "cl": ["q"],
}

from .paths import resolve_nltk_data_dirs

_G2P_INSTANCE = None


def _noop_typechecked(target=None, *_args, **_kwargs):
    if target is None:
        return lambda fn: fn
    return target


def _disable_typeguard_for_frozen() -> None:
    """Prevent inflect's @typechecked decorator from calling inspect.getsource() in frozen builds."""
    try:
        import typeguard
        import typeguard._decorators as tg_dec

        typeguard.typechecked = _noop_typechecked  # type: ignore[assignment]
        tg_dec.typechecked = _noop_typechecked  # type: ignore[assignment]

        orig_instrument = getattr(tg_dec, "instrument", None)
        if callable(orig_instrument) and not getattr(orig_instrument, "_neuro_safe", False):
            def _safe_instrument(f):
                try:
                    return orig_instrument(f)
                except OSError:
                    return "source code unavailable"

            _safe_instrument._neuro_safe = True  # type: ignore[attr-defined]
            tg_dec.instrument = _safe_instrument  # type: ignore[assignment]
    except ImportError:
        pass


def _ensure_nltk_data_path() -> None:
    nltk_dirs = [str(p) for p in resolve_nltk_data_dirs()]
    if nltk_dirs:
        existing = [p for p in os.environ.get("NLTK_DATA", "").split(os.pathsep) if p]
        merged: List[str] = []
        for entry in nltk_dirs + existing:
            if entry not in merged:
                merged.append(entry)
        os.environ["NLTK_DATA"] = os.pathsep.join(merged)
        try:
            import nltk

            for entry in reversed(merged):
                if entry not in nltk.data.path:
                    nltk.data.path.insert(0, entry)
        except ImportError:
            pass


def _get_g2p():
    global _G2P_INSTANCE
    if _G2P_INSTANCE is None:
        _disable_typeguard_for_frozen()
        _ensure_nltk_data_path()
        from g2p_en import G2p

        _G2P_INSTANCE = G2p()
    return _G2P_INSTANCE


@dataclass
class PreparedSequence:
    tokens: np.ndarray        # int64[1, n_tokens]
    languages: np.ndarray     # int64[1, n_tokens]
    word_div: np.ndarray      # int64[1, n_words]
    word_dur: np.ndarray      # int64[1, n_words]
    ph_midi: np.ndarray       # int64[1, n_tokens]
    note_midi: np.ndarray     # float32[1, n_notes]
    note_rest: np.ndarray     # bool[1, n_notes]
    note_dur: np.ndarray      # int64[1, n_notes]
    word_is_vowel: List[List[bool]]
    head_frames: int
    body_frames: int
    tail_frames: int
    cycles: int
    target_samples: int
    bpm: float
    normalized_events: List[dict]


def parse_note_to_midi(token: str) -> Optional[float]:
    """Parse a Strudel/scientific note name (e.g. 'c4', 'eb4', 'F#5', '60') or rest."""
    cleaned = token.strip()
    if not cleaned or cleaned in _REST_TOKENS or cleaned in _BREATH_TOKENS:
        return None

    # Plain numeric MIDI
    if re.fullmatch(r"-?\d+(?:\.\d+)?", cleaned):
        val = float(cleaned)
        return _clamp_midi(val)

    m = re.fullmatch(r"([A-Ga-g])([#b]?)(-?\d)", cleaned)
    if not m:
        raise ValueError(f"Invalid note token: {token!r}. Expected e.g. c4, eb4, f#5, or ~.")

    letter, accidental, octave_str = m.groups()
    semitone = _NOTE_OFFSETS[letter.lower()]
    if accidental == "#":
        semitone += 1
    elif accidental == "b":
        semitone -= 1
    midi = float((int(octave_str) + 1) * 12 + semitone)
    return _clamp_midi(midi)


def _clamp_midi(midi: float) -> float:
    while midi < MIN_MIDI:
        midi += 12.0
    while midi > MAX_MIDI:
        midi -= 12.0
    return float(max(MIN_MIDI, min(MAX_MIDI, midi)))


def _split_tokens(text: str) -> List[str]:
    return [tok for tok in re.split(r"[\s,|]+", text.strip()) if tok]


class NeuroSynthPhonemizer:
    """Loads DiffSinger dictionaries/phoneme IDs and converts lyrics + notes + beats to ONNX inputs."""

    def __init__(self, model_dir: Path) -> None:
        self.model_dir = Path(model_dir)
        dur_phonemes_path = self.model_dir / "dsdur" / "phonemes.json"
        if not dur_phonemes_path.is_file():
            dur_phonemes_path = self.model_dir / "dsmain" / "phonemes.json"
        with dur_phonemes_path.open("r", encoding="utf-8") as f:
            self.phoneme_to_id: Dict[str, int] = json.load(f)

        lang_path = self.model_dir / "dsmain" / "languages.json"
        with lang_path.open("r", encoding="utf-8") as f:
            self.lang_to_id: Dict[str, int] = json.load(f)

        self.ja_dict: Dict[str, List[str]] = {}
        self.en_dict: Dict[str, List[str]] = {}
        self._load_dictionaries()

    def _load_dictionaries(self) -> None:
        ja_path = self.model_dir / "dsdur" / "dsdict-ja.yaml"
        if ja_path.is_file():
            with ja_path.open("r", encoding="utf-8") as f:
                data = yaml.safe_load(f) or {}
            for entry in data.get("entries", []):
                g = str(entry.get("grapheme", "")).strip()
                phs = [str(p) for p in entry.get("phonemes", [])]
                if g and phs:
                    self.ja_dict[g] = phs

        en_path = self.model_dir / "dsdur" / "dsdict-en.yaml"
        if en_path.is_file():
            with en_path.open("r", encoding="utf-8") as f:
                data = yaml.safe_load(f) or {}
            for entry in data.get("entries", []):
                g = str(entry.get("grapheme", "")).strip().lower()
                phs = [str(p) for p in entry.get("phonemes", [])]
                if g and phs:
                    self.en_dict[g] = phs

    def _resolve_phonemes(self, raw_phonemes: List[str], lang: str) -> List[str]:
        resolved: List[str] = []
        for p in raw_phonemes:
            if p in self.phoneme_to_id:
                resolved.append(p)
                continue
            prefixed = f"{lang}/{p}" if "/" not in p else p
            if prefixed in self.phoneme_to_id:
                resolved.append(prefixed)
                continue
            if p in _JA_DECOMPOSITION:
                for sub in _JA_DECOMPOSITION[p]:
                    if sub in self.phoneme_to_id:
                        resolved.append(sub)
                continue
            # Last resort: strip lang prefix mismatch or replace with schwa/neutral
            bare = p.split("/", 1)[-1]
            alt = f"{'ja' if lang == 'en' else 'en'}/{bare}"
            if alt in self.phoneme_to_id:
                resolved.append(alt)
        if not resolved:
            resolved.append("en/ax" if lang == "en" else "ja/a")
        return resolved

    def syllable_to_phonemes(self, syllable: str, lang: str) -> List[str]:
        """Convert a single lyric syllable/word into valid NeuroSynth phoneme names."""
        tok = syllable.strip()
        if not tok or tok in _REST_TOKENS:
            return ["SP"]
        if tok in _BREATH_TOKENS:
            return ["AP"]

        # Explicit phoneme override syntax: "[hh eh l]" or "[ja/k ja/a]"
        if tok.startswith("[") and tok.endswith("]"):
            inner = _split_tokens(tok[1:-1])
            return self._resolve_phonemes(inner, lang)

        if lang == "ja":
            return self._ja_to_phonemes(tok)
        return self._en_to_phonemes(tok)

    def _en_to_phonemes(self, word: str) -> List[str]:
        cleaned = re.sub(r"[^A-Za-z'\-]", "", word).lower()
        if not cleaned:
            return ["en/ax"]

        if cleaned in self.en_dict:
            return self._resolve_phonemes(self.en_dict[cleaned], "en")

        g2p = _get_g2p()
        raw = g2p(cleaned)
        phs: List[str] = []
        for item in raw:
            if not item or item.isspace():
                continue
            if item.upper().startswith("AH") and item.endswith("0"):
                phs.append("en/ax")
                continue
            base = re.sub(r"[0-9]", "", item).upper()
            mapped = _ARPABET_TO_EN.get(base)
            if mapped:
                phs.append(mapped)

        if not phs:
            # Simple orthographic vowel fallback
            for ch in cleaned:
                if ch in "aeiouy":
                    phs.append({"a": "en/ae", "e": "en/eh", "i": "en/ih", "o": "en/aa", "u": "en/ah", "y": "en/iy"}[ch])
                elif ch.isalpha():
                    phs.append(f"en/{ch}" if f"en/{ch}" in self.phoneme_to_id else "en/s")

        return self._resolve_phonemes(phs, "en")

    def _ja_to_phonemes(self, token: str) -> List[str]:
        if token in self.ja_dict:
            return self._resolve_phonemes(self.ja_dict[token], "ja")

        lower = token.lower()
        if lower in self.ja_dict:
            return self._resolve_phonemes(self.ja_dict[lower], "ja")

        # Greedy longest-match over kana or romaji
        phs: List[str] = []
        idx = 0
        src = lower if re.fullmatch(r"[A-Za-z0-9\-']+", token) else token
        while idx < len(src):
            matched = False
            for length in (3, 2, 1):
                chunk = src[idx : idx + length]
                if chunk in self.ja_dict:
                    phs.extend(self.ja_dict[chunk])
                    idx += length
                    matched = True
                    break
            if not matched:
                idx += 1

        if not phs:
            phs = ["ja/a"]
        return self._resolve_phonemes(phs, "ja")

    def prepare(
        self,
        lyrics: str,
        notes: str,
        durations: str,
        bpm: float,
        lang: str = "en",
        cycles: Optional[int] = None,
    ) -> PreparedSequence:
        """Align lyrics, notes, and beat durations onto an exact BPM-locked Strudel cycle grid."""
        if bpm <= 0:
            raise ValueError("bpm must be positive.")
        lang_norm = "ja" if lang.lower().startswith("j") else "en"
        lang_id = int(self.lang_to_id.get(lang_norm, 1))

        lyric_tokens = _split_tokens(lyrics)
        if not lyric_tokens:
            raise ValueError("lyrics must contain at least one syllable or word.")

        note_tokens = _split_tokens(notes) if notes.strip() else []
        dur_tokens = _split_tokens(durations) if durations.strip() else []

        parsed_notes: List[Optional[float]] = []
        last_midi = float(DEFAULT_MIDI)
        for i in range(len(lyric_tokens)):
            if i < len(note_tokens):
                m = parse_note_to_midi(note_tokens[i])
                if m is not None:
                    last_midi = m
                parsed_notes.append(m)
            else:
                parsed_notes.append(None if lyric_tokens[i] in (_REST_TOKENS | _BREATH_TOKENS) else last_midi)

        parsed_beats: List[float] = []
        last_beat = 1.0
        for i in range(len(lyric_tokens)):
            if i < len(dur_tokens):
                try:
                    val = float(dur_tokens[i])
                except ValueError as exc:
                    raise ValueError(f"Invalid duration {dur_tokens[i]!r}; expected beats as float.") from exc
                if val <= 0:
                    raise ValueError(f"Duration must be positive, got {val}.")
                last_beat = val
                parsed_beats.append(val)
            else:
                parsed_beats.append(last_beat)

        # Build aligned phrase events: merge consecutive rests or assign SP/AP/melisma phonemes
        events: List[dict] = []
        prev_sung_vowel: Optional[str] = None
        for idx, ltok in enumerate(lyric_tokens):
            midi = parsed_notes[idx]
            beats = parsed_beats[idx]

            if ltok in _BREATH_TOKENS:
                events.append({"label": ltok, "phonemes": ["AP"], "midi": 0.0, "rest": True, "beats": beats})
                continue

            if ltok in _REST_TOKENS or midi is None:
                events.append({"label": "~", "phonemes": ["SP"], "midi": 0.0, "rest": True, "beats": beats})
                continue

            if ltok == "-":
                melisma_ph = prev_sung_vowel or ("ja/a" if lang_norm == "ja" else "en/aa")
                events.append({"label": "-", "phonemes": [melisma_ph], "midi": midi, "rest": False, "beats": beats})
                continue

            phs = self.syllable_to_phonemes(ltok, lang_norm)
            vowels = [p for p in phs if p in _VOWEL_PHONEMES]
            if vowels:
                prev_sung_vowel = vowels[-1]
            events.append({"label": ltok, "phonemes": phs, "midi": midi, "rest": False, "beats": beats})

        total_beats = sum(e["beats"] for e in events)
        computed_cycles = cycles if (cycles is not None and cycles > 0) else max(1, math.ceil((total_beats - 1e-4) / 4.0))
        grid_beats = computed_cycles * 4.0
        if grid_beats > total_beats + 1e-4:
            events.append({
                "label": "~",
                "phonemes": ["SP"],
                "midi": 0.0,
                "rest": True,
                "beats": grid_beats - total_beats,
            })

        total_body_seconds = computed_cycles * (240.0 / bpm)
        target_samples = max(HOP_SIZE, round(total_body_seconds * SAMPLE_RATE))
        body_frames = max(len(events), round(target_samples / HOP_SIZE))

        # Distribute body_frames proportionally with exact cumulative rounding
        total_grid_beats = sum(e["beats"] for e in events)
        cum_beats = 0.0
        prev_frame = 0
        for ev in events:
            cum_beats += ev["beats"]
            next_frame = round((cum_beats / total_grid_beats) * body_frames)
            ev["frames"] = max(1, next_frame - prev_frame)
            prev_frame += ev["frames"]

        # Ensure every event has at least len(phonemes) frames and total equals body_frames
        for ev in events:
            min_f = len(ev["phonemes"])
            if ev["frames"] < min_f:
                ev["frames"] = min_f
        frame_diff = sum(ev["frames"] for ev in events) - body_frames
        if frame_diff != 0:
            # Adjust trailing rest or longest event to keep exact body_frames sum
            candidates = sorted(range(len(events)), key=lambda i: (events[i]["rest"], events[i]["frames"]), reverse=True)
            for idx in candidates:
                if frame_diff == 0:
                    break
                min_f = len(events[idx]["phonemes"])
                if frame_diff > 0:
                    reducible = max(0, events[idx]["frames"] - min_f)
                    delta = min(reducible, frame_diff)
                    events[idx]["frames"] -= delta
                    frame_diff -= delta
                else:
                    events[idx]["frames"] += -frame_diff
                    frame_diff = 0
            if frame_diff != 0:
                body_frames = sum(ev["frames"] for ev in events)

        head_frames = 12  # ~139 ms leading SP for DiffSinger phrase context
        tail_frames = 12  # ~139 ms trailing SP for DiffSinger decay context

        full_events = (
            [{"label": "SP_head", "phonemes": ["SP"], "midi": 0.0, "rest": True, "beats": 0.0, "frames": head_frames}]
            + events
            + [{"label": "SP_tail", "phonemes": ["SP"], "midi": 0.0, "rest": True, "beats": 0.0, "frames": tail_frames}]
        )

        token_ids: List[int] = []
        lang_ids: List[int] = []
        ph_midi: List[int] = []
        word_div: List[int] = []
        word_dur: List[int] = []
        note_midi: List[float] = []
        note_rest: List[bool] = []
        note_dur: List[int] = []
        word_is_vowel: List[List[bool]] = []

        for ev in full_events:
            phs: List[str] = ev["phonemes"]
            w_dur = int(ev["frames"])
            is_rest = bool(ev["rest"])
            midi_val = float(ev["midi"])

            word_div.append(len(phs))
            word_dur.append(w_dur)
            note_midi.append(midi_val if not is_rest else 60.0)
            note_rest.append(is_rest)
            note_dur.append(w_dur)
            word_is_vowel.append([p in _VOWEL_PHONEMES for p in phs])

            for p in phs:
                pid = self.phoneme_to_id.get(p)
                if pid is None:
                    pid = self.phoneme_to_id.get("SP", 3)
                token_ids.append(int(pid))
                lang_ids.append(0 if p in ("SP", "AP", "EP", "q") else lang_id)
                ph_midi.append(0 if is_rest else int(round(midi_val)))

        return PreparedSequence(
            tokens=np.array([token_ids], dtype=np.int64),
            languages=np.array([lang_ids], dtype=np.int64),
            word_div=np.array([word_div], dtype=np.int64),
            word_dur=np.array([word_dur], dtype=np.int64),
            ph_midi=np.array([ph_midi], dtype=np.int64),
            note_midi=np.array([note_midi], dtype=np.float32),
            note_rest=np.array([note_rest], dtype=bool),
            note_dur=np.array([note_dur], dtype=np.int64),
            word_is_vowel=word_is_vowel,
            head_frames=head_frames,
            body_frames=body_frames,
            tail_frames=tail_frames,
            cycles=computed_cycles,
            target_samples=target_samples,
            bpm=float(bpm),
            normalized_events=[
                {"label": e["label"], "phonemes": e["phonemes"], "midi": e["midi"], "rest": e["rest"], "frames": e["frames"]}
                for e in events
            ],
        )


def fit_phoneme_durations(
    ph_dur_pred: np.ndarray,
    word_div: np.ndarray,
    word_dur: np.ndarray,
    word_is_vowel: List[List[bool]],
) -> np.ndarray:
    """Scale predicted phoneme durations inside each word to match exact word_dur frame counts."""
    preds = np.maximum(1.0, ph_dur_pred[0].astype(np.float64))
    divs = word_div[0]
    durs = word_dur[0]

    fitted: List[int] = []
    offset = 0
    for w_idx, count in enumerate(divs):
        c = int(count)
        target = int(durs[w_idx])
        w_preds = preds[offset : offset + c]
        vowel_flags = word_is_vowel[w_idx]
        offset += c

        if c == 1:
            fitted.append(max(1, target))
            continue

        # Keep consonants crisp when there is at least one vowel in the word
        vowel_indices = [i for i, v in enumerate(vowel_flags) if v]
        cons_indices = [i for i, v in enumerate(vowel_flags) if not v]

        out = [1] * c
        if vowel_indices and target > c:
            max_cons_budget = max(len(cons_indices), int(round(target * 0.45)))
            cons_raw = sum(w_preds[i] for i in cons_indices)
            if cons_indices:
                cons_scale = min(1.0, max_cons_budget / max(cons_raw, 1e-6))
                for i in cons_indices:
                    out[i] = max(1, int(round(w_preds[i] * cons_scale)))
            used_cons = sum(out[i] for i in cons_indices)
            # Ensure at least 1 frame per vowel remains
            if used_cons > target - len(vowel_indices):
                excess = used_cons - (target - len(vowel_indices))
                for i in sorted(cons_indices, key=lambda idx: out[idx], reverse=True):
                    if excess <= 0:
                        break
                    take = min(excess, out[i] - 1)
                    out[i] -= take
                    excess -= take

            vowel_budget = target - sum(out[i] for i in cons_indices)
            vowel_raw = sum(w_preds[i] for i in vowel_indices)
            assigned = 0
            for pos, i in enumerate(vowel_indices):
                if pos == len(vowel_indices) - 1:
                    out[i] = max(1, vowel_budget - assigned)
                else:
                    part = max(1, int(round(vowel_budget * (w_preds[i] / max(vowel_raw, 1e-6)))))
                    remaining_vowels = len(vowel_indices) - pos - 1
                    part = min(part, vowel_budget - assigned - remaining_vowels)
                    out[i] = part
                    assigned += part
        else:
            raw_sum = float(np.sum(w_preds))
            assigned = 0
            for i in range(c):
                if i == c - 1:
                    out[i] = max(1, target - assigned)
                else:
                    part = max(1, int(round(target * (w_preds[i] / max(raw_sum, 1e-6)))))
                    part = min(part, target - assigned - (c - i - 1))
                    out[i] = part
                    assigned += part

        fitted.extend(out)

    return np.array([fitted], dtype=np.int64)
