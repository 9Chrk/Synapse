import { Icon } from "../../../components/Icon";
import { useT } from "../../../i18n";
import type { CortexNode } from "./graph";
import "./map.css";

type Props = {
  node: CortexNode;
  count: number;
  links: CortexNode[];
  onSelect: (index: number) => void;
  onInspect: () => void;
  onRetry: () => void;
};

/** Répartit au plus six liens en deux colonnes autour de la note active. */
function positions(links: CortexNode[]) {
  const visible = links.slice(0, 6);
  return visible.map((note, i) => {
    const column = i % 2;
    const rows = Math.ceil((visible.length - column) / 2);
    return { note, x: column ? "84%" : "16%", y: ((Math.floor(i / 2) + 1) * 100 / (rows + 1)) + "%" };
  });
}

/** Carte navigable même sans accélération graphique. Les segments représentent des liens du coffre. */
export function CortexMap({ node, count, links, onSelect, onInspect, onRetry }: Props) {
  const { t } = useT();
  const points = positions(links);
  return (
    <div className="cx-map">
      <div className="cx-map-head">
        <span role="status">{t("home.cortexNoWebgl")}</span>
        <button type="button" className="btn btn-sm" onClick={onRetry}>{t("cortex.retry3d")}</button>
      </div>
      <div className="cx-map-field">
        <svg aria-hidden="true" width="100%" height="100%">
          {points.map(({ note, x, y }) => <line key={note.id} x1="50%" y1="50%" x2={x} y2={y} />)}
        </svg>
        <button type="button" className="cx-map-focus" title={node.label} onClick={onInspect}>
          <strong>{node.label}</strong>
          <span>{t("cortex.detail")}</span>
        </button>
        {points.map(({ note, x, y }) => (
          <button type="button" className="cx-map-link" key={note.id} title={note.label}
            style={{ left: x, top: y }} onClick={() => onSelect(note.index)}>{note.label}</button>
        ))}
        {!points.length && <p>{t("cortex.noLinks")}</p>}
      </div>
      {count > 1 && (
        <div className="cx-map-nav cx-panel">
          <button type="button" className="cx-btn icon" aria-label={t("cortex.previous")} onClick={() => onSelect((node.index + count - 1) % count)}><Icon name="chevron" /></button>
          <span>{node.index + 1} / {count}</span>
          <button type="button" className="cx-btn icon" aria-label={t("cortex.next")} onClick={() => onSelect((node.index + 1) % count)}><Icon name="chevron" /></button>
        </div>
      )}
    </div>
  );
}
