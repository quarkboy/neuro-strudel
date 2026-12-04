"""Text, note, and beat phonemizer/aligner matching OpenUtau DiffSinger ONNX conventions."""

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

from .paths import resolve_nltk_data_dirs

SAMPLE_RATE = 44100
HOP_SIZE = 512
FRAME_SECONDS = HOP_SIZE / SAMPLE_RATE

# Matches OpenUtau DiffSingerUtils.headFrames / tailFrames
HEAD_FRAMES = 8
TAIL_FRAMES = 8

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

# Matches dsdict-en.yaml / dsdict-ja.yaml vowel definitions (including AP, SP, EP, ja/N, en/en)
_VOWEL_PHONEMES = {
    "SP",
    "AP",
    "EP",
    "en/aa",
    "en/ae",
    "en/ah",
    "en/ao",
    "en/aw",
    "en/ax",
    "en/ay",
    "en/eh",
    "en/en",
    "en/er",
    "en/ey",
    "en/ih",
    "en/iy",
    "en/oh",
    "en/ow",
    "en/oy",
    "en/uh",
    "en/uw",
    "ja/N",
    "ja/a",
    "ja/e",
    "ja/i",
    "ja/o",
    "ja/u",
}

_VOCAL_NUCLEUS_VOWELS = _VOWEL_PHONEMES - {"SP", "AP", "EP"}
_GLIDE_PHONEMES = {"en/w", "en/y", "ja/w", "ja/y"}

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

    if re.fullmatch(r"-?\d+(?:\.\d+)?", cleaned):
        return _clamp_midi(float(cleaned))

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


def _fill_rest_midi(note_midi: List[float], note_rest: List[bool]) -> List[float]:
    """Match OpenUtau PaddedNoteTimeline: fill rest note_midi from nearest non-rest note."""
    filled = list(note_midi)
    if not filled or all(note_rest):
        return [60.0] * len(filled)

    n = len(note_rest)
    i = 0
    while i < n:
        if not note_rest[i]:
            i += 1
            continue
        j = i
        while j < n and note_rest[j]:
            j += 1
        if i == 0:
            for k in range(0, j):
                filled[k] = filled[j]
        elif j == n:
            for k in range(i, n):
                filled[k] = filled[i - 1]
        else:
            mid = (i + j + 1) // 2
            for k in range(i, mid):
                filled[k] = filled[i - 1]
            for k in range(mid, j):
                filled[k] = filled[j]
        i = j
    return filled


