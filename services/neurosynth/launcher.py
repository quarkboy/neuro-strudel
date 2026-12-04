"""Standalone launcher for Neuro-Strudel Studio (single executable or local Python dev)."""

from __future__ import annotations

import argparse
import threading
import time
import webbrowser

import uvicorn

from services.neurosynth.models_manager import ModelDownloadManager, are_models_installed
from services.neurosynth.paths import (
    is_frozen,
    resolve_dist_dir,
    resolve_model_dir,
    resolve_models_root,
    resolve_vocoder_path,
)
from services.neurosynth.phonemizer import _disable_typeguard_for_frozen, _get_g2p
from services.neurosynth.server import create_app

APP_VERSION = "0.1.2"


def _run_self_test() -> int:
    """Verify frozen/packaged runtime dependencies (g2p_en, nltk_data, onnxruntime, soundfile, dist)."""
    import onnxruntime as ort
    import soundfile as sf

    _disable_typeguard_for_frozen()
    g2p = _get_g2p()
    phonemes = [p for p in g2p("hello world") if p and not p.isspace()]
    if not phonemes:
        raise RuntimeError("g2p_en returned empty phonemes during self-test.")

    providers = ort.get_available_providers()
    if not providers:
        raise RuntimeError("onnxruntime returned no execution providers during self-test.")

    dist_dir = resolve_dist_dir()
    if is_frozen() and dist_dir is None:
        raise RuntimeError("Bundled frontend dist/index.html missing from frozen build.")

    print(
        f"Self-test OK: providers={providers}, "
        f"sndfile={sf.__libsndfile_version__}, "
        f"phonemes={phonemes[:6]}, "
        f"dist={dist_dir}"
    )
    return 0


def _open_browser_delayed(url: str, delay_s: float = 1.0) -> None:
    def _worker() -> None:
        time.sleep(delay_s)
        try:
            webbrowser.open(url)
        except Exception:
            pass

    threading.Thread(target=_worker, name="open-browser", daemon=True).start()


def main(argv: list[str] | None = None) -> int:
    if is_frozen():
        _disable_typeguard_for_frozen()

    parser = argparse.ArgumentParser(description="Neuro-Strudel Studio launcher")
    parser.add_argument("--host", default="127.0.0.1", help="Bind host (default: 127.0.0.1)")
    parser.add_argument("--port", type=int, default=None, help="Bind port (default: 5173, or 8765 with --api-only)")
    parser.add_argument("--api-only", action="store_true", help="Run vocal API sidecar without opening browser (dev mode)")
    parser.add_argument("--no-browser", action="store_true", help="Do not automatically open the browser")
    parser.add_argument("--download-models", action="store_true", help="Download NeuroSynth vocal weights and exit")
    parser.add_argument("--self-test", action="store_true", help="Verify packaged runtime dependencies and exit")
    parser.add_argument("--version", action="store_true", help="Print version and exit")
    args = parser.parse_args(argv)

    if args.version:
        print(f"neuro-strudel {APP_VERSION}")
        return 0

    if args.self_test:
        return _run_self_test()

    models_root = resolve_models_root()
    model_dir = resolve_model_dir()
    vocoder_path = resolve_vocoder_path()

    if args.download_models:
        mgr = ModelDownloadManager()
        print(f"Checking NeuroSynth models in {models_root} ...")
        mgr.download_sync(models_root, model_dir, vocoder_path)
        print("NeuroSynth models ready!")
        return 0

    port = args.port if args.port is not None else (8765 if args.api_only else 5173)
    dist_dir = resolve_dist_dir()
    models_ready = are_models_installed(model_dir, vocoder_path)

    print(f"=== Neuro-Strudel Studio v{APP_VERSION} ===")
    print(f"Server:        http://{args.host}:{port}")
    if not args.api_only and dist_dir is not None:
        print(f"OBS Stage URL: http://{args.host}:{port}/?stage=1&ws=ws://127.0.0.1:8000")
    elif not args.api_only:
        print("Note: Frontend dist/ not found; serving vocal API only (run 'npm run build' or 'npm run dev').")
    print(f"Models Dir:    {models_root} ({'READY' if models_ready else 'NOT DOWNLOADED'})")

    if not args.api_only and not args.no_browser and dist_dir is not None:
        _open_browser_delayed(f"http://{args.host}:{port}")

    app = create_app()
    uvicorn.run(app, host=args.host, port=port, log_level="info")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
