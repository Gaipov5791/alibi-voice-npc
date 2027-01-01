import type { ReactNode } from "react";
import { Activity, Shield } from "lucide-react";

interface SuspectPanelProps {
  name: string;
  role: string;
  initials: string;
  stress: number;
  patience: number;
  liesCaught: number;
  speaking: boolean;
  status: string;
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
  stress,
  patience,
  liesCaught,
  speaking,
  status,
}: SuspectPanelProps) {
  return (
    <aside className="flex min-h-[280px] flex-col border-b border-line bg-panel/80 p-5 lg:h-full lg:border-b-0 lg:border-r">
      <p className="font-mono text-[11px] tracking-[0.28em] text-amber">SUSPECT FILE</p>
      <div className="mt-5 flex items-center gap-4">
        <div className="relative flex h-20 w-20 items-center justify-center rounded-full border border-amber/40 bg-ink font-mono text-2xl text-amber shadow-lamp">
          {initials}
          <span
            className={`absolute -right-1 -top-1 h-3 w-3 rounded-full ${
              speaking ? "animate-pulse bg-blood" : "bg-line"
            }`}
          />
        </div>
        <div>
          <h2 className="text-xl text-paper">{name}</h2>
          <p className="mt-1 font-mono text-xs uppercase tracking-widest text-mute">{role}</p>
          <p className="mt-2 font-mono text-[11px] uppercase tracking-[0.2em] text-amber">
            {status === "active" ? (speaking ? "ON THE LINE" : "LISTENING") : status.replace("_", " ")}
          </p>
        </div>
      </div>

      <div className="mt-8 space-y-5">
        <Meter label="Stress" value={stress} icon={<Activity size={14} />} invert={false} />
        <Meter label="Patience" value={patience} icon={<Shield size={14} />} invert />
      </div>

      <div className="mt-auto border border-line bg-ink/70 p-4">
        <p className="font-mono text-[11px] tracking-[0.24em] text-mute">LIES CAUGHT</p>
        <p className="mt-2 font-mono text-3xl text-amber">{liesCaught} / 3</p>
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
      <div className="mb-2 flex items-center justify-between font-mono text-[11px] uppercase tracking-[0.2em] text-mute">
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
