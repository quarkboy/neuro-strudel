"""Cross-platform release packager for Neuro-Strudel Studio (PyInstaller + archive)."""

from __future__ import annotations

import os
import platform
import shutil
import subprocess
import sys
import tarfile
import zipfile
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
BUILD_NLTK = REPO_ROOT / "build" / "nltk_data"
PYINSTALLER_DIST = REPO_ROOT / "build" / "pyinstaller-dist"
PYINSTALLER_WORK = REPO_ROOT / "build" / "pyinstaller-work"
RELEASE_DIR = REPO_ROOT / "release"


def ensure_nltk_data() -> Path:
    venv_nltk = REPO_ROOT / "services" / "neurosynth" / ".venv" / "nltk_data"
    if (venv_nltk / "corpora" / "cmudict").exists():
        return venv_nltk

    if not (BUILD_NLTK / "corpora" / "cmudict").exists():
        import nltk

        BUILD_NLTK.mkdir(parents=True, exist_ok=True)
        for pkg in ("averaged_perceptron_tagger", "averaged_perceptron_tagger_eng", "cmudict"):
            nltk.download(pkg, download_dir=str(BUILD_NLTK), quiet=True)
    return BUILD_NLTK


def main() -> int:
    dist_index = REPO_ROOT / "dist" / "index.html"
    if not dist_index.is_file():
        print(f"ERROR: Missing frontend build at {dist_index}. Run 'npm run build' first.", file=sys.stderr)
        return 1

    nltk_dir = ensure_nltk_data()
    env = os.environ.copy()
    env["NEURO_NLTK_DIR"] = str(nltk_dir)

    if PYINSTALLER_DIST.exists():
        shutil.rmtree(PYINSTALLER_DIST)
    if PYINSTALLER_WORK.exists():
        shutil.rmtree(PYINSTALLER_WORK)

    cmd = [
        sys.executable,
        "-m",
        "PyInstaller",
        "--noconfirm",
        "--clean",
        "--distpath",
        str(PYINSTALLER_DIST),
        "--workpath",
        str(PYINSTALLER_WORK),
        str(REPO_ROOT / "packaging" / "neuro-strudel.spec"),
    ]
    print("Running:", " ".join(cmd))
    subprocess.run(cmd, cwd=REPO_ROOT, env=env, check=True)

    bundle_dir = PYINSTALLER_DIST / "neuro-strudel"
    exe_name = "neuro-strudel.exe" if sys.platform == "win32" else "neuro-strudel"
    exe_path = bundle_dir / exe_name
    if not exe_path.is_file():
        print(f"ERROR: Expected executable missing at {exe_path}", file=sys.stderr)
        return 1

    # Smoke test frozen executable (including g2p_en/inflect, nltk_data, onnxruntime, soundfile, dist)
    smoke = subprocess.run([str(exe_path), "--version"], capture_output=True, text=True, check=True)
    print("Smoke test:", smoke.stdout.strip())
    self_test = subprocess.run([str(exe_path), "--self-test"], capture_output=True, text=True, check=True)
    print(self_test.stdout.strip())

    # Copy LICENSE & README into release folder root
    for doc_name in ("LICENSE", "README.md"):
        src = REPO_ROOT / doc_name
        if src.is_file():
            shutil.copy2(src, bundle_dir / doc_name)

    RELEASE_DIR.mkdir(parents=True, exist_ok=True)
    os_tag = "windows" if sys.platform == "win32" else ("macos" if sys.platform == "darwin" else "linux")
    arch = platform.machine().lower()
    arch_tag = "x64" if arch in ("x86_64", "amd64") else arch
    version_tag = os.environ.get("RELEASE_TAG", "").strip()
    suffix = f"-{version_tag}" if version_tag else ""
    base_name = f"neuro-strudel{suffix}-{os_tag}-{arch_tag}"

    if os_tag == "windows":
        archive_path = RELEASE_DIR / f"{base_name}.zip"
        with zipfile.ZipFile(archive_path, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
            for item in sorted(bundle_dir.rglob("*")):
                if item.is_file():
                    zf.write(item, arcname=f"neuro-strudel/{item.relative_to(bundle_dir)}")
    else:
        archive_path = RELEASE_DIR / f"{base_name}.tar.gz"
        with tarfile.open(archive_path, "w:gz") as tf:
            tf.add(bundle_dir, arcname="neuro-strudel")

    size_mb = archive_path.stat().st_size / (1024 * 1024)
    print(f"Created release archive: {archive_path} ({size_mb:.1f} MB)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
