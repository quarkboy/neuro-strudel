"""Cross-platform path resolvers for dev checkouts and PyInstaller frozen releases."""

from __future__ import annotations

import os
import sys
from pathlib import Path
from typing import List, Optional

VOCODER_FILENAME = "pc_nsf_hifigan_44.1k_hop512_128bin_2025.02.onnx"
MODEL_SUBDIR = "NeuroSynth-1.1-nano"


def is_frozen() -> bool:
    return bool(getattr(sys, "frozen", False) and hasattr(sys, "_MEIPASS"))


def bundle_root() -> Path:
    if is_frozen():
        return Path(getattr(sys, "_MEIPASS")).resolve()
    return Path(__file__).resolve().parents[2]


def user_data_dir() -> Path:
    override = os.environ.get("NEURO_STRUDEL_DATA_DIR", "").strip()
    if override:
        return Path(override).expanduser().resolve()

    if sys.platform == "win32":
        base = Path(os.environ.get("LOCALAPPDATA") or (Path.home() / "AppData" / "Local"))
        return base / "neuro-strudel"
    if sys.platform == "darwin":
        return Path.home() / "Library" / "Application Support" / "neuro-strudel"

    xdg = os.environ.get("XDG_DATA_HOME", "").strip()
    base = Path(xdg).expanduser() if xdg else (Path.home() / ".local" / "share")
    return base / "neuro-strudel"


def resolve_models_root() -> Path:
    override = os.environ.get("NEUROSYNTH_MODELS_ROOT", "").strip()
    if override:
        return Path(override).expanduser().resolve()

    if not is_frozen():
        repo_models = Path(__file__).resolve().parents[2] / "models"
        if (repo_models / "neurosynth" / MODEL_SUBDIR / "dsmain" / "acoustic.onnx").is_file():
            return repo_models

    return user_data_dir() / "models"


def resolve_model_dir() -> Path:
    override = os.environ.get("NEUROSYNTH_MODEL_DIR", "").strip()
    if override:
        return Path(override).expanduser().resolve()
    return resolve_models_root() / "neurosynth" / MODEL_SUBDIR


def resolve_vocoder_path() -> Path:
    override = os.environ.get("NEUROSYNTH_VOCODER_PATH", "").strip()
    if override:
        return Path(override).expanduser().resolve()
    return resolve_models_root() / "vocoder" / VOCODER_FILENAME


def resolve_cache_dir() -> Path:
    override = os.environ.get("NEUROSYNTH_CACHE_DIR", "").strip()
    if override:
        return Path(override).expanduser().resolve()
    if not is_frozen():
        return Path(__file__).resolve().parent / "cache"
    return user_data_dir() / "cache"


def resolve_dist_dir() -> Optional[Path]:
    override = os.environ.get("NEURO_STRUDEL_DIST_DIR", "").strip()
    candidates = [Path(override).expanduser().resolve()] if override else []
    candidates.append(bundle_root() / "dist")
    if not is_frozen():
        candidates.append(Path(__file__).resolve().parents[2] / "dist")

    for candidate in candidates:
        if (candidate / "index.html").is_file():
            return candidate
    return None


def resolve_nltk_data_dirs() -> List[Path]:
    candidates = [
        bundle_root() / "nltk_data",
        Path(__file__).resolve().parent / ".venv" / "nltk_data",
        user_data_dir() / "nltk_data",
    ]
    seen: List[Path] = []
    for path in candidates:
        resolved = path.resolve()
        if resolved.is_dir() and resolved not in seen:
            seen.append(resolved)
    return seen
