import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import type { LintReport, LlmPolicy, ProfileJson, VaultBackup, VaultCandidate, VaultCfg, VaultDetection, VaultHealth } from "../../ipc/api";
import type { ScreenProps } from "../../nav";
import { useSy } from "../../store";
import { Icon, type IconName } from "../../components/Icon";
import { Help } from "../../components/Help";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { LoadingBlock } from "../../components/ui";
import { readPref, writePref } from "../../components/collapse";
import { Decode } from "../../components/Decode";
import {
  LLM_POLICY_LABEL,
  POLICY_GLYPH,
  POLICY_HELP,
  POLICY_LABEL,
  ROLE_HELP,
  SENS_GLYPH,
  SENS_HELP,
  SENS_LABEL,
  TASKS,
  TASK_LABEL,
  backupFeedback,
  basename,
  candidatesOf,
  defaultVaultId,
  detectionTitle,
  healthOf,
  idError,
  parseFields,
  patchVault,
  pickSelected,
  refsOf,
  rolesOf,
  setRole,
  swatches,
  type Role,
} from "./model";
import "./vaults.css";
import { useT } from "../../i18n";

type Edit = (f: (p: ProfileJson) => ProfileJson) => void;
type SetV = (x: Partial<VaultCfg>) => void;

/** Pseudo-sélection : le volet de droite montre l'ajout d'un coffre. */
const ADD = "+";
const SEL_KEY = "sy.vaults.sel";

/**
 * Coffres : une liste à gauche, le coffre choisi à droite. Le détail se lit de haut en bas
 * dans l'ordre où l'on se pose les questions : ce qui y arrive, ce qui en sort (confidentialité,
 * revue), comment il se range ; le reste est replié dans « Avancé ».
 */
