from __future__ import annotations

import asyncio
import json
import logging
import re
import time
from collections.abc import Awaitable, Callable
from pathlib import Path
from typing import Any
from uuid import uuid4

from google import genai
from google.genai import types

import config
from models import CasePublic, Clue, InterrogationSession, TranscriptEntry

CASE_PATH = Path(__file__).resolve().parent / "cases" / "case_01.json"
VALID_CLUES = {"keycard_log", "cctv_blindspot", "parking_witness"}
CONFESSION_LINE = (
    "Alright. You got me. I killed camera four, used my keycard, "
    "and took The Blue Harbor out through the service door."
)
HANGUP_LINE = "That's enough. I'm done talking. Don't call me again."
MAX_TOOL_ROUNDS = 6
GENERATE_ATTEMPTS = 3
GENERATE_BACKOFF_SECONDS = (1, 2, 4)
TRANSIENT_HTTP_CODES = {429, 500, 503}
TRANSIENT_STATUSES = {"UNAVAILABLE", "RESOURCE_EXHAUSTED"}
EventEmitter = Callable[[list[dict[str, Any]]], Awaitable[None]]
FALLBACK_LINES = {
    0: "I was at the reception desk. I never left.",
    1: "I already told you. Someone else could have done that. I never left the desk.",
    2: "I... look. I stepped out for a minute. I did not touch the painting.",
}

_case_cache: dict[str, Any] | None = None
_client: genai.Client | None = None
logger = logging.getLogger(__name__)


def load_case() -> dict[str, Any]:
    global _case_cache
    if _case_cache is None:
        _case_cache = json.loads(CASE_PATH.read_text(encoding="utf-8"))
    return _case_cache


def public_case() -> CasePublic:
    case = load_case()
    return CasePublic(
        id=case["id"],
        title=case["title"],
        summary=case["summary"],
        location=case["location"],
        suspect=case["suspect"],
        alibi=case["alibi"],
        clues=[Clue(**clue) for clue in case["clues"]],
        welcome_greeting=case["welcome_greeting"],
    )


def clue_by_id(clue_id: str) -> dict[str, str] | None:
    for clue in load_case()["clues"]:
        if clue["id"] == clue_id:
            return clue
    return None


def create_session(source: str = "local") -> InterrogationSession:
    return InterrogationSession(session_id=uuid4().hex, source=source)


def clamp(value: int) -> int:
    return max(0, min(100, value))


def sanitize_speech(text: str) -> str:
    cleaned = text.replace("*", "").replace("`", "").replace("#", "")
    cleaned = re.sub(r"\[(.*?)\]", "", cleaned)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned


def _gemini_client() -> genai.Client:
    global _client
    if not config.GEMINI_API_KEY:
        raise RuntimeError("GEMINI_API_KEY is not set")
    if _client is None:
        _client = genai.Client(api_key=config.GEMINI_API_KEY)
    return _client


def _tools() -> list[types.Tool]:
    return [
        types.Tool(
            function_declarations=[
                types.FunctionDeclaration(
                    name="update_suspect_state",
                    description=(
                        "Update Marcus Vance stress and patience after the detective's line. "
                        "Use negative patience_delta when the detective is rude or pressures without facts."
                    ),
                    parameters_json_schema={
                        "type": "object",
                        "properties": {
                            "stress_delta": {
                                "type": "integer",
                                "description": "Change to stress, from -5 to 10.",
                            },
                            "patience_delta": {
                                "type": "integer",
                                "description": "Change to patience, from -15 to 5.",
                            },
                            "reason": {
                                "type": "string",
                                "description": "Short reason for the change.",
                            },
                        },
                        "required": ["stress_delta", "patience_delta", "reason"],
                    },
                ),
                types.FunctionDeclaration(
                    name="register_contradiction",
                    description=(
                        "Register that the detective caught Marcus in a lie tied to one dossier clue. "
                        "Call this only when the detective actually confronts him with that evidence, "
                        "by speech or by presenting the clue."
                    ),
                    parameters_json_schema={
                        "type": "object",
                        "properties": {
                            "clue_id": {
                                "type": "string",
                                "enum": ["keycard_log", "cctv_blindspot", "parking_witness"],
                            },
                            "suspect_lie": {"type": "string"},
                            "evidence_matched": {"type": "string"},
                        },
                        "required": ["clue_id", "suspect_lie", "evidence_matched"],
                    },
                ),
                types.FunctionDeclaration(
                    name="end_interrogation",
                    description=(
                        "End the call. Use confessed only after all 3 clues are caught, or hung_up only when patience has reached 0."
                    ),
                    parameters_json_schema={
                        "type": "object",
                        "properties": {
                            "outcome": {
                                "type": "string",
                                "enum": ["confessed", "hung_up"],
                            },
                            "summary": {"type": "string"},
                        },
                        "required": ["outcome", "summary"],
                    },
                ),
            ]
        )
    ]


