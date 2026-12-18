import { useT } from "../i18n";
/** Barre de pagination légère permettant de garder < 100 nœuds DOM rendus simultanément. */
export function Pager({
  page,
  pageSize,
  count,
  total,
  hasNext,
  onPage,
  label = "Pagination",
}: {
  page: number;
  pageSize: number;
  count: number;
  total?: number;
  hasNext?: boolean;
  onPage: (next: number) => void;
  label?: string;
}) {
  const { t } = useT();
  const start = page * pageSize + 1;
  const end = page * pageSize + count;
  const nextAvailable = hasNext ?? (total !== undefined ? end < total : count >= pageSize);
  if (page === 0 && !nextAvailable) return null;

  return (
    <nav className="row" aria-label={label} style={{ marginTop: "var(--space-3)", justifyContent: "space-between" }}>
      <span className="muted">
        {count > 0 ? `${start}–${end}` : "0"}
        {total !== undefined && total > 0 ? t("common.ofTotal", { total }) : ""} · {t("common.page", { n: page + 1 })}
      </span>
      <div className="row" style={{ gap: "var(--space-2)" }}>
        <button type="button" className="btn btn-sm" disabled={page === 0} onClick={() => onPage(Math.max(0, page - 1))}>
          {t("common.previous")}
        </button>
        <button type="button" className="btn btn-sm" disabled={!nextAvailable} onClick={() => onPage(page + 1)}>
          {t("common.next")}
        </button>
      </div>
    </nav>
  );
}
