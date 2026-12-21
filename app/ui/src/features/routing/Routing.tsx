import { useEffect, useRef, useState } from "react";
import { fmtCost, fmtTokens, type LlmRouteJson, type ProfileJson, type RouteDecision, type RouteExplanation } from "../../ipc/api";
import type { ScreenProps } from "../../nav";
import { useSy } from "../../store";
import { Empty, LoadingBlock, Panel } from "../../components/ui";
import { fxRipple } from "../../ascii/bus";
import { Destinations } from "./Destinations";
import { Presets } from "./Presets";
import { describeDecision, describeWhen } from "./model";
import "./routing.css";
import type { Key } from "../../i18n";
import { useT } from "../../i18n";

const KINDS = ["", "cours", "code", "article", "notes", "transcript", "journal", "admin", "recette", "autre"];
const ACTIONS = ["", "create", "enrich", "split", "merge", "tag_link", "journal", "tasks"];
const ACTION_LABEL: Record<string, Key> = { create: "routing.actCreate", enrich: "routing.actEnrich", split: "routing.actSplit", merge: "routing.actMerge", tag_link: "routing.actTagLink", journal: "routing.actJournal", tasks: "routing.actTasks" };

/**
 * Aiguillage (ex-« Règles » + routes LLM) : UN simulateur répond à « où va ce fichier et qui le traite ? »,
 * puis deux onglets éditent les deux tables qui le décident. Un seul bouton Enregistrer.
 */
