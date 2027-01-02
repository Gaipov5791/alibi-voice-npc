from __future__ import annotations

import asyncio
import hmac
import json
import time
from typing import Any

import edge_tts
from fastapi import FastAPI, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles

import config
import engine
import twilio_handler
from models import CreateSessionResponse, HealthResponse, InterrogationSession, TtsRequest

app = FastAPI(title="Alibi Voice NPC")
app.add_middleware(
    CORSMiddleware,
    allow_origins=config.CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

sessions: dict[str, InterrogationSession] = {}
locks: dict[str, asyncio.Lock] = {}
dashboard_clients: dict[str, set[WebSocket]] = {}
twilio_sockets: dict[str, WebSocket] = {}
latest_session_id: str | None = None
DASHBOARD_AUTH_TIMEOUT_SECONDS = 5.0


def get_session(session_id: str) -> InterrogationSession:
    session = sessions.get(session_id)
    if session is None:
        raise HTTPException(status_code=404, detail="Session not found")
    return session


def inbound_session(session: InterrogationSession) -> bool:
    return session.source == "twilio-pstn"


def dashboard_secret_matches(provided: str | None) -> bool:
    expected = config.DASHBOARD_SECRET
    candidate = (provided or "").strip()
    if not expected or not candidate or len(candidate) != len(expected):
        return False
    return hmac.compare_digest(candidate, expected)


def require_dashboard_secret(request: Request) -> None:
    if not config.DASHBOARD_SECRET:
        raise HTTPException(status_code=503, detail="Dashboard secret is not configured")
    if not dashboard_secret_matches(request.headers.get("x-dashboard-secret")):
        raise HTTPException(status_code=401, detail="Invalid dashboard secret")


def require_inbound_access(request: Request, session: InterrogationSession) -> None:
    if inbound_session(session):
        require_dashboard_secret(request)


async def authenticate_inbound_dashboard(websocket: WebSocket) -> bool:
    if not config.DASHBOARD_SECRET:
        return False
    try:
        raw = await asyncio.wait_for(
            websocket.receive_text(),
            timeout=DASHBOARD_AUTH_TIMEOUT_SECONDS,
        )
    except (asyncio.TimeoutError, WebSocketDisconnect, RuntimeError):
        return False
    try:
        message = json.loads(raw)
    except json.JSONDecodeError:
        return False
    if not isinstance(message, dict) or message.get("type") != "auth":
        return False
    provided = message.get("dashboard_secret")
    if not isinstance(provided, str):
        return False
    return dashboard_secret_matches(provided)


def session_lock(session_id: str) -> asyncio.Lock:
    if session_id not in locks:
        locks[session_id] = asyncio.Lock()
    return locks[session_id]


def store_session(session: InterrogationSession) -> InterrogationSession:
    global latest_session_id
    sessions[session.session_id] = session
    locks[session.session_id] = asyncio.Lock()
    dashboard_clients.setdefault(session.session_id, set())
    latest_session_id = session.session_id
    return session


def split_ending_events(
    events: list[dict[str, Any]],
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    live = [event for event in events if event.get("type") != "call_ended"]
    ended = [event for event in events if event.get("type") == "call_ended"]
    return live, ended


async def send_local_suspect_reply(
    websocket: WebSocket,
    session: InterrogationSession,
    reply: str,
    ending: bool,
) -> None:
    if not reply:
        return
    payload: dict[str, Any] = {
        "type": "suspect_reply",
        "text": reply,
        "stress": session.stress,
    }
    if ending:
        payload["final_outcome"] = session.status
    await websocket.send_text(json.dumps(payload))


async def deliver_local_turn(
    websocket: WebSocket,
    session_id: str,
    session: InterrogationSession,
    reply: str,
    events: list[dict[str, Any]],
) -> None:
    live_events, ended_events = split_ending_events(events)
    await broadcast(session_id, live_events)
    ending = bool(ended_events) or session.status != "active"
    await send_local_suspect_reply(websocket, session, reply, ending)
    if ended_events:
        await broadcast(session_id, ended_events)


async def deliver_twilio_turn(
    session_id: str,
    session: InterrogationSession,
    reply: str,
    events: list[dict[str, Any]],
    socket: WebSocket | None,
) -> None:
    live_events, ended_events = split_ending_events(events)
    await broadcast(session_id, live_events)
    if socket and reply:
        await socket.send_text(json.dumps({"type": "text", "token": reply, "last": True}))
    if socket and session.status != "active":
        await socket.send_text(json.dumps({"type": "end"}))
    if ended_events:
        await broadcast(session_id, ended_events)


async def broadcast(session_id: str, events: list[dict[str, Any]]) -> None:
    clients = list(dashboard_clients.get(session_id, set()))
    if not clients or not events:
        return
    payload = [json.dumps(event) for event in events]
    stale: list[WebSocket] = []
    for client in clients:
        try:
            for message in payload:
                await client.send_text(message)
        except Exception:
            stale.append(client)
    for client in stale:
        dashboard_clients.get(session_id, set()).discard(client)


def public_request_url(request: Request) -> str:
    proto = request.headers.get("x-forwarded-proto") or request.url.scheme
    host = request.headers.get("x-forwarded-host") or request.headers.get("host")
    return f"{proto}://{host}{request.url.path}"


async def read_form(request: Request) -> dict[str, str]:
    form = await request.form()
    return {str(key): str(value) for key, value in form.items()}


def require_twilio_http(request: Request, params: dict[str, str]) -> None:
    if not config.twilio_ready():
        raise HTTPException(status_code=503, detail="Twilio is not configured")
    signature = request.headers.get("X-Twilio-Signature")
    urls = [public_request_url(request), str(request.url)]
    if any(twilio_handler.validate_twilio_request(url, params, signature) for url in urls):
        return
    raise HTTPException(status_code=403, detail="Invalid Twilio signature")


def twilio_ws_valid(websocket: WebSocket) -> bool:
    if not config.TWILIO_AUTH_TOKEN:
        return False
    signature = websocket.headers.get("x-twilio-signature")
    host = websocket.headers.get("x-forwarded-host") or websocket.headers.get("host")
    path = websocket.url.path
    query = websocket.url.query
    candidates = [
        f"wss://{host}{path}",
        f"wss://{host}{path}/",
    ]
    if query:
        candidates.extend(
            [
                f"wss://{host}{path}?{query}",
                f"wss://{host}{path}/?{query}",
            ]
        )
    params = dict(websocket.query_params)
    return any(
        twilio_handler.validate_twilio_request(url, params, signature) for url in candidates
    )


@app.api_route("/api/health", methods=["GET", "HEAD"], response_model=HealthResponse)
async def health() -> HealthResponse:
    return HealthResponse(
        ok=True,
        gemini=config.gemini_ready(),
        twilio=config.twilio_ready(),
        voice_mode=config.VOICE_MODE,
        phone_number=config.TWILIO_PHONE_NUMBER or None,
    )


def tts_prosody(stress: int) -> tuple[str, str]:
    level = max(0, min(100, int(stress)))
    if level >= 75:
        return "+15%", "+4Hz"
    if level >= 40:
        return "+8%", "+2Hz"
    return "+0%", "+0Hz"


@app.post("/api/tts")
async def synthesize_speech(payload: TtsRequest) -> Response:
    text = (payload.text or "").strip()
    if not text:
        raise HTTPException(status_code=400, detail="Text is required")
    if len(text) > config.TTS_MAX_CHARS:
        raise HTTPException(status_code=400, detail="Text is too long")
    rate, pitch = tts_prosody(payload.stress)
    try:
        communicate = edge_tts.Communicate(
            text,
            config.TTS_VOICE,
            rate=rate,
            pitch=pitch,
        )
        audio = bytearray()
        async for chunk in communicate.stream():
            if chunk.get("type") == "audio":
                audio.extend(chunk["data"])
    except Exception:
        raise HTTPException(status_code=502, detail="TTS failed") from None
    if not audio:
        raise HTTPException(status_code=502, detail="TTS failed")
    return Response(content=bytes(audio), media_type="audio/mpeg")


@app.post("/api/sessions", response_model=CreateSessionResponse)
async def create_session() -> CreateSessionResponse:
    session = store_session(engine.create_session(source="local"))
    return CreateSessionResponse(
        session_id=session.session_id,
        case=engine.public_case(),
        state=session.public_state(),
    )


def attach_state(session: InterrogationSession) -> dict[str, Any]:
    # The public latest-call lookup can return live meters and ids, but not
    # another player's conversation. The dashboard fills the transcript from
    # the session WebSocket after it attaches with the unguessable session id.
    state = session.public_state().model_dump()
    state["transcript"] = []
    return state


def latest_inbound_session() -> InterrogationSession | None:
    for session in reversed(list(sessions.values())):
        if session.source == "twilio-pstn":
            return session
    return None


@app.get("/api/sessions/latest")
async def latest_session(request: Request) -> dict[str, Any]:
    require_dashboard_secret(request)
    session = latest_inbound_session()
    if session is None:
        raise HTTPException(status_code=404, detail="No live inbound call yet")
    return {
        "session_id": session.session_id,
        "case": engine.public_case().model_dump(),
        "state": attach_state(session),
    }


@app.get("/api/sessions/{session_id}")
async def read_session(session_id: str, request: Request) -> dict[str, Any]:
    session = get_session(session_id)
    require_inbound_access(request, session)
    return {
        "session_id": session.session_id,
        "case": engine.public_case().model_dump(),
        "state": session.public_state().model_dump(),
    }


@app.get("/api/case")
async def read_case() -> dict[str, Any]:
    return engine.public_case().model_dump()


@app.post("/api/sessions/{session_id}/present")
async def present_clue(session_id: str, payload: dict[str, str], request: Request) -> dict[str, Any]:
    session = get_session(session_id)
    require_inbound_access(request, session)
    clue_id = str(payload.get("clue_id") or "")
    async with session_lock(session_id):
        session.generation_id += 1
        generation_id = session.generation_id

        async def emit(events: list[dict[str, Any]]) -> None:
            await broadcast(session_id, events)

        reply, events = await engine.present_evidence(
            session, clue_id, generation_id, emit=emit
        )
        await deliver_twilio_turn(
            session_id,
            session,
            reply,
            events,
            twilio_sockets.get(session_id),
        )
    return {"reply": reply, "state": session.public_state().model_dump()}


@app.websocket("/ws/dashboard/{session_id}")
async def dashboard_ws(websocket: WebSocket, session_id: str) -> None:
    session = sessions.get(session_id)
    if session is None:
        await websocket.close(code=4404)
        return
    await websocket.accept()
    if inbound_session(session):
        if not await authenticate_inbound_dashboard(websocket):
            try:
                await websocket.close(code=4403)
            except RuntimeError:
                pass
            return
        session = sessions.get(session_id)
        if session is None:
            try:
                await websocket.close(code=4404)
            except RuntimeError:
                pass
            return
    dashboard_clients.setdefault(session_id, set()).add(websocket)
    await websocket.send_text(
        json.dumps(
            {
                "type": "snapshot",
                "state": session.public_state().model_dump(),
            }
        )
    )
    try:
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        dashboard_clients.get(session_id, set()).discard(websocket)


@app.websocket("/ws/local/{session_id}")
async def local_ws(websocket: WebSocket, session_id: str) -> None:
    session = sessions.get(session_id)
    if session is None:
        await websocket.close(code=4404)
        return
    if inbound_session(session):
        await websocket.close(code=4403)
        return
    await websocket.accept()
    try:
        while True:
            raw = await websocket.receive_text()
            try:
                message = json.loads(raw)
            except json.JSONDecodeError:
                await websocket.send_text(json.dumps({"type": "error", "message": "Invalid JSON"}))
                continue

            msg_type = message.get("type")
            async with session_lock(session_id):
                if msg_type == "start_call":
                    greeting, events = engine.start_call(session)
                    await broadcast(session_id, events)
                    await websocket.send_text(
                        json.dumps(
                            {
                                "type": "suspect_reply",
                                "text": greeting,
                                "stress": session.stress,
                            }
                        )
                    )
                    continue

                if session.status != "active" and msg_type != "hang_up":
                    await websocket.send_text(
                        json.dumps(
                            {
                                "type": "call_ended",
                                "outcome": session.status,
                                "summary": session.outcome_summary or "",
                            }
                        )
                    )
                    continue

                if msg_type == "user_utterance":
                    session.generation_id += 1
                    generation_id = session.generation_id
                    reply, events = await engine.run_turn(
                        session,
                        str(message.get("text") or ""),
                        generation_id,
                    )
                    await deliver_local_turn(
                        websocket, session_id, session, reply, events
                    )
                    continue

                if msg_type == "present_evidence":
                    session.generation_id += 1
                    generation_id = session.generation_id

                    async def emit_local(events: list[dict[str, Any]]) -> None:
                        await broadcast(session_id, events)

                    reply, events = await engine.present_evidence(
                        session,
                        str(message.get("clue_id") or ""),
                        generation_id,
                        emit=emit_local,
                    )
                    await deliver_local_turn(
                        websocket, session_id, session, reply, events
                    )
                    continue

                if msg_type == "hang_up":
                    if session.status == "active":
                        session.status = "hung_up"
                        session.ended_at = time.time()
                        session.outcome_summary = "The detective ended the call."
                        events = [
                            {
                                "type": "state_update",
                                "stress": session.stress,
                                "patience": session.patience,
                                "caught_clues": list(session.caught_clues),
                                "presented_clues": list(session.presented_clues),
                                "status": session.status,
                            },
                            {
                                "type": "call_ended",
                                "outcome": "hung_up",
                                "summary": session.outcome_summary,
                            },
                        ]
                        await broadcast(session_id, events)
                    continue

            await websocket.send_text(
                json.dumps({"type": "error", "message": f"Unknown type {msg_type}"})
            )
    except WebSocketDisconnect:
        return


@app.get("/twilio/token")
async def twilio_token(session_id: str, request: Request) -> dict[str, str]:
    if not config.twilio_ready():
        raise HTTPException(status_code=503, detail="Twilio is not configured")
    if session_id not in sessions:
        raise HTTPException(status_code=404, detail="Session not found")
    require_inbound_access(request, sessions[session_id])
    identity = f"detective-{session_id[:8]}"
    return {"token": twilio_handler.create_voice_token(identity), "identity": identity}


@app.post("/twilio/voice")
async def twilio_voice(request: Request) -> Response:
    params = await read_form(request)
    require_twilio_http(request, params)
    session_id = params.get("session_id") or params.get("SessionId") or ""
    if session_id not in sessions:
        session = store_session(engine.create_session(source="twilio-browser"))
        session_id = session.session_id
    else:
        sessions[session_id].source = "twilio-browser"
    return Response(
        content=twilio_handler.conversation_relay_twiml(session_id),
        media_type="application/xml",
    )


@app.post("/twilio/incoming")
async def twilio_incoming(request: Request) -> Response:
    params = await read_form(request)
    require_twilio_http(request, params)
    session = store_session(engine.create_session(source="twilio-pstn"))
    return Response(
        content=twilio_handler.conversation_relay_twiml(session.session_id),
        media_type="application/xml",
    )


@app.websocket("/ws/twilio/{session_id}")
async def twilio_ws(websocket: WebSocket, session_id: str) -> None:
    if config.twilio_ready() and not twilio_ws_valid(websocket):
        await websocket.close(code=1008)
        return
    session = sessions.get(session_id)
    if session is None:
        await websocket.close(code=4404)
        return
    await websocket.accept()
    twilio_sockets[session_id] = websocket
    try:
        while True:
            raw = await websocket.receive_text()
            try:
                message = json.loads(raw)
            except json.JSONDecodeError:
                continue
            msg_type = message.get("type")

            if msg_type == "setup":
                custom = message.get("customParameters") or {}
                bound_id = custom.get("session_id") or session_id
                if bound_id in sessions:
                    session = sessions[bound_id]
                    session_id = bound_id
                    twilio_sockets[session_id] = websocket
                async with session_lock(session_id):
                    _, events = engine.start_call(session)
                    await broadcast(session_id, events)
                continue

            if msg_type == "interrupt":
                heard = str(message.get("utteranceUntilInterrupt") or "")
                async with session_lock(session_id):
                    engine.note_interrupt(session, heard)
                    await broadcast(
                        session_id,
                        [
                            {
                                "type": "transcript",
                                "speaker": "detective",
                                "text": "[interrupted]",
                            }
                        ],
                    )
                continue

            if msg_type == "prompt":
                if message.get("last") is False:
                    continue
                voice_prompt = str(message.get("voicePrompt") or "").strip()
                if not voice_prompt:
                    continue
                async with session_lock(session_id):
                    session.generation_id += 1
                    generation_id = session.generation_id
                    reply, events = await engine.run_turn(
                        session, voice_prompt, generation_id
                    )
                    if session.generation_id != generation_id:
                        live_events, _ = split_ending_events(events)
                        await broadcast(session_id, live_events)
                        continue
                    await deliver_twilio_turn(
                        session_id, session, reply, events, websocket
                    )
                continue

            if msg_type == "dtmf":
                digit = str(message.get("digit") or "")
                if digit == "1":
                    await websocket.send_text(
                        json.dumps(
                            {
                                "type": "text",
                                "token": "If you have a fact, say it. I am still here.",
                                "last": True,
                            }
                        )
                    )
                continue
    except WebSocketDisconnect:
        if twilio_sockets.get(session_id) is websocket:
            twilio_sockets.pop(session_id, None)
        return


@app.exception_handler(HTTPException)
async def http_error(_, exc: HTTPException) -> JSONResponse:
    return JSONResponse(status_code=exc.status_code, content={"detail": exc.detail})


FRONTEND_DIST = config.ROOT_DIR / "frontend" / "dist"
if FRONTEND_DIST.exists():
    app.mount("/assets", StaticFiles(directory=FRONTEND_DIST / "assets"), name="assets")

    @app.get("/{full_path:path}")
    async def spa(full_path: str) -> FileResponse:
        candidate = FRONTEND_DIST / full_path
        if full_path and candidate.exists() and candidate.is_file():
            return FileResponse(candidate)
        return FileResponse(FRONTEND_DIST / "index.html")

