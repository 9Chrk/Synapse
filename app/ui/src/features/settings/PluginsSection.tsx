import { useCallback, useEffect, useState } from "react";
import type { PluginTestResult, PluginsOverview } from "../../ipc/api";
import { useSy } from "../../store";
import { Empty, LoadingBlock, Panel } from "../../components/ui";
import { useT } from "../../i18n";

const DEFAULT_SAMPLES: Record<string, string> = {
  "normaliser-frontmatter":
    "---\ntitle: Exemple de note\ntags: [Éducation, \"Projet Web\", #algo, education]\n---\n\n# Contenu intact\nCorps de la note.\n",
  "nettoyer-transcript":
    "[00:00:00.000 --> 00:00:04.200] Euh, bonjour à tous, hm... bienvenue dans ce cours.\n[00:00:04.200 --> 00:00:07.500] Alors uh on commence le chapitre 1.\n",
  espaces: "Bonjour    le monde  \nDeuxième   ligne\n",
  majuscules: "Bonjour Synapse !",
};

function defaultSample(name: string): string {
  return DEFAULT_SAMPLES[name] ?? "Texte d'exemple à transformer en bac à sable.\n";
}

function isPresetSample(text: string): boolean {
  return Object.values(DEFAULT_SAMPLES).includes(text) || text.trim() === "";
}

