import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Phone, PhoneOff } from "lucide-react";
import CaseBriefing from "./components/CaseBriefing";
import EvidenceDossier from "./components/EvidenceDossier";
import OutcomeModal from "./components/OutcomeModal";
import SuspectPanel, { type MicStatus } from "./components/SuspectPanel";
import TranscriptFeed from "./components/TranscriptFeed";
import { useDashboardSocket } from "./hooks/useDashboardSocket";
import { useLocalVoice } from "./hooks/useLocalVoice";
import { useTwilioCall } from "./hooks/useTwilioCall";
import type {
  CaseFile,
  DashboardEvent,
  HealthInfo,
  SessionState,
  TranscriptItem,
  VoiceMode,
} from "./types";

function formatDuration(startedAt: number | null, endedAt: number | null, now: number): string {
  if (!startedAt) return "00:00";
  const end = endedAt ? endedAt * 1000 : now;
  const total = Math.max(0, Math.floor((end - startedAt * 1000) / 1000));
  const minutes = String(Math.floor(total / 60)).padStart(2, "0");
  const seconds = String(total % 60).padStart(2, "0");
  return `${minutes}:${seconds}`;
}

function playRing() {
  const context = new AudioContext();
  const oscillator = context.createOscillator();
  const gain = context.createGain();
  oscillator.type = "sine";
  oscillator.frequency.value = 440;
  gain.gain.value = 0.04;
  oscillator.connect(gain);
  gain.connect(context.destination);
  oscillator.start();
  window.setTimeout(() => {
    oscillator.stop();
    void context.close();
  }, 700);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

function playDisconnectSound(): Promise<void> {
  return new Promise((resolve) => {
    const context = new AudioContext();
    const startedAt = context.currentTime;

    const click = context.createOscillator();
    const clickGain = context.createGain();
    click.type = "square";
    click.frequency.value = 190;
    clickGain.gain.setValueAtTime(0.07, startedAt);
    clickGain.gain.exponentialRampToValueAtTime(0.001, startedAt + 0.045);
    click.connect(clickGain);
    clickGain.connect(context.destination);
    click.start(startedAt);
    click.stop(startedAt + 0.05);

    const beepDuration = 0.16;
    const beepGap = 0.11;
    let beepAt = startedAt + 0.09;
    for (let index = 0; index < 3; index += 1) {
      for (const frequency of [480, 620]) {
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        oscillator.type = "sine";
        oscillator.frequency.value = frequency;
        gain.gain.setValueAtTime(0.045, beepAt);
        gain.gain.setValueAtTime(0.045, beepAt + beepDuration - 0.02);
        gain.gain.linearRampToValueAtTime(0.0001, beepAt + beepDuration);
        oscillator.connect(gain);
        gain.connect(context.destination);
        oscillator.start(beepAt);
        oscillator.stop(beepAt + beepDuration);
      }
      beepAt += beepDuration + beepGap;
    }

    window.setTimeout(() => {
      void context.close();
      resolve();
    }, Math.ceil((beepAt - startedAt) * 1000) + 40);
  });
}

export default function App() {
  const [health, setHealth] = useState<HealthInfo | null>(null);
  const [caseFile, setCaseFile] = useState<CaseFile | null>(null);
  const [mode, setMode] = useState<VoiceMode>("local");
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [state, setState] = useState<SessionState | null>(null);
  const [transcript, setTranscript] = useState<TranscriptItem[]>([]);
  const [draft, setDraft] = useState("");
  const [inCall, setInCall] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  const [outcome, setOutcome] = useState<"confessed" | "hung_up" | null>(null);
  const [playerEndedCall, setPlayerEndedCall] = useState(false);
  const [callStartedAt, setCallStartedAt] = useState<number | null>(null);
  const [dashboardSecret, setDashboardSecret] = useState("");
  const [attachedInbound, setAttachedInbound] = useState(false);
  const playerHangup = useRef(false);
  const holdingOutcome = useRef(false);
  const finishGeneration = useRef(0);

  const localVoice = useLocalVoice();
  const twilioCall = useTwilioCall();
  const localVoiceRef = useRef(localVoice);
  const twilioCallRef = useRef(twilioCall);
  const modeRef = useRef(mode);
  localVoiceRef.current = localVoice;
  twilioCallRef.current = twilioCall;
  modeRef.current = mode;

  useEffect(() => {
    localVoice.setStress(state?.stress ?? 15);
  }, [localVoice, state?.stress]);

  useEffect(() => {
    void fetch("/api/health")
      .then((response) => response.json())
      .then((payload: HealthInfo) => setHealth(payload))
      .catch(() => setError("Backend is offline. Start FastAPI on port 8000."));
    void fetch("/api/case")
      .then((response) => response.json())
      .then((payload: CaseFile) => setCaseFile(payload))
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    window.scrollTo(0, 0);
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const applyState = useCallback((next: SessionState) => {
    setState(next);
    setTranscript(
      (next.transcript ?? []).map((entry, index) => ({
        id: `${entry.speaker}-${index}-${entry.text.slice(0, 12)}`,
        speaker: entry.speaker,
        text: entry.text,
        contradictionClueId: entry.contradiction_clue_id || undefined,
        contradictionNote: entry.contradiction_note || undefined,
      })),
    );
    if (next.status === "confessed" || next.status === "hung_up") {
      if (!playerHangup.current && !holdingOutcome.current) {
        setOutcome(next.status);
      }
      setInCall(false);
    }
  }, []);

  const onDashboardEvent = useCallback(
    (event: DashboardEvent) => {
      if (event.type === "snapshot" && event.state) {
        applyState(event.state);
        return;
      }
      if (event.type === "state_update") {
        setState((current) =>
          current
            ? {
                ...current,
                stress: event.stress ?? current.stress,
                patience: event.patience ?? current.patience,
                caught_clues: event.caught_clues ?? current.caught_clues,
                presented_clues: event.presented_clues ?? current.presented_clues,
                status: event.status ?? current.status,
              }
            : current,
        );
      }
      if (event.type === "transcript" && event.speaker && event.text) {
        setTranscript((current) => [
          ...current,
          {
            id: `${event.speaker}-${current.length}-${event.text}`,
            speaker: event.speaker!,
            text: event.text!,
          },
        ]);
      }
      if (event.type === "contradiction" && event.note) {
        setTranscript((current) => {
          const next = [...current];
          for (let index = next.length - 1; index >= 0; index -= 1) {
            if (next[index].speaker === "suspect") {
              next[index] = {
                ...next[index],
                contradictionClueId: event.clue_id,
                contradictionNote: event.note,
              };
              break;
            }
          }
          return next;
        });
      }
      if (event.type === "call_ended" && event.outcome && !playerHangup.current) {
        if (holdingOutcome.current) {
          return;
        }
        holdingOutcome.current = true;
        const generation = finishGeneration.current;
        const nextOutcome = event.outcome;
        localVoiceRef.current.stopListening();
        localVoiceRef.current.protectFinalReply();
        setInCall(false);
        setState((current) =>
          current
            ? {
                ...current,
                status: nextOutcome,
                outcome_summary: event.summary || current.outcome_summary,
                ended_at: Date.now() / 1000,
              }
            : current,
        );
        void (async () => {
          const fallback = window.setTimeout(() => {
            if (generation === finishGeneration.current) {
              setOutcome(nextOutcome);
            }
          }, 22000);
          try {
            if (modeRef.current === "local") {
              await localVoiceRef.current.waitForFinalReply();
            } else {
              const started = Date.now();
              while (twilioCallRef.current.connected && Date.now() - started < 15000) {
                await sleep(80);
              }
              if (generation !== finishGeneration.current) {
                return;
              }
            }
            if (generation !== finishGeneration.current) {
              return;
            }
            if (nextOutcome === "hung_up") {
              await playDisconnectSound();
              await sleep(500);
            } else {
              await sleep(800);
            }
            if (generation === finishGeneration.current) {
              setOutcome(nextOutcome);
            }
          } catch {
            if (generation === finishGeneration.current) {
              setOutcome(nextOutcome);
            }
          } finally {
            window.clearTimeout(fallback);
          }
        })();
      }
    },
    [applyState],
  );

  useDashboardSocket(sessionId, onDashboardEvent, attachedInbound ? dashboardSecret : null);

  const resetDesk = useCallback(() => {
    playerHangup.current = false;
    holdingOutcome.current = false;
    finishGeneration.current += 1;
    localVoice.disconnect();
    twilioCall.disconnect();
    setSessionId(null);
    setState(null);
    setTranscript([]);
    setDraft("");
    setInCall(false);
    setOutcome(null);
    setPlayerEndedCall(false);
    setAttachedInbound(false);
    setError(null);
    setBusy(false);
    setCallStartedAt(null);
  }, [localVoice, twilioCall]);

  const startCall = useCallback(async () => {
    setBusy(true);
    setError(null);
    playerHangup.current = false;
    holdingOutcome.current = false;
    finishGeneration.current += 1;
    setPlayerEndedCall(false);
    setAttachedInbound(false);
    try {
      await localVoice.unlockAudio();
      playRing();
      const response = await fetch("/api/sessions", { method: "POST" });
      if (!response.ok) {
        throw new Error("Could not open a new interrogation");
      }
      const payload = (await response.json()) as {
        session_id: string;
        case: CaseFile;
        state: SessionState;
      };
      setCaseFile(payload.case);
      setSessionId(payload.session_id);
      applyState(payload.state);
      setInCall(true);
      setCallStartedAt(Date.now() / 1000);
      await new Promise((resolve) => window.setTimeout(resolve, 250));
      if (mode === "local") {
        await localVoice.connect(payload.session_id);
        localVoice.startListening();
      } else {
        await twilioCall.connect(payload.session_id);
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Call failed");
      setInCall(false);
    } finally {
      setBusy(false);
    }
  }, [applyState, localVoice, mode, twilioCall]);

  const hangUp = useCallback(() => {
    playerHangup.current = true;
    holdingOutcome.current = false;
    finishGeneration.current += 1;
    if (mode === "local") {
      localVoice.send({ type: "hang_up" });
      localVoice.disconnect();
    } else {
      twilioCall.disconnect();
    }
    setInCall(false);
    setPlayerEndedCall(true);
    setOutcome("hung_up");
    setState((current) =>
      current
        ? {
            ...current,
            status: "hung_up",
            ended_at: current.ended_at ?? Date.now() / 1000,
            outcome_summary: current.outcome_summary || "The detective ended the call.",
          }
        : current,
    );
  }, [localVoice, mode, twilioCall]);

  const attachLatest = useCallback(async () => {
    setError(null);
    const secret = dashboardSecret.trim();
    if (!secret) {
      setError("Enter the dashboard secret to attach a live call");
      return;
    }
    try {
      const response = await fetch("/api/sessions/latest", {
        headers: { "X-Dashboard-Secret": secret },
      });
      if (response.status === 401 || response.status === 503) {
        throw new Error("Dashboard secret was rejected");
      }
      if (!response.ok) {
        throw new Error("No live inbound call yet");
      }
      const payload = (await response.json()) as {
        session_id: string;
        case: CaseFile;
        state: SessionState;
      };
      setCaseFile(payload.case);
      setSessionId(payload.session_id);
      setAttachedInbound(true);
      applyState(payload.state);
      setInCall(payload.state.status === "active");
      setCallStartedAt(payload.state.started_at);
      setMode("twilio");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not attach the live call");
    }
  }, [applyState, dashboardSecret]);

  const sendDraft = useCallback(() => {
    const text = draft.trim();
    if (!text || !inCall || mode !== "local") return;
    localVoice.stopSpeaking();
    localVoice.send({ type: "user_utterance", text });
    setDraft("");
  }, [draft, inCall, localVoice, mode]);

  const presentClue = useCallback(
    (clueId: string) => {
      if (!inCall || !sessionId) return;
      if (mode === "local") {
        localVoice.stopSpeaking();
        localVoice.send({ type: "present_evidence", clue_id: clueId });
        return;
      }
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (attachedInbound && dashboardSecret.trim()) {
        headers["X-Dashboard-Secret"] = dashboardSecret.trim();
      }
      void fetch(`/api/sessions/${sessionId}/present`, {
        method: "POST",
        headers,
        body: JSON.stringify({ clue_id: clueId }),
      }).catch(() => setError("Could not present that clue on the live call."));
    },
    [attachedInbound, dashboardSecret, inCall, localVoice, mode, sessionId],
  );

  const durationLabel = useMemo(
    () => formatDuration(callStartedAt ?? state?.started_at ?? null, state?.ended_at ?? null, now),
    [callStartedAt, now, state],
  );

  const suspect = caseFile?.suspect;
  const marcusSpeaking = mode === "local" ? localVoice.speaking : false;
  const micReady =
    mode === "local" ? localVoice.listening && localVoice.micAvailable : twilioCall.connected;
  const micStatus: MicStatus = !inCall
    ? "Idle"
    : marcusSpeaking
      ? "Marcus is speaking"
      : micReady
        ? "Listening"
        : "Idle";
  const showBriefing = !inCall && transcript.length === 0 && !outcome;

  return (
    <div className="relative flex h-screen flex-col overflow-hidden text-paper">
      <header className="flex flex-col gap-3 border-b border-line bg-panel px-4 py-3 lg:flex-row lg:items-center lg:justify-between lg:gap-2 lg:py-2">
        <div>
          <p className="font-mono text-sm tracking-[0.22em] text-amber">ALIBI DESK</p>
          <h1 className="text-lg">{caseFile?.title ?? "Case #01: The Midnight Gallery Theft"}</h1>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex border border-line font-mono text-sm uppercase tracking-[0.12em]">
            <button
              type="button"
              className={`px-3 py-2 ${mode === "local" ? "bg-amber/15 text-amber" : "text-mute"}`}
              onClick={() => !inCall && setMode("local")}
            >
              Local Mic
            </button>
            <button
              type="button"
              disabled={!health?.twilio}
              className={`px-3 py-2 ${mode === "twilio" ? "bg-amber/15 text-amber" : "text-mute"} disabled:opacity-35`}
              onClick={() => !inCall && health?.twilio && setMode("twilio")}
              title={health?.twilio ? "Browser call via Twilio" : "Twilio is not configured yet"}
            >
              Twilio Call
            </button>
          </div>
          <div className="font-mono text-sm text-amber">{durationLabel}</div>
          {health?.phone_number ? (
            <div className="font-mono text-sm text-mute">{health.phone_number}</div>
          ) : null}
          {mode === "twilio" ? (
            <>
              <input
                type="password"
                value={dashboardSecret}
                onChange={(event) => setDashboardSecret(event.target.value)}
                placeholder="Dashboard secret"
                className="border border-line bg-ink px-3 py-2 font-mono text-sm text-paper outline-none placeholder:text-mute"
              />
              <button
                type="button"
                onClick={() => void attachLatest()}
                className="border border-line px-3 py-2 font-mono text-sm uppercase tracking-[0.12em] text-mute"
              >
                Attach Live Call
              </button>
            </>
          ) : null}
          {inCall ? (
            <button
              type="button"
              onClick={hangUp}
              className="flex items-center gap-2 border border-blood px-4 py-2 font-mono text-sm uppercase tracking-[0.12em] text-blood"
            >
              <PhoneOff size={16} />
              Hang Up
            </button>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={() => void startCall()}
              className="flex items-center gap-2 bg-amber px-5 py-3 font-mono text-base font-semibold uppercase tracking-[0.14em] text-ink shadow-lamp disabled:opacity-40"
            >
              <Phone size={18} />
              Call Suspect
            </button>
          )}
        </div>
      </header>

      {error ? (
        <div className="border-b border-blood/40 bg-blood/10 px-5 py-2 font-mono text-sm text-blood">
          {error}
        </div>
      ) : null}
      {!health?.gemini ? (
        <div className="border-b border-amber/30 bg-amber/10 px-5 py-2 font-mono text-sm text-amber">
          GEMINI_API_KEY is missing. The desk can open, but Marcus cannot answer yet.
        </div>
      ) : null}

      {showBriefing ? (
        <CaseBriefing
          location={caseFile?.location ?? "Harbor & Vale Gallery"}
          summary={
            caseFile?.summary ??
            "At 23:15 a rare painting, The Blue Harbor, vanished from a locked gallery."
          }
          suspectName={suspect?.name ?? "Marcus Vance"}
          suspectRole={suspect?.role ?? "Night curator"}
        />
      ) : null}

      <main className="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto lg:grid-cols-[260px_minmax(0,1fr)_300px] lg:overflow-hidden">
        <SuspectPanel
          name={suspect?.name ?? "Marcus Vance"}
          role={suspect?.role ?? "Night curator"}
          initials={suspect?.initials ?? "MV"}
          location={caseFile?.location ?? "Harbor & Vale Gallery"}
          alibi={
            caseFile?.alibi ??
            "From 23:00 to 23:30 he stayed at the reception desk by the main entrance, drank coffee, and never left. He went home at exactly 00:00."
          }
          stress={state?.stress ?? 15}
          patience={state?.patience ?? 100}
          liesCaught={state?.caught_clues.length ?? 0}
          speaking={marcusSpeaking}
          status={state?.status ?? "idle"}
          inCall={inCall}
          micStatus={micStatus}
        />
        <TranscriptFeed
          items={transcript}
          showComposer={mode === "local"}
          draft={draft}
          disabled={!inCall}
          onDraftChange={setDraft}
          onSend={sendDraft}
        />
        <EvidenceDossier
          clues={caseFile?.clues ?? []}
          caught={state?.caught_clues ?? []}
          presented={state?.presented_clues ?? []}
          canPresent={inCall}
          onPresent={presentClue}
        />
      </main>

      {outcome ? (
        <OutcomeModal
          outcome={outcome}
          playerEnded={playerEndedCall}
          summary={state?.outcome_summary || "The interrogation has ended."}
          liesCaught={state?.caught_clues.length ?? 0}
          durationLabel={durationLabel}
          onReplay={resetDesk}
        />
      ) : null}
    </div>
  );
}
