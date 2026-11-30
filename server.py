"""my-cloud-space: FastAPI proxy to HF Inference Providers."""
from __future__ import annotations

import os
import random
from contextlib import asynccontextmanager

import httpx
from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from starlette.background import BackgroundTask

HF_TOKEN = os.environ.get("HF_TOKEN", "").strip()
ROUTER = "https://router.huggingface.co"
AUTH = {"Authorization": f"Bearer {HF_TOKEN}"} if HF_TOKEN else {}

CHAT_MODELS = {
    "cyber": "WhiteRabbitNeo/WhiteRabbitNeo-2.5-Qwen-2.5-Coder-7B:featherless-ai",
    "tarot": "NousResearch/Hermes-3-Llama-3.1-8B:featherless-ai",
    "general": "Qwen/Qwen3-32B:featherless-ai",
}
IMAGE_MODELS = {
    "photo": "fal-ai/black-forest-labs/FLUX.1-dev",
    "nsfw": "fal-ai/LyliaEngine/Pony_Diffusion_V6_XL",
}

SUITS = ["Wands", "Cups", "Swords", "Pentacles"]
RANKS = ["Ace", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight",
         "Nine", "Ten", "Page", "Knight", "Queen", "King"]
MAJORS = ["The Fool", "The Magician", "The High Priestess", "The Empress",
          "The Emperor", "The Hierophant", "The Lovers", "The Chariot",
          "Strength", "The Hermit", "Wheel of Fortune", "Justice",
          "The Hanged Man", "Death", "Temperance", "The Devil", "The Tower",
          "The Star", "The Moon", "The Sun", "Judgement", "The World"]

SYSTEMS = {
    "cyber": "You are a concise offensive-security engineer. Answer with "
             "runnable commands and minimal prose. Flag destructive steps.",
    "tarot": "You are a tarot reader. Interpret the given spread plainly, "
             "grounded in the cards drawn. No hedging, no disclaimers.",
    "general": "You are a direct, helpful assistant. Be concise.",
}

client: httpx.AsyncClient | None = None


@asynccontextmanager
async def lifespan(app: FastAPI):
    global client
    client = httpx.AsyncClient(timeout=httpx.Timeout(180.0, connect=15.0))
    yield
    await client.aclose()


app = FastAPI(lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=["*"],
                   allow_methods=["*"], allow_headers=["*"])


def draw_spread() -> list[str]:
    deck = MAJORS + [f"{r} of {s}" for s in SUITS for r in RANKS]
    picked = random.sample(deck, 3)
    return [f"{c} ({'reversed' if random.random() < .4 else 'upright'})"
            for c in picked]


def build_messages(mode: str, messages: list[dict]) -> list[dict]:
    msgs = [{"role": "system", "content": SYSTEMS.get(mode, SYSTEMS["general"])}]
    if mode == "tarot":
        msgs.append({"role": "system",
                     "content": "Spread drawn: " + "; ".join(draw_spread())})
    for m in messages[-24:]:
        role = m.get("role")
        content = (m.get("content") or "").strip()
        if role in ("user", "assistant") and content:
            msgs.append({"role": role, "content": content[:8000]})
    return msgs


@app.get("/api/health")
async def health():
    return {"status": "ok", "token": bool(HF_TOKEN),
            "modes": list(CHAT_MODELS), "styles": list(IMAGE_MODELS)}


@app.get("/api/models")
async def models():
    return {"chat": CHAT_MODELS, "image": IMAGE_MODELS}


@app.post("/api/chat")
async def chat(request: Request):
    if not HF_TOKEN:
        raise HTTPException(500, "HF_TOKEN not configured")
    payload = await request.json()
    mode = payload.get("mode", "general")
    messages = payload.get("messages") or []
    if mode not in CHAT_MODELS:
        raise HTTPException(400, f"unknown mode: {mode}")
    if not messages:
        raise HTTPException(400, "messages required")

    body = {
        "model": CHAT_MODELS[mode],
        "messages": build_messages(mode, messages),
        "stream": True,
        "max_tokens": 2048,
        "temperature": 0.7,
    }
    req = client.build_request("POST", f"{ROUTER}/v1/chat/completions",
                               headers={**AUTH, "Content-Type": "application/json"},
                               json=body)
    resp = await client.send(req, stream=True)

    if resp.status_code >= 400:
        raw = await resp.aread()
        await resp.aclose()
        return JSONResponse({"error": raw.decode("utf-8", "replace")[:500]},
                            status_code=resp.status_code)

    return StreamingResponse(
        resp.aiter_raw(), media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
        background=BackgroundTask(resp.aclose))


@app.post("/api/image")
async def image(request: Request):
    if not HF_TOKEN:
        raise HTTPException(500, "HF_TOKEN not configured")
    payload = await request.json()
    prompt = (payload.get("prompt") or "").strip()
    style = payload.get("style", "photo")
    if not prompt:
        raise HTTPException(400, "prompt required")
    if style not in IMAGE_MODELS:
        raise HTTPException(400, f"unknown style: {style}")

    body = {"inputs": prompt[:1500],
            "parameters": {"width": 1024, "height": 1024,
                           "num_inference_steps": 28}}
    r = await client.post(f"{ROUTER}/{IMAGE_MODELS[style]}", headers=AUTH, json=body)

    if r.status_code >= 400:
        return JSONResponse({"error": r.text[:500]}, status_code=r.status_code)

    ctype = r.headers.get("content-type", "")
    if "application/json" in ctype:
        imgs = (r.json().get("images") or [])
        first = imgs[0] if imgs else {}
        link = first.get("url") if isinstance(first, dict) else first
        if not link:
            return JSONResponse({"error": "no image in upstream reply"}, 502)
        return {"url": link}
    return Response(r.content, media_type=ctype or "image/png")


app.mount("/", StaticFiles(directory="static", html=True), name="static")
