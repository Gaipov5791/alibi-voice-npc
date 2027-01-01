import type { Clue } from "../types";

interface EvidenceDossierProps {
  clues: Clue[];
  caught: string[];
  presented: string[];
  canPresent: boolean;
  onPresent: (clueId: string) => void;
}

export default function EvidenceDossier({
  clues,
  caught,
  presented,
  canPresent,
  onPresent,
}: EvidenceDossierProps) {
  return (
    <aside className="flex min-h-[280px] flex-col border-t border-line bg-panel/80 p-5 lg:h-full lg:border-l lg:border-t-0">
      <p className="font-mono text-[11px] tracking-[0.28em] text-amber">EVIDENCE DOSSIER</p>
      <div className="mt-4 space-y-3 overflow-y-auto">
        {clues.map((clue) => {
          const exposed = caught.includes(clue.id);
          return (
            <article
              key={clue.id}
              className={`border p-3 ${
                exposed ? "border-exposed bg-exposed/10" : "border-line bg-ink/60"
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="font-mono text-[11px] tracking-[0.18em] text-mute">{clue.time}</p>
                  <h3 className="mt-1 text-sm text-paper">{clue.title}</h3>
                </div>
                {exposed ? (
                  <span className="font-mono text-[10px] tracking-[0.18em] text-exposed">EXPOSED</span>
                ) : null}
              </div>
              <p className="mt-2 text-xs leading-5 text-mute">{clue.detail}</p>
              <button
                type="button"
                disabled={!canPresent || exposed}
                onClick={() => onPresent(clue.id)}
                className="mt-3 w-full border border-amber/40 py-1.5 font-mono text-[11px] uppercase tracking-[0.18em] text-amber disabled:opacity-35"
              >
                {presented.includes(clue.id) && !exposed ? "Presented" : "Present"}
              </button>
            </article>
          );
        })}
      </div>
    </aside>
  );
}
