interface OutcomeModalProps {
  outcome: "confessed" | "hung_up";
  playerEnded: boolean;
  summary: string;
  liesCaught: number;
  durationLabel: string;
  onReplay: () => void;
}

export default function OutcomeModal({
  outcome,
  playerEnded,
  summary,
  liesCaught,
  durationLabel,
  onReplay,
}: OutcomeModalProps) {
  const title =
    outcome === "confessed" ? "CASE SOLVED" : playerEnded ? "CALL ENDED" : "SUSPECT HUNG UP";
  return (
    <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/70 p-6">
      <div className="w-full max-w-lg border border-amber/40 bg-panel p-8 shadow-lamp">
        <p className="font-mono text-sm tracking-[0.22em] text-amber">INTERROGATION CLOSED</p>
        <h2 className="mt-3 text-3xl text-paper">{title}</h2>
        <p className="mt-4 text-[15px] leading-6 text-mute">{summary}</p>
        <div className="mt-6 grid grid-cols-2 gap-3 font-mono text-sm uppercase tracking-[0.12em] text-paper">
          <div className="border border-line p-3">
            Lies caught
            <div className="mt-2 text-2xl text-amber">{liesCaught} / 3</div>
          </div>
          <div className="border border-line p-3">
            Duration
            <div className="mt-2 text-2xl text-amber">{durationLabel}</div>
          </div>
        </div>
        <button
          type="button"
          onClick={onReplay}
          className="mt-6 w-full border border-amber bg-amber/10 py-3 font-mono text-sm uppercase tracking-[0.18em] text-amber"
        >
          New Interrogation
        </button>
      </div>
    </div>
  );
}