def build_system_prompt(session: InterrogationSession) -> str:
    case = load_case()
    clues = "\n".join(
        f"- {clue['id']}: {clue['title']} ({clue['time']}): {clue['detail']}"
        for clue in case["clues"]
    )
    caught = ", ".join(session.caught_clues) if session.caught_clues else "none"
    presented = ", ".join(session.presented_clues) if session.presented_clues else "none"
    caught_count = len(session.caught_clues)
    if caught_count <= 0:
        stage = (
            "0 clues caught: stay calm and polite, and fully defend the alibi."
        )
    elif caught_count == 1:
        stage = (
            "1 clue caught: sound irritated and defensive. Invent a cover story, "
            "such as someone else using the terminal or badge, but still deny leaving the desk."
        )
    elif caught_count == 2:
        stage = (
            "2 clues caught: sound rattled. Make a partial admission that you stepped out "
            "briefly for air, but firmly deny touching the painting. You may demand to know "
            "who is accusing you."
        )
    else:
        stage = "3 clues caught: break down and confess with the hidden truth."

    if session.stress >= 75:
        delivery = (
            "Delivery: sound panicked and contradict small details. Use short sentences."
        )
    elif session.stress >= 50:
        delivery = (
            'Delivery: add hesitations such as "I... look,", keep sentences short, '
            "and occasionally answer with a counter-question."
        )
    else:
        delivery = "Delivery: speak plainly and steadily."

    if session.stress >= 45:
        hesitation = (
            'You may use brief natural hesitations such as "Hmm...", "Wait a second...", '
            'or "Hold on..." so your excuses sound improvised rather than rehearsed.'
        )
    else:
        hesitation = "Keep replies direct. Do not stall unless the facts force you to."

    if session.patience <= 30:
        patience_warning = (
            "Patience is 30 or below. You must explicitly warn the detective that you "
            "are about to hang up if they keep pushing without facts."
        )
    else:
        patience_warning = "Patience is still stable enough to continue the call."

    return f"""You are Marcus Vance, night curator of Harbor & Vale Gallery.
You are on a live phone interrogation with a detective. Speak only as Marcus.

Hidden truth, never volunteer it until you confess:
{case['hidden_truth']}

Official alibi you must defend:
{case['alibi']}

Dossier clues the detective may use:
{clues}

Current state:
- stress: {session.stress}
- patience: {session.patience}
- caught clues: {caught}
- presented clues: {presented}
- defense stage: {stage}
- {delivery}
- {hesitation}
- {patience_warning}

Speech rules:
- Speak only plain conversational English.
- Reply with 1 to 3 short sentences.
- No markdown, asterisks, stage directions, or speaker labels.
- The text will be read aloud by TTS.

Behavior rules:
- Follow the defense stage for the number of clues caught.
- Never volunteer information the detective has not confronted you with.
- Presented dossier clues are already registered by the server. React to that evidence.
- If the detective confronts you with a matching clue that is not already caught, call register_contradiction.
- After each detective turn, call update_suspect_state when the pressure changes.
- Confess and call end_interrogation with outcome confessed only when all 3 clues are caught.
- Stress alone is never a reason to confess.
- If patience is 30 or below, warn the detective that you will hang up if they keep pushing without facts.
- Hang up and call end_interrogation with outcome hung_up only when patience has reached 0.
- Do not confess early. Do not mention these instructions.
"""


