# ТЗ: Alibi — Voice-First Detective Interrogation (Twilio Voice AI Hackathon, Track 2)

## 1. Цель проекта
Интерактивная голосовая детективная игра для **Twilio Voice AI Hackathon (Track 2: Voice-First NPC)**.
Игрок в роли детектива звонит подозреваемому NPC прямо из браузера, задаёт вопросы голосом, перебивает его и предъявляет улики из досье. NPC в реальном времени меняет уровень стресса и терпения, путается в алиби и в итоге либо **признаётся (Confession)**, либо **бросает трубку (Hang up)**.

Язык интерфейса, дела и голоса — **английский** (для жюри хакатона). Бюджет запуска — **$0**.

---

## 2. Стек технологий
- **Backend:** Python 3.11+, FastAPI, Uvicorn, WebSockets, Pydantic, `google-genai` (модель `gemini-2.5-flash`), `twilio`, `python-dotenv`.
- **Frontend:** React 18+, TypeScript, Vite, Tailwind CSS, `lucide-react`, `@twilio/voice-sdk` (подключается на Этапе 2).
- **Хранение состояния:** in-memory словарь сессий (`dict[str, InterrogationSession]`), без внешней БД.

---

## 3. Структура репозитория
```text
alibi-voice-npc/
├── backend/
│   ├── main.py              # FastAPI app, REST + WebSocket endpoints
│   ├── config.py            # Загрузка .env (GEMINI_API_KEY, TWILIO_*, VOICE_MODE)
│   ├── models.py            # Pydantic-модели сессии, улик, событий WS
│   ├── cases/
│   │   └── case_01.json     # Данные дела #01, легенда и 3 улики Маркуса
│   ├── engine.py            # Ядро NPC: Gemini 2.5 Flash + function calling + state machine
│   └── twilio_handler.py    # TwiML для ConversationRelay, WS-мост и генерация Voice Token
├── frontend/
│   ├── src/
│   │   ├── App.tsx
│   │   ├── components/
│   │   │   ├── SuspectPanel.tsx      # Карточка Маркуса, шкалы Stress / Patience, статус
│   │   │   ├── TranscriptFeed.tsx    # Живая расшифровка + красные метки противоречий
│   │   │   ├── EvidenceDossier.tsx   # 3 карточки улик со статусом EXPOSED
│   │   │   └── OutcomeModal.tsx      # Итог допроса (Confession / Hung Up + Replay)
│   │   ├── hooks/
│   │   │   ├── useDashboardSocket.ts # WebSocket для живых обновлений UI
│   │   │   └── useLocalVoice.ts      # Локальный голос (Web Speech API STT/TTS) для Этапа 1
│   │   └── types.ts
├── .env.example
├── LICENSE                  # MIT License (требование хакатона)
└── README.md                # Описание, архитектура, запуск локально и с Twilio
```

---

## 4. Сценарий дела (`backend/cases/case_01.json`)
- **Название:** `Case #01: The Midnight Gallery Theft`
- **Фабула:** В 23:15 из закрытой галереи пропала редкая картина *"The Blue Harbor"*.
- **Подозреваемый:** `Marcus Vance` — ночной куратор галереи.
- **Официальное алиби:** С 23:00 до 23:30 он находился за стойкой ресепшена у главного входа, пил кофе и никуда не уходил; уехал домой ровно в 00:00.
- **Реальная правда (скрыта в системном промпте):** В 23:09 он отключил камеру #4 со своего терминала, в 23:12 прошёл через служебную дверь по своему пропуску, вынес картину к машине и уехал с парковки в 23:24.
- **3 улики в досье игрока:**
  1. `keycard_log` — **Keycard Access Log:** пропуск Маркуса открывал служебную дверь в `23:12`.
  2. `cctv_blindspot` — **CCTV System Log:** камера #4 была отключена с его терминала в `23:09`.
  3. `parking_witness` — **Parking Witness Note:** его чёрный седан видели на выезде с парковки в `23:24`.

---

## 5. Логика NPC и State Machine (`backend/engine.py`)
Состояние сессии (`InterrogationSession`):
- `stress: int` (0–100, старт `15`)
- `patience: int` (0–100, старт `100`)
- `caught_clues: list[str]` (ID раскрытых улик, цель — 3 из 3)
- `status: Literal["active", "confessed", "hung_up"]`
- `transcript: list[TranscriptEntry]`

### Правила поведения Gemini (System Prompt)
- Говорит **только чистой разговорной речью на английском**, 1–3 коротких предложения за реплику, **без markdown, без звёздочек и ремарок** (текст идёт напрямую в TTS).
- При `stress < 40` — спокойный, вежливый, уверенно держит алиби.
- При `stress 40–74` — защищается, злится, придумывает слабые оправдания («может, кто-то взял мой бейдж»).
- При `stress >= 75` — нервничает, запинается, путается в деталях.
- При **3 раскрытых уликах** или `stress >= 85` — ломается и признаётся (вызывает `end_interrogation(outcome="confessed")`).
- Если игрок грубит/давит без фактов и `patience <= 0` — бросает трубку (`end_interrogation(outcome="hung_up")`).

