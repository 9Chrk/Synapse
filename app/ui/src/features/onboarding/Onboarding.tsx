import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Answer, BrainImportPreview, Question } from "../../ipc/api";
import type { Page, ScreenProps } from "../../nav";
import { useSy } from "../../store";
import { Pre } from "../../components/ui";
import { Logo } from "../../brand/Logo";
import { Dither } from "../../ascii/Dither";
import { Icon } from "../../components/Icon";
import { diamondFrame } from "../../brand/diamond";
import { answerIssue, localizedQuestions, nextQuestion } from "./flow";
import { VaultPicker } from "./VaultPicker";
import { CliInstallCard } from "../settings/CliInstallCard";
import {
  PAGE_UI,
  estimateTotal,
  groupBySection,
  initialDraft,
  isEmpty,
  nextSteps,
  optionGlyph,
  progressRatio,
  sectionOf,
  splitQuestion,
  summaryLines,
  toggleOption,
  type GuidePage,
  type SummaryLine,
} from "./view";
import "./onboarding.css";
import { LangContext, useT, type Lang } from "../../i18n";

const reducedMotion = () => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/** Diamant ASCII qui se forme avec la progression (statique si mouvement réduit). */
function Diamond({ progress, cols = 30, rows = 15 }: { progress: number; cols?: number; rows?: number }) {
  const [frame, setFrame] = useState(() => diamondFrame(cols, rows, progress, 0).join("\n"));
  const target = useRef(progress);
  target.current = progress;
  const still = reducedMotion();
  useEffect(() => {
    if (still) {
      setFrame(diamondFrame(cols, rows, progress, 0).join("\n"));
      return;
    }
    let raf = 0;
    let last = 0;
    let shown = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      if (now - last < 80) return; // ~12 i/s suffit pour de l'ASCII
      last = now;
      shown += (target.current - shown) * 0.18;
      if (Math.abs(target.current - shown) < 0.002) shown = target.current;
      setFrame(diamondFrame(cols, rows, shown, (now - t0) / 1000).join("\n"));
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cols, rows, still, still ? progress : 0]);
  return (
    <pre className="onb-diamond" aria-hidden="true">
      {frame}
    </pre>
  );
}

/** En-tête d'une section de l'app (icône, nom) : le guide apprend où tout se retrouve. */
function Where({ page }: { page: GuidePage }) {
  const ui = PAGE_UI[page];
  const L = useT();
  return (
    <span className="onb-where-tag">
      <Icon name={ui.icon} size={13} />
      <b>{L.page({ id: page, label: ui.label } as Page)}</b>
    </span>
  );
}

function Groups({ lines, pending, all }: { lines: SummaryLine[]; pending?: string; all: boolean }) {
  const { t } = useT();
  const current = pending ? sectionOf(pending) : null;
  return (
    <div className="onb-map" aria-live="polite">
      {groupBySection(lines)
        .filter((g) => all || g.lines.length)
        .map((g) => (
          <section key={g.section} className={`onb-group${g.section === current ? " now" : ""}${g.lines.length ? " has" : ""}`}>
            <header>
              <Where page={g.section as GuidePage} />
            </header>
            {g.lines.length ? (
              g.lines.map((l) => (
                <div key={l.id} className={`onb-row ${l.id === pending ? "pending" : ""}`}>
                  <span>{l.key}</span>
                  <b>{l.value}</b>
                </div>
              ))
            ) : (
              <p className="onb-none">{t("onb.upcoming")}</p>
            )}
          </section>
        ))}
    </div>
  );
}

/** Aperçu : le diamant se taille avec la progression, les réponses se rangent sous la section de l'app qui les gardera. */
function Profile({ lines, progress, pending }: { lines: SummaryLine[]; progress: number; pending?: string }) {
  const { t } = useT();
  return (
    <aside className="onb-profile panel" aria-label={t("onb.previewTitle")}>
      <div className="onb-profile-head">
        <span className="eyebrow">{t("onb.yourSpace")}</span>
        <b>{Math.round(progress * 100).toString().padStart(3, " ")} %</b>
      </div>
      <Diamond progress={Math.max(progress, 0.08)} cols={26} rows={12} />
      <Groups lines={lines} pending={pending} all />
    </aside>
  );
}

/** Onboarding par QCM : le questionnaire est une donnée (presets/questionnaire.yaml). Une question par écran. */
export function Onboarding({ go }: Partial<ScreenProps> = {}) {
  const { lang } = useT();
  const [language, setLanguage] = useState<Lang | null>(null);
  return <LangContext.Provider value={language ?? lang}>
    <Questionnaire go={go} chooseLanguage={setLanguage} />
  </LangContext.Provider>;
}

