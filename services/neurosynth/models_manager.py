"""Background-capable NeuroSynth + PC-NSF-HiFiGAN model validator and downloader."""

from __future__ import annotations

import shutil
import tempfile
import threading
import urllib.request
import zipfile
from pathlib import Path
from typing import Any, Callable, Dict, Optional

NEUROSYNTH_URL = "https://neurosynth.neuros.click/models/NeuroSynth-1.1-nano.zip"
VOCODER_URL = (
    "https://github.com/openvpi/vocoders/releases/download/"
    "pc-nsf-hifigan-44.1k-hop512-128bin-2025.02/"
    "pc_nsf_hifigan_44.1k_hop512_128bin_2025.02.oudep"
)

REQUIRED_MODEL_FILES = (
    ("dsmain", "linguistic.onnx"),
    ("dsdur", "dur.onnx"),
    ("dspitch", "pitch.onnx"),
    ("dsvariance", "variance.onnx"),
    ("dsmain", "acoustic.onnx"),
)


def are_models_installed(model_dir: Path, vocoder_path: Path) -> bool:
    if not vocoder_path.is_file():
        return False
    return all((model_dir.joinpath(*parts)).is_file() for parts in REQUIRED_MODEL_FILES)


def safe_extract_zip(zip_path: Path, dest_dir: Path) -> None:
    """Safely extract zip contents inside dest_dir, rejecting any path traversal."""
    dest_resolved = dest_dir.resolve()
    dest_resolved.mkdir(parents=True, exist_ok=True)

    with zipfile.ZipFile(zip_path, "r") as zf:
        for member in zf.infolist():
            member_path = Path(member.filename)
            if member_path.is_absolute():
                raise ValueError(f"Unsafe absolute path in zip archive: {member.filename!r}")
            target = (dest_resolved / member_path).resolve()
            if target != dest_resolved and dest_resolved not in target.parents:
                raise ValueError(f"Unsafe zip path traversal detected: {member.filename!r}")

            if member.is_dir():
                target.mkdir(parents=True, exist_ok=True)
            else:
                target.parent.mkdir(parents=True, exist_ok=True)
                with zf.open(member, "r") as src, target.open("wb") as dst:
                    shutil.copyfileobj(src, dst, length=1024 * 256)


def _download_file(
    url: str,
    dest_path: Path,
    progress_cb: Optional[Callable[[int, int], None]] = None,
) -> None:
    dest_path.parent.mkdir(parents=True, exist_ok=True)
    req = urllib.request.Request(url, headers={"User-Agent": "neuro-strudel/0.1.0"})
    with urllib.request.urlopen(req, timeout=60) as resp:
        total_raw = resp.headers.get("Content-Length")
        total = int(total_raw) if total_raw and total_raw.isdigit() else 0
        downloaded = 0
        with dest_path.open("wb") as out:
            while True:
                chunk = resp.read(1024 * 128)
                if not chunk:
                    break
                out.write(chunk)
                downloaded += len(chunk)
                if progress_cb:
                    progress_cb(downloaded, total)


def _extract_neurosynth(zip_path: Path, model_dir: Path) -> None:
    """Extract NeuroSynth archive cleanly whether top-level folder is included or flat."""
    model_dir.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="ns_extract_") as tmp:
        tmp_dir = Path(tmp)
        safe_extract_zip(zip_path, tmp_dir)

        candidate = tmp_dir
        nested = tmp_dir / model_dir.name
        if nested.is_dir() and (nested / "dsmain").is_dir():
            candidate = nested
        elif not (tmp_dir / "dsmain").is_dir():
            subdirs = [p for p in tmp_dir.iterdir() if p.is_dir() and (p / "dsmain").is_dir()]
            if subdirs:
                candidate = subdirs[0]

        for item in candidate.iterdir():
            dst = model_dir / item.name
            if dst.exists():
                if dst.is_dir():
                    shutil.rmtree(dst)
                else:
                    dst.unlink()
            shutil.move(str(item), str(dst))


def _extract_vocoder(oudep_path: Path, vocoder_path: Path) -> None:
    """Extract PC-NSF-HiFiGAN .oudep/.zip archive so target vocoder ONNX sits at vocoder_path."""
    vocoder_dir = vocoder_path.parent
    vocoder_dir.mkdir(parents=True, exist_ok=True)

    with tempfile.TemporaryDirectory(prefix="ns_voc_") as tmp:
        tmp_dir = Path(tmp)
        safe_extract_zip(oudep_path, tmp_dir)

        onnx_files = list(tmp_dir.rglob("*.onnx"))
        if not onnx_files:
            raise RuntimeError("Vocoder archive did not contain an .onnx file.")

        source_dir = onnx_files[0].parent
        for item in source_dir.iterdir():
            dst = vocoder_dir / item.name
            if dst.exists():
                if dst.is_dir():
                    shutil.rmtree(dst)
                else:
                    dst.unlink()
            shutil.move(str(item), str(dst))

        moved_onnx = vocoder_dir / onnx_files[0].name
        if moved_onnx.is_file() and moved_onnx != vocoder_path and not vocoder_path.exists():
            moved_onnx.rename(vocoder_path)