export function Vaults({ go, activeVault, selectVault }: ScreenProps) {
  const { t } = useT();
  const { b, toast, refresh, profile: cachedProfile, setCachedProfile } = useSy();
  const [p, setP] = useState<ProfileJson | null>(() => cachedProfile ?? null);
  const [saved, setSaved] = useState(() => (cachedProfile ? JSON.stringify(cachedProfile) : ""));
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const saveLock = useRef(false);
  const loadVersion = useRef(0);
  const draftRef = useRef(p);
  const savedRef = useRef(saved);
  draftRef.current = p;
  savedRef.current = saved;
  const [health, setHealth] = useState<Record<string, VaultHealth>>({});
  const [localVault, setLocalVault] = useState<string | null>(() => readPref<string | null>(SEL_KEY, null));

  const wanted = selectVault ? activeVault ?? null : localVault;
  const setWanted = (id: string | null) => {
    if (selectVault) selectVault(id ?? "");
    else setLocalVault(id);
  };

  const load = useCallback(async () => {
    if (!b) return;
    const version = ++loadVersion.current;
    const profPromise = b.profileJson().then((prof) => {
      if (version !== loadVersion.current) return;
      setCachedProfile?.(prof);
      // Une relecture tardive ne remplace jamais les modifications locales.
      if (!draftRef.current || JSON.stringify(draftRef.current) === savedRef.current) {
        setP(prof);
        setSaved(JSON.stringify(prof));
      }
      setLoadError(null);
    });
    const healthPromise = b
      .vaultsHealth()
      .then((h) => setHealth(Object.fromEntries(h.map((x) => [x.id, x]))))
      .catch((e) => toast(String(e), "error"));
    await profPromise;
    void healthPromise;
  }, [b, toast, setCachedProfile]);
  useEffect(() => {
    load().catch((e) => { setLoadError(String(e)); toast(String(e), "error"); });
  }, [load, toast]);

  const dirty = useMemo(() => p !== null && JSON.stringify(p) !== saved, [p, saved]);
  const saveRef = useRef<() => void>(() => {});
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (dirty) saveRef.current();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dirty]);
  if (!p || !b) return loadError ? <div className="callout warn" role="alert"><p>{t("vaults.loadFailed")} {loadError}</p><button className="btn" onClick={() => void load().catch((error: unknown) => setLoadError(String(error)))}>{t("common.refresh")}</button></div> : <LoadingBlock label={t("vaults.loading")} rows={3} />;

  const edit: Edit = (f) => setP((cur) => (cur ? f(cur) : cur));
  /** Enregistre un instantané du brouillon sans relecture susceptible de perdre une sélection. */
  const save = async () => {
    if (saveLock.current) return;
    saveLock.current = true;
    loadVersion.current += 1;
    setSaving(true);
    const snapshot = p;
    try {
      await b.saveProfileJson(snapshot, JSON.parse(saved) as ProfileJson);
      setCachedProfile?.(snapshot);
      setSaved(JSON.stringify(snapshot));
      toast(t("common.saved"), "ok");
      refresh();
    } catch (error) {
      toast(String(error), "error");
    } finally {
      saveLock.current = false;
      setSaving(false);
    }
  };
  saveRef.current = save;
  // Ajout / renommage / retrait : opérations côté moteur sur le profil enregistré.
  const structural = (op: Promise<ProfileJson>, ok: string): Promise<boolean> =>
    op
      .then(async () => {
        toast(ok, "ok");
        await load();
        refresh();
        return true;
      })
      .catch((e) => {
        toast(String(e), "error");
        return false;
      });
  const select = (id: string) => {
    setWanted(id);
    if (!selectVault && id !== ADD) writePref(SEL_KEY, id);
  };

  const selId = wanted === ADD || p.vaults.length === 0 ? ADD : pickSelected(p, wanted);
  const v = p.vaults.find((x) => x.id === selId);
  const def = defaultVaultId(p);
  const onListKey = (e: ReactKeyboardEvent<HTMLOListElement>) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const ids = p.vaults.map((x) => x.id);
    const at = Math.max(0, ids.indexOf(selId ?? ""));
    const next = ids[(at + (e.key === "ArrowDown" ? 1 : ids.length - 1)) % ids.length];
    if (!next) return;
    e.preventDefault();
    select(next);
    e.currentTarget.querySelectorAll<HTMLButtonElement>(".vx-item")[ids.indexOf(next)]?.focus();
  };

  return (
    <div className="vx-screen">
      <p className="vx-intro">{t("vaults.intro")}</p>
      {loadError && <p className="callout warn" role="alert">{t("vaults.loadFailed")} {loadError}</p>}
      <fieldset className="vx-editor" disabled={saving}>
      <div className="vx">
        <aside className="vx-list" aria-label={t("vaults.yourVaults")} data-ascii-mask>
          <header className="vx-list-head">
            <span className="vx-kicker">
              {p.vaults.length} {t("vaults.vaultWord")}{p.vaults.length > 1 ? "s" : ""} <Help term="coffre" />
            </span>
            <button className={`vx-add-btn${selId === ADD ? " on" : ""}`} onClick={() => select(ADD)} title={t("vaults.addExistingTitle")}>
              <Icon name="plus" size={14} /> {t("common.add")}
            </button>
          </header>
          <ol className="vx-items" onKeyDown={onListKey} aria-label={t("vaults.listLabel")}>
            {p.vaults.map((x) => {
              const hl = healthOf(health[x.id], t);
              const on = x.id === selId;
              return (
                <li key={x.id}>
                  <button className={`vx-item${on ? " on" : ""}`} aria-current={on ? "true" : undefined} onClick={() => select(x.id)}>
                    <span className="vx-item-top">
                      <b>{x.id}</b>
                      {x.id === def && (
                        <span className="vx-star" title={t("vaults.defaultTip")}>
                          ★
                        </span>
                      )}
                      <i className={`vx-health h-${hl.tone}`} title={hl.label} aria-label={hl.label} />
                    </span>
                    <span className="vx-item-path">{basename(x.path)}</span>
                    <span className="vx-item-foot">
                      <span className="vx-swatches" aria-hidden="true">
                        {swatches(x).map((c, i) => (
                          <i key={i} style={c ? { background: c } : undefined} />
                        ))}
                      </span>
                      <span className="vx-item-meta">
                        <span aria-hidden="true">{SENS_GLYPH[x.sensitivity]}</span> {t(SENS_LABEL[x.sensitivity])}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
          <p className="vx-legend">
            {t("vaults.flowHint")} <b>★</b> {t("vaults.defaultReceives")}
          </p>
        </aside>

        <section className="vx-detail" key={selId ?? "none"} data-ascii-mask>
          {selId === ADD || !v ? (
            <AddExisting
              taken={p.vaults.map((x) => x.id)}
              blocked={dirty}
              onAdd={(list) =>
                structural(b.addVaults(list), t("vaults.added", { v0: list.length })).then((ok) => {
                  if (ok && list[0]) select(list[0].id);
                })
              }
              onCancel={p.vaults.length ? () => select(pickSelected(p, null) ?? p.vaults[0].id) : undefined}
            />
          ) : (
            <VaultDetail
              p={p}
              v={v}
              health={health[v.id]}
              edit={edit}
              blocked={dirty}
              go={go}
              onRename={(next) =>
                structural(b.renameVault(v.id, next), t("vaults.renamed", { next })).then((ok) => {
                  if (ok) select(next);
                })
              }
              onRemove={() => structural(b.removeVault(v.id), t("vaults.removed", { id: v.id }))}
              onLint={() =>
                b.lint(v.id).catch((e) => {
                  toast(String(e), "error");
                  return null;
                })
              }
              onGarden={() =>
                b
                  .garden(v.id)
                  .then((n) => toast(t("vaults.gardened", { n }), "ok"))
                  .catch((e) => toast(String(e), "error"))
              }
              onBackup={(push = false) =>
                (dirty && push && typeof b.saveProfileJson === "function"
                  ? b.saveProfileJson(p, JSON.parse(saved) as ProfileJson).then(() => {
                      setCachedProfile?.(p);
                      setSaved(JSON.stringify(p));
                    })
                  : Promise.resolve()
                )
                  .then(() => b.backupVaults(v.id, push))
                  .then((reports) => {
                    const fb = backupFeedback(reports, t);
                    toast(fb.text, fb.level);
                    return reports[0] ?? null;
                  })
                  .catch((e) => {
                    toast(String(e), "error");
                    return null;
                  })
              }
            />
          )}
        </section>
      </div>

      </fieldset>
      {dirty && (
        <div className="vx-savebar" role="status">
          <span className="vx-savebar-text">
            <i aria-hidden="true" /> {t("vaults.unsaved")}
          </span>
          <button className="btn btn-sm btn-ghost" disabled={saving} onClick={() => setP(JSON.parse(saved))}>
            {t("common.cancel")}
          </button>
          <button className="btn btn-sm btn-primary" disabled={saving} onClick={() => void save()}>
            {t(saving ? "vaults.saving" : "common.save")}
          </button>
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ ajout

function AddExisting({
  taken,
  blocked,
  onAdd,
  onCancel,
}: {
  taken: string[];
  blocked: boolean;
  onAdd: (l: { id: string; path: string; folders: string[] }[]) => void;
  onCancel?: () => void;
}) {
  const { t } = useT();
  const { b, toast } = useSy();
  const [path, setPath] = useState("~/Obsidian");
  const [det, setDet] = useState<VaultDetection | null>(null);
  const [pick, setPick] = useState<Record<string, { on: boolean; id: string }>>({});

  const detect = () =>
    b
      ?.detectVaults(path)
      .then((d) => {
        setDet(d);
        setPick(Object.fromEntries(candidatesOf(d).map((c) => [c.path, { on: !c.already, id: c.suggested_id }])));
      })
      .catch((e) => toast(String(e), "error"));

  const cands = det ? candidatesOf(det) : [];
  const chosen = cands.filter((c) => !c.already && pick[c.path]?.on);
  const ids = chosen.map((c) => pick[c.path].id);
  const errs = Object.fromEntries(chosen.map((c, i) => [c.path, idError(ids[i], [...taken, ...ids.filter((_, j) => j !== i)], t)]));
  const ok = chosen.length > 0 && Object.values(errs).every((e) => !e) && !blocked;

  useEffect(() => {
    if (!onCancel) return;
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCancel();
    };
    window.addEventListener("keydown", onEsc);
    return () => window.removeEventListener("keydown", onEsc);
  }, [onCancel]);

  return (
    <div className="vx-card vx-add" aria-label={t("vaults.addExisting")}>
      <header className="vx-head">
        <div className="vx-head-main">
          <span className="vx-kicker">{t("vaults.new")}</span>
          <h2 className="vx-title">{t("vaults.addExisting")}</h2>
          <p className="vx-lede">
            {t("vaults.addLede1")} <code>.obsidian/</code>{t("vaults.addLede2")}
          </p>
        </div>
        {onCancel && (
          <div className="vx-tools">
            <button className="btn btn-sm btn-ghost" onClick={onCancel}>
              {t("common.close")}
            </button>
          </div>
        )}
      </header>
      <form
        className="vx-add-form"
        onSubmit={(e) => {
          e.preventDefault();
          detect();
        }}
      >
        <input value={path} onChange={(e) => setPath(e.target.value)} placeholder="~/Obsidian" spellCheck={false} aria-label={t("vaults.scanFolder")} autoFocus />
        <button className="btn btn-primary">{t("vaults.detect")}</button>
      </form>
      {det && (
        <div className="sy-detect">
          <p className={det.kind === "none" ? "sy-warn" : ""}>{detectionTitle(det, t)}</p>
          {cands.length > 0 && (
            <ul className="sy-cands">
              {cands.map((c: VaultCandidate) => {
                const s = pick[c.path] ?? { on: false, id: c.suggested_id };
                return (
                  <li key={c.path} className={c.already ? "is-known" : ""}>
                    <label className="sy-check">
                      <input
                        type="checkbox"
                        checked={!c.already && s.on}
                        disabled={!!c.already}
                        onChange={(e) =>
                          setPick({
                            ...pick,
                            [c.path]: { ...s, on: e.target.checked },
                          })
                        }
                      />
                      <b>{c.name}</b>
                    </label>
                    <code>{c.path}</code>
                    <span className="muted">{c.folders.length} {t("vaults.folderCount")}</span>
                    {c.already ? (
                      <span className="tag">{t("vaults.alreadyThere")} {c.already}</span>
                    ) : (
                      <label className="sy-id">
                        <span>id</span>
                        <input
                          value={s.id}
                          onChange={(e) =>
                            setPick({
                              ...pick,
                              [c.path]: { ...s, id: e.target.value },
                            })
                          }
                          aria-invalid={!!errs[c.path]}
                        />
                        {s.on && errs[c.path] && <em>{errs[c.path]}</em>}
                      </label>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {cands.some((c) => !c.already) && (
            <div className="row">
              <button
                className="btn btn-sm btn-primary"
                disabled={!ok}
                onClick={() =>
                  onAdd(
                    chosen.map((c) => ({
                      id: pick[c.path].id,
                      path: c.path,
                      folders: c.folders,
                    })),
                  )
                }
              >
                {t("common.add")} {chosen.length || ""}
              </button>
              {blocked && <span className="muted">{t("vaults.saveFirst")}</span>}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ détail

interface DetailProps {
  p: ProfileJson;
  v: VaultCfg;
  health?: VaultHealth;
  edit: Edit;
  blocked: boolean;
  go: ScreenProps["go"];
  onRename: (next: string) => void;
  onRemove: () => void;
  onLint: () => Promise<LintReport | null>;
  onGarden: () => void;
  onBackup: (push?: boolean) => Promise<VaultBackup | null>;
}

function VaultDetail({ p, v, health, edit, blocked, go, onRename, onRemove, onLint, onGarden, onBackup }: DetailProps) {
  const { t } = useT();
  const [renaming, setRenaming] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [lint, setLint] = useState<LintReport | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [syncReport, setSyncReport] = useState<VaultBackup | null>(null);
  const refs = refsOf(p, v.id);
  const set: SetV = (patch) => edit((cur) => patchVault(cur, v.id, patch));
  const runSync = async (push: boolean) => {
    setSyncing(true);
    try {
      const r = await onBackup(push);
      if (r) setSyncReport(r);
    } finally {
      setSyncing(false);
    }
  };
  const renameErr =
    renaming !== null
      ? idError(
          renaming,
          p.vaults.filter((x) => x.id !== v.id).map((x) => x.id),
          t,
        )
      : null;
  const hl = healthOf(health, t);

  return (
    <article className="vx-card" aria-label={v.id}>
      <header className="vx-head">
        <div className="vx-head-main">
          <span className="vx-kicker">{t("common.vault")}{refs.is_default ? t("vaults.defaultSuffix") : ""}</span>
          {renaming === null ? (
            <h2 className="vx-title">
              <Decode text={v.id} />
              <button
                className="vx-icon-btn"
                disabled={blocked}
                title={blocked ? t("vaults.saveFirst") : t("vaults.renameTitle")}
                aria-label={t("common.rename")}
                onClick={() => setRenaming(v.id)}
              >
                <Icon name="pencil" size={14} />
              </button>
            </h2>
          ) : (
            <form
              className="sy-rename"
              onSubmit={(e) => {
                e.preventDefault();
                if (!renameErr) onRename(renaming);
                setRenaming(null);
              }}
            >
              <input autoFocus value={renaming} onChange={(e) => setRenaming(e.target.value)} aria-invalid={!!renameErr} aria-label={t("vaults.newId")} />
              <button className="btn btn-sm" disabled={!!renameErr || renaming === v.id}>
                OK
              </button>
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => setRenaming(null)}>
                {t("common.cancel")}
              </button>
              {renameErr && <em>{renameErr}</em>}
            </form>
          )}
          <div className="vx-where">
            <code title={v.path}>{v.path}</code>
            <span className={`vx-state h-${hl.tone}`}>
              <i aria-hidden="true" />
              {hl.label}
            </span>
          </div>
          <input
            className="vx-desc"
            value={v.desc ?? ""}
            placeholder={t("vaults.descPlaceholder")}
            aria-label={t("vaults.descLabel")}
            onChange={(e) => set({ desc: e.target.value || null })}
          />
        </div>
        <div className="vx-tools">
          <button
            className="btn btn-sm btn-ghost"
            onClick={() =>
              onLint().then((r) => {
                if (r) setLint(r);
              })
            }
          >
            <Icon name="report" size={14} /> {t("vaults.qualityReport")}
          </button>
          <button className="btn btn-sm btn-ghost" onClick={onGarden} title={t("vaults.gardenTitle")}>
            <Icon name="leaf" size={14} /> {t("vaults.garden")}
          </button>
          <button className="btn btn-sm btn-ghost" onClick={() => void runSync(false)} title={t("vaults.backupTitle")}>
            <Icon name="history" size={14} /> {t("vaults.backup")}
          </button>
        </div>
      </header>

      {lint && <Lint r={lint} onClose={() => setLint(null)} />}

      <Block n="01" title={t("vaults.inflowTitle")} hint={t("vaults.inflowHint")}>
        <Feeds p={p} v={v} roles={rolesOf(refs)} edit={edit} go={go} />
      </Block>

      <Block n="02" title={t("vaults.privacyTitle")} hint={t("vaults.privacyHint")}>
        <Choice
          legend={t("common.sensitivity")}
          value={v.sensitivity}
          onPick={(s) => set({ sensitivity: s })}
          options={(["public", "private", "secret"] as const).map((s) => ({
            id: s,
            glyph: SENS_GLYPH[s],
            title: t(SENS_LABEL[s]),
            sub: t(SENS_HELP[s]),
          }))}
        />
        <Choice
          legend={t("vaults.reviewLabel")}
          value={v.policy}
          onPick={(s) => set({ policy: s })}
          options={(["review", "auto", "never_llm"] as const).map((s) => ({
            id: s,
            glyph: POLICY_GLYPH[s],
            title: t(POLICY_LABEL[s]),
            sub: t(POLICY_HELP[s]),
          }))}
        />
        {v.policy === "auto" && (
          <label className="vx-threshold">
            <span>{t("vaults.confidence")}</span>
            <input
              type="range"
              min={0.5}
              max={1}
              step={0.05}
              value={v.auto_threshold}
              onChange={(e) => set({ auto_threshold: Number(e.target.value) })}
            />
            <b>{v.auto_threshold.toFixed(2).replace(".", ",")}</b>
          </label>
        )}
      </Block>

      <Block n="03" title={t("vaults.layoutTitle")} hint={t("vaults.layoutHint")}>
        <Folders v={v} set={set} />
      </Block>

      <Block n="04" title={t("vaults.gitTitle")} help="synchro-git" hint={t("vaults.gitHint")}>
        <div className="vx-maint">
          <label>
            <Toggle
              on={Boolean(v.git_backup)}
              label={t("vaults.autoCommit")}
              onChange={(x) => set(x ? { git_backup: true } : { git_backup: false, git_push: false })}
            />
            <span>
              <b>{t("vaults.autoCommit")}</b> {t("vaults.autoCommitHint")}
            </span>
          </label>
          <label>
            <Toggle
              on={Boolean(v.git_push)}
              label={t("vaults.syncOrigin")}
              onChange={(x) => set(x ? { git_backup: true, git_push: true } : { git_push: false })}
            />
            <span>
              <b>{t("vaults.syncOrigin")}</b>{" "}
              {v.sensitivity === "secret"
                ? t("vaults.syncBlocked")
                : t("vaults.syncHint")}
            </span>
          </label>
        </div>
        <div className="row" >
          <button
            type="button"
            className="btn btn-sm btn-primary"
            disabled={syncing || !v.git_backup}
            onClick={() => void runSync(Boolean(v.git_push))}
          >
            <Icon name="history" size={14} /> {syncing ? t("vaults.syncing") : t("vaults.syncNow")}
          </button>
          {syncReport && (
            <span className={syncReport.conflict || syncReport.error ? "callout warn" : "hint"} role="status">
              {backupFeedback([syncReport], t).text}
            </span>
          )}
        </div>
      </Block>

      <details className="vx-more">
        <summary>
          <span className="vx-n">05</span>
          <b>{t("vaults.advanced")}</b>
          <span className="vx-more-sub">{t("vaults.advancedHint")}</span>
          <Icon name="chevron" size={14} className="chev" />
        </summary>
        <Advanced p={p} v={v} set={set} />
      </details>

      <footer className="vx-danger">
        <p>
          <b>{t("vaults.removeTitle")}</b>
          <span>{t("vaults.removeHint")}</span>
        </p>
        <button
          className="btn btn-sm btn-ghost btn-danger"
          disabled={blocked}
          title={blocked ? t("vaults.saveFirst") : undefined}
          onClick={() => setRemoving(v.id)}
        >
          {t("vaults.removeNamed", { id: v.id })}
        </button>
        {removing === v.id && (
          <ConfirmDialog title={t("vaults.removeNamed", { id: v.id })} description={t("vaults.removeConfirm", { id: v.id })}
            confirm={t("vaults.removeTitle")} disabled={blocked} danger cancel={() => setRemoving(null)}
            accept={() => { setRemoving(null); onRemove(); }}>
            <code data-i18n-data>{v.path}</code>
          </ConfirmDialog>
        )}
      </footer>
    </article>
  );
}

/** Bloc numéroté d'un coffre (titre, aide « ? » facultative, phrase d'explication). */
function Block({ n, title, hint, help, children }: { n: string; title: string; hint?: string; help?: string; children: ReactNode }) {
  return (
    <section className="vx-block" aria-label={title}>
      <header className="vx-block-head">
        <span className="vx-n">{n}</span>
        <h3>
          {title}
          {help && <Help term={help} />}
        </h3>
        {hint && <p>{hint}</p>}
      </header>
      {children}
    </section>
  );
}

/** Cartes de choix (mêmes glyphes que la configuration guidée). */
function Choice<K extends string>({
  legend,
  value,
  options,
  onPick,
}: {
  legend: string;
  value: K;
  options: { id: K; glyph: string; title: string; sub: string }[];
  onPick: (k: K) => void;
}) {
  return (
    <fieldset className="vx-choice">
      <legend>{legend}</legend>
      <div className="vx-choice-row">
        {options.map((o) => (
          <button type="button" key={o.id} className={`vx-opt${value === o.id ? " on" : ""}`} aria-pressed={value === o.id} onClick={() => onPick(o.id)}>
            <span className="vx-opt-glyph" aria-hidden="true">
              {o.glyph}
            </span>
            <b>{o.title}</b>
            <span className="vx-opt-sub">{o.sub}</span>
          </button>
        ))}
      </div>
    </fieldset>
  );
}

// ------------------------------------------------------------------ 01 · ce qui y arrive

/**
 * Les entrées d'un coffre, dessinées comme le fil d'activité de l'accueil : un nœud par entrée,
 * reliés par une arête qui descend jusqu'au coffre (nœud violet, comme dans le cortex).
 */
function Feeds({ p, v, roles, edit, go }: { p: ProfileJson; v: VaultCfg; roles: Role[]; edit: Edit; go: ScreenProps["go"] }) {
  const { t } = useT();
  const watchers = p.watchers.filter((w) => w.vault === v.id);
  const rules = p.routing.rules.filter((r) => r.vault === v.id);
  const role = (r: Role, on: boolean) => edit((cur) => setRole(cur, v.id, r, on));
  const isDefault = roles.includes("default");

  return (
    <ol className="vx-feeds">
      <FeedRow
        icon="drop"
        on={isDefault}
        title={t("vaults.noDestTitle")}
        sub={isDefault ? t("vaults.noDestSub") : t(ROLE_HELP.default)}
        action={
          isDefault ? (
            <span className="vx-lock" title={t("vaults.defaultLock")}>
              {t("common.default")}
            </span>
          ) : (
            <button className="btn btn-sm btn-ghost" onClick={() => role("default", true)}>
              {t("vaults.makeDefault")}
            </button>
          )
        }
      />
      <FeedRow
        icon="watch"
        on={watchers.length > 0}
        title={t("vaults.watchedFolders")}
        sub={
          watchers.length ? (
            <span className="vx-chips">
              {watchers.map((w) => (
                <code key={w.id} title={w.path}>
                  {w.id}
                  {w.paused ? t("vaults.pausedSuffix") : ""}
                </code>
              ))}
            </span>
          ) : (
            t("vaults.noWatch")
          )
        }
        action={<GoLink label={t("common.sources")} onClick={() => go("watch")} />}
      />
      <FeedRow
        icon="routing"
        on={rules.length > 0}
        title={t("vaults.routingRules")}
        sub={
          rules.length ? (
            <span className="vx-chips">
              {rules.map((r, i) => (
                <code key={i}>
                  {r.pattern} → {r.folder ?? v.inbox_dir}
                </code>
              ))}
            </span>
          ) : (
            t("vaults.noRule")
          )
        }
        action={<GoLink label={t("common.routing")} onClick={() => go("routing")} />}
      />
      <FeedRow
        icon="models"
        on={roles.includes("agent_memory")}
        title={t("vaults.agentSessions")}
        sub={t(ROLE_HELP.agent_memory)}
        action={<Toggle on={roles.includes("agent_memory")} label={t("vaults.agentMemory")} onChange={(x) => role("agent_memory", x)} />}
      />
      <FeedRow
        icon="settings"
        on={roles.includes("preferences")}
        title={t("vaults.prefsFound")}
        sub={t(ROLE_HELP.preferences)}
        action={<Toggle on={roles.includes("preferences")} label={t("vaults.prefs")} onChange={(x) => role("preferences", x)} />}
      />
      <li className="vx-sink" aria-hidden="true">
        <i />
        <b>{v.id}</b>
        <span>
          {t("vaults.arrivesIn")} <code>{v.inbox_dir}</code>
        </span>
      </li>
    </ol>
  );
}

function FeedRow({ icon, on, title, sub, action }: { icon: IconName; on: boolean; title: string; sub: ReactNode; action: ReactNode }) {
  return (
    <li className={`vx-feed${on ? " on" : ""}`}>
      <i className="vx-node" aria-hidden="true" />
      <Icon name={icon} size={15} className="vx-feed-ico" />
      <div className="vx-feed-main">
        <b>{title}</b>
        <span>{sub}</span>
      </div>
      <div className="vx-feed-act">{action}</div>
    </li>
  );
}

function Toggle({ on, label, onChange }: { on: boolean; label: string; onChange: (on: boolean) => void }) {
  return <button className="switch" role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)} />;
}

function GoLink({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button className="vx-go" onClick={onClick}>
      {label} <Icon name="chevron" size={12} className="ico-next" />
    </button>
  );
}

// ------------------------------------------------------------------ 03 · rangement

function Folders({ v, set }: { v: VaultCfg; set: SetV }) {
  const { t } = useT();
  const [n, setN] = useState("");
  const names = Object.keys(v.folders);
  const setF = (name: string, k: string, val: string | undefined) =>
    set({
      folders: {
        ...v.folders,
        [name]: { ...v.folders[name], [k]: val || undefined },
      },
    });
  return (
    <div className="vx-folders">
      <p className="vx-sentence">
        {t("vaults.newNotesIn")}
        <input list={`vx-dirs-${v.id}`} value={v.inbox_dir} onChange={(e) => set({ inbox_dir: e.target.value })} aria-label={t("vaults.inboxDir")} />
        {t("vaults.oldNotesIn")}
        <input list={`vx-dirs-${v.id}`} value={v.archive_dir} onChange={(e) => set({ archive_dir: e.target.value })} aria-label={t("vaults.archiveDir")} />.
        <datalist id={`vx-dirs-${v.id}`}>
          {names.map((x) => (
            <option key={x} value={x} />
          ))}
        </datalist>
      </p>
      <ul className="vx-dirs">
        <li className="vx-dirs-head" aria-hidden="true">
          <span />
          <span>{t("common.folder")}</span>
          <span>{t("vaults.noteType")}</span>
          <span>{t("common.sensitivity")}</span>
        </li>
        {Object.entries(v.folders).map(([name, f]) => (
          <li key={name} className="vx-dir">
            <label className="vx-color" style={{ background: f.color ?? "transparent" }} title={t("vaults.graphColor")}>
              <input type="color" value={f.color ?? "#888888"} onChange={(e) => setF(name, "color", e.target.value)} aria-label={t("vaults.colorOf", { name })} />
            </label>
            <code>
              {name}
              {name === v.inbox_dir && <em>{t("vaults.inbox")}</em>}
              {name === v.archive_dir && <em>{t("vaults.archives")}</em>}
            </code>
            <input value={f.default_type ?? ""} placeholder="note" onChange={(e) => setF(name, "default_type", e.target.value)} aria-label={t("vaults.defaultType", { name })} />
            <select value={f.sensitivity ?? ""} onChange={(e) => setF(name, "sensitivity", e.target.value)} aria-label={t("vaults.sensitivityOf", { name })}>
              <option value="">{t("vaults.likeVault")}</option>
              <option value="public">{t("common.public")}</option>
              <option value="private">{t("common.private")}</option>
              <option value="secret">{t("common.secret")}</option>
            </select>
          </li>
        ))}
      </ul>
      <form
        className="vx-addfolder"
        onSubmit={(e) => {
          e.preventDefault();
          if (n.trim()) set({ folders: { ...v.folders, [n.trim()]: {} } });
          setN("");
        }}
      >
        <input value={n} onChange={(e) => setN(e.target.value)} placeholder="05-Projets" pattern="[^/\\.][^/\\\\]*" aria-label={t("vaults.newFolder")} />
        <button className="btn btn-sm btn-ghost" disabled={!n.trim()}>
          <Icon name="plus" size={13} /> {t("common.folder")}
        </button>
      </form>
    </div>
  );
}

// ------------------------------------------------------------------ 04 · avancé

function Field({ label, help, children }: { label: string; help?: string; children: ReactNode }) {
  return (
    <div className="sy-row">
      <span className="sy-label">{label}</span>
      <div>
        {children}
        {help && <p className="sy-hint muted">{help}</p>}
      </div>
    </div>
  );
}

function Advanced({ p, v, set }: { p: ProfileJson; v: VaultCfg; set: SetV }) {
  const { t } = useT();
  const [ty, setTy] = useState("");
  const routing = v.llm_routing ?? {};
  const types = v.note_types ?? {};
  return (
    <div className="sy-form">
      <Field label={t("vaults.aiPolicy")} help={v.sensitivity === "secret" ? t("vaults.secretLocal") : undefined}>
        <select
          aria-label={t("vaults.aiPolicyLabel")}
          value={v.llm_policy ?? ""}
          onChange={(e) =>
            set({
              llm_policy: (e.target.value || undefined) as LlmPolicy | undefined,
            })
          }
        >
          <option value="">{t("vaults.likeGlobal")}{t(LLM_POLICY_LABEL[p.llm.policy])})</option>
          {(Object.keys(LLM_POLICY_LABEL) as LlmPolicy[]).map((k) => (
            <option key={k} value={k}>
              {t(LLM_POLICY_LABEL[k])}
            </option>
          ))}
        </select>
      </Field>
      <Field label={t("vaults.taskModel")}>
        <div className="sy-tasks">
          {TASKS.map((task) => (
            <label key={task} className="sy-inline">
              {t(TASK_LABEL[task])}
              <select
                value={routing[task] ?? ""}
                onChange={(e) => {
                  const next = { ...routing };
                  if (e.target.value) next[task] = e.target.value;
                  else delete next[task];
                  set({ llm_routing: next });
                }}
              >
                <option value="">{t("vaults.global")}{p.llm.routing[task] ? ` (${p.llm.routing[task]})` : ""}</option>
                {p.providers.map((pr) => (
                  <option key={pr.id} value={pr.id}>
                    {pr.id}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </div>
      </Field>
      <Field label={t("vaults.noteTypes")} help={t("vaults.noteTypesHelp")}>
        <div className="sy-types">
          {Object.entries(types).map(([name, nt]) => (
            <div key={name} className="row">
              <code>{name}</code>
              <input
                className="sy-wide"
                value={nt.required.join(", ")}
                onChange={(e) =>
                  set({
                    note_types: {
                      ...types,
                      [name]: { required: parseFields(e.target.value) },
                    },
                  })
                }
                aria-label={t("vaults.requiredFields", { name })}
              />
              <button
                className="btn btn-sm btn-ghost"
                aria-label={t("vaults.deleteType", { name })}
                onClick={() => {
                  const next = { ...types };
                  delete next[name];
                  set({ note_types: next });
                }}
              >
                ✕
              </button>
            </div>
          ))}
          <form
            className="row"
            onSubmit={(e) => {
              e.preventDefault();
              const k = ty.trim();
              if (k && !types[k]) set({ note_types: { ...types, [k]: { required: ["title"] } } });
              setTy("");
            }}
          >
            <input value={ty} onChange={(e) => setTy(e.target.value)} placeholder={t("vaults.typePlaceholder")} aria-label={t("vaults.newType")} />
            <button className="btn btn-sm btn-ghost">
              <Icon name="plus" size={13} /> {t("common.type")}
            </button>
          </form>
        </div>
      </Field>
      <Field label={t("vaults.upkeep")}>
        <div className="vx-maint">
          <label>
            <Toggle on={v.gardened ?? true} label={t("vaults.autoLinks")} onChange={(x) => set({ gardened: x })} />
            <span>
              <b>{t("vaults.autoLinks")}</b> <Help term="consolidation" /> {t("vaults.autoLinksHint")}
            </span>
          </label>
          <label>
            <Toggle on={v.git_snapshot} label={t("vaults.gitSnapshot")} onChange={(x) => set({ git_snapshot: x })} />
            <span>
              <b>{t("vaults.gitSnapshot")}</b> {t("vaults.gitSnapshotHint")}
            </span>
          </label>
        </div>
      </Field>
    </div>
  );
}

function Lint({ r, onClose }: { r: LintReport; onClose: () => void }) {
  const { t } = useT();
  useEffect(() => {
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onEsc);
    return () => window.removeEventListener("keydown", onEsc);
  }, [onClose]);
  const total = r.missing_fields.length + r.broken_links.length + r.orphans.length + r.outside_allowed.length;
  return (
    <div className="vx-lint">
      <div className="vx-lint-head">
        <b>
          {r.notes} {t("vaults.notesSep")} {total ? t(total > 1 ? "vaults.toFixMany" : "vaults.toFixOne", { n: total }) : t("vaults.nothingToFix")}
        </b>
        <button className="btn btn-sm btn-ghost" onClick={onClose} aria-label={t("vaults.closeReport")}>
          {t("common.close")}
        </button>
      </div>
      {total > 0 && (
        <ul>
          {r.missing_fields.map(([n, m]) => (
            <li key={n}>
              <span>{t("vaults.missingFields")}</span> {n} : {m.join(", ")}
            </li>
          ))}
          {r.broken_links.map(([n, l]) => (
            <li key={n + l}>
              <span>{t("vaults.brokenLink")}</span> {n} → [[{l}]]
            </li>
          ))}
          {r.orphans.map((n) => (
            <li key={n}>
              <span>{t("vaults.orphan")}</span> {n}
            </li>
          ))}
          {r.outside_allowed.map((n) => (
            <li key={n}>
              <span>{t("vaults.outsideFolders")}</span> {n}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
