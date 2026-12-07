import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Empty, LoadingBlock } from "../../components/ui";
import type { ProfileJson, RoutingRule, VaultCfg } from "../../ipc/api";

const PAGE_SIZE = 25;
const EMPTY_FOLDERS: string[] = [];

const ACTION_BADGE: Record<RoutingRule["action"], string> = {
  route: "Ranger",
  inbox: "Inbox",
  skip: "Ignorer",
  archive_only: "Archiver",
};

function vaultFolders(v: VaultCfg | undefined): string[] {
  if (!v) return [];
  const list = Object.keys(v.folders ?? {});
  const inbox = v.inbox_dir?.trim();
  if (inbox && !list.includes(inbox)) {
    list.push(inbox);
  }
  return list;
}

/** Traduit un motif (souvent une regex) en résumé lisible pour éviter d'afficher du regex brut partout. */
export function humanizePattern(pattern: string, on: RoutingRule["on"]): string {
  const raw = pattern.trim();
  const target = on === "content" ? "Contenu" : "Nom";
  if (!raw) return `${target} : (à définir)`;
  const cleaned = raw
    .replace(/^\(\?[a-z]+\)/i, "")
    .replace(/^\\b|\b$/g, "")
    .replace(/^\(|\)$/g, "")
    .replace(/\\b/g, "")
    .replace(/\\\./g, ".")
    .replace(/\\-/g, "-")
    .replace(/\\_/g, "_");
  const simpleParts = cleaned
    .split("|")
    .map((s) => s.trim())
    .filter(Boolean);
  const looksSimple = simpleParts.length > 0 && simpleParts.every((p) => !/[\\^$*+?()[\]{}]/.test(p));
  if (looksSimple) {
    const shown = simpleParts.slice(0, 3).join(", ");
    const suffix = simpleParts.length > 3 ? ` (+${simpleParts.length - 3})` : "";
    return `${target} contient « ${shown}${suffix} »`;
  }
  return `${target} correspond au motif avancé`;
}

function destinationSummary(rule: RoutingRule): string {
  if (rule.action === "skip") return "Ignorer le fichier";
  if (rule.action === "archive_only") return "Archiver uniquement";
  const v = rule.vault || "coffre auto";
  if (rule.action === "inbox") return `${v} · Inbox`;
  return rule.folder ? `${v} / ${rule.folder}` : `${v} · (dossier à choisir)`;
}

interface RuleItemProps {
  index: number;
  total: number;
  rule: RoutingRule;
  expanded: boolean;
  vaultIds: string[];
  folders: string[];
  onToggle: (index: number) => void;
  onUpdate: (index: number, patch: Partial<RoutingRule>) => void;
  onVaultChange: (index: number, vault: string | undefined) => void;
  onActionChange: (index: number, action: RoutingRule["action"]) => void;
  onMove: (index: number, delta: number) => void;
  onRemove: (index: number) => void;
}