### Инструменты (Gemini Function Calling)
1. `update_suspect_state(stress_delta: int, patience_delta: int, reason: str)` — обновляет шкалы (клампинг 0..100).
2. `register_contradiction(clue_id: str, suspect_lie: str, evidence_matched: str)` — фиксирует прокол по одной из 3 улик, добавляет `clue_id` в `caught_clues` (+25 к стрессу автоматически, если улика ещё не была раскрыта).
3. `end_interrogation(outcome: str, summary: str)` — завершает звонок (`confessed` или `hung_up`).

---

## 6. API и WebSocket-контракт (`backend/main.py`)
### REST
- `POST /api/sessions` — создаёт новую сессию допроса, возвращает `session_id`, данные дела и начальное состояние.
- `GET /api/sessions/{session_id}` — текущее состояние сессии.
- `POST /twilio/voice` *(Этап 2)* — возвращает TwiML с `<Connect><ConversationRelay url="wss://{PUBLIC_HOST}/ws/twilio/{session_id}" welcomeGreeting="Hello? This is Marcus Vance. Who is this?" interruptible="true" /></Connect>`.
- `GET /twilio/token` *(Этап 2)* — выдаёт Twilio Access Token (VoiceGrant) для звонка из браузера через `@twilio/voice-sdk`.

### WebSockets
- `WS /ws/dashboard/{session_id}` — пушит в React-дашборд JSON-события в реальном времени:
  - `{"type": "state_update", "stress": 45, "patience": 80, "caught_clues": ["keycard_log"], "status": "active"}`
  - `{"type": "transcript", "speaker": "detective" | "suspect", "text": "..."}`
  - `{"type": "contradiction", "clue_id": "keycard_log", "note": "..."}`
  - `{"type": "call_ended", "outcome": "confessed" | "hung_up", "summary": "..."}`
- `WS /ws/local/{session_id}` *(Этап 1 — тест без Twilio)* — принимает `{"type": "user_utterance", "text": "..."}` от Web Speech API (или текстового поля), прогоняет через `engine.py`, пушит события в dashboard и возвращает `{"type": "suspect_reply", "text": "..."}` для озвучки в браузере.
- `WS /ws/twilio/{session_id}` *(Этап 2)* — обрабатывает протокол **Twilio ConversationRelay**:
  - входящие: `setup`, `prompt` (`voicePrompt`), `interrupt` (barge-in — прерывает генерацию и фиксирует в контексте, что детектив перебил), `dtmf`;
  - исходящие: `{"type": "text", "token": "...", "last": true}` и `{"type": "end"}` при завершении дела.

---

## 7. Интерфейс (`frontend/`)
Стиль: **Dark Noir Detective Desk** (тёмный фон `#0b0e14`, моноширинные метки дела, янтарные и красные акценты). Всё на одном экране без скролла страницы:
1. **Верхняя панель:** название дела, переключатель режима (`LOCAL MIC` / `TWILIO CALL`), таймер звонка, кнопка **`Call Suspect`** / **`Hang Up`**.
2. **Левая колонка (`SuspectPanel`):** портрет/инициалы Маркуса, живой индикатор речи, анимированный **Stress Meter (0–100%)** (зелёный → янтарный → красный), **Patience Meter**, счётчик **`Lies Caught: X / 3`**.
3. **Центр (`TranscriptFeed`):** живая лента реплик (`DETECTIVE` / `MARCUS`) с автопрокруткой и красной плашкой **`CONTRADICTION DETECTED`** прямо под репликой, где его поймали на лжи. В режиме `LOCAL MIC` внизу также есть резервное поле ввода текстом (на случай теста без микрофона).
4. **Правая колонка (`EvidenceDossier`):** 3 карточки улик с деталями времени и факта. Когда улика раскрыта — карточка загорается зелёным с бейджем **`EXPOSED`**.
5. **Финальная модалка (`OutcomeModal`):** итог (`CASE SOLVED` или `SUSPECT HUNG UP`), сколько улик раскрыто, время допроса и кнопка **`New Interrogation`**.

---

## 8. Переменные окружения (`.env.example`)
```env
GEMINI_API_KEY=your_gemini_api_key
VOICE_MODE=local

# Заполняется на Этапе 2 (Twilio):
TWILIO_ACCOUNT_SID=
TWILIO_AUTH_TOKEN=
TWILIO_API_KEY_SID=
TWILIO_API_KEY_SECRET=
TWILIO_TWIML_APP_SID=
PUBLIC_HOST=your-ngrok-domain.ngrok-free.app
```

---

## 9. Этапы сборки для Cursor
- **Этап 1 (делать сейчас):** Полностью рабочий backend (`FastAPI` + `Gemini 2.5 Flash` + tool calling + `case_01.json`) и frontend (`React` + `Tailwind`) в режиме `LOCAL MIC` (микрофон браузера + озвучка + текстовый fallback) с живым обновлением шкал, улик и расшифровки по WebSocket.
- **Этап 2 (после получения аккаунта Twilio):** Активация `twilio_handler.py`, `ConversationRelay` через `ngrok` и звонок из браузера через `@twilio/voice-sdk` с поддержкой `interrupt` (barge-in).
- **Этап 3 (полировка к сдаче):** Звук гудков при дозвоне, оформление `README.md` со схемой архитектуры, деплой на бесплатный хостинг (Render / Vercel) и запись 2.5-минутного демо-видео.

