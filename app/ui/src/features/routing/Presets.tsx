import { useCallback, useEffect, useState } from "react";
import type { PresetDiff, PresetInfo } from "../../ipc/api";
import { useSy } from "../../store";
import { Empty, LoadingBlock, Panel } from "../../components/ui";
import { canAdd, countLabel, keptLabel, previewHeadline, resultHeadline, ruleLine } from "./presetsModel";
import { useT } from "../../i18n";

/**
 * Règles préfaites par usage : on voit ce qu'un preset ajoute, puis on confirme.
 * L'ajout ne remplace rien (dossiers et règles déjà là restent) et peut être refait sans doublon.
 */
export function Presets({ dirty, profileRev = 0, onApplied }: { dirty: boolean; profileRev?: number; onApplied: () => void }) {
  const { t } = useT();
  const { b, toast, presets: cachedPresets, setCachedPresets } = useSy();
  const [list, setList] = useState<PresetInfo[] | null>(() => cachedPresets ?? null);
  const [open, setOpen] = useState<{ id: string; diff: PresetDiff } | null>(null);
  const [done, setDone] = useState<Record<string, PresetDiff>>({});
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(
    () =>
      b
        ?.listPresets()
        .then((ps) => {
          setList(ps);
          setCachedPresets?.(ps);
        })
        .catch((er) => toast(String(er), "error")),
    [b, toast, setCachedPresets],
  );
  useEffect(() => {
    setOpen(null);
    void refresh();
  }, [refresh, profileRev]);

  const preview = (id: string) =>
    b!
      .previewPreset(id)
      .then((diff) => setOpen({ id, diff }))
      .catch((er) => toast(String(er), "error"));

  const confirm = async (id: string) => {
    setBusy(true);
    try {
      const diff = await b!.applyPreset(id);
      setDone((d) => ({ ...d, [id]: diff }));
      setOpen(null);
      toast(t("routing.presetAdded", { name: diff.name }), "ok");
      onApplied();
      await refresh();
    } catch (er) {
      toast(String(er), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel title={t("routing.presets")} help="preset" tour="presets" actions={<span className="hint">{dirty ? t("routing.presetsDirty") : t("routing.presetsHint")}</span>}>
      {list === null ? (
        <LoadingBlock label={t("routing.presetsLoading")} rows={2} />
      ) : list.length === 0 ? (
        <Empty kind="presets" />
      ) : (
        <div className="cards stagger">
          {list.map((p) => {
            const isOpen = open?.id === p.id;
            const result = done[p.id];
            return (
              <article key={p.id} className="card preset">
                <header>
                  <b data-i18n-data>{p.name}</b>
                  <span className="spacer" />
                  {p.applied && <span className="tag tag-ok">{t("routing.added")}</span>}
                </header>
                <p data-i18n-data>{p.summary}</p>
                <span className="hint">
                  {t("routing.for")} <span data-i18n-data>{p.audience}</span> · {countLabel(p, t)}
                </span>
                {isOpen && (
                  <div className="preset-preview" role="group" aria-label={t("routing.previewOf", { name: p.name })}>
                    <p className="hint">{previewHeadline(open.diff, t)}</p>
                    {open.diff.added_folders.length > 0 && (
                      <ul>
                        {open.diff.added_folders.map((f) => (
                          <li key={f}>
                            <span className="k">{t("routing.folderK")}</span> {f}
                          </li>
                        ))}
                      </ul>
                    )}
                    {open.diff.added_rules.length > 0 && (
                      <ul>
                        {open.diff.added_rules.map((r) => (
                          <li key={r.pattern}>
                            <span className="k">{t("routing.ruleK")}</span> <code>{ruleLine(r, t)}</code>
                          </li>
                        ))}
                      </ul>
                    )}
                    {keptLabel(open.diff, t) && <p className="hint">{t("routing.keptAsIs", { what: keptLabel(open.diff, t) })}</p>}
                  </div>
                )}
                {!isOpen && result && <p className="hint preset-done">✓ {resultHeadline(result, t)}</p>}
                <footer className="row">
                  {isOpen ? (
                    <>
                      <button className="btn btn-sm btn-primary" onClick={() => confirm(p.id)} disabled={busy || dirty || open.diff.added_folders.length + open.diff.added_rules.length === 0}>
                        {t("routing.confirmAdd")}
                      </button>
                      <button className="btn btn-sm btn-ghost" onClick={() => setOpen(null)} disabled={busy}>
                        {t("common.cancel")}
                      </button>
                    </>
                  ) : (
                    <button className="btn btn-sm" onClick={() => preview(p.id)} disabled={!canAdd(p, dirty)} aria-label={t("routing.addPreset", { name: p.name })} data-i18n-data>
                      {p.applied ? t("routing.alreadyAdded") : t("common.add")}
                    </button>
                  )}
                </footer>
              </article>
            );
          })}
        </div>
      )}
    </Panel>
  );
}
