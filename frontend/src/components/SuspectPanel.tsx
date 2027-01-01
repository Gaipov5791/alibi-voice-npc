import type { ReactNode } from "react";
import { Activity, Mic, Shield } from "lucide-react";

export type MicStatus = "Idle" | "Listening" | "Marcus is speaking";

interface SuspectPanelProps {
  name: string;
  role: string;
  initials: string;
  location: string;
  alibi: string;
  stress: number;
  patience: number;
  liesCaught: number;
  speaking: boolean;
  status: string;
  inCall: boolean;
  micStatus: MicStatus;
}

function meterColor(value: number, invert = false): string {
  const score = invert ? 100 - value : value;
  if (score < 40) return "bg-exposed";
  if (score < 75) return "bg-amber";
  return "bg-blood";
}

export default function SuspectPanel({
  name,
  role,
  initials,
  location,
  alibi,
  stress,
  patience,
  liesCaught,
  speaking,
  status,
  inCall,
  micStatus,
}: SuspectPanelProps) {
  const lineStatus = inCall && status !== "active" ? status.replace("_", " ") : null;

  return (
    <aside className="flex flex-col border-b border-line bg-panel/80 p-5 lg:h-full lg:min-h-0 lg:overflow-y-auto lg:border-b-0 lg:border-r lg:p-3">
      <p className="font-mono text-sm tracking-[0.22em] text-amber">SUSPECT FILE</p>
      <div className="mt-5 flex flex-col items-center text-center lg:mt-3">
        <div className="relative flex h-20 w-20 items-center justify-center rounded-full border border-amber/40 bg-ink font-mono text-2xl text-amber shadow-lamp lg:h-14 lg:w-14 lg:text-lg">
          {initials}
          <span
            className={`absolute -right-1 -top-1 h-3 w-3 rounded-full ${
              speaking ? "animate-pulse bg-blood" : "bg-line"
            }`}
          />
        </div>
        <h2 className="mt-4 whitespace-nowrap text-xl text-paper lg:mt-2">{name}</h2>
        <p className="mt-1 font-mono text-sm uppercase tracking-widest text-mute">{role}</p>
        {lineStatus ? (
          <p className="mt-2 font-mono text-sm uppercase tracking-[0.16em] text-amber">{lineStatus}</p>
        ) : null}
      </div>

      <div
        className={`mt-5 flex items-center justify-center gap-2 whitespace-nowrap border px-3 py-2 font-mono text-sm uppercase tracking-[0.08em] lg:mt-3 ${
          micStatus === "Idle"
            ? "border-line text-mute"
            : micStatus === "Marcus is speaking"
              ? "border-blood/50 bg-blood/10 text-blood"
              : "border-amber/50 bg-amber/10 text-amber"
        }`}
      >
        <Mic size={16} className="shrink-0" />
        <span className="whitespace-nowrap">{micStatus}</span>
      </div>

      <div className="mt-6 space-y-5 lg:mt-3 lg:space-y-3">
        <Meter label="Stress" value={stress} icon={<Activity size={16} />} invert={false} />
        <Meter label="Patience" value={patience} icon={<Shield size={16} />} invert />
      </div>

      <div className="mt-6 border border-line bg-ink/60 p-4 lg:mt-3 lg:p-3">
        <p className="font-mono text-sm tracking-[0.16em] text-mute">LOCATION</p>
        <p className="mt-2 text-[15px] leading-6 text-paper lg:mt-1 lg:leading-5">{location}</p>
        <p className="mt-4 font-mono text-sm tracking-[0.16em] text-mute lg:mt-2">OFFICIAL ALIBI</p>
        <p className="mt-2 text-[15px] leading-6 text-paper lg:mt-1 lg:text-sm lg:leading-5">{alibi}</p>
      </div>

      <div className="mt-4 border border-line bg-ink/70 p-4 lg:mt-3 lg:p-3">
        <p className="font-mono text-sm tracking-[0.18em] text-mute">LIES CAUGHT</p>
        <p className="mt-2 font-mono text-3xl text-amber lg:mt-1 lg:text-2xl">{liesCaught} / 3</p>
      </div>
    </aside>
  );
}

function Meter({
  label,
  value,
  icon,
  invert,
}: {
  label: string;
  value: number;
  icon: ReactNode;
  invert: boolean;
}) {
  return (
    <div>
      <div className="mb-2 flex items-center justify-between font-mono text-sm uppercase tracking-[0.14em] text-mute lg:mb-1">
        <span className="flex items-center gap-2 text-paper">
          {icon}
          {label}
        </span>
        <span>{value}%</span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-ink">
        <div
          className={`h-full transition-all duration-500 ${meterColor(value, invert)}`}
          style={{ width: `${value}%` }}
        />
      </div>
    </div>
  );
}