export function Routing({ go }: ScreenProps) {
  const { t } = useT();
  const { b, toast, profile: cachedProfile, setCachedProfile } = useSy();
  const [p, setP] = useState<ProfileJson | null>(() => cachedProfile ?? null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [simulating, setSimulating] = useState(false);
  const [simulationError, setSimulationError] = useState(false);
  const [dirty, setDirty] = useState(false);
  const base = useRef<ProfileJson | null>(cachedProfile ?? null);
  const revision = useRef(0);
  const savingRef = useRef(false);
  const [saving, setSaving] = useState(false);
  const dirtyRef = useRef(false);
  dirtyRef.current = dirty;
  const [profileRev, setProfileRev] = useState(0);
  const [tab, setTab] = useState<"dest" | "models">("dest");
  const [name, setName] = useState("");
  const [content, setContent] = useState("");
  const [sim, setSim] = useState<{ dest: RouteDecision; llm: RouteExplanation } | null>(null);
  const [run, setRun] = useState(0);

  useEffect(() => {
    if (!b) return;
    let cancelled = false;
    const request = revision.current;
    setLoadError(null);
    b.profileJson()
      .then((prof) => {
        if (cancelled || request !== revision.current || dirtyRef.current) return;
        base.current = prof;
        setCachedProfile?.(prof);
        setP(prof);
      })
      .catch((er) => {
        if (cancelled || request !== revision.current) return;
        setLoadError(String(er));
        toast(String(er), "error");
      });
    return () => {
      cancelled = true;
    };
  }, [b, toast, setCachedProfile, loadAttempt]);

  const edit = (np: ProfileJson) => {
    revision.current++;
    setP(np);
    setDirty(true);
  };

  const simulate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!b || simulating) return;
    setSimulating(true);
    setSimulationError(false);
    setSim(null);
    try {
      const [dest, llm] = await Promise.all([b.routeTest(name, content), b.explainRoute(name, content)]);
      setSim({ dest, llm });
      setRun((r) => r + 1);
      const r = (e.target as HTMLElement).getBoundingClientRect();
      fxRipple("click", r.right - 40, r.top + 20);
    } catch (er) {
      setSimulationError(true);
      toast(String(er), "error");
    } finally {
      setSimulating(false);
    }
  };

  /** Une édition faite pendant la sauvegarde doit rester signalée comme un brouillon. */
  const save = async () => {
    if (!b || !p || !base.current || savingRef.current) return;
    const submitted = ++revision.current;
    savingRef.current = true;
    setSaving(true);
    try {
      await b.saveProfileJson(p, base.current);
      base.current = p;
      setCachedProfile?.(p);
      if (submitted === revision.current) setDirty(false);
      setProfileRev((n) => n + 1);
      toast(t("routing.saved"), "ok");
    } catch (error) {
      toast(String(error), "error");
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const d = sim && describeDecision(sim.dest, t);
  return (
    <div className="stack routing-workspace">
      <Panel
        title={tab === "dest" ? t("routing.destinationsTitle") : t("routing.models")}
        help="routage"
        actions={
          <>
            <div className="segmented" role="group" aria-label={t("routing.editTable")}>
              <button aria-pressed={tab === "dest"} onClick={() => setTab("dest")}>
                {t("routing.whereTo")}
              </button>
              <button aria-pressed={tab === "models"} onClick={() => setTab("models")}>
                {t("routing.whichModel")}
              </button>
            </div>
            <button className="btn btn-sm btn-primary" onClick={save} disabled={!p || !dirty || saving}>
              {dirty ? t("common.save") : t("common.saved")}
            </button>
          </>
        }
      >
        <div key={tab} className="tab-body">
          {loadError && !p ? (
            <div className="callout warn" role="alert">
              {t("routing.profileError")} {loadError}
              <button type="button" className="btn btn-sm" onClick={() => setLoadAttempt((attempt) => attempt + 1)}>{t("routing.retry")}</button>
            </div>
          ) : !p ? (
            <LoadingBlock label={t("routing.loading")} rows={3} />
          ) : tab === "dest" ? (
            <Destinations p={p} setP={edit} go={go} />
          ) : (
            <ModelRoutes p={p} setP={edit} go={go} />
          )}
        </div>
      </Panel>
      <Presets
        dirty={dirty}
        profileRev={profileRev}
        onApplied={() => {
          const request = ++revision.current;
          void b?.profileJson().then((prof) => {
            if (request !== revision.current || dirtyRef.current) return;
            base.current = prof;
            setCachedProfile?.(prof);
            setP(prof);
          }).catch((er) => toast(String(er), "error"));
        }}
      />
      <Panel title={t("routing.testFile")} id="simulateur" actions={<span className="hint">{t("routing.testFileHint")}</span>}>
        {dirty && <p className="hint" role="status">{t("routing.simSavedRules")}</p>}
        <form className="sim-form" onSubmit={simulate} aria-busy={simulating}>
          <input value={name} disabled={simulating} onChange={(e) => { setName(e.target.value); setSim(null); }} placeholder="cours-algebre-ch3.pdf" aria-label={t("routing.fileName")} required />
          <textarea value={content} disabled={simulating} onChange={(e) => { setContent(e.target.value); setSim(null); }} placeholder={t("routing.contentStart")} aria-label={t("routing.content")} rows={2} />
          <button className="btn btn-primary" disabled={simulating || !b || !name.trim()}>{t(simulating ? "routing.simulating" : "routing.simulate")}</button>
        </form>
        {simulationError && <p role="alert" className="callout warn">{t("routing.simFailed")}</p>}
        {sim && d && (
          <ol className="chain" key={run} aria-label={t("routing.filePath")}>
            <li>
              <span className="k">{t("routing.file")}</span>
              <b>{name}</b>
            </li>
            <li>
              <span className="k">{t("routing.classified")}</span>
              <b>{sim.llm.classification.kind}</b>
              <span className="m">
                {sim.llm.classification.lang} · {sim.llm.classification.sensitivity} · {sim.llm.classification.length}
                {sim.llm.classification.has_code ? " · code" : ""}
                {sim.llm.classification.has_math ? " · maths" : ""}
              </span>
            </li>
            <li className={d.tone}>
              <span className="k">{t("routing.destination")}</span>
              <b>{d.title}</b>
              <span className="m">{d.detail}</span>
            </li>
            <li>
              <span className="k">{t("routing.model")}</span>
              <b>
                {sim.llm.provider}
                {sim.llm.model ? ` / ${sim.llm.model}` : ""}
              </b>
              <span className="m">{sim.llm.route ? `route « ${sim.llm.route} »` : t("routing.noRoute")}{sim.llm.reviewer ? t("routing.reviewedBy", { reviewer: sim.llm.reviewer }) : ""}</span>
            </li>
            <li>
              <span className="k">{t("routing.action")}</span>
              <b>{ACTION_LABEL[sim.llm.action] ? t(ACTION_LABEL[sim.llm.action]) : sim.llm.action}</b>
            </li>
            <li>
              <span className="k">{t("routing.estimate")}</span>
              <b>{fmtCost(sim.llm.est_cost_usd)}</b>
              <span className="m">
                ≈ {fmtTokens(sim.llm.est_input_tokens)} + {fmtTokens(sim.llm.est_output_tokens)} tok
              </span>
            </li>
          </ol>
        )}
        {sim?.llm.notes.length ? <p className="hint">{sim.llm.notes.join(" · ")}</p> : null}
      </Panel>
    </div>
  );
}

const ROUTE_PAGE_SIZE = 25;

/** Routes LLM par contenu (`[[llm.routes]]`, la première qui correspond gagne). */
function ModelRoutes({ p, setP, go }: { p: ProfileJson; setP: (p: ProfileJson) => void; go: (page: string) => void }) {
  const { t } = useT();
  const routes = p.llm.routes ?? [];
  const [hydrated, setHydrated] = useState(() => routes.length <= ROUTE_PAGE_SIZE);
  const [visibleCount, setVisibleCount] = useState(ROUTE_PAGE_SIZE);
  useEffect(() => {
    if (hydrated) return;
    const id = requestAnimationFrame(() => setHydrated(true));
    return () => cancelAnimationFrame(id);
  }, [hydrated]);
  const set = (rs: LlmRouteJson[]) => setP({ ...p, llm: { ...p.llm, routes: rs } });
  const upd = (i: number, r: Partial<LlmRouteJson>) => set(routes.map((x, k) => (k === i ? { ...x, ...r } : x)));
  const providers = p.providers.map((x) => x.id);
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
  const shown = hydrated ? routes.slice(0, visibleCount) : [];
  const remaining = routes.length - shown.length;

  return (
    <>
      <div className="row tab-actions">
        <span className="hint">{t("routing.routesIntro")}</span>
        <span className="spacer" />
        <button
          className="btn btn-sm"
          onClick={() => {
            setHydrated(true);
            setVisibleCount((n) => Math.max(n, routes.length + 1));
            set([...routes, { name: `route-${routes.length + 1}`, when: {}, provider: providers[0] ?? "" }]);
          }}
          disabled={providers.length === 0}
        >
          {t("routing.addRoute")}
        </button>
      </div>
      {!hydrated ? (
        <LoadingBlock label={t("routing.preparingRoutes", { v0: routes.length })} rows={3} />
      ) : routes.length === 0 ? (
        <Empty kind="routes" go={go} />
      ) : (
        <>
          <table className="table rules-table model-routes">
            <thead>
              <tr>
                <th>{t("routing.name")}</th>
                <th>{t("routing.when")}</th>
                <th>{t("common.type")}</th>
                <th>{t("routing.model")}</th>
                <th>{t("routing.action")}</th>
                <th>{t("routing.review")}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {shown.map((r, i) => (
                <tr key={i}>
                  <td data-label={t("routing.name") }>
                    <input value={r.name} onChange={(e) => upd(i, { name: e.target.value })} aria-label={t("routing.routeName")} />
                  </td>
                  <td className="when" data-label={t("routing.when") }>{describeWhen(r.when, t)}</td>
                  <td data-label={t("common.type") }>
                    <select value={one(r.when.kind)} onChange={(e) => upd(i, { when: { ...r.when, kind: e.target.value || undefined } })} aria-label={t("routing.docType")}>
                      {KINDS.map((k) => (
                        <option key={k} value={k}>
                          {k || t("routing.allTypes")}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="row" data-label={t("routing.model") }>
                    <select value={r.provider} onChange={(e) => upd(i, { provider: e.target.value })} aria-label={t("routing.provider")}>
                      {providers.map((x) => (
                        <option key={x}>{x}</option>
                      ))}
                    </select>
                    <input value={r.model ?? ""} onChange={(e) => upd(i, { model: e.target.value || undefined })} placeholder={t("routing.modelDefault")} aria-label={t("routing.model")} size={12} />
                  </td>
                  <td data-label={t("routing.action") }>
                    <select value={r.action ?? ""} onChange={(e) => upd(i, { action: e.target.value || undefined })} aria-label={t("routing.action")}>
                      {ACTIONS.map((a) => (
                        <option key={a} value={a}>
                          {a ? t(ACTION_LABEL[a]) : t("common.default")}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td data-label={t("routing.review") }>
                    <select
                      value={r.review?.provider ?? ""}
                      onChange={(e) =>
                        upd(i, {
                          review: e.target.value
                            ? { ...r.review, provider: e.target.value, mode: r.review?.mode ?? "review" }
                            : undefined,
                        })
                      }
                      aria-label={t("routing.reviewer")}
                    >
                      <option value="">{t("routing.noneF")}</option>
                      {providers.map((x) => (
                        <option key={x}>{x}</option>
                      ))}
                    </select>
                  </td>
                  <td className="row route-actions">
                    <button className="btn btn-sm" onClick={() => set(i > 0 ? [...routes.slice(0, i - 1), r, routes[i - 1], ...routes.slice(i + 1)] : routes)} aria-label={t("routing.moveUp")}>
                      ↑
                    </button>
                    <button className="btn btn-sm btn-danger" onClick={() => set(routes.filter((_, k) => k !== i))} aria-label={t("common.delete")}>
                      ✕
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {remaining > 0 && (
            <div className="row rules-more">
              <span className="hint">
                {t("routing.routesShown", { n: shown.length, total: routes.length })}
              </span>
              <span className="spacer" />
              <button type="button" className="btn btn-sm" onClick={() => setVisibleCount((n) => n + ROUTE_PAGE_SIZE)}>
                {t("routing.showMore", { n: Math.min(ROUTE_PAGE_SIZE, remaining) })}
              </button>
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => setVisibleCount(routes.length)}>
                {t("routing.showAll", { n: routes.length })}
              </button>
            </div>
          )}
        </>
      )}
    </>
  );
}