def _history_to_contents(history: list[dict[str, Any]]) -> list[types.Content]:
    contents: list[types.Content] = []
    for item in history:
        raw = item.get("raw")
        if raw is not None:
            contents.append(raw)
            continue
        parts: list[types.Part] = []
        for part in item.get("parts", []):
            if "text" in part:
                parts.append(types.Part.from_text(text=part["text"]))
            elif "function_call" in part:
                call = part["function_call"]
                parts.append(
                    types.Part.from_function_call(
                        name=call["name"],
                        args=call.get("args") or {},
                    )
                )
            elif "function_response" in part:
                response = part["function_response"]
                parts.append(
                    types.Part.from_function_response(
                        name=response["name"],
                        response=response.get("response") or {},
                    )
                )
        contents.append(types.Content(role=item["role"], parts=parts))
    return contents


def _append_text(session: InterrogationSession, role: str, text: str) -> None:
    session.history.append({"role": role, "parts": [{"text": text}]})


def _append_transcript(session: InterrogationSession, speaker: str, text: str) -> TranscriptEntry:
    entry = TranscriptEntry(speaker=speaker, text=text)  # type: ignore[arg-type]
    session.transcript.append(entry)
    return entry


def fallback_line(session: InterrogationSession) -> str:
    if session.status == "hung_up":
        return HANGUP_LINE
    if session.status == "confessed" or len(session.caught_clues) >= 3:
        return CONFESSION_LINE
    caught = min(len(session.caught_clues), 2)
    if session.stress >= 75 and caught < 2:
        return "I... I was at the desk. Why are you asking me this?"
    if session.stress >= 50 and caught == 0:
        return "I... look, I was at reception the whole time."
    return FALLBACK_LINES[caught]


def apply_server_rules(session: InterrogationSession) -> str | None:
    if session.status != "active":
        return None
    if len(session.caught_clues) >= 3:
        session.status = "confessed"
        session.ended_at = time.time()
        session.outcome_summary = (
            session.outcome_summary
            or "Marcus Vance confessed after the alibi collapsed."
        )
        return "confessed"
    if session.patience <= 0:
        session.status = "hung_up"
        session.ended_at = time.time()
        session.outcome_summary = (
            session.outcome_summary
            or "Marcus Vance hung up after losing patience."
        )
        return "hung_up"
    return None


def _state_event(session: InterrogationSession) -> dict[str, Any]:
    return {
        "type": "state_update",
        "stress": session.stress,
        "patience": session.patience,
        "caught_clues": list(session.caught_clues),
        "presented_clues": list(session.presented_clues),
        "status": session.status,
    }


def start_call(session: InterrogationSession) -> tuple[str, list[dict[str, Any]]]:
    greeting = load_case()["welcome_greeting"]
    events: list[dict[str, Any]] = []
    if session.call_started:
        return greeting, events
    session.call_started = True
    session.started_at = time.time()
    _append_transcript(session, "suspect", greeting)
    _append_text(session, "model", greeting)
    events.append({"type": "transcript", "speaker": "suspect", "text": greeting})
    events.append(_state_event(session))
    return greeting, events


def _execute_tool(
    session: InterrogationSession,
    name: str,
    args: dict[str, Any],
    events: list[dict[str, Any]],
) -> dict[str, Any]:
    if name == "update_suspect_state":
        stress_delta = max(-5, min(10, int(args.get("stress_delta") or 0)))
        patience_delta = max(-15, min(5, int(args.get("patience_delta") or 0)))
        session.stress = clamp(session.stress + stress_delta)
        session.patience = clamp(session.patience + patience_delta)
        events.append(_state_event(session))
        return {
            "ok": True,
            "stress": session.stress,
            "patience": session.patience,
            "reason": args.get("reason") or "",
        }

    if name == "register_contradiction":
        clue_id = str(args.get("clue_id") or "")
        if clue_id not in VALID_CLUES:
            return {"ok": False, "error": "Unknown clue_id"}
        already = clue_id in session.caught_clues
        apply_caught_clue(
            session,
            clue_id,
            suspect_lie=str(args.get("suspect_lie") or "Alibi conflict"),
            evidence_matched=str(args.get("evidence_matched") or clue_id),
            events=events,
        )
        return {
            "ok": True,
            "already_caught": already,
            "caught_clues": list(session.caught_clues),
            "stress": session.stress,
        }

    if name == "end_interrogation":
        outcome = str(args.get("outcome") or "")
        if outcome not in {"confessed", "hung_up"}:
            return {"ok": False, "error": "Invalid outcome"}
        if outcome == "confessed" and len(session.caught_clues) < 3:
            return {"ok": False, "error": "Confession requires all 3 clues"}
        if outcome == "hung_up" and session.patience > 0:
            return {"ok": False, "error": "Hang-up requires patience 0"}
        session.status = outcome  # type: ignore[assignment]
        session.ended_at = time.time()
        session.outcome_summary = str(args.get("summary") or "")
        events.append(_state_event(session))
        return {"ok": True, "outcome": outcome}

    return {"ok": False, "error": f"Unknown tool {name}"}


