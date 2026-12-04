"""FastAPI HTTP sidecar and standalone UI server for Neuro-Strudel Studio."""

from __future__ import annotations

import re
import threading
from contextlib import asynccontextmanager
from typing import Optional

from fastapi import APIRouter, FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from .engine import NeuroSynthEngine
from .models_manager import ModelDownloadManager, are_models_installed
from .paths import (
    resolve_cache_dir,
    resolve_dist_dir,
    resolve_model_dir,
    resolve_models_root,
    resolve_vocoder_path,
)

_FILE_ID_RE = re.compile(r"^[a-f0-9]{12,64}$")


class RenderRequest(BaseModel):
    lyrics: str = Field(..., min_length=1, max_length=600)
    notes: str = Field(..., min_length=1, max_length=600)
    durations: str = Field(default="1", max_length=400)
    bpm: float = Field(default=120.0, gt=20.0, le=300.0)
    lang: str = Field(default="en")
    cycles: Optional[int] = Field(default=None, ge=1, le=32)
    expressiveness: float = Field(default=1.0, ge=0.0, le=1.5)
    gender: float = Field(default=0.0, ge=-1.0, le=1.0)
    steps: int = Field(default=12, ge=2, le=50)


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


def create_app() -> FastAPI:
    """Create the FastAPI application serving vocal synthesis API and optional bundled dist/ UI."""
    models_root = resolve_models_root()
    model_dir = resolve_model_dir()
    vocoder_path = resolve_vocoder_path()
    cache_dir = resolve_cache_dir()
    dist_dir = resolve_dist_dir()

    download_manager = ModelDownloadManager()
    engine_lock = threading.Lock()
    engine_holder: list[Optional[NeuroSynthEngine]] = [None]

    def try_get_engine() -> Optional[NeuroSynthEngine]:
        with engine_lock:
            if engine_holder[0] is not None:
                return engine_holder[0]
            if not are_models_installed(model_dir, vocoder_path):
                return None
            engine_holder[0] = NeuroSynthEngine(
                model_dir=model_dir,
                vocoder_path=vocoder_path,
                cache_dir=cache_dir,
            )
            return engine_holder[0]

    def reset_engine() -> None:
        with engine_lock:
            engine_holder[0] = None

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        try_get_engine()
        yield

    application = FastAPI(title="Neuro-Strudel Studio Server", version="0.1.0", lifespan=lifespan)
    application.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_credentials=False,
        allow_methods=["GET", "POST", "OPTIONS"],
        allow_headers=["*"],
    )

    router = APIRouter()

    @router.get("/health")
    def health():
        dl_status = download_manager.status_dict(model_dir, vocoder_path)
        engine = try_get_engine()
        if engine is None:
            return {
                "status": "models_missing",
                "models_ready": False,
                "provider": None,
                "models_dir": str(models_root),
                "download": dl_status,
            }
        info = engine.health_info()
        info["models_ready"] = True
        info["models_dir"] = str(models_root)
        info["download"] = dl_status
        return info

    @router.get("/models/status")
    def models_status():
        return download_manager.status_dict(model_dir, vocoder_path)

    @router.post("/models/download")
    def models_download():
        return download_manager.start_background_download(
            models_root=models_root,
            model_dir=model_dir,
            vocoder_path=vocoder_path,
            on_complete=reset_engine,
        )

    @router.post("/render", response_model=RenderResponse)
    def render_vocal(req: RenderRequest):
        engine = try_get_engine()
        if engine is None:
            raise HTTPException(
                status_code=503,
                detail="NeuroSynth vocal models are not downloaded yet. Click 'VOCALS: GET MODELS' in the status bar or run with --download-models.",
            )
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

    @router.get("/audio/{file_id}.wav")
    def get_audio(file_id: str):
        if not _FILE_ID_RE.fullmatch(file_id):
            raise HTTPException(status_code=400, detail="Invalid audio file id.")
        wav_path = cache_dir / f"{file_id}.wav"
        if not wav_path.is_file():
            raise HTTPException(status_code=404, detail="Vocal audio not found.")
        return FileResponse(
            path=wav_path,
            media_type="audio/wav",
            filename=f"{file_id}.wav",
            headers={"Cache-Control": "public, max-age=31536000, immutable"},
        )

    # Mount at both /api/neurosynth (standalone production UI) and bare root (Vite dev proxy).
    application.include_router(router, prefix="/api/neurosynth")
    application.include_router(router)

    if dist_dir is not None:
        application.mount("/", StaticFiles(directory=str(dist_dir), html=True), name="studio-ui")

    return application


app = create_app()
