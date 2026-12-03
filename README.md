# Neuro-Strudel Studio

A live-coding **Strudel** music workbench built for **Neuro-sama** (`VedalAI/neuro-sdk`), featuring **DiffSinger singing vocal synthesis** (`NeuroSynth`) and a 60fps audio-reactive **OBS Stage Mode**.

---

## Features

- **VS Code-Inspired Strudel Workbench:** Live TidalCycles JavaScript coding powered by `@strudel/*`, hybrid `$:` / `$_:` / `S$:` layer management, transactional evaluation (syntax or safety errors never interrupt active audio), `-1 dB` master safety limiter, undo/redo, and interactive Sound & Docs browsers.
- **Neuro SDK Producer Interface (12 Actions):** Connects via WebSocket (`ws://127.0.0.1:8000` by default) to **Gary** or the official Neuro SDK so Neuro can compose multi-layer tracks (`upsert_layer`, `set_layer_state`, `set_tempo`), explore samples/docs (`list_sounds`, `lookup_docs`), customize stage visuals (`set_visuals`), and sing (`sing_phrase`).
- **NeuroSynth Singing Vocals:** Local DiffSinger ONNX + PC-NSF-HiFiGAN vocoder sidecar supporting English & Japanese lyrics aligned to exact BPM-locked Strudel cycles (`s("vocal_<name>").loopAt(<cycles>)`).
- **60fps Visualizer & OBS Stage Mode:** Four presets (`cyber`, `orbital`, `ribbon`, `minimal`) + four accent palettes (`magenta`, `cyan`, `gold`, `violet`), live Neuro action toasts, docked preview deck, and fullscreen broadcast view (`Ctrl+Shift+V`).

---

## Quick Start (Zero Prerequisites — GitHub Releases)

Pre-built **Linux** and **Windows** releases bundle the built studio UI, Python runtime, ONNX Runtime (DirectML GPU acceleration on Windows; CPU + optional system CUDA on Linux), and offline phonemizer dictionaries — **no Node.js or Python installation required**.

1. Download the archive for your OS from the **Releases** page and extract it:
   - **Windows (`x64`, GPU DirectML for NVIDIA/AMD/Intel):** extract and run `neuro-strudel.exe`
   - **Linux (`x64`):** extract and run `./neuro-strudel`
2. Your browser will open `http://127.0.0.1:5173` automatically. Click **Arm Studio Audio** to enable Web Audio.
3. **(Optional) Enable Singing Vocals:** Click **`VOCALS: GET MODELS`** in the bottom-left status bar (or launch once with `--download-models`). This downloads NeuroSynth-1.1-nano (~224 MB) and the OpenVPI PC-NSF-HiFiGAN vocoder (~51 MB) into your user data directory:
   - Linux: `~/.local/share/neuro-strudel/models/`
   - Windows: `%LOCALAPPDATA%\neuro-strudel\models\`
4. **Connect Neuro / Gary:** Open the Neuro activity tab (`Radio` icon) or pass `?ws=ws://127.0.0.1:8000` in the URL to auto-connect.

### CLI Options (Release Binary or `npm run studio`)

```text
--host 127.0.0.1      Bind address
--port 5173           HTTP port (default 5173, or 8765 with --api-only)
--no-browser          Start server without opening a browser tab
--download-models     Download NeuroSynth + vocoder weights and exit
--api-only            Serve only the vocal API (for Vite dev workflow)
--version             Print version and exit
```

---

## OBS Stage Mode & Stream URLs

Toggle Stage Mode anytime with **`Ctrl+Shift+V`** or the **Stage** button in the top bar.

For OBS **Browser Source** scenes, pass URL query parameters:

| Purpose | URL Example |
|---|---|
| Full Stage HUD + translucent floating code card + auto-connect Gary | `http://127.0.0.1:5173/?stage=1&ws=ws://127.0.0.1:8000` |
| Clean Stage HUD without code card | `http://127.0.0.1:5173/?stage=1&code=0` |
| Pure reactive background (no HUD or code) | `http://127.0.0.1:5173/?stage=1&code=0&hud=0&preset=orbital&accent=cyan` |

Supported query params: `stage=1`, `code=0|1`, `hud=0|1`, `preset=cyber|orbital|ribbon|minimal`, `accent=magenta|cyan|gold|violet`, `ws=ws://...`.

---

## Developer Setup

Prerequisites: **Node.js 20+** and **Python 3.10–3.13** (plus optional [`uv`](https://docs.astral.sh/uv/)).

```bash
# 1. Install frontend packages
npm ci

# 2. Create Python environment for the vocal sidecar
python3 -m venv services/neurosynth/.venv
# Windows: services\neurosynth\.venv\Scripts\python -m pip install -e "./services/neurosynth[directml]"
# Linux (CPU):
services/neurosynth/.venv/bin/python -m pip install -e "./services/neurosynth[cpu]"
# Linux (NVIDIA CUDA 12/13):
# services/neurosynth/.venv/bin/python -m pip install -e "./services/neurosynth[cuda]"

# 3. Download NLTK dictionaries & NeuroSynth vocal models
services/neurosynth/.venv/bin/python -c "import nltk; [nltk.download(p, download_dir='services/neurosynth/.venv/nltk_data') for p in ('averaged_perceptron_tagger','averaged_perceptron_tagger_eng','cmudict')]"
npm run studio -- --download-models

# 4. Run frontend dev server + vocal sidecar (in two terminals)
npm run vocals
npm run dev
```

Or build once (`npm run build`) and run everything on a single port:

```bash
npm run build && npm run studio
```

---

## Running Tests & Packaging Locally

```bash
npm run typecheck
npm test
npm run build
services/neurosynth/.venv/bin/python -m unittest services/neurosynth/test_server.py
```

To build a standalone PyInstaller archive locally:

```bash
pip install "./services/neurosynth[cpu,build]"   # or [directml,build] on Windows
npm run build
python packaging/build.py
```

---

## License & Credits

- **Neuro-Strudel Studio** is licensed under **GNU Affero General Public License v3.0 (`AGPL-3.0-or-later`)** — see [LICENSE](LICENSE), matching upstream [Strudel](https://codeberg.org/uzu/strudel).
- **Strudel / Superdough** (`@strudel/*`) — AGPL-3.0-or-later.
- **Neuro SDK** — [VedalAI/neuro-sdk](https://github.com/VedalAI/neuro-sdk) & **Gary** test runner.
- **NeuroSynth Vocal Model (`NeuroSynth-1.1-nano`)** — created by **Superbox** and **Wispers** ([neuros.click/neuro-synth](https://neuros.click/neuro-synth)), **CC BY-NC 4.0** (downloaded separately at runtime, not redistributed in source/release binaries).
- **PC-NSF-HiFiGAN Vocoder** — **OpenVPI Team** ([openvpi/vocoders](https://github.com/openvpi/vocoders)), **CC BY-NC-SA 4.0** (downloaded separately at runtime).
