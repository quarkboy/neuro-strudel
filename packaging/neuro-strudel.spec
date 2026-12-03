# -*- mode: python ; coding: utf-8 -*-
"""PyInstaller spec for single-folder/single-binary Neuro-Strudel Studio releases."""

import os
from pathlib import Path
from PyInstaller.utils.hooks import collect_all, collect_data_files, collect_dynamic_libs

REPO_ROOT = Path(SPECPATH).parent.resolve()
DIST_DIR = REPO_ROOT / "dist"
NLTK_DIR = Path(
    os.environ.get(
        "NEURO_NLTK_DIR",
        REPO_ROOT / "build" / "nltk_data",
    )
)
if not NLTK_DIR.is_dir():
    fallback_nltk = REPO_ROOT / "services" / "neurosynth" / ".venv" / "nltk_data"
    if fallback_nltk.is_dir():
        NLTK_DIR = fallback_nltk

if not (DIST_DIR / "index.html").is_file():
    raise SystemExit(f"Frontend build missing at {DIST_DIR / 'index.html'}. Run 'npm run build' first.")

datas = [(str(DIST_DIR), "dist")]
if NLTK_DIR.is_dir():
    datas.append((str(NLTK_DIR), "nltk_data"))

datas += collect_data_files("g2p_en")
datas += collect_data_files("inflect")

binaries = []
hiddenimports = [
    "uvicorn.logging",
    "uvicorn.loops",
    "uvicorn.loops.auto",
    "uvicorn.protocols",
    "uvicorn.protocols.http",
    "uvicorn.protocols.http.auto",
    "uvicorn.protocols.websockets",
    "uvicorn.protocols.websockets.auto",
    "uvicorn.lifespan",
    "uvicorn.lifespan.on",
]

for pkg in ("soundfile", "_soundfile_data", "onnxruntime"):
    p_datas, p_bins, p_hidden = collect_all(pkg)
    datas += p_datas
    binaries += p_bins
    hiddenimports += p_hidden

binaries += collect_dynamic_libs("_soundfile_data")

excludes = [
    "scipy",
    "torch",
    "torchaudio",
    "torchvision",
    "tkinter",
    "matplotlib",
    "pytest",
    "IPython",
    "jupyter",
]
if os.environ.get("NEURO_INCLUDE_CUDA") != "1":
    excludes.append("nvidia")

a = Analysis(
    [str(REPO_ROOT / "services" / "neurosynth" / "launcher.py")],
    pathex=[str(REPO_ROOT)],
    binaries=binaries,
    datas=datas,
    hiddenimports=hiddenimports,
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=excludes,
    noarchive=False,
)

pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name="neuro-strudel",
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=False,
    console=True,
)

coll = COLLECT(
    exe,
    a.binaries,
    a.datas,
    strip=False,
    upx=False,
    name="neuro-strudel",
)