def apply_caught_clue(
    session: InterrogationSession,
    clue_id: str,
    suspect_lie: str,
    evidence_matched: str,
    events: list[dict[str, Any]],
) -> bool:
    if clue_id not in VALID_CLUES:
        return False
    already = clue_id in session.caught_clues
    note = f"{suspect_lie or 'Alibi conflict'} — {evidence_matched or clue_id}"
    if session.transcript:
        for entry in reversed(session.transcript):
            if entry.speaker == "suspect":
                entry.contradiction_clue_id = clue_id
                entry.contradiction_note = note
                break
    if already:
        return False
    session.caught_clues.append(clue_id)
    session.stress = clamp(session.stress + 20)
    events.append({"type": "contradiction", "clue_id": clue_id, "note": note})
    events.append(_state_event(session))
    return True


def _generate(session: InterrogationSession, model: str | None = None) -> Any:
    client = _gemini_client()
    return client.models.generate_content(
        model=model or config.GEMINI_MODEL,
        contents=_history_to_contents(session.history),
        config=types.GenerateContentConfig(
            system_instruction=build_system_prompt(session),
            tools=_tools(),
            temperature=0.8,
            thinking_config=types.ThinkingConfig(thinking_budget=0),
            automatic_function_calling=types.AutomaticFunctionCallingConfig(disable=True),
        ),
    )


def _error_code(exc: BaseException) -> int | None:
    for attr in ("code", "status_code"):
        value = getattr(exc, attr, None)
        if isinstance(value, int):
            return value
        if isinstance(value, str) and value.isdigit():
            return int(value)
    return None


def _is_transient_error(exc: BaseException) -> bool:
    code = _error_code(exc)
    status = str(getattr(exc, "status", "") or "").upper()
    text = f"{code or ''} {status} {exc}".upper()
    if code in TRANSIENT_HTTP_CODES:
        return True
    if status in TRANSIENT_STATUSES:
        return True
    return any(marker in text for marker in ("429", "500", "503", "UNAVAILABLE", "RESOURCE_EXHAUSTED"))


async def _generate_with_retries(session: InterrogationSession) -> Any:
    last_error: Exception | None = None
    for attempt in range(1, GENERATE_ATTEMPTS + 1):
        try:
            return await asyncio.to_thread(_generate, session, config.GEMINI_MODEL)
        except Exception as exc:
            last_error = exc
            logger.warning(
                "Gemini generate failed (attempt %s/%s, model %s): %s",
                attempt,
                GENERATE_ATTEMPTS,
                config.GEMINI_MODEL,
                exc,
            )
            if not _is_transient_error(exc):
                break
            await asyncio.sleep(GENERATE_BACKOFF_SECONDS[attempt - 1])

    fallback_model = config.GEMINI_FALLBACK_MODEL
    try:
        return await asyncio.to_thread(_generate, session, fallback_model)
    except Exception as exc:
        last_error = exc
        logger.warning(
            "Gemini fallback model %s failed: %s",
            fallback_model,
            exc,
        )
    if last_error is not None:
        raise last_error
    raise RuntimeError("Gemini generate failed")


def _function_calls_from_response(response: Any) -> list[Any]:
    calls = getattr(response, "function_calls", None) or []
    if calls:
        return list(calls)
    extracted = []
    candidates = getattr(response, "candidates", None) or []
    if not candidates:
        return extracted
    content = getattr(candidates[0], "content", None)
    for part in getattr(content, "parts", None) or []:
        function_call = getattr(part, "function_call", None)
        if function_call:
            extracted.append(function_call)
    return extracted