def _split_phonemes_into_syllables(phonemes: List[str], count: int) -> List[List[str]]:
    """Split a whole word's phoneme sequence across `count` note slots like OpenUtau ProcessWord."""
    if count <= 1:
        return [list(phonemes)]

    starts: List[int] = []
    for i, ph in enumerate(phonemes):
        if ph in _VOCAL_NUCLEUS_VOWELS:
            if (
                i >= 2
                and phonemes[i - 1] in _GLIDE_PHONEMES
                and phonemes[i - 2] not in _VOCAL_NUCLEUS_VOWELS
            ):
                starts.append(i - 1)
            else:
                starts.append(i)

    if not starts:
        starts = [0]

    # Leading onset consonants stay on the first syllable
    starts[0] = 0

    buckets: List[List[str]] = [[] for _ in range(count)]
    last_vowel = next((p for p in reversed(phonemes) if p in _VOCAL_NUCLEUS_VOWELS), phonemes[-1])

    for s_idx in range(min(count, len(starts))):
        p_start = starts[s_idx]
        p_end = len(phonemes) if s_idx == min(count, len(starts)) - 1 else starts[s_idx + 1]
        buckets[s_idx] = list(phonemes[p_start:p_end])

    # Extrapolate melisma vowel if user spans more notes than word has syllables
    for s_idx in range(len(starts), count):
        buckets[s_idx] = [last_vowel]

    return buckets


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
        cleaned = re.sub(r"[^A-Za-z']", "", word).lower()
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
            for ch in cleaned:
                if ch in "aeiouy":
                    phs.append(
                        {"a": "en/ae", "e": "en/eh", "i": "en/ih", "o": "en/aa", "u": "en/ah", "y": "en/iy"}[ch]
                    )
                elif ch.isalpha():
                    phs.append(f"en/{ch}" if f"en/{ch}" in self.phoneme_to_id else "en/s")

        return self._resolve_phonemes(phs, "en")

    def _ja_to_phonemes(self, token: str) -> List[str]:
        if token in self.ja_dict:
            return self._resolve_phonemes(self.ja_dict[token], "ja")

        lower = token.lower()
        if lower in self.ja_dict:
            return self._resolve_phonemes(self.ja_dict[lower], "ja")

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

    def _expand_lyric_slots(
        self,
        raw_lyrics: List[str],
        note_tokens: List[str],
        dur_tokens: List[str],
    ) -> Tuple[List[dict], List[Optional[float]], List[float]]:
        """
        Expand hyphenated whole words (e.g. 'hel-lo') and '+' syllable extensions (e.g. 'hello +')
        so multi-syllable English words run through whole-word G2P before splitting across notes.
        """
        # Identify words with internal hyphens (excluding standalone '-' / rests / bracket overrides)
        has_hyphen_splits = any(
            "-" in tok
            and tok not in ("-",)
            and not (tok.startswith("[") and tok.endswith("]"))
            and re.search(r"[A-Za-z]-[A-Za-z]", tok)
            for tok in raw_lyrics
        )

        # Build slot descriptors: {token, word_group_id, whole_word, slot_index, word_span}
        raw_word_notes: List[Optional[float]] = []
        raw_word_beats: List[float] = []
        last_midi = float(DEFAULT_MIDI)
        for i in range(len(raw_lyrics)):
            if i < len(note_tokens):
                m = parse_note_to_midi(note_tokens[i])
                if m is not None:
                    last_midi = m
                raw_word_notes.append(m)
            else:
                raw_word_notes.append(
                    None if raw_lyrics[i] in (_REST_TOKENS | _BREATH_TOKENS) else last_midi
                )
        last_beat = 1.0
        for i in range(len(raw_lyrics)):
            if i < len(dur_tokens):
                val = float(dur_tokens[i])
                if val <= 0:
                    raise ValueError(f"Duration must be positive, got {val}.")
                last_beat = val
                raw_word_beats.append(val)
            else:
                raw_word_beats.append(last_beat)

        # Decide whether note_tokens/dur_tokens count matches hyphen-expanded slots or unsplit tokens
        hyphen_parts: List[List[str]] = []
        for tok in raw_lyrics:
            if (
                has_hyphen_splits
                and re.search(r"[A-Za-z]-[A-Za-z]", tok)
                and not (tok.startswith("[") and tok.endswith("]"))
            ):
                parts = [p for p in tok.split("-") if p]
                hyphen_parts.append(parts if len(parts) > 1 else [tok])
            else:
                hyphen_parts.append([tok])

        total_hyphen_slots = sum(len(p) for p in hyphen_parts)
        one_note_per_word = (
            has_hyphen_splits
            and len(note_tokens) == len(raw_lyrics)
            and total_hyphen_slots > len(raw_lyrics)
        )

        expanded_tokens: List[dict] = []
        aligned_notes: List[Optional[float]] = []
        aligned_beats: List[float] = []

        # Build expanded slots and map notes/beats cleanly
        word_group_id = 0
        slot_cursor = 0
        last_exp_midi = float(DEFAULT_MIDI)
        last_exp_beat = 1.0

        for idx, parts in enumerate(hyphen_parts):
            orig = raw_lyrics[idx]
            if len(parts) > 1:
                whole_word = orig.replace("-", "")
                for s_i, part in enumerate(parts):
                    expanded_tokens.append(
                        {
                            "label": part,
                            "group_id": word_group_id,
                            "whole_word": whole_word,
                            "is_continuation": s_i > 0,
                        }
                    )
                    if one_note_per_word:
                        aligned_notes.append(raw_word_notes[idx])
                        aligned_beats.append(raw_word_beats[idx] / len(parts))
                    else:
                        if slot_cursor < len(note_tokens):
                            m = parse_note_to_midi(note_tokens[slot_cursor])
                            if m is not None:
                                last_exp_midi = m
                            aligned_notes.append(m)
                        else:
                            aligned_notes.append(last_exp_midi)
                        if slot_cursor < len(dur_tokens):
                            val = float(dur_tokens[slot_cursor])
                            if val <= 0:
                                raise ValueError(f"Duration must be positive, got {val}.")
                            last_exp_beat = val
                            aligned_beats.append(val)
                        else:
                            aligned_beats.append(last_exp_beat)
                    slot_cursor += 1
                word_group_id += 1
            elif orig == "+" and expanded_tokens:
                prev_slot = expanded_tokens[-1]
                expanded_tokens.append(
                    {
                        "label": "+",
                        "group_id": prev_slot["group_id"],
                        "whole_word": prev_slot["whole_word"],
                        "is_continuation": True,
                    }
                )
                if one_note_per_word:
                    aligned_notes.append(raw_word_notes[idx])
                    aligned_beats.append(raw_word_beats[idx])
                else:
                    if slot_cursor < len(note_tokens):
                        m = parse_note_to_midi(note_tokens[slot_cursor])
                        if m is not None:
                            last_exp_midi = m
                        aligned_notes.append(m)
                    else:
                        aligned_notes.append(last_exp_midi)
                    if slot_cursor < len(dur_tokens):
                        val = float(dur_tokens[slot_cursor])
                        if val <= 0:
                            raise ValueError(f"Duration must be positive, got {val}.")
                        last_exp_beat = val
                        aligned_beats.append(val)
                    else:
                        aligned_beats.append(last_exp_beat)
                slot_cursor += 1
            else:
                is_special = orig in (_REST_TOKENS | _BREATH_TOKENS | {"-"}) or (
                    orig.startswith("[") and orig.endswith("]")
                )
                expanded_tokens.append(
                    {
                        "label": orig,
                        "group_id": word_group_id,
                        "whole_word": None if is_special else orig,
                        "is_continuation": False,
                    }
                )
                word_group_id += 1
                if one_note_per_word:
                    aligned_notes.append(raw_word_notes[idx])
                    aligned_beats.append(raw_word_beats[idx])
                else:
                    if slot_cursor < len(note_tokens):
                        m = parse_note_to_midi(note_tokens[slot_cursor])
                        if m is not None:
                            last_exp_midi = m
                        aligned_notes.append(m)
                    else:
                        aligned_notes.append(
                            None if orig in (_REST_TOKENS | _BREATH_TOKENS) else last_exp_midi
                        )
                    if slot_cursor < len(dur_tokens):
                        val = float(dur_tokens[slot_cursor])
                        if val <= 0:
                            raise ValueError(f"Duration must be positive, got {val}.")
                        last_exp_beat = val
                        aligned_beats.append(val)
                    else:
                        aligned_beats.append(last_exp_beat)
                slot_cursor += 1

        return expanded_tokens, aligned_notes, aligned_beats

    def prepare(
        self,
        lyrics: str,
        notes: str,
        durations: str,
        bpm: float,
        lang: str = "en",
        cycles: Optional[int] = None,
    ) -> PreparedSequence:
        """Align lyrics, notes, and beat durations onto an OpenUtau-compatible DiffSinger grid."""
        if bpm <= 0:
            raise ValueError("bpm must be positive.")
        lang_norm = "ja" if lang.lower().startswith("j") else "en"
        lang_id = int(self.lang_to_id.get(lang_norm, 1))

        lyric_tokens = _split_tokens(lyrics)
        if not lyric_tokens:
            raise ValueError("lyrics must contain at least one syllable or word.")

        note_tokens = _split_tokens(notes) if notes.strip() else []
        dur_tokens = _split_tokens(durations) if durations.strip() else []

        for d_tok in dur_tokens:
            try:
                float(d_tok)
            except ValueError as exc:
                raise ValueError(f"Invalid duration {d_tok!r}; expected beats as float.") from exc

        slots, parsed_notes, parsed_beats = self._expand_lyric_slots(
            lyric_tokens, note_tokens, dur_tokens
        )

        # Precompute whole-word phoneme splits for grouped slots (e.g. 'hel-lo', 'hello +')
        group_indices: Dict[int, List[int]] = {}
        for idx, slot in enumerate(slots):
            if slot["whole_word"]:
                group_indices.setdefault(slot["group_id"], []).append(idx)

        slot_phonemes: Dict[int, List[str]] = {}
        for gid, idxs in group_indices.items():
            # Keep rests out of whole-word phoneme splitting if user put ~ on one note
            sung_idxs = [
                i for i in idxs
                if parsed_notes[i] is not None
                and slots[i]["label"] not in (_REST_TOKENS | _BREATH_TOKENS)
            ]
            if len(sung_idxs) > 1:
                whole_phs = self.syllable_to_phonemes(str(slots[sung_idxs[0]]["whole_word"]), lang_norm)
                split = _split_phonemes_into_syllables(whole_phs, len(sung_idxs))
                for s_pos, slot_i in enumerate(sung_idxs):
                    slot_phonemes[slot_i] = split[s_pos]

        # Build aligned body events
        events: List[dict] = []
        prev_sung_vowel: Optional[str] = None
        for idx, slot in enumerate(slots):
            ltok = slot["label"]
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

            phs = slot_phonemes.get(idx) or self.syllable_to_phonemes(ltok, lang_norm)
            vowels = [p for p in phs if p in _VOCAL_NUCLEUS_VOWELS]
            if vowels:
                prev_sung_vowel = vowels[-1]
            events.append({"label": ltok, "phonemes": phs, "midi": midi, "rest": False, "beats": beats})

        total_beats = sum(e["beats"] for e in events)
        computed_cycles = (
            cycles if (cycles is not None and cycles > 0) else max(1, math.ceil((total_beats - 1e-4) / 4.0))
        )
        grid_beats = computed_cycles * 4.0
        if grid_beats > total_beats + 1e-4:
            events.append(
                {
                    "label": "~",
                    "phonemes": ["SP"],
                    "midi": 0.0,
                    "rest": True,
                    "beats": grid_beats - total_beats,
                }
            )

        total_body_seconds = computed_cycles * (240.0 / bpm)
        target_samples = max(HOP_SIZE, round(total_body_seconds * SAMPLE_RATE))
        body_frames = max(len(events), round(target_samples / HOP_SIZE))

        # Distribute body_frames proportionally with cumulative rounding
        total_grid_beats = sum(e["beats"] for e in events)
        cum_beats = 0.0
        prev_frame = 0
        for ev in events:
            cum_beats += ev["beats"]
            next_frame = round((cum_beats / total_grid_beats) * body_frames)
            ev["frames"] = max(1, next_frame - prev_frame)
            prev_frame += ev["frames"]

        # Ensure every event can hold its phoneme count + minimum headroom
        for ev in events:
            min_f = max(1, len(ev["phonemes"]))
            if ev["frames"] < min_f:
                ev["frames"] = min_f
        frame_diff = sum(ev["frames"] for ev in events) - body_frames
        if frame_diff != 0:
            candidates = sorted(
                range(len(events)),
                key=lambda i: (events[i]["rest"], events[i]["frames"]),
                reverse=True,
            )
            for idx in candidates:
                if frame_diff == 0:
                    break
                min_f = max(1, len(events[idx]["phonemes"]))
                if frame_diff > 0:
                    reducible = max(0, events[idx]["frames"] - min_f)
                    delta = min(reducible, frame_diff)
                    events[idx]["frames"] -= delta
                    frame_diff -= delta
                else:
                    events[idx]["frames"] += -frame_diff
                    frame_diff = 0
            body_frames = sum(ev["frames"] for ev in events)

        head_frames = HEAD_FRAMES
        tail_frames = TAIL_FRAMES

        full_events = (
            [{"label": "SP_head", "phonemes": ["SP"], "midi": 0.0, "rest": True, "beats": 0.0, "frames": head_frames}]
            + events
            + [{"label": "SP_tail", "phonemes": ["SP"], "midi": 0.0, "rest": True, "beats": 0.0, "frames": tail_frames}]
        )

        raw_note_midi = [0.0 if ev["rest"] else float(ev["midi"]) for ev in full_events]
        note_rest = [bool(ev["rest"]) for ev in full_events]
        note_dur = [int(ev["frames"]) for ev in full_events]
        note_midi = _fill_rest_midi(raw_note_midi, note_rest)

        # Flatten padded phonemes alongside their owning event index and nearest-filled MIDI pitch
        flat_phonemes: List[str] = []
        flat_owner: List[int] = []
        flat_midi: List[int] = []
        for ev_idx, ev in enumerate(full_events):
            ev_midi = int(round(note_midi[ev_idx]))
            for p in ev["phonemes"]:
                flat_phonemes.append(p)
                flat_owner.append(ev_idx)
                flat_midi.append(ev_midi)

        # Build OpenUtau vowel-anchored word_div & word_dur groups:
        # Group 0 holds [SP_head, ...leading onset consonants before first vowel/rest]
        # Group 1..G-2 each start on a vowel nucleus (or SP/AP) inside body
        # Group G-1 holds [SP_tail]
        tail_idx = len(flat_phonemes) - 1
        vowel_ids = [
            i for i in range(1, tail_idx) if flat_phonemes[i] in _VOWEL_PHONEMES
        ]
        if not vowel_ids:
            vowel_ids = [max(1, tail_idx - 1)]

        group_ranges: List[Tuple[int, int]] = []
        group_ranges.append((0, vowel_ids[0]))
        for pos, v_idx in enumerate(vowel_ids):
            end_idx = vowel_ids[pos + 1] if pos + 1 < len(vowel_ids) else tail_idx
            group_ranges.append((v_idx, end_idx))
        group_ranges.append((tail_idx, tail_idx + 1))

        word_div = [end - start for start, end in group_ranges]

        # Distribute each full_event's frame budget across the vowel-anchored group(s) it owns
        event_to_groups: Dict[int, List[int]] = {}
        for g_idx, (start, _end) in enumerate(group_ranges):
            if g_idx == 0:
                event_to_groups.setdefault(0, []).append(0)
            elif g_idx == len(group_ranges) - 1:
                event_to_groups.setdefault(len(full_events) - 1, []).append(g_idx)
            else:
                owner_ev = flat_owner[start]
                event_to_groups.setdefault(owner_ev, []).append(g_idx)

        word_dur = [0] * len(group_ranges)
        word_dur[0] = head_frames
        word_dur[-1] = tail_frames

        # Handle any body event (1..len-2) that didn't anchor its own vowel (e.g. consonant-only token)
        prev_valid_group = 1
        for ev_idx in range(1, len(full_events) - 1):
            ev_frames = int(full_events[ev_idx]["frames"])
            owned = event_to_groups.get(ev_idx, [])
            if not owned:
                word_dur[prev_valid_group] += ev_frames
                continue
            prev_valid_group = owned[-1]
            per_g = ev_frames // len(owned)
            rem = ev_frames % len(owned)
            for idx_in_owned, g_idx in enumerate(owned):
                word_dur[g_idx] += per_g + (1 if idx_in_owned == len(owned) - 1 and rem else 0) + (1 if idx_in_owned < rem and idx_in_owned != len(owned) - 1 else 0)
            # Rebalance exact integer division remainder cleanly
            assigned_sum = sum(word_dur[g] for g in owned)
            expected_before = assigned_sum - ev_frames
            if expected_before != 0:
                # Reset and distribute exact sum
                for g in owned:
                    word_dur[g] = 0
                base_val = ev_frames // len(owned)
                extra = ev_frames % len(owned)
                for pos_g, g in enumerate(owned):
                    word_dur[g] = base_val + (1 if pos_g < extra else 0)

        # Guarantee sum(word_dur) == sum(note_dur) and each group >= 1
        assert sum(word_dur) == sum(note_dur), f"word_dur sum {sum(word_dur)} != note_dur sum {sum(note_dur)}"

        token_ids: List[int] = []
        lang_ids: List[int] = []
        for p in flat_phonemes:
            pid = self.phoneme_to_id.get(p)
            if pid is None:
                pid = self.phoneme_to_id.get("SP", 3)
            token_ids.append(int(pid))
            lang_ids.append(0 if p in ("SP", "AP", "EP", "q") else lang_id)

        word_is_vowel = [
            [flat_phonemes[i] in _VOWEL_PHONEMES for i in range(start, end)]
            for start, end in group_ranges
        ]

        return PreparedSequence(
            tokens=np.array([token_ids], dtype=np.int64),
            languages=np.array([lang_ids], dtype=np.int64),
            word_div=np.array([word_div], dtype=np.int64),
            word_dur=np.array([word_dur], dtype=np.int64),
            ph_midi=np.array([flat_midi], dtype=np.int64),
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
                {
                    "label": e["label"],
                    "phonemes": e["phonemes"],
                    "midi": e["midi"],
                    "rest": e["rest"],
                    "frames": e["frames"],
                }
                for e in events
            ],
        )