/** Gestionnaire de plugins WASM : découverte, activation par pipeline et test en bac à sable `wasmi`. */
export function PluginsSection() {
  const { t } = useT();
  const { b, toast } = useSy();
  const hasPluginsApi = typeof b?.listPlugins === "function";

  const [overview, setOverview] = useState<PluginsOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const [testName, setTestName] = useState("");
  const [sample, setSample] = useState("");
  const [testing, setTesting] = useState(false);
  const [testErr, setTestErr] = useState<string | null>(null);
  const [result, setResult] = useState<PluginTestResult | null>(null);

  const load = useCallback(async () => {
    if (!b || !hasPluginsApi) return;
    setLoading(true);
    setLoadErr(null);
    try {
      const ov = await b.listPlugins();
      setOverview(ov);
      setTestName((prev) => {
        const chosen = prev && ov.plugins.some((p) => p.name === prev) ? prev : (ov.plugins.find((p) => !p.error)?.name ?? ov.plugins[0]?.name ?? "");
        setSample((cur) => (cur ? cur : chosen ? defaultSample(chosen) : ""));
        return chosen;
      });
    } catch (e) {
      setLoadErr(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [b, hasPluginsApi]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!b || !hasPluginsApi) return null;

  const selectPlugin = (name: string) => {
    setTestName(name);
    setResult(null);
    setTestErr(null);
    setSample((cur) => (isPresetSample(cur) ? defaultSample(name) : cur));
  };

  const toggle = async (name: string, pipeline: string, enabled: boolean) => {
    const key = `${name}::${pipeline}`;
    setBusyKey(key);
    try {
      const next = await b.togglePlugin(name, pipeline, enabled);
      setOverview(next);
      toast(t(enabled ? "settings.pluginOnFor" : "settings.pluginOffFor", { name, pipeline }), "ok");
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), "error");
    } finally {
      setBusyKey(null);
    }
  };

  const runTest = async () => {
    if (!testName || typeof b.testPlugin !== "function") return;
    setTesting(true);
    setTestErr(null);
    try {
      const res = await b.testPlugin(testName, sample);
      setResult(res);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setTestErr(msg);
      toast(msg, "error");
    } finally {
      setTesting(false);
    }
  };

  return (
    <Panel
      title={t("settings.plugins")}
      actions={
        <button type="button" className="btn btn-sm" onClick={() => void load()} disabled={loading}>
          {t("settings.refresh")}
        </button>
      }
    >
      <p className="hint" style={{ marginBottom: "var(--space-3)" }}>
        {t("settings.pluginsIntro1")} <code>redact</code> {t("settings.pluginsIntro2")} <code>wasmi</code> {t("settings.pluginsIntro3")}
      </p>

      {loading && !overview && <LoadingBlock label={t("settings.pluginsLoading")} rows={2} />}
      {loadErr && (
        <div className="callout warn" role="alert">
          {t("settings.pluginsError")} {loadErr}
        </div>
      )}

      {overview && overview.plugins.length === 0 && (
        <Empty kind="plugins" />
      )}

      {overview && overview.plugins.length > 0 && (
        <div className="plugin-list">
          {overview.plugins.map((p) => (
            <div key={p.name} className="plugin-card">
              <div className="plugin-head">
                <div className="row" style={{ gap: "var(--space-2)", flexWrap: "wrap" }}>
                  <b>{p.name}</b>
                  {p.version && <span className="muted">v{p.version}</span>}
                  <span className={p.enabled ? "tag ok" : "tag"}>{t(p.enabled ? "settings.active" : "settings.inactive")}</span>
                  <span className="badge">{p.user_installed ? t("settings.userPlugin") : t("settings.builtIn")}</span>
                  <span className="badge">{p.stage}</span>
                </div>
                <button type="button" className="btn btn-sm" onClick={() => selectPlugin(p.name)} disabled={Boolean(p.error)}>
                  {t("common.test")}
                </button>
              </div>
              {p.description && <p className="hint" data-i18n-data>{p.description}</p>}
              <p className="plugin-path mono" title={p.path}>
                {p.path}
              </p>
              {p.error && (
                <div className="callout warn" role="alert">
                  {p.error}
                </div>
              )}
              {overview.pipelines.length > 0 && (
                <div className="plugin-pipelines">
                  {overview.pipelines.map((pipe) => {
                    const checked = p.pipelines.includes(pipe);
                    const key = `${p.name}::${pipe}`;
                    return (
                      <label key={pipe} className="plugin-pipe-toggle">
                        <span>{pipe}</span>
                        <button
                          type="button"
                          className="switch"
                          role="switch"
                          aria-checked={checked}
                          aria-label={t("settings.enablePluginOn", { name: p.name, pipeline: pipe })}
                          disabled={Boolean(p.error) || busyKey === key}
                          onClick={() => void toggle(p.name, pipe, !checked)}
                        />
                      </label>
                    );
                  })}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {overview && overview.plugins.length > 0 && (
        <div className="plugin-tester">
          <div className="plugin-tester-head">
            <b>{t("settings.sandboxTitle")}</b>
            <div className="row" style={{ gap: "var(--space-2)" }}>
              <select
                aria-label={t("settings.pluginToTest")}
                value={testName}
                onChange={(e) => selectPlugin(e.target.value)}
              >
                {overview.plugins.map((p) => (
                  <option key={p.name} value={p.name} disabled={Boolean(p.error)}>
                    {p.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                disabled={!testName || testing}
                onClick={() => void runTest()}
              >
                {testing ? t("settings.running") : t("settings.runSandbox")}
              </button>
            </div>
          </div>

          <div className="plugin-io">
            <label>
              <span className="muted">{t("settings.input")}</span>
              <textarea
                aria-label={t("settings.inputLabel")}
                data-i18n-data
                className="code"
                rows={7}
                spellCheck={false}
                value={sample}
                onChange={(e) => setSample(e.target.value)}
              />
            </label>
            <div className="plugin-out">
              <div className="plugin-out-head">
                <span className="muted">{t("settings.output")}</span>
                {result && (
                  <span className="badge">
                    {result.duration_ms} ms · {result.changed ? t("settings.changed") : t("settings.unchanged")}
                  </span>
                )}
              </div>
              {testErr && (
                <div className="callout warn" role="alert">
                  {testErr}
                </div>
              )}
              <pre className="pre">{result ? result.output : t("settings.runHint")}</pre>
            </div>
          </div>
        </div>
      )}
    </Panel>
  );
}
