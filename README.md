# Alibi

Voice-first detective interrogation for the Twilio Voice AI Hackathon, Track 2 — The Voice-First NPC.

You play a detective. Call night curator **Marcus Vance**, question him out loud, interrupt him, and present evidence from the dossier. His stress and patience move in real time. He either confesses or hangs up.

The interface, case file, and spoken replies are in English.

## How to play

At 23:15, a rare painting, The Blue Harbor, vanished from Harbor & Vale Gallery. You are the detective questioning the night curator, Marcus Vance.

1. Click Call Suspect and ask Marcus questions out loud, or type them in the text field.
2. Click Present to confront him with each of the three pieces of evidence.
3. Catch all three contradictions with the evidence. Marcus confesses only after all three are caught. Stress changes how he behaves. If his patience reaches 0, he hangs up.

The game is for people who enjoy detective stories and interactive narrative games.

## Current status

Local browser voice mode and the Twilio integration are implemented. Live Twilio calling has not been tested yet because the Twilio account is not available yet.

## Architecture

```text
Browser dashboard  --REST/WS-->  FastAPI
Local mic / text   --WS------->  Gemini engine
Twilio PSTN / Voice SDK ------>  ConversationRelay --WS--> Gemini engine
                                      |
                                      +--> dashboard events
```

Incoming phone calls arrive at `POST /twilio/incoming`. Browser calls from the Twilio Voice SDK arrive at `POST /twilio/voice`. Both handlers return TwiML that connects Twilio ConversationRelay to `/ws/twilio/{session_id}`.

On Twilio calls, ConversationRelay handles speech recognition and synthesis. Gemini 2.5 Flash generates Marcus's replies and uses function calling to update stress and patience. Presenting a dossier clue registers that contradiction on the server immediately, even if the model call fails. The React dashboard receives live updates over `/ws/dashboard/{session_id}`.

In local mode, the browser microphone captures the detective's speech, and Marcus's voice is generated server-side with edge-tts through `POST /api/tts`. The optional `TTS_VOICE` variable changes the default voice `en-US-GuyNeural`.

Interruption works as follows. Local mode stops the current spoken reply when the browser detects that the detective has started talking. On Twilio calls, ConversationRelay is marked interruptible. When the caller barges in, Twilio sends an `interrupt` event with the words heard so far. The server records in the conversation history how much of the reply the caller heard, and the dashboard transcript shows `[interrupted]`.

One engine drives both local testing and Twilio calls. Session state lives in memory.

## Local setup

Requirements: Python 3.11+, Node 18+, a Gemini API key.

```bash
cp .env.example .env
# Windows: copy .env.example .env
# set GEMINI_API_KEY
```

`DASHBOARD_SECRET` can stay empty for local desk play. Set it before you attach a live inbound Twilio call.

Use two terminals. Start both from the repository root.

**Terminal 1 — backend.** Activate `.venv` in this terminal before installing packages or starting Uvicorn.

```bash
python -m venv .venv
# Windows: .venv\Scripts\activate
# macOS/Linux: source .venv/bin/activate
pip install -r backend/requirements.txt
uvicorn main:app --app-dir backend --reload --port 8000
```

**Terminal 2 — frontend.**

```bash
cd frontend
npm install
npm run dev
```

Open `http://localhost:5173`. Use **Local Mic**, or type questions in the fallback field. Chrome or Edge is required for Web Speech recognition.

## Twilio setup

ConversationRelay is not available on Twilio trial accounts. Upgrade the account, then:

1. Create an API key, TwiML App, and voice number.
2. Point the TwiML App Voice URL to `https://PUBLIC_HOST/twilio/voice`.
3. Point the number Voice webhook to `https://PUBLIC_HOST/twilio/incoming`.
4. Fill the Twilio values in `.env`, including `PUBLIC_HOST` without a protocol.
5. Set `DASHBOARD_SECRET` in `.env` to a private value. Leave the DASHBOARD_SECRET value empty in `.env.example`.
6. Expose the backend with ngrok or a public host that supports WebSockets.

Once Twilio is configured, a caller can dial the Twilio number. On the desk, switch to **Twilio Call**, enter the dashboard secret, and use **Attach Live Call** to follow the inbound session. The latest-call lookup checks `X-Dashboard-Secret`. The dashboard WebSocket then sends that secret as its first message and receives session data only after the check succeeds.

**Call Suspect** places a browser call through the Voice SDK. Local games and browser Twilio calls do not need the dashboard secret.

## How a case ends

The server, not only the model, closes the call:

- confession only after all 3 clues are caught
- hang-up if patience reaches 0
- hang-up if the detective ends the call from the desk; the dialog shows CALL ENDED

## Deploy notes

`render.yaml` builds the frontend and starts FastAPI. After `frontend/dist` exists, the API also serves the desk.

Set these Render environment variables in the dashboard. `render.yaml` marks them `sync: false`, so they are not stored in the repo:

- `GEMINI_API_KEY`
- `TWILIO_ACCOUNT_SID`
- `TWILIO_AUTH_TOKEN`
- `TWILIO_API_KEY_SID`
- `TWILIO_API_KEY_SECRET`
- `TWILIO_TWIML_APP_SID`
- `TWILIO_PHONE_NUMBER`
- `PUBLIC_HOST`
- `DASHBOARD_SECRET`

The backend needs a public `wss://` URL and a host that stays awake during judging. A separate static host can serve the frontend if it proxies `/api`, `/twilio`, and `/ws` to the API.

## More docs

- [DEMO.md](DEMO.md) — a short demo script for a live walkthrough.
- [SPEC.md](SPEC.md) — the project specification. It is written in Russian and contains spoilers for the case solution.

## License

MIT. See [LICENSE](LICENSE).
