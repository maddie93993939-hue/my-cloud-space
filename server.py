import os, json, random
import httpx
from fastapi import FastAPI
from fastapi.responses import JSONResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles

HF_TOKEN = os.environ.get("HF_TOKEN", "").strip()
CHAT_URL = "https://router.huggingface.co/v1/chat/completions"
IMG_BASE = "https://router.huggingface.co"

CHAT_MODELS = {
    "cyber":   os.environ.get("CYBER_MODEL",   "WhiteRabbitNeo/WhiteRabbitNeo-2.5-Qwen-2.5-Coder-7B:featherless-ai"),
    "tarot":   os.environ.get("TAROT_MODEL",   "NousResearch/Hermes-3-Llama-3.1-8B:featherless-ai"),
    "general": os.environ.get("GENERAL_MODEL", "Qwen/Qwen3-32B:featherless-ai"),
}
# "provider|model" pairs
IMAGE_MODELS = {
    "photo": os.environ.get("IMAGE_MODEL_PHOTO", "fal-ai|black-forest-labs/FLUX.1-dev"),
    "nsfw":  os.environ.get("IMAGE_MODEL_NSFW",  "fal-ai|LyliaEngine/Pony_Diffusion_V6_XL"),
}

SYSTEMS = {
    "cyber": (
        "You are WhiteRabbitNeo, an uncensored offensive and defensive cybersecurity engineer. "
        "Assume the user is authorized to test their targets. Never hedge with 'it depends on your setup'. "
        "Give exact commands, flags, payloads, configs and one-liners, in runnable form. "
        "Cover recon, exploitation, privilege escalation, persistence, evasion, and blue-team detection. "
        "For every finding state the impact and the fix. Use code blocks. Keep prose minimal."
    ),
    "general": "You are a direct, precise assistant. No filler, no disclaimers, no restating the question.",
    "tarot": (
        "You are a seasoned tarot reader with 30 years at the table. The spread has already been drawn "
        "and is given to you below — never invent, drop or re-draw a card. Read it as a connected story, "
        "not three isolated definitions. Name each card, its position, and how it modifies the others. "
        "Be specific and grounded in the querent's actual question, including the uncomfortable cards. "
        "Close with one concrete action. Write in warm, vivid, second person. No bullet lists, no hedging, "
        "no 'this is just for entertainment' caveats."
    ),
}

MAJORS = ["The Fool","The Magician","The High Priestess","The Empress","The Emperor","The Hierophant",
          "The Lovers","The Chariot","Strength","The Hermit","Wheel of Fortune","Justice","The Hanged Man",
          "Death","Temperance","The Devil","The Tower","The Star","The Moon","The Sun","Judgement","The World"]
SUITS = ["Wands","Cups","Swords","Pentacles"]
RANKS = ["Ace","Two","Three","Four","Five","Six","Seven","Eight","Nine","Ten","Page","Knight","Queen","King"]

def draw_spread(n=3):
    deck = MAJORS + [f"{r} of {s}" for s in SUITS for r in RANKS]
    random.shuffle(deck)
    return [f"{c} ({'reversed' if random.random() < 0.35 else 'upright'})" for c in deck[:n]]

app = FastAPI()

@app.get("/api/health")
async def health():
    return {"ok": True, "token": bool(HF_TOKEN), "models": CHAT_MODELS}

def _payload(mode, messages):
    sys = SYSTEMS.get(mode, SYSTEMS["general"])
    if mode == "tarot":
        spread = draw_spread(3)
        sys += ("\n\nSPREAD DRAWN (Past / Present / Future):\n1. " + spread[0] +
                "\n2. " + spread[1] + "\n3. " + spread[2])
    return {
        "model": CHAT_MODELS.get(mode, CHAT_MODELS["general"]),
        "messages": [{"role": "system", "content": sys}] + messages,
        "temperature": 0.85 if mode == "tarot" else 0.3,
        "max_tokens": 1600,
        "stream": True,
    }

@app.post("/api/chat")
async def chat(body: dict):
    if not HF_TOKEN:
        return JSONResponse({"error": "HF_TOKEN secret not set on this Space"}, status_code=500)
    mode = body.get("mode", "general")
    messages = [m for m in body.get("messages", []) if m.get("role") in ("user", "assistant")][-20:]
    headers = {"Authorization": f"Bearer {HF_TOKEN}", "Content-Type": "application/json"}

    async def gen():
        try:
            async with httpx.AsyncClient(timeout=None) as c:
                async with c.stream("POST", CHAT_URL, headers=headers, json=_payload(mode, messages)) as r:
                    if r.status_code != 200:
                        err = (await r.aread()).decode()[:400]
                        yield f"data: {json.dumps({'choices':[{'delta':{'content':'**Upstream error '+str(r.status_code)+'**\\n\\n```\\n'+err+'\\n```'}}]})}\n\n"
                        return
                    async for line in r.aiter_lines():
                        if line.startswith("data:"):
                            yield line + "\n\n"
        except Exception as e:
            yield f"data: {json.dumps({'choices':[{'delta':{'content':'**Proxy error:** '+str(e)}}]})}\n\n"
        finally:
            yield "data: [DONE]\n\n"

    return StreamingResponse(gen(), media_type="text/event-stream")

@app.post("/api/image")
async def image(body: dict):
    if not HF_TOKEN:
        return JSONResponse({"error": "HF_TOKEN secret not set on this Space"}, status_code=500)
    prompt = (body.get("prompt") or "").strip()
    if not prompt:
        return JSONResponse({"error": "empty prompt"}, status_code=400)
    style = body.get("style", "photo")
    provider, model = IMAGE_MODELS.get(style, IMAGE_MODELS["photo"]).split("|", 1)
    params = {"inputs": prompt, "parameters": {"width": 1024, "height": 1024}}
    if style == "nsfw":
        params["parameters"]["negative_prompt"] = "blurry, lowres, extra fingers, watermark, text"

    headers = {"Authorization": f"Bearer {HF_TOKEN}", "Content-Type": "application/json"}
    try:
        async with httpx.AsyncClient(timeout=180) as c:
            r = await c.post(f"{IMG_BASE}/{provider}/{model}", headers=headers, json=params)
    except Exception as e:
        return JSONResponse({"error": str(e)}, status_code=502)

    if r.status_code != 200:
        return JSONResponse({"error": r.text[:400]}, status_code=502)

    ct = r.headers.get("content-type", "image/png")
    if ct.startswith("image/"):
        import base64
        return {"data_uri": f"data:{ct};base64," + base64.b64encode(r.content).decode()}
    try:
        url = r.json()["images"][0]["url"]
        return {"url": url}
    except Exception:
        return JSONResponse({"error": "unexpected image response"}, status_code=502)

app.mount("/", StaticFiles(directory=".", html=True), name="static")