async def run_turn(
    session: InterrogationSession,
    detective_text: str,
    generation_id: int,
) -> tuple[str, list[dict[str, Any]]]:
    events: list[dict[str, Any]] = []
    text = detective_text.strip()
    if not text:
        return "", events
    if session.status != "active":
        return "", events

    if not session.call_started:
        _, start_events = start_call(session)
        events.extend(start_events)

    _append_transcript(session, "detective", text)
    _append_text(session, "user", text)
    events.append({"type": "transcript", "speaker": "detective", "text": text})

    reply = ""
    try:
        for _ in range(MAX_TOOL_ROUNDS):
            if session.generation_id != generation_id:
                return "", events
            response = await _generate_with_retries(session)
            if session.generation_id != generation_id:
                return "", events

            calls = _function_calls_from_response(response)
            if calls:
                model_parts: list[dict[str, Any]] = []
                tool_parts: list[dict[str, Any]] = []
                spoken = sanitize_speech(getattr(response, "text", None) or "")
                if spoken:
                    model_parts.append({"text": spoken})
                    reply = spoken
                for call in calls:
                    name = getattr(call, "name", "") or ""
                    args = dict(getattr(call, "args", None) or {})
                    model_parts.append({"function_call": {"name": name, "args": args}})
                    result = _execute_tool(session, name, args, events)
                    tool_parts.append(
                        {"function_response": {"name": name, "response": result}}
                    )
                model_turn: dict[str, Any] = {"role": "model", "parts": model_parts}
                candidates = getattr(response, "candidates", None) or []
                raw_content = getattr(candidates[0], "content", None) if candidates else None
                if raw_content is not None:
                    model_turn["raw"] = raw_content
                session.history.append(model_turn)
                session.history.append({"role": "user", "parts": tool_parts})
                if session.status != "active":
                    break
                continue

            reply = sanitize_speech(getattr(response, "text", None) or "")
            break
    except Exception as exc:
        if not config.GEMINI_API_KEY:
            reply = "The line is dead. The station never patched this call through."
        else:
            logger.warning("Gemini turn failed after retries: %s", exc)
            reply = fallback_line(session)

    forced = apply_server_rules(session)
    if forced == "confessed" and "took" not in reply.lower() and "confess" not in reply.lower():
        reply = CONFESSION_LINE
    elif forced == "hung_up":
        reply = reply or HANGUP_LINE
        if "done" not in reply.lower() and "hang" not in reply.lower():
            reply = HANGUP_LINE

    if not reply or reply == "...":
        reply = fallback_line(session)

    _append_text(session, "model", reply)
    _append_transcript(session, "suspect", reply)
    events.append({"type": "transcript", "speaker": "suspect", "text": reply})
    events.append(_state_event(session))

    if session.status != "active":
        events.append(
            {
                "type": "call_ended",
                "outcome": session.status,
                "summary": session.outcome_summary or "",
            }
        )
    return reply, events


async def present_evidence(
    session: InterrogationSession,
    clue_id: str,
    generation_id: int,
    emit: EventEmitter | None = None,
) -> tuple[str, list[dict[str, Any]]]:
    clue = clue_by_id(clue_id)
    if clue is None:
        return "", [{"type": "error", "message": "Unknown clue"}]
    if session.status != "active":
        return "", []

    early_events: list[dict[str, Any]] = []
    if not session.call_started:
        _, start_events = start_call(session)
        early_events.extend(start_events)

    if clue_id not in session.presented_clues:
        session.presented_clues.append(clue_id)

    newly_caught = apply_caught_clue(
        session,
        clue_id,
        suspect_lie="Alibi conflict",
        evidence_matched=str(clue.get("detail") or clue_id),
        events=early_events,
    )
    if not newly_caught:
        early_events.append(_state_event(session))

    if emit and early_events:
        await emit(early_events)

    line = f"I'm presenting evidence: {clue['title']}. {clue['detail']}"
    reply, turn_events = await run_turn(session, line, generation_id)
    if emit:
        return reply, turn_events
    return reply, early_events + turn_events


def note_interrupt(session: InterrogationSession, heard_text: str) -> None:
    session.generation_id += 1
    snippet = sanitize_speech(heard_text) or "the last answer"
    note = f"[The detective interrupted. Marcus was only heard saying: {snippet}]"
    _append_text(session, "user", note)
