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
    <aside className="flex flex-col border-t border-line bg-panel/80 p-5 lg:h-full lg:min-h-0 lg:border-l lg:border-t-0 lg:p-3">
      <p className="font-mono text-sm tracking-[0.22em] text-amber">EVIDENCE DOSSIER</p>
      <div className="mt-4 space-y-3 lg:mt-3 lg:min-h-0 lg:space-y-2 lg:overflow-y-auto">
        {clues.map((clue) => {
          const exposed = caught.includes(clue.id);
          return (
            <article
              key={clue.id}
              className={`border p-3 lg:p-2 ${
                exposed ? "border-exposed bg-exposed/10" : "border-line bg-ink/60"
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="font-mono text-sm tracking-[0.14em] text-mute">{clue.time}</p>
                  <h3 className="mt-1 text-base text-paper">{clue.title}</h3>
                </div>
                {exposed ? (
                  <span className="font-mono text-sm tracking-[0.14em] text-exposed">EXPOSED</span>
                ) : null}
              </div>
              <p className="mt-2 text-sm leading-6 text-mute lg:mt-1 lg:leading-5">{clue.detail}</p>
              <button
                type="button"
                disabled={!canPresent || exposed}
                onClick={() => onPresent(clue.id)}
                className="mt-3 w-full border border-amber/40 py-2 font-mono text-sm uppercase tracking-[0.14em] text-amber disabled:opacity-35 lg:mt-2 lg:py-1.5"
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
