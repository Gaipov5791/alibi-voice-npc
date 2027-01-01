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
  const listRef = useRef<HTMLDivElement | null>(null);
  const previousCount = useRef(0);

  useEffect(() => {
    if (items.length > previousCount.current && listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
    previousCount.current = items.length;
  }, [items]);

  return (
    <section className="flex min-h-[360px] flex-col bg-ink lg:h-full lg:min-h-0">
      <div className="border-b border-line px-5 py-3 lg:px-4 lg:py-2">
        <p className="font-mono text-sm tracking-[0.22em] text-amber">LIVE TRANSCRIPT</p>
      </div>
      <div ref={listRef} className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
        {items.length === 0 ? (
          <p className="pt-10 text-center text-[15px] italic text-mute">
            The line is quiet. Call the suspect to open the interrogation.
          </p>
        ) : (
          items.map((item) => {
            const detective = item.speaker === "detective";
            return (
              <article
                key={item.id}
                className={`flex max-w-[92%] flex-col ${detective ? "ml-auto items-end" : "mr-auto items-start"}`}
              >
                <p
                  className={`font-mono text-sm tracking-[0.16em] ${
                    detective ? "text-paper" : "text-amber"
                  }`}
                >
                  {detective ? "DETECTIVE" : "MARCUS"}
                </p>
                <p
                  className={`mt-1 px-3 py-2 text-[15px] leading-7 ${
                    detective
                      ? "border border-line bg-panel text-right text-paper"
                      : "border border-amber/30 bg-amber/10 text-left text-paper"
                  }`}
                >
                  {item.text}
                </p>
                {item.contradictionNote ? (
                  <div className="mt-2 border border-blood/60 bg-blood/10 px-3 py-2 font-mono text-sm uppercase tracking-[0.12em] text-blood">
                    Contradiction detected — {item.contradictionNote}
                  </div>
                ) : null}
              </article>
            );
          })
        )}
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
            className="border border-amber/50 px-4 py-2 font-mono text-sm uppercase tracking-[0.14em] text-amber disabled:opacity-40"
          >
            Send
          </button>
        </form>
      ) : null}
    </section>
  );
}
