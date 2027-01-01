from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field

SessionStatus = Literal["active", "confessed", "hung_up"]
Speaker = Literal["detective", "suspect"]
CallOutcome = Literal["confessed", "hung_up"]


class Clue(BaseModel):
    id: str
    title: str
    time: str
    detail: str


class SuspectPublic(BaseModel):
    name: str
    role: str
    initials: str


class CasePublic(BaseModel):
    id: str
    title: str
    summary: str
    location: str
    suspect: SuspectPublic
    alibi: str
    clues: list[Clue]
    welcome_greeting: str


class TranscriptEntry(BaseModel):
    speaker: Speaker
    text: str
    contradiction_clue_id: str | None = None
    contradiction_note: str | None = None


class SessionState(BaseModel):
    session_id: str
    stress: int
    patience: int
    caught_clues: list[str]
    presented_clues: list[str]
    status: SessionStatus
    transcript: list[TranscriptEntry]
    started_at: float | None = None
    ended_at: float | None = None
    outcome_summary: str | None = None
    source: str = "local"


class CreateSessionResponse(BaseModel):
    session_id: str
    case: CasePublic
    state: SessionState


class HealthResponse(BaseModel):
    ok: bool
    gemini: bool
    twilio: bool
    voice_mode: str
    phone_number: str | None = None


class TtsRequest(BaseModel):
    text: str = ""
    stress: int = 15


class InterrogationSession(BaseModel):
    session_id: str
    case_id: str = "case_01"
    stress: int = 15
    patience: int = 100
    caught_clues: list[str] = Field(default_factory=list)
    presented_clues: list[str] = Field(default_factory=list)
    status: SessionStatus = "active"
    transcript: list[TranscriptEntry] = Field(default_factory=list)
    history: list[dict[str, Any]] = Field(default_factory=list)
    started_at: float | None = None
    ended_at: float | None = None
    outcome_summary: str | None = None
    call_started: bool = False
    source: str = "local"
    generation_id: int = 0

    def public_state(self) -> SessionState:
        return SessionState(
            session_id=self.session_id,
            stress=self.stress,
            patience=self.patience,
            caught_clues=list(self.caught_clues),
            presented_clues=list(self.presented_clues),
            status=self.status,
            transcript=list(self.transcript),
            started_at=self.started_at,
            ended_at=self.ended_at,
            outcome_summary=self.outcome_summary,
            source=self.source,
        )
