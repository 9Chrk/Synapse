import { useEffect, useState } from "react";
import type { VaultScan } from "../../ipc/api";
import { useSy } from "../../store";
import { showVaultList, verdict } from "./vaultScan";
import { useT } from "../../i18n";

/** Sous le champ « chemin du coffre » : analyse (lecture seule) du dossier + choix d'un coffre si plusieurs. */
export function VaultPicker({ value, onPick, onValid }: {
  value: string; onPick: (path: string) => void; onValid: (path: string | null) => void;
}) {
  const { t } = useT();
  const { b } = useSy();
  const [retry, setRetry] = useState(0);
  const [res, setRes] = useState<{ typed: string; scan: VaultScan } | null>(null);
  const [parent, setParent] = useState<{ typed: string; scan: VaultScan } | null>(null);

  useEffect(() => {
    const typed = value.trim();
    onValid(null);
    if (!typed || !b?.scanVaultPath) {
      setRes(null);
      return;
    }
    let live = true;
    const timer = setTimeout(() => {
      b.scanVaultPath(typed)
        .then((s) => {
          if (!live) return;
          if (s.kind === "parent") setParent({ typed, scan: s });
          setRes({ typed, scan: s });
          if (["vault", "missing", "empty"].includes(s.kind)) onValid(typed);
        })
        .catch(
          () =>
            live &&
            setRes({ typed, scan: { path: typed, kind: "invalid", vaults: [], truncated: false, message: t("onb.scanFailed") } }),
        );
    }, 300);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [b, value, onValid, retry, t]);

  // Tant que la saisie est le dossier parent (ou un de ses coffres), on garde la liste pour pouvoir changer d'avis.
  const list = showVaultList(parent, value) ? parent : null;
  // Pas de verdict périmé : on n'affiche que l'analyse de la saisie actuelle.
  const scan = res && res.typed === value.trim() ? res.scan : null;
  if (!value.trim() || !b?.scanVaultPath) return null;
  if (!scan) return <p className="panel onb-vp hint" role="status">{t("onb.scanning")}</p>;
  const v = verdict(scan, t);

  return (
    <section className={`panel onb-vp ${v.tone}`} aria-live="polite" aria-label={t("onb.scanTitle")}>
      <p className="onb-vp-title">
        <span aria-hidden="true">{v.tone === "ok" ? "✓" : v.tone === "warn" ? "!" : v.tone === "error" ? "✕" : "·"} </span>
        {v.title}
      </p>
      <p className="hint">{v.detail}</p>
      {list && (
        <fieldset className="onb-vp-list">
          <legend className="hint">{t("onb.found")}</legend>
          {list.scan.vaults.map((f) => (
            <label key={f.path} className={`onb-vp-row${value.trim() === f.path ? " on" : ""}`}>
              <input type="radio" name="vault-pick" checked={value.trim() === f.path} onChange={() => onPick(f.path)} />
              <span className="onb-vp-name">{f.name}</span>
              <span className="hint">{f.notes_estimate == null ? "" : `${f.notes_estimate} note${f.notes_estimate > 1 ? "s" : ""}`}</span>
            </label>
          ))}
        </fieldset>
      )}
      {scan.kind === "inside_vault" && scan.vaults[0] && (
        <button type="button" className="btn btn-sm" onClick={() => onPick(scan.vaults[0].path)}>{t("onb.useRoot")}</button>
      )}
      {scan.kind === "invalid" && (
        <button type="button" className="btn btn-sm" onClick={() => { setRes(null); setRetry((n) => n + 1); }}>{t("common.retry")}</button>
      )}
    </section>
  );
}
