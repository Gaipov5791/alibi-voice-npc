import { useEffect, useRef } from "react";
import type { TranscriptItem } from "../types";

interface TranscriptFeedProps {
  items: TranscriptItem[];
  showComposer: boolean;
  draft: string;
  disabled: boolean;
  onDraftChange: (value: string) => void;
  onSend: () => void;
}

export default function TranscriptFeed({
  items,
  showComposer,
  draft,
  disabled,
  onDraftChange,
  onSend,
}: TranscriptFeedProps) {
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [items]);

  return (
    <section className="flex min-h-[360px] flex-col bg-ink lg:h-full lg:min-h-0">
      <div className="border-b border-line px-5 py-3">
        <p className="font-mono text-[11px] tracking-[0.28em] text-amber">LIVE TRANSCRIPT</p>
      </div>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
        {items.length === 0 ? (
          <p className="pt-10 text-center text-sm italic text-mute">
            The line is quiet. Call the suspect to open the interrogation.
          </p>
        ) : (
          items.map((item) => (
            <article key={item.id} className="max-w-3xl">
              <p className="font-mono text-[11px] tracking-[0.22em] text-amber">
                {item.speaker === "detective" ? "DETECTIVE" : "MARCUS"}
              </p>
              <p className="mt-1 text-[15px] leading-7 text-paper">{item.text}</p>
              {item.contradictionNote ? (
                <div className="mt-2 border border-blood/60 bg-blood/10 px-3 py-2 font-mono text-[11px] uppercase tracking-[0.16em] text-blood">
                  Contradiction detected — {item.contradictionNote}
                </div>
              ) : null}
            </article>
          ))
        )}
        <div ref={endRef} />
      </div>
      {showComposer ? (
        <form
          className="flex gap-2 border-t border-line p-3"
          onSubmit={(event) => {
            event.preventDefault();
            onSend();
          }}
        >
          <input
            value={draft}
            disabled={disabled}
            onChange={(event) => onDraftChange(event.target.value)}
            placeholder="Type a question if the microphone is unavailable"
            className="flex-1 border border-line bg-panel px-3 py-2 font-mono text-sm text-paper outline-none placeholder:text-mute"
          />
          <button
            type="submit"
            disabled={disabled || !draft.trim()}
            className="border border-amber/50 px-4 py-2 font-mono text-xs uppercase tracking-[0.18em] text-amber disabled:opacity-40"
          >
            Send
          </button>
        </form>
      ) : null}
    </section>
  );
}