def _stretch_group_proportional(preds: np.ndarray, target_frames: int) -> List[int]:
    """Proportional stretch matching OpenUtau's DiffSingerBasePhonemizer.stretch()."""
    c = len(preds)
    if c == 1:
        return [max(1, int(target_frames))]
    target = max(c, int(target_frames))
    weights = np.maximum(1.0, preds.astype(np.float64))
    total_w = float(np.sum(weights))
    cum_w = 0.0
    prev_f = 0
    out: List[int] = []
    for i in range(c):
        cum_w += float(weights[i])
        next_f = round((cum_w / total_w) * target)
        step = max(1, next_f - prev_f)
        remaining_slots = c - i - 1
        max_allowed = target - prev_f - remaining_slots
        if step > max_allowed:
            step = max(1, max_allowed)
        out.append(step)
        prev_f += step
    if prev_f != target:
        out[0] = max(1, out[0] + (target - prev_f))
    return out


def fit_phoneme_durations(
    ph_dur_pred: np.ndarray,
    word_div: np.ndarray,
    word_dur: np.ndarray,
    word_is_vowel: Optional[List[List[bool]]] = None,
    head_frames: int = HEAD_FRAMES,
    tail_frames: int = TAIL_FRAMES,
) -> np.ndarray:
    """
    Stretch dur.onnx predictions across vowel-anchored word groups using OpenUtau's proportional alignment.
    Group 0 keeps ph_dur[0] == head_frames (SP_head) and places any leading onset consonants cleanly
    at the start of body_frames (borrowing from Group 1 so total duration stays BPM-locked).
    """
    del word_is_vowel
    preds = np.maximum(1.0, ph_dur_pred[0].astype(np.float64))
    divs = [int(x) for x in word_div[0]]
    targets = [int(x) for x in word_dur[0]]
    n_groups = len(divs)

    group_slices: List[np.ndarray] = []
    offset = 0
    for c in divs:
        group_slices.append(preds[offset : offset + c])
        offset += c

    fitted_groups: List[List[int]] = [[] for _ in range(n_groups)]

    # Group 0: [SP_head, ...leading_onsets]
    c0 = divs[0]
    if c0 == 1:
        fitted_groups[0] = [head_frames]
        group1_adjust = 0
    else:
        onset_preds = np.maximum(1.0, group_slices[0][1:])
        raw_onsets = [max(1, int(round(v))) for v in onset_preds]
        # Ensure Group 1 keeps at least its minimum phoneme count and at least ~2/3 of its duration
        group1_min = divs[1] if n_groups > 2 else 1
        max_onset_budget = max(
            len(raw_onsets),
            min(targets[1] - group1_min, max(len(raw_onsets), int(round(targets[1] * 0.35)))),
        )
        onset_sum = sum(raw_onsets)
        if onset_sum > max_onset_budget and max_onset_budget >= len(raw_onsets):
            raw_onsets = _stretch_group_proportional(onset_preds, max_onset_budget)
            onset_sum = sum(raw_onsets)
        fitted_groups[0] = [head_frames] + raw_onsets
        group1_adjust = -onset_sum

    # Middle groups 1..n_groups-2: stretch proportionally over each group's target frame budget
    for g in range(1, n_groups - 1):
        budget = targets[g] + (group1_adjust if g == 1 else 0)
        fitted_groups[g] = _stretch_group_proportional(group_slices[g], budget)

    # Last group: [SP_tail]
    if n_groups > 1:
        fitted_groups[-1] = [tail_frames]

    flat: List[int] = []
    for grp in fitted_groups:
        flat.extend(grp)
    return np.array([flat], dtype=np.int64)


def compute_word_dur_from_ph_dur(word_div: np.ndarray, ph_dur: np.ndarray) -> np.ndarray:
    """Recompute word_dur sums directly from fitted ph_dur for second-pass linguistic conditioning."""
    divs = word_div[0]
    durs = ph_dur[0]
    out: List[int] = []
    offset = 0
    for c in divs:
        c_int = int(c)
        out.append(int(np.sum(durs[offset : offset + c_int])))
        offset += c_int
    return np.array([out], dtype=np.int64)
