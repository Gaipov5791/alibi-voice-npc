# Alibi

Voice-first detective interrogation for the Twilio Voice AI Hackathon, Track 2.

You play a detective. Call night curator **Marcus Vance**, question him out loud, interrupt him, and present evidence from the dossier. His stress and patience move in real time. He either confesses or hangs up.

The interface, case file, and spoken replies are in English.

## Architecture

```text
Browser dashboard  --REST/WS-->  FastAPI
Local mic / text   --WS------->  Gemini engine
Twilio PSTN / Voice SDK ------>  ConversationRelay --WS--> Gemini engine
                                      |
                                      +--> dashboard events
```

One engine drives both local testing and Twilio calls. Session state lives in memory.

Local play uses the browser microphone for speech recognition and `POST /api/tts` for Marcus's spoken replies.

## Local setup

Requirements: Python 3.11+, Node 18+, a Gemini API key.

```bash
cp .env.example .env
# Windows: copy .env.example .env
# set GEMINI_API_KEY
```

`DASHBOARD_SECRET` can stay empty for local desk play. Set it before you attach a live inbound Twilio call.

```bash
python -m venv .venv
# Windows: .venv\Scripts\activate
# macOS/Linux: source .venv/bin/activate
pip install -r backend/requirements.txt

cd frontend
npm install
```

Start the API:

```bash
cd backend
uvicorn main:app --reload --port 8000
```

Start the desk:

```bash
cd frontend
npm run dev
```

Open `http://localhost:5173`. Use **Local Mic**, or type questions in the fallback field. Chrome or Edge is required for Web Speech recognition.

## Twilio setup

ConversationRelay is not available on Twilio trial accounts. Upgrade the account, then:

1. Create an API key, TwiML App, and voice number.
2. Point the TwiML App Voice URL to `https://PUBLIC_HOST/twilio/voice`.
3. Point the number Voice webhook to `https://PUBLIC_HOST/twilio/incoming`.
4. Fill the Twilio values in `.env`, including `PUBLIC_HOST` without a protocol.
5. Set `DASHBOARD_SECRET` in `.env` to a private value. Keep `.env.example` empty.
6. Expose the backend with ngrok or a public host that supports WebSockets.

Judges can call the Twilio number. On the desk, switch to **Twilio Call**, enter the dashboard secret, and use **Attach Live Call** to follow the inbound session. The latest-call lookup checks `X-Dashboard-Secret`. The dashboard WebSocket then sends that secret as its first message and receives session data only after the check succeeds.

**Call Suspect** places a browser call through the Voice SDK. Local games and browser Twilio calls do not need the dashboard secret.

## How a case ends

The server, not only the model, closes the call:

- confession if all 3 clues are caught or stress reaches 85
- hang-up if patience reaches 0
- hang-up if the detective ends the call from the desk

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

## License

MIT. See [LICENSE](LICENSE).
