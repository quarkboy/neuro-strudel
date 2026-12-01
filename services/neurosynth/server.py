"""FastAPI HTTP sidecar serving NeuroSynth DiffSinger vocal renders for Strudel."""

from __future__ import annotations

import os
import re
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Optional

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from .engine import NeuroSynthEngine

ROOT_DIR = Path(__file__).resolve().parents[2]
DEFAULT_MODEL_DIR = Path(
    os.environ.get(
        "NEUROSYNTH_MODEL_DIR",
        ROOT_DIR / "models" / "neurosynth" / "NeuroSynth-1.1-nano",
    )
)
DEFAULT_VOCODER_PATH = Path(
    os.environ.get(
        "NEUROSYNTH_VOCODER_PATH",
        ROOT_DIR / "models" / "vocoder" / "pc_nsf_hifigan_44.1k_hop512_128bin_2025.02.onnx",
    )
)
DEFAULT_CACHE_DIR = Path(
    os.environ.get(
        "NEUROSYNTH_CACHE_DIR",
        Path(__file__).resolve().parent / "cache",
    )
)

_FILE_ID_RE = re.compile(r"^[a-f0-9]{12,64}$")
_ENGINE: Optional[NeuroSynthEngine] = None


def get_engine() -> NeuroSynthEngine:
    global _ENGINE
    if _ENGINE is None:
        _ENGINE = NeuroSynthEngine(
            model_dir=DEFAULT_MODEL_DIR,
            vocoder_path=DEFAULT_VOCODER_PATH,
            cache_dir=DEFAULT_CACHE_DIR,
        )
    return _ENGINE


class RenderRequest(BaseModel):
    lyrics: str = Field(..., min_length=1, max_length=600)
    notes: str = Field(..., min_length=1, max_length=600)
    durations: str = Field(default="1", max_length=400)
    bpm: float = Field(default=120.0, gt=20.0, le=300.0)
    lang: str = Field(default="en")
    cycles: Optional[int] = Field(default=None, ge=1, le=32)
    expressiveness: float = Field(default=1.0, ge=0.0, le=1.5)
    gender: float = Field(default=0.0, ge=-1.0, le=1.0)
    steps: int = Field(default=8, ge=2, le=50)


class RenderResponse(BaseModel):
    file_id: str
    audio_url: str
    bpm: float
    cycles: int
    duration_sec: float
    sample_rate: int
    render_ms: float
    cached: bool
    provider: str
    phoneme_count: int


@asynccontextmanager
async def lifespan(_app: FastAPI):
    get_engine()
    yield


app = FastAPI(title="NeuroSynth Strudel Sidecar", version="0.1.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["*"],
)


@app.get("/health")
def health():
    engine = get_engine()
    return engine.health_info()


@app.post("/render", response_model=RenderResponse)
def render_vocal(req: RenderRequest):
    engine = get_engine()
    try:
        res = engine.render(
            lyrics=req.lyrics,
            notes=req.notes,
            durations=req.durations,
            bpm=req.bpm,
            lang=req.lang,
            cycles=req.cycles,
            expressiveness=req.expressiveness,
            gender=req.gender,
            steps=req.steps,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    return RenderResponse(
        file_id=res.file_id,
        audio_url=f"/api/neurosynth/audio/{res.file_id}.wav",
        bpm=res.bpm,
        cycles=res.cycles,
        duration_sec=res.duration_sec,
        sample_rate=res.sample_rate,
        render_ms=res.render_ms,
        cached=res.cached,
        provider=res.provider,
        phoneme_count=res.phoneme_count,
    )


@app.get("/audio/{file_id}.wav")
def get_audio(file_id: str):
    if not _FILE_ID_RE.fullmatch(file_id):
        raise HTTPException(status_code=400, detail="Invalid audio file id.")
    engine = get_engine()
    wav_path = engine.cache_dir / f"{file_id}.wav"
    if not wav_path.is_file():
        raise HTTPException(status_code=404, detail="Vocal audio not found.")
    return FileResponse(
        path=wav_path,
        media_type="audio/wav",
        filename=f"{file_id}.wav",
        headers={"Cache-Control": "public, max-age=31536000, immutable"},
    )
