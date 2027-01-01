export type SessionStatus = "active" | "confessed" | "hung_up";
export type Speaker = "detective" | "suspect";
export type VoiceMode = "local" | "twilio";

export interface Clue {
  id: string;
  title: string;
  time: string;
  detail: string;
}

export interface CaseFile {
  id: string;
  title: string;
  summary: string;
  location: string;
  suspect: {
    name: string;
    role: string;
    initials: string;
  };
  alibi: string;
  clues: Clue[];
  welcome_greeting: string;
}

export interface TranscriptItem {
  id: string;
  speaker: Speaker;
  text: string;
  contradictionClueId?: string;
  contradictionNote?: string;
}

export interface SessionState {
  session_id: string;
  stress: number;
  patience: number;
  caught_clues: string[];
  presented_clues: string[];
  status: SessionStatus;
  transcript: Array<{
    speaker: Speaker;
    text: string;
    contradiction_clue_id?: string | null;
    contradiction_note?: string | null;
  }>;
  started_at: number | null;
  ended_at: number | null;
  outcome_summary: string | null;
  source?: string;
}

export interface HealthInfo {
  ok: boolean;
  gemini: boolean;
  twilio: boolean;
  voice_mode: string;
  phone_number: string | null;
}

export interface DashboardEvent {
  type: string;
  stress?: number;
  patience?: number;
  caught_clues?: string[];
  presented_clues?: string[];
  status?: SessionStatus;
  speaker?: Speaker;
  text?: string;
  clue_id?: string;
  note?: string;
  outcome?: "confessed" | "hung_up";
  summary?: string;
  state?: SessionState;
  message?: string;
}