class ModelDownloadManager:
    """Coordinates async and CLI downloads of NeuroSynth DiffSinger + OpenVPI vocoder weights."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._state = "idle"
        self._progress = 0
        self._stage = "Idle"
        self._error: Optional[str] = None
        self._thread: Optional[threading.Thread] = None

    def status_dict(self, model_dir: Path, vocoder_path: Path) -> Dict[str, Any]:
        installed = are_models_installed(model_dir, vocoder_path)
        with self._lock:
            state = self._state
            progress = self._progress
            stage = self._stage
            error = self._error
        if installed and state in ("idle", "error"):
            state = "ready"
            progress = 100
            stage = "Models installed"
            error = None
        return {
            "state": state,
            "progress": progress,
            "stage": stage,
            "error": error,
            "installed": installed,
        }

    def _set_status(self, state: str, progress: int, stage: str, error: Optional[str] = None) -> None:
        with self._lock:
            self._state = state
            self._progress = max(0, min(100, int(progress)))
            self._stage = stage
            self._error = error

    def download_sync(self, models_root: Path, model_dir: Path, vocoder_path: Path) -> None:
        if are_models_installed(model_dir, vocoder_path):
            self._set_status("ready", 100, "Models already installed")
            return

        models_root.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(prefix="ns_dl_") as tmp_dir_str:
            tmp_dir = Path(tmp_dir_str)
            need_ns = not all((model_dir.joinpath(*parts)).is_file() for parts in REQUIRED_MODEL_FILES)
            need_voc = not vocoder_path.is_file()

            if need_ns:
                ns_zip = tmp_dir / "NeuroSynth-1.1-nano.zip"
                self._set_status("downloading", 2, "Downloading NeuroSynth-1.1-nano (~224 MB)...")

                def on_ns_prog(done: int, total: int) -> None:
                    pct = 2 + int((done / total) * 68) if total > 0 else 25
                    self._set_status("downloading", pct, f"Downloading NeuroSynth ({done // (1024 * 1024)} MB)...")

                _download_file(NEUROSYNTH_URL, ns_zip, on_ns_prog)
                self._set_status("extracting", 72, "Extracting NeuroSynth models...")
                _extract_neurosynth(ns_zip, model_dir)

            if need_voc:
                voc_zip = tmp_dir / "pc_nsf_hifigan.oudep"
                self._set_status("downloading", 76, "Downloading OpenVPI PC-NSF-HiFiGAN vocoder (~51 MB)...")

                def on_voc_prog(done: int, total: int) -> None:
                    pct = 76 + int((done / total) * 18) if total > 0 else 85
                    self._set_status("downloading", pct, f"Downloading vocoder ({done // (1024 * 1024)} MB)...")

                _download_file(VOCODER_URL, voc_zip, on_voc_prog)
                self._set_status("extracting", 96, "Extracting vocoder weights...")
                _extract_vocoder(voc_zip, vocoder_path)

        if not are_models_installed(model_dir, vocoder_path):
            raise RuntimeError("Downloaded archives completed, but required ONNX model files are missing.")

        self._set_status("ready", 100, "Models installed and ready")

    def start_background_download(
        self,
        models_root: Path,
        model_dir: Path,
        vocoder_path: Path,
        on_complete: Optional[Callable[[], None]] = None,
    ) -> Dict[str, Any]:
        with self._lock:
            if self._state in ("downloading", "extracting") and self._thread and self._thread.is_alive():
                return {
                    "state": self._state,
                    "progress": self._progress,
                    "stage": self._stage,
                    "error": self._error,
                    "installed": False,
                }
            if are_models_installed(model_dir, vocoder_path):
                self._state = "ready"
                self._progress = 100
                self._stage = "Models already installed"
                self._error = None
                if on_complete:
                    on_complete()
                return {
                    "state": "ready",
                    "progress": 100,
                    "stage": self._stage,
                    "error": None,
                    "installed": True,
                }

            self._state = "downloading"
            self._progress = 1
            self._stage = "Starting download..."
            self._error = None

            def runner() -> None:
                try:
                    self.download_sync(models_root, model_dir, vocoder_path)
                    if on_complete:
                        on_complete()
                except Exception as exc:
                    self._set_status("error", 0, "Model download failed", str(exc))

            self._thread = threading.Thread(target=runner, name="neurosynth-download", daemon=True)
            self._thread.start()

        return self.status_dict(model_dir, vocoder_path)
