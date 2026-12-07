import { useEffect, useRef, useState } from "react";
import type { ScreenProps } from "../../nav";
import { isTauri, type ProfileJson, type WatcherCfg } from "../../ipc/api";
import { useSy } from "../../store";
import { Empty, LoadingBlock, Panel } from "../../components/ui";
import { Help } from "../../components/Help";

type GlobField = "include" | "exclude";
type GlobDrafts = Record<string, Partial<Record<GlobField, string>>>;

const WATCHER_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

/** Convertit un nom de dossier en identifiant de source lisible (ex. « Mes Cours » → « mes-cours »). */
function slugifySourceName(raw: string): string {
  const base = raw
    .trim()
    .replace(/[/\\]+$/, "")
    .split(/[/\\]/)
    .pop() ?? "";
  return base
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function nextWatcherId(watchers: WatcherCfg[], preferred = "source"): string {
  const used = new Set(watchers.map((w) => w.id));
  const base = slugifySourceName(preferred) || "source";
  if (!used.has(base)) return base;
  let n = 2;
  while (used.has(`${base}-${n}`)) n++;
  return `${base}-${n}`;
}

function parseGlobs(raw: string): string[] {
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Dossiers suivis : nom éditable, dossier (avec sélecteur natif), coffre, pipeline, sensibilité, politique, filtres, pause. */
export function Watchers({ go }: ScreenProps) {
  const { b, status, toast, refresh, profile: cachedProfile, setCachedProfile } = useSy();
  const [p, setP] = useState<ProfileJson | null>(() => cachedProfile ?? null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<GlobDrafts>({});
  const rowKeysRef = useRef<string[]>([]);
  const keySeq = useRef(0);
  const tauri = isTauri();

  const syncRowKeys = (count: number) => {
    while (rowKeysRef.current.length < count) {
      rowKeysRef.current.push(`row-${++keySeq.current}`);
    }
    if (rowKeysRef.current.length > count) {
      rowKeysRef.current = rowKeysRef.current.slice(0, count);
    }
  };

  useEffect(() => {
    if (!b) return;
    let cancelled = false;
    setLoadError(null);
    b.profileJson()
      .then((prof) => {
        if (cancelled) return;
        setCachedProfile?.(prof);
        setP(prof);
      })
      .catch((e) => {
        if (cancelled) return;
        setLoadError(String(e));
        toast(String(e), "error");
      });
    return () => {
      cancelled = true;
    };
  }, [b, toast, setCachedProfile]);

  if (loadError && !p) {
    return (
      <Panel plain title="Surveillés" help="dossier-suivi">
        <div className="callout warn" role="alert">
          Impossible de charger les dossiers suivis : {loadError}
        </div>
      </Panel>
    );
  }
  if (!p) {
    return (
      <Panel plain title="Surveillés" help="dossier-suivi">
        <LoadingBlock label="Chargement des dossiers suivis…" rows={2} />
      </Panel>
    );
  }

  syncRowKeys(p.watchers.length);
  const rowKeys = rowKeysRef.current;

  const materialize = (prof: ProfileJson): ProfileJson => ({
    ...prof,
    watchers: prof.watchers.map((w, idx) => {
      const rk = rowKeys[idx];
      const d = rk ? drafts[rk] : undefined;
      const trimmedId = w.id.trim();
      return {
        ...w,
        id: trimmedId,
        include: d?.include !== undefined ? parseGlobs(d.include) : w.include,
        exclude: d?.exclude !== undefined ? parseGlobs(d.exclude) : w.exclude,
      };
    }),
  });

  const validateWatchers = (watchers: WatcherCfg[]): string | null => {
    const seen = new Set<string>();
    for (const w of watchers) {
      const id = w.id.trim();
      if (!id) return "Chaque source doit avoir un nom.";
      if (!WATCHER_ID_RE.test(id)) return `Nom de source invalide « ${id} » (lettres, chiffres, « - » et « _ » uniquement).`;
      if (seen.has(id)) return `Deux sources portent le même nom « ${id} ».`;
      seen.add(id);
    }
    return null;
  };

  const save = async (next: ProfileJson, msg: string) => {
    const resolved = materialize(next);
    const err = validateWatchers(resolved.watchers);
    if (err) {
      toast(err, "error");
      return;
    }
    try {
      await b!.saveProfileJson(resolved);
      setCachedProfile?.(resolved);
      setP(resolved);
      setDrafts({});
      toast(msg, "ok");
      refresh();
    } catch (e) {
      toast(String(e), "error");
    }
  };
  const update = (i: number, w: Partial<WatcherCfg>) => setP({ ...p, watchers: p.watchers.map((x, k) => (k === i ? { ...x, ...w } : x)) });
  const setGlobDraft = (i: number, rk: string, field: GlobField, raw: string) => {
    setDrafts((cur) => ({ ...cur, [rk]: { ...cur[rk], [field]: raw } }));
    update(i, { [field]: parseGlobs(raw) });
  };
  const flushGlobDraft = (i: number, rk: string, field: GlobField, raw: string) => {
    update(i, { [field]: parseGlobs(raw) });
    setDrafts((cur) => {
      const entry = cur[rk];
      if (!entry || entry[field] === undefined) return cur;
      const nextEntry = { ...entry };
      delete nextEntry[field];
      const next = { ...cur };
      if (nextEntry.include === undefined && nextEntry.exclude === undefined) {
        delete next[rk];
      } else {
        next[rk] = nextEntry;
      }
      return next;
    });
  };
  const removeWatcher = (i: number, rk: string) => {
    rowKeysRef.current = rowKeysRef.current.filter((_, k) => k !== i);
    setP({ ...p, watchers: p.watchers.filter((_, k) => k !== i) });
    setDrafts((cur) => {
      if (!(rk in cur)) return cur;
      const next = { ...cur };
      delete next[rk];
      return next;
    });
  };
  const pickFolderFor = async (i: number, current: WatcherCfg) => {
    if (!b?.pickFolder) return;
    try {
      const folder = await b.pickFolder();
      if (!folder) return;
      const patch: Partial<WatcherCfg> = { path: folder };
      // Si le nom est encore générique (« source », « source-2 »…), on propose le nom du dossier choisi.
      if (/^(source|w\d+)(-\d+)?$/.test(current.id)) {
        const others = p.watchers.filter((_, idx) => idx !== i);
        patch.id = nextWatcherId(others, folder);
      }
      update(i, patch);
    } catch (e) {
      toast(String(e), "error");
    }
  };
  const sourcePaused = (id: string) => status?.paused.some((s) => s.scope === "source" && s.id === id);

  return (
    <Panel
      plain
      title="Surveillés"
      help="dossier-suivi"
      actions={
        <div className="toolbar-right">
          <button
            className="btn btn-sm"
            onClick={() => {
              rowKeysRef.current.push(`row-${++keySeq.current}`);
              setP({
                ...p,
                watchers: [
                  ...p.watchers,
                  {
                    id: nextWatcherId(p.watchers),
                    path: "",
                    vault: p.vaults[0]?.id ?? "",
                    pipeline: "ingest-default",
                    include: ["*"],
                    exclude: [".*", "*.tmp"],
                    paused: false,
                  },
                ],
              });
            }}
          >
            + Ajouter
          </button>
          <button className="btn btn-sm btn-primary" onClick={() => save(p, "Sources enregistrées (redémarrage des watchers)")}>
            Enregistrer
          </button>
        </div>
      }
    >
      {p.watchers.length === 0 && <Empty kind="watch" go={go} />}
      {p.watchers.map((w, i) => {
        const rk = rowKeys[i];
        const trimmed = w.id.trim();
        const duplicate = trimmed.length > 0 && p.watchers.some((other, k) => k !== i && other.id.trim() === trimmed);
        const badName = trimmed.length === 0 || !WATCHER_ID_RE.test(trimmed);
        return (
          <fieldset key={rk} className="form watcher">
            <legend>
              {trimmed || "Nouvelle source"} {sourcePaused(w.id) && <span className="tag tag-paused">en pause</span>}
            </legend>
            <label>
              <span>Nom</span>
              <input
                value={w.id}
                onChange={(e) => update(i, { id: e.target.value })}
                placeholder="ex. cours-ba2, telechargements…"
                aria-label="Nom de la source"
                aria-invalid={badName || duplicate}
                spellCheck={false}
              />
              {(badName || duplicate) && (
                <span className="job-err" role="alert">
                  {duplicate ? "Ce nom est déjà utilisé par une autre source." : "Lettres, chiffres, « - » et « _ » uniquement."}
                </span>
              )}
            </label>
            <label>
              <span>Dossier</span>
              <span className="row" style={{ gap: 6, flexWrap: "nowrap" }}>
                <input
                  value={w.path}
                  onChange={(e) => update(i, { path: e.target.value })}
                  placeholder="~/Documents/Cours"
                  style={{ flex: 1 }}
                />
                {tauri && b?.pickFolder && (
                  <button type="button" className="btn" onClick={() => void pickFolderFor(i, w)}>
                    Parcourir…
                  </button>
                )}
              </span>
            </label>
            <label>
              <span>Coffre</span>
              <select value={w.vault} onChange={(e) => update(i, { vault: e.target.value })}>
                {p.vaults.map((v) => (
                  <option key={v.id}>{v.id}</option>
                ))}
              </select>
            </label>
            <label>
              <span>Pipeline</span>
              <input value={w.pipeline} onChange={(e) => update(i, { pipeline: e.target.value })} />
            </label>
            <label>
              <span>
                Sensibilité <Help term="sensibilite" />
              </span>
              <select value={w.sensitivity ?? ""} onChange={(e) => update(i, { sensitivity: (e.target.value || undefined) as WatcherCfg["sensitivity"] })}>
                <option value="">(celle du coffre)</option>
                <option value="public">publique</option>
                <option value="private">privée</option>
                <option value="secret">secrète (local uniquement)</option>
              </select>
            </label>
            <label>
              <span>Politique</span>
              <select value={w.policy ?? ""} onChange={(e) => update(i, { policy: (e.target.value || undefined) as WatcherCfg["policy"] })}>
                <option value="">(celle du coffre)</option>
                <option value="review">tout valider</option>
                <option value="auto">auto si confiance haute</option>
                <option value="never_llm">règles seulement</option>
              </select>
            </label>
            <label>
              <span>Inclure</span>
              <input
                value={drafts[rk]?.include ?? w.include.join(", ")}
                onChange={(e) => setGlobDraft(i, rk, "include", e.target.value)}
                onBlur={(e) => flushGlobDraft(i, rk, "include", e.target.value)}
              />
            </label>
            <label>
              <span>Exclure</span>
              <input
                value={drafts[rk]?.exclude ?? w.exclude.join(", ")}
                onChange={(e) => setGlobDraft(i, rk, "exclude", e.target.value)}
                onBlur={(e) => flushGlobDraft(i, rk, "exclude", e.target.value)}
              />
            </label>
            <div className="form-foot">
              <button
                type="button"
                className="btn btn-sm"
                onClick={() =>
                  b!
                    .setPause({ scope: "source", id: w.id }, !sourcePaused(w.id))
                    .then(refresh)
                    .catch((e) => toast(String(e), "error"))
                }
              >
                {sourcePaused(w.id) ? "▶ Reprendre" : "⏸ Pause"}
              </button>
              <span className="spacer" />
              <button type="button" className="btn btn-sm btn-ghost btn-danger" onClick={() => removeWatcher(i, rk)}>
                Retirer
              </button>
            </div>
          </fieldset>
        );
      })}
    </Panel>
  );
}
