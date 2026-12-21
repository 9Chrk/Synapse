import { useMemo, useState } from "react";
import { useT } from "../../i18n";
import { compareLines } from "./diff";

const PAGE_SIZE = 240;

/** Conserve un nombre borné de nœuds tout en laissant parcourir l’intégralité des deux textes. */
export function DiffRows({ before, after }: { before: string; after: string }) {
  const { t } = useT();
  const result = useMemo(() => compareLines(before, after), [before, after]);
  const [offset, setOffset] = useState({ result, index: 0 });
  const { lines, coarse } = result;
  const index = offset.result === result ? offset.index : 0;
  const end = Math.min(index + PAGE_SIZE, lines.length);
  const firstChange = lines.findIndex((line) => line.kind !== "same");
  return <>
    {coarse && <p className="hint" role="status">{t("review.coarse")}</p>}
    {lines.length > PAGE_SIZE && <div className="diff-pages">
      <button className="btn btn-sm" disabled={!index} onClick={() => setOffset({ result, index: index - PAGE_SIZE })}>{t("review.previous")}</button>
      <span aria-live="polite">{index + 1}–{end} / {lines.length}</span>
      <button className="btn btn-sm" disabled={end >= lines.length} onClick={() => setOffset({ result, index: end })}>{t("review.next")}</button>
      {firstChange >= 0 && (firstChange < index || firstChange >= end) && <button className="btn btn-sm btn-ghost"
        onClick={() => setOffset({ result, index: Math.floor(firstChange / PAGE_SIZE) * PAGE_SIZE })}>{t("review.firstChange")}</button>}
    </div>}
    {lines.slice(index, end).map((line, k) => <div key={index + k} className={`dl dl-${line.kind}`}>
      <span className="dl-number" aria-hidden="true">{index + k + 1}</span>
      <span className="dl-sign">{line.kind === "add" ? "+" : line.kind === "del" ? "−" : " "}</span>
      <span className="dl-content">{line.text}</span>
    </div>)}
  </>;
}

/** Donne à chaque comparaison son nom de fichier et une zone défilable au clavier. */
export function ReviewDiffBlock({ path, before, after }: { path: string; before: string; after: string }) {
  const { t } = useT();
  return <div className="diff" role="region" aria-label={t("review.diffFor", { path })} tabIndex={0}>
    <DiffRows before={before} after={after} />
  </div>;
}