const RuleItem = memo(function RuleItem({
  index,
  total,
  rule,
  expanded,
  vaultIds,
  folders,
  onToggle,
  onUpdate,
  onVaultChange,
  onActionChange,
  onMove,
  onRemove,
}: RuleItemProps) {
  const regexErr = useMemo(() => {
    if (!rule.pattern) return null;
    try {
      new RegExp(rule.pattern);
      return null;
    } catch (err) {
      return err instanceof Error ? err.message : "Motif invalide";
    }
  }, [rule.pattern]);

  return (
    <li className={`rule-card${expanded ? " open" : ""}${regexErr ? " invalid" : ""}`}>
      <div className="rule-summary">
        <button
          type="button"
          className="rule-toggle"
          aria-expanded={expanded}
          onClick={() => onToggle(index)}
        >
          <span className="rule-chev" aria-hidden="true">
            {expanded ? "▾" : "▸"}
          </span>
          <span className="rule-when">{humanizePattern(rule.pattern, rule.on)}</span>
          <span className="rule-arrow" aria-hidden="true">
            →
          </span>
          <span className={`tag${rule.action === "skip" ? " tag-warn" : ""}`}>{ACTION_BADGE[rule.action]}</span>
          <span className="rule-dest">{destinationSummary(rule)}</span>
          {regexErr && <span className="tag tag-danger">motif invalide</span>}
        </button>
        <div className="row rule-quick-acts">
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => onToggle(index)}>
            {expanded ? "Fermer" : "Modifier"}
          </button>
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => onMove(index, -1)} disabled={index === 0} aria-label="Monter">
            ↑
          </button>
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => onMove(index, 1)} disabled={index >= total - 1} aria-label="Descendre">
            ↓
          </button>
          <button type="button" className="btn btn-sm btn-danger" aria-label="Supprimer la règle" onClick={() => onRemove(index)}>
            ✕
          </button>
        </div>
      </div>

      {expanded && (
        <div className="rule-editor">
          <label className="rule-field rule-field-wide">
            <span>Mot-clé ou motif (regex avancée acceptée)</span>
            <input
              value={rule.pattern}
              onChange={(e) => onUpdate(index, { pattern: e.target.value })}
              aria-label="Regex"
              aria-invalid={!!regexErr}
              placeholder="ex. facture|reçu ou cours-algo"
              spellCheck={false}
            />
            {regexErr && (
              <div className="job-err" role="alert">
                {regexErr}
              </div>
            )}
          </label>
          <label className="rule-field">
            <span>Chercher dans</span>
            <select value={rule.on} onChange={(e) => onUpdate(index, { on: e.target.value as RoutingRule["on"] })} aria-label="Cible">
              <option value="name">nom du fichier</option>
              <option value="content">contenu du fichier</option>
            </select>
          </label>
          <label className="rule-field">
            <span>Action</span>
            <select value={rule.action} onChange={(e) => onActionChange(index, e.target.value as RoutingRule["action"])} aria-label="Action">
              <option value="route">ranger dans un dossier</option>
              <option value="inbox">envoyer en inbox</option>
              <option value="skip">ignorer</option>
              <option value="archive_only">archiver seulement</option>
            </select>
          </label>
          <label className="rule-field">
            <span>Coffre</span>
            <select value={rule.vault ?? ""} onChange={(e) => onVaultChange(index, e.target.value || undefined)} aria-label="Coffre">
              <option value="">(auto)</option>
              {vaultIds.map((id) => (
                <option key={id}>{id}</option>
              ))}
            </select>
          </label>
          <label className="rule-field">
            <span>Dossier</span>
            <select value={rule.folder ?? ""} onChange={(e) => onUpdate(index, { folder: e.target.value || undefined })} disabled={rule.action !== "route"} aria-label="Dossier">
              <option value="">{rule.action === "route" ? "(choisir un dossier)" : "(non applicable)"}</option>
              {folders.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
    </li>
  );
});

