import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Empty, LoadingBlock } from "../../components/ui";
import type { ProfileJson, RoutingRule, VaultCfg } from "../../ipc/api";
import { frT, useT, type TFn, type Key } from "../../i18n";

const PAGE_SIZE = 25;
const EMPTY_FOLDERS: string[] = [];

const ACTION_BADGE: Record<RoutingRule["action"], Key> = {
  route: "routing.badgeRoute",
  inbox: "routing.badgeInbox",
  skip: "routing.badgeSkip",
  archive_only: "routing.badgeArchive",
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
export function humanizePattern(pattern: string, on: RoutingRule["on"], t: TFn = frT): string {
  const raw = pattern.trim();
  const target = t(on === "content" ? "routing.targetContent" : "routing.targetName");
  if (!raw) return t("routing.patternUnset", { target });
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
    return t("routing.patternContains", { target, words: `${shown}${suffix}` });
  }
  return t("routing.patternAdvanced", { target });
}

/** Résumé lisible de la destination d'une règle (liste des règles). */
function destinationSummary(rule: RoutingRule, t: TFn): string {
  if (rule.action === "skip") return t("routing.destSkip");
  if (rule.action === "archive_only") return t("routing.destArchive");
  const v = rule.vault || t("routing.autoVault");
  if (rule.action === "inbox") return `${v} · Inbox`;
  return rule.folder ? `${v} / ${rule.folder}` : t("routing.folderToPick", { v });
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
  const { t } = useT();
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
          <span className="rule-when">{humanizePattern(rule.pattern, rule.on, t)}</span>
          <span className="rule-arrow" aria-hidden="true">
            →
          </span>
          <span className={`tag${rule.action === "skip" ? " tag-warn" : ""}`}>{t(ACTION_BADGE[rule.action])}</span>
          <span className="rule-dest">{destinationSummary(rule, t)}</span>
          {regexErr && <span className="tag tag-danger">{t("routing.badPattern")}</span>}
        </button>
        <div className="row rule-quick-acts">
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => onToggle(index)}>
            {t(expanded ? "common.close" : "common.edit")}
          </button>
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => onMove(index, -1)} disabled={index === 0} aria-label={t("routing.moveUp")}>
            ↑
          </button>
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => onMove(index, 1)} disabled={index >= total - 1} aria-label={t("routing.moveDown")}>
            ↓
          </button>
          <button type="button" className="btn btn-sm btn-danger" aria-label={t("routing.deleteRule")} onClick={() => onRemove(index)}>
            ✕
          </button>
        </div>
      </div>

      {expanded && (
        <div className="rule-editor">
          <label className="rule-field rule-field-wide">
            <span>{t("routing.patternLabel")}</span>
            <input
              value={rule.pattern}
              onChange={(e) => onUpdate(index, { pattern: e.target.value })}
              aria-label="Regex"
              aria-invalid={!!regexErr}
              placeholder={t("routing.patternPlaceholder")}
              spellCheck={false}
            />
            {regexErr && (
              <div className="job-err" role="alert">
                {regexErr}
              </div>
            )}
          </label>
          <label className="rule-field">
            <span>{t("routing.searchIn")}</span>
            <select value={rule.on} onChange={(e) => onUpdate(index, { on: e.target.value as RoutingRule["on"] })} aria-label={t("routing.target")}>
              <option value="name">{t("routing.fileNameLower")}</option>
              <option value="content">{t("routing.fileContent")}</option>
            </select>
          </label>
          <label className="rule-field">
            <span>{t("routing.action")}</span>
            <select value={rule.action} onChange={(e) => onActionChange(index, e.target.value as RoutingRule["action"])} aria-label={t("routing.action")}>
              <option value="route">{t("routing.fileInFolder")}</option>
              <option value="inbox">{t("routing.sendInbox")}</option>
              <option value="skip">{t("routing.skip")}</option>
              <option value="archive_only">{t("routing.archiveOnly")}</option>
            </select>
          </label>
          <label className="rule-field">
            <span>{t("common.vault")}</span>
            <select value={rule.vault ?? ""} onChange={(e) => onVaultChange(index, e.target.value || undefined)} aria-label={t("common.vault")}>
              <option value="">{t("routing.auto")}</option>
              {vaultIds.map((id) => (
                <option key={id}>{id}</option>
              ))}
            </select>
          </label>
          <label className="rule-field">
            <span>{t("common.folder")}</span>
            <select value={rule.folder ?? ""} onChange={(e) => onUpdate(index, { folder: e.target.value || undefined })} disabled={rule.action !== "route"} aria-label={t("common.folder")}>
              <option value="">{rule.action === "route" ? t("routing.pickFolder") : t("routing.notApplicable")}</option>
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
  const { t } = useT();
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
          {t("routing.destIntro")}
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
            placeholder={t("routing.filterRules", { v0: rules.length })}
            aria-label={t("routing.filterRulesLabel")}
          />
        )}
        <button className="btn btn-sm" onClick={addRule}>
          {t("routing.addRule")}
        </button>
      </div>
      {!hydrated ? (
        <LoadingBlock label={t("routing.preparingRules", { v0: rules.length })} rows={3} />
      ) : rules.length === 0 ? (
        <Empty kind="destinations" go={go} />
      ) : indexed.length === 0 ? (
        <p className="hint rules-empty">{t("routing.noRuleMatch", { filter })}</p>
      ) : (
        <>
          <ul className="rules-list" aria-label={t("routing.destRules")}>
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
                {t("routing.rulesShown", { n: shown.length, total: indexed.length })}
              </span>
              <span className="spacer" />
              <button className="btn btn-sm" onClick={() => setVisibleCount((n) => n + PAGE_SIZE)}>
                {t("routing.showMore", { n: Math.min(PAGE_SIZE, remaining) })}
              </button>
              {remaining > PAGE_SIZE && (
                <button className="btn btn-sm btn-ghost" onClick={() => setVisibleCount(indexed.length)}>
                  {t("routing.showAll", { n: indexed.length })}
                </button>
              )}
            </div>
          )}
        </>
      )}
    </>
  );
}