/** L'assistant peut changer de langue avant même la création d'un profil. */
function Questionnaire({ go, chooseLanguage }: Pick<Partial<ScreenProps>, "go"> & { chooseLanguage: (lang: Lang | null) => void }) {
  const { t, lang } = useT();
  const { b, toast, refresh, setCachedProfile, setCachedPresets } = useSy();
  const [qs, setQs] = useState<Question[]>([]);
  const [answers, setAnswers] = useState<Record<string, Answer>>({});
  const [history, setHistory] = useState<string[]>([]);
  const [cur, setCur] = useState<Question | null>(null);
  const [draft, setDraft] = useState<Answer>("");
  const [done, setDone] = useState<string | null | undefined>(undefined);
  const [dir, setDir] = useState<"fwd" | "back">("fwd");
  const stage = useRef<HTMLElement>(null);
  const saving = useRef(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [launchAtLogin, setLaunchAtLogin] = useState(false);
  const [brain, setBrain] = useState<BrainImportPreview | null>(null);
  const [useBrain, setUseBrain] = useState(false);
  const [validVault, setValidVault] = useState<string | null>(null);
  const awaitingVault = cur?.id === "vault_path" && !useBrain && (typeof draft !== "string" ||
    !draft.trim() || (!!b?.scanVaultPath && validVault !== draft.trim()));

  /** Une saisie manuelle remplace explicitement le choix des coffres importés. */
  function pickVault(path: string) {
    setUseBrain(false);
    if (path !== draft) setValidVault(null);
    setDraft(path);
  }
  const displayQuestions = useMemo(() => localizedQuestions(qs, lang), [qs, lang]);
  const issue = answerIssue(cur, draft);
  const [loadError, setLoadError] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoadError(false);
    b?.questionnaire().then((q) => {
      if (cancelled) return;
      const first = nextQuestion(q, null, {});
      if (!first) { setLoadError(true); return; }
      setQs(q);
      setCur(first);
    }).catch(() => {
      if (!cancelled) setLoadError(true);
    });
    b?.detectAgentBrain?.()
      .then((pv) => {
        if (!cancelled && pv && pv.vaults.length > 0) setBrain(pv);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [b, loadAttempt]);

  useEffect(() => {
    if (cur) setDraft(initialDraft(cur, answers[cur.id] ?? (cur.id === "language" && cur.options.some((o) => o.id === lang) ? [lang] : undefined)));
    setSaveError(null);
    const content = stage.current?.closest(".content");
    if (content) content.scrollTop = 0;
    if (cur?.kind === "single" || cur?.kind === "multi") stage.current?.querySelector("h1")?.focus({ preventScroll: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cur]);

  // Réponses « en direct » (le brouillon courant compte pour l'aperçu et l'estimation).
  const live = useMemo(() => {
    if (!cur) return answers;
    const a = { ...answers };
    if (isEmpty(draft)) delete a[cur.id];
    else if (cur.id === "api_model" && issue) delete a[cur.id];
    else a[cur.id] = typeof draft === "string" && cur.kind !== "text" ? draft.trim() : draft;
    if (cur.id === "api_provider" && Array.isArray(draft) && draft[0] !== answers.api_provider?.[0]) delete a.api_model;
    return a;
  }, [answers, cur, draft, issue]);

  const total = useMemo(() => estimateTotal(qs, history.length, cur, live), [qs, history, cur, live]);
  const progress = done !== undefined ? 1 : progressRatio(history.length, total);
  const lines = useMemo(() => summaryLines(displayQuestions, live, cur ? [...history, cur.id] : history, t), [displayQuestions, live, history, cur, t]);
  const isLast = cur ? !nextQuestion(qs, cur.id, live) : false;

  const next = useCallback(async () => {
    if (!cur || busy || saving.current || awaitingVault || issue) return;
    const a = live;
    setAnswers(a);
    setHistory((h) => [...h, cur.id]);
    setDir("fwd");
    const n = nextQuestion(qs, cur.id, a);
    if (n) {
      setCur(n);
      return;
    }
    saving.current = true;
    setSaveError(null);
    setBusy(true);
    try {
      const custom = await (useBrain ? b!.finishOnboarding(a, true) : b!.finishOnboarding(a));
      if (launchAtLogin && b?.setLaunchAtLogin) {
        try {
          await b.setLaunchAtLogin(true);
        } catch (err) {
          toast(t("onb.autostartFailed", { v0: String(err) }), "warn");
        }
      }
      setDone(custom);
      void refresh();
      if (setCachedProfile && b?.profileJson) {
        try {
          setCachedProfile(await b.profileJson());
          chooseLanguage(null);
        } catch { toast(t("shell.refreshFailed"), "warn"); }
      }
      if (setCachedPresets && b?.listPresets) {
        try { setCachedPresets(await b.listPresets()); }
        catch { toast(t("shell.refreshFailed"), "warn"); }
      }
    } catch (e) {
      setHistory((h) => h.slice(0, -1));
      setSaveError(String(e));
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }, [cur, busy, live, qs, b, toast, refresh, launchAtLogin, useBrain, awaitingVault, issue, setCachedProfile, setCachedPresets, chooseLanguage, t]);

  const back = useCallback(() => {
    if (!history.length || saving.current) return;
    const h = [...history];
    const prev = h.pop();
    if (cur) setAnswers(live); // garde le brouillon courant si on revient plus tard
    setHistory(h);
    setDir("back");
    setCur(qs.find((q) => q.id === prev) ?? null);
  }, [history, cur, live, qs]);

  // Clavier : 1-9 = options, Entrée = suivant, Retour arrière / Alt+← = précédent (hors champ de saisie).
  useEffect(() => {
    if (!cur || done !== undefined) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.repeat || e.metaKey || e.ctrlKey || saving.current || document.querySelector('[aria-modal="true"]')) return;
      const el = e.target as HTMLElement | null;
      const typing =
        !!el && ((el.tagName === "INPUT" && !["radio", "checkbox"].includes((el as HTMLInputElement).type)) || el.tagName === "TEXTAREA" || el.isContentEditable);
      if (e.altKey && e.key === "ArrowLeft") {
        e.preventDefault();
        back();
        return;
      }
      if (typing) return;
      if ((cur.kind === "single" || cur.kind === "multi") && /^[1-9]$/.test(e.key)) {
        const o = cur.options[Number(e.key) - 1];
        if (o) {
          e.preventDefault();
          setDraft((d) => toggleOption(cur, d, o.id));
        }
      } else if (e.key === "Enter" && !(el && el.tagName === "BUTTON")) {
        e.preventDefault();
        next();
      } else if (e.key === "Backspace") {
        e.preventDefault();
        back();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [cur, done, next, back]);

  useEffect(() => {
    if (done === undefined) return;
    const container = stage.current?.closest(".content");
    if (container) container.scrollTop = 0;
    stage.current?.querySelector("h1")?.focus({ preventScroll: true });
  }, [done]);

  if (done !== undefined)
    return (
      <div className="onb onb-done">
        <section className="onb-stage onb-final stagger" ref={stage}>
          <div className="onb-head">
            <Dither active={false} />
            <Logo size={28} />
            <span className="eyebrow">{t("onb.configSaved")}</span>
          </div>
          <h1 className="onb-q" tabIndex={-1}>{t(answers.llm_mode?.[0] === "api" ? "onb.needKey" : "onb.ready")}</h1>
          <p className="onb-help">{t(answers.llm_mode?.[0] === "api" ? "onb.needKeyHint" : "onb.readyHint")}</p>
          <div className="onb-next">
            <span className="eyebrow">{t("onb.whereStart")}</span>
            <div className="onb-next-row">
              {nextSteps(answers, t).map((st) => {
                const ui = PAGE_UI[st.go];
                return (
                  <button key={st.go} type="button" className="onb-step" data-go={st.go} onClick={() => go?.(st.go)}>
                    <span className="onb-step-top">
                      <Icon name={ui.icon} size={16} />
                    </span>
                    <b>{st.title}</b>
                    <span>{st.sub}</span>
                  </button>
                );
              })}
            </div>
          </div>
          <div className="onb-actions">
            <button type="button" className="btn btn-primary btn-lg" onClick={() => go?.("home")}>
              {t("onb.openHome")}
            </button>
          </div>
          <details className="onb-final-map">
            <summary>{t("onb.showSummary")}</summary>
            <Groups lines={summaryLines(displayQuestions, answers, history, t)} all={false} />
          </details>
          {done && (
            <div className="onb-custom">
              <p>
                {t("onb.customNeeds1")} <code>CUSTOM_NEEDS.md</code>{t("onb.customNeeds2")}
              </p>
              <div className="callout" role="note" aria-label={t("onb.sharedContent")}>
                <p>
                  <b>{t("onb.checkPreview")}</b>
                </p>
                <ul>
                  <li>{t("onb.included")}</li>
                  <li>{t("onb.excluded")}</li>
                </ul>
              </div>
              <Pre text={done} />
              <div className="row" style={{ marginTop: "var(--space-2)" }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(done);
                      toast(t("onb.copied"), "ok");
                    } catch { toast(t("shell.clipboardUnavailable"), "warn"); }
                  }}
                >
                  {t("onb.copyPreview")}
                </button>
              </div>
            </div>
          )}
          <div className="onb-cli">
            <CliInstallCard b={b} toast={toast} />
          </div>
        </section>
      </div>
    );

  if (!cur)
    return (
      <div className="onb">
        <section className="onb-stage empty-state">
          <Logo size={48} />
          {loadError ? (
            <>
              <p role="alert">{t("onb.loadFailed")}</p>
              <button type="button" className="btn btn-primary" onClick={() => setLoadAttempt((attempt) => attempt + 1)}>{t("onb.retry")}</button>
            </>
          ) : <b role="status">{t("onb.loading")}</b>}
        </section>
      </div>
    );

  const multi = cur.kind === "multi";
  const choice = cur.kind === "single" || multi;
  const sel = Array.isArray(draft) ? draft : [];
  const step = history.length + 1;
  const display = displayQuestions.find((q) => q.id === cur.id) ?? cur;
  const text = splitQuestion(display);
  const showIssue = issue && !isEmpty(draft);
  const modelField = ["api_model", "local_model"].includes(cur.id);
  const description = [text.notes.length ? `qs-${cur.id}` : "", cur.kind === "path" ? "onb-path-hint" : ""]
    .filter(Boolean).join(" ") || undefined;

  return (
    <div className="onb">
      <section className="onb-stage" ref={stage} aria-busy={busy}>
        <header className="onb-head">
          <Dither active={busy} />
          <Logo size={28} />
          <div className="eyebrow">
            {t("onb.question")} {step} / ~{total}
          </div>
          {step === 1 && <div className="segmented onb-lang" role="group" aria-label={t("settings.language")}>
            {(["fr", "en"] as const).map((id) => <button key={id} type="button" className={lang === id ? "on" : ""} lang={id}
              aria-pressed={lang === id} onClick={() => {
                chooseLanguage(id);
                setAnswers((prev) => ({ ...prev, language: [id] }));
              }}>{id.toUpperCase()}</button>)}
          </div>}
          <span className="onb-where" key={sectionOf(cur.id)}>
            {t("onb.setLaterIn")} <Where page={sectionOf(cur.id) as GuidePage} />
          </span>
        </header>
        <div className="ticks onb-ticks" aria-hidden="true">
          {Array.from({ length: total }, (_, i) => (
            <i key={i} className={i < history.length ? "on" : i === history.length ? "acc" : ""} />
          ))}
        </div>
        <form
          key={cur.id}
          className={`onb-q-wrap onb-${dir}`}
          onSubmit={(e) => {
            e.preventDefault();
            next();
          }}
        >
          <hgroup className="onb-title" data-i18n-data>
            <h1 className="onb-q" tabIndex={-1} id={`q-${cur.id}`}>
              {text.title}
            </h1>
            {text.notes.length > 0 && (
              <p className="onb-sub" id={`qs-${cur.id}`}>
                {text.notes.map((n, i) => (
                  <span key={n}>
                    {i > 0 && <span className="onb-sub-sep" aria-hidden="true"> · </span>}
                    {n}
                  </span>
                ))}
              </p>
            )}
          </hgroup>
          {cur.id === "vault_path" && brain && (
            <section className="panel onb-vp ok" aria-label={t("onb.brainDetected")} style={{ marginBottom: "var(--space-3)" }}>
              <p className="onb-vp-title">
                <span aria-hidden="true">✓ </span>
                {t("onb.brainDetectedOf", { names: brain.vaults.map((v) => v.name).join(", ") })}
              </p>
              <p className="hint" style={{ marginBottom: "var(--space-2)" }}>
                {t("onb.brainVaults", { n: brain.vaults.length, mode: brain.memory_mode })}
                {brain.hooks_synapse ? t("onb.brainHooks") : ""}
              </p>
              <div className="row" style={{ gap: "var(--space-2)", flexWrap: "wrap" }}>
                <button
                  type="button"
                  className={useBrain ? "btn btn-sm" : "btn btn-sm btn-primary"}
                  onClick={() => {
                    setUseBrain(true);
                    if (brain.vaults[0]?.path) setDraft(brain.vaults[0].path);
                    toast(t("onb.brainPrefilled"), "ok");
                  }}
                >
                  {useBrain ? t("onb.prefilledDone") : t("onb.prefillAuto")}
                </button>
                {useBrain && (
                  <button type="button" className="btn btn-sm btn-ghost" onClick={() => setUseBrain(false)}>
                    {t("common.cancel")}
                  </button>
                )}
              </div>
            </section>
          )}
          {choice && (
            <div className={`onb-options ${cur.options.length <= 3 ? "few" : ""}`} role={multi ? "group" : "radiogroup"} aria-labelledby={`q-${cur.id}`}>
              {display.options.map((o, i) => {
                const on = sel.includes(o.id);
                return (
                  <label key={o.id} className={`onb-opt ${on ? "on" : ""}`} style={{ animationDelay: `calc(var(--stagger) * ${Math.min(i, 6)})` }}>
                    <input type={multi ? "checkbox" : "radio"} name={cur.id} checked={on} onChange={() => setDraft(toggleOption(cur, draft, o.id))} />
                    <span className="onb-glyph" aria-hidden="true">
                      {optionGlyph(o.id, o.label)}
                    </span>
                    <span className="onb-label" data-i18n-data>{o.label}</span>
                    <span className="onb-check" aria-hidden="true">
                      {on ? "✓" : multi ? "□" : "○"}
                    </span>
                  </label>
                );
              })}
            </div>
          )}
          {!choice &&
            (cur.id === "custom_needs" ? (
              <textarea className="onb-input" rows={5} autoFocus aria-labelledby={`q-${cur.id}`} aria-describedby={description} value={draft as string} onChange={(e) => setDraft(e.target.value)} placeholder={t("onb.needPlaceholder")} />
            ) : (
              <div className="onb-field">
                <div className="onb-entry">
                  <span className="onb-prompt" aria-hidden="true">
                    {cur.kind === "path" ? <Icon name="folder" /> : cur.kind === "number" ? "#" : "›"}
                  </span>
                  <input
                    className="onb-input"
                    autoFocus
                    aria-labelledby={`q-${cur.id}`}
                    aria-describedby={description}
                    inputMode={cur.kind === "number" ? "decimal" : undefined}
                    spellCheck={cur.kind === "text" && !modelField}
                    autoComplete="off"
                    aria-invalid={Boolean(showIssue)}
                    aria-errormessage={showIssue ? "question-error" : undefined}
                    value={draft as string}
                    onChange={(e) => cur.id === "vault_path" ? pickVault(e.target.value) : setDraft(e.target.value)}
                    placeholder={cur.kind === "path" ? (cur.id === "watch_dir" ? t("onb.watchPlaceholder") : "~/Obsidian/Main") : cur.kind === "number" ? "0" : modelField ? t("llm.modelId") : t("onb.answerPlaceholder")}
                  />
                </div>
                {cur.kind === "path" && b?.pickFolder && (
                  <button type="button" className="btn" aria-describedby="onb-path-hint" onClick={async () => {
                    try {
                      const path = await b.pickFolder!();
                      if (path) {
                        if (cur.id === "vault_path") pickVault(path);
                        else setDraft(path);
                      }
                    } catch {
                      toast(t("onb.pickFailed"), "error");
                    }
                  }}>{t("onb.chooseFolder")}</button>
                )}
              </div>
            ))}
          {cur.id === "vault_path" && typeof draft === "string" && !useBrain && <VaultPicker value={draft} onPick={pickVault} onValid={setValidVault} />}
          {cur.kind === "path" && <p id="onb-path-hint" className="hint">{t("onb.pathHint")}</p>}
          {isLast && (
            <label className={`onb-opt ${launchAtLogin ? "on" : ""}`} style={{ marginTop: "var(--space-2)" }}>
              <input
                type="checkbox"
                checked={launchAtLogin}
                aria-label={t("settings.autostart")}
                onChange={(e) => setLaunchAtLogin(e.target.checked)}
              />
              <span className="onb-label">{t("settings.autostart")}</span>
              <span className="onb-check" aria-hidden="true">
                {launchAtLogin ? "✓" : "□"}
              </span>
            </label>
          )}
          {showIssue && <p id="question-error" className="hint" role="alert">{t(issue)}</p>}
          {saveError && <p className="callout danger" role="alert">{saveError}</p>}
          <div className="onb-actions">
            {history.length > 0 && (
              <button type="button" className="btn btn-ghost btn-lg" disabled={busy} onClick={back}>
                {t("onb.back")}
              </button>
            )}
            <button className="btn btn-primary btn-lg" disabled={busy || awaitingVault || !!issue}>
              {t(busy ? "onb.saving" : isLast ? "onb.finish" : isEmpty(draft) && !issue && !awaitingVault ? "onb.skip" : "onb.continue")}
            </button>
          </div>
        </form>
      </section>
      <Profile lines={lines} progress={progress} pending={cur.id} />
    </div>
  );
}
