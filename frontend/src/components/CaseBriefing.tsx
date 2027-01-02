interface CaseBriefingProps {
  location: string;
  summary: string;
  suspectName: string;
  suspectRole: string;
}

export default function CaseBriefing({
  location,
  summary,
  suspectName,
  suspectRole,
}: CaseBriefingProps) {
  return (
    <section className="border-b border-line bg-panel/90 px-4 py-4 lg:px-5 lg:py-2">
      <p className="font-mono text-sm tracking-[0.22em] text-amber">CASE BRIEFING</p>
      <div className="mt-3 grid gap-3 text-[15px] leading-6 text-paper lg:mt-2 lg:grid-cols-3 lg:gap-4 lg:text-sm lg:leading-5">
        <p>
          <span className="font-mono text-sm uppercase tracking-[0.14em] text-mute">What happened. </span>
          {summary} Location: {location}.
        </p>
        <p>
          <span className="font-mono text-sm uppercase tracking-[0.14em] text-mute">Suspect. </span>
          {suspectName}, {suspectRole.toLowerCase()}.
        </p>
        <p>
          <span className="font-mono text-sm uppercase tracking-[0.14em] text-mute">Goal. </span>
          Catch all 3 contradictions with the evidence. Marcus confesses only after those three are caught. Stress changes how he behaves. If patience reaches 0, he hangs up.
        </p>
      </div>
    </section>
  );
}
