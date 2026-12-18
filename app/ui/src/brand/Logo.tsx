/** Double losange de la maquette. La couleur suit celle du contexte de lecture. */
export function Logo({ size = 24, mono = false, title = "Synapse" }: { size?: number; mono?: boolean; title?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor"
      strokeWidth="1.5" strokeLinejoin="round" role="img" aria-label={title}
      className={mono ? "logo-synapse logo-mono" : "logo-synapse"}>
      <path d="M10 2 18 10 10 18 2 10Z M10 7 13 10 10 13 7 10Z" />
    </svg>
  );
}