/** Règles de destination déterministes (la première qui correspond gagne). Présentation lisible ; édition à la demande. */
export function Destinations({ p, setP, go }: { p: ProfileJson; setP: (p: ProfileJson) => void; go: (page: string) => void }) {
  const rules = p.routing.rules;
  const pRef = useRef(p);
  pRef.current = p;
  const setPRef = useRef(setP);
  setPRef.current = setP;

  const [hydrated, setHydrated] = useState(() => rules.length <= PAGE_SIZE);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [filter, setFilter] = useState("");
  const [openIndex, setOpenIndex] = useState<number | null>(null);

  useEffect(() => {
    if (hydrated) return;
    const id = requestAnimationFrame(() => setHydrated(true));
    return () => cancelAnimationFrame(id);
  }, [hydrated]);

  const vaultIds = useMemo(() => p.vaults.map((v) => v.id), [p.vaults]);
  const foldersByVault = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const v of p.vaults) map.set(v.id, vaultFolders(v));
    return map;
  }, [p.vaults]);
  const foldersRef = useRef(foldersByVault);
  foldersRef.current = foldersByVault;

  const toggle = useCallback((i: number) => {
    setOpenIndex((cur) => (cur === i ? null : i));
  }, []);

  const upd = useCallback((i: number, patch: Partial<RoutingRule>) => {
    const cur = pRef.current;
    setPRef.current({ ...cur, routing: { rules: cur.routing.rules.map((x, k) => (k === i ? { ...x, ...patch } : x)) } });
  }, []);

  const onActionChange = useCallback((i: number, action: RoutingRule["action"]) => {
    const cur = pRef.current;
    const r = cur.routing.rules[i];
    if (!r) return;
    const folders = (r.vault ? foldersRef.current.get(r.vault) : undefined) ?? EMPTY_FOLDERS;
    const patch: Partial<RoutingRule> = action === "route" ? { action, folder: r.folder ?? folders[0] } : { action, folder: undefined };
    setPRef.current({ ...cur, routing: { rules: cur.routing.rules.map((x, k) => (k === i ? { ...x, ...patch } : x)) } });
  }, []);

  const onVaultChange = useCallback((i: number, vault: string | undefined) => {
    const cur = pRef.current;
    const r = cur.routing.rules[i];
    if (!r) return;
    const folders = (vault ? foldersRef.current.get(vault) : undefined) ?? EMPTY_FOLDERS;
    const patch: Partial<RoutingRule> = { vault, folder: r.action === "route" ? folders[0] : undefined };
    setPRef.current({ ...cur, routing: { rules: cur.routing.rules.map((x, k) => (k === i ? { ...x, ...patch } : x)) } });
  }, []);

  const move = useCallback((i: number, d: number) => {
    const cur = pRef.current;
    const r = [...cur.routing.rules];
    const target = Math.max(0, Math.min(r.length - 1, i + d));
    const [x] = r.splice(i, 1);
    r.splice(target, 0, x);
    setOpenIndex((curOpen) => (curOpen === i ? target : curOpen));
    setPRef.current({ ...cur, routing: { rules: r } });
  }, []);

  const remove = useCallback((i: number) => {
    const cur = pRef.current;
    setOpenIndex((curOpen) => (curOpen === i ? null : curOpen !== null && curOpen > i ? curOpen - 1 : curOpen));
    setPRef.current({ ...cur, routing: { rules: cur.routing.rules.filter((_, k) => k !== i) } });
  }, []);

  const addRule = () => {
    const firstVault = p.vaults[0];
    const firstFolder = firstVault ? foldersByVault.get(firstVault.id)?.[0] : undefined;
    const nextIdx = rules.length;
    setFilter("");
    setHydrated(true);
    setVisibleCount((n) => Math.max(n, nextIdx + 1));
    setOpenIndex(nextIdx);
    setP({
      ...p,
      routing: {
        rules: [...rules, { pattern: "", on: "name", action: "route", vault: firstVault?.id, folder: firstFolder }],
      },
    });
  };

  const indexed = useMemo(() => {
    const q = filter.trim().toLowerCase();
    const all = rules.map((rule, index) => ({ rule, index }));
    if (!q) return all;
    return all.filter(
      ({ rule }) =>
        rule.pattern.toLowerCase().includes(q) ||
        (rule.vault ?? "").toLowerCase().includes(q) ||
        (rule.folder ?? "").toLowerCase().includes(q) ||
        rule.action.toLowerCase().includes(q),
    );
  }, [rules, filter]);

  const shown = hydrated ? indexed.slice(0, visibleCount) : [];
  const remaining = indexed.length - shown.length;

  return (
    <>
      <div className="row tab-actions rules-toolbar">
        <span className="hint">
          Range automatiquement un fichier dans le bon coffre avant d'appeler l'IA. Clique sur une règle pour la modifier.
        </span>
        <span className="spacer" />
        {rules.length > 6 && (
          <input
            type="search"
            className="rules-filter"
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value);
              setVisibleCount(PAGE_SIZE);
            }}
            placeholder={`Filtrer (${rules.length} règles)…`}
            aria-label="Filtrer les règles"
          />
        )}
        <button className="btn btn-sm" onClick={addRule}>
          + Règle
        </button>
      </div>
      {!hydrated ? (
        <LoadingBlock label={`Préparation des ${rules.length} règles…`} rows={3} />
      ) : rules.length === 0 ? (
        <Empty kind="destinations" go={go} />
      ) : indexed.length === 0 ? (
        <p className="hint rules-empty">Aucune règle ne correspond à « {filter} ».</p>
      ) : (
        <>
          <ul className="rules-list" aria-label="Règles de destination">
            {shown.map(({ rule, index }) => (
              <RuleItem
                key={index}
                index={index}
                total={rules.length}
                rule={rule}
                expanded={openIndex === index}
                vaultIds={vaultIds}
                folders={(rule.vault ? foldersByVault.get(rule.vault) : undefined) ?? EMPTY_FOLDERS}
                onToggle={toggle}
                onUpdate={upd}
                onVaultChange={onVaultChange}
                onActionChange={onActionChange}
                onMove={move}
                onRemove={remove}
              />
            ))}
          </ul>
          {remaining > 0 && (
            <div className="row rules-more">
              <span className="hint">
                {shown.length} règles affichées sur {indexed.length}
              </span>
              <span className="spacer" />
              <button className="btn btn-sm" onClick={() => setVisibleCount((n) => n + PAGE_SIZE)}>
                Afficher {Math.min(PAGE_SIZE, remaining)} de plus
              </button>
              {remaining > PAGE_SIZE && (
                <button className="btn btn-sm btn-ghost" onClick={() => setVisibleCount(indexed.length)}>
                  Tout afficher ({indexed.length})
                </button>
              )}
            </div>
          )}
        </>
      )}
    </>
  );
}
