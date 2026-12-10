import { useEffect, useState } from "react";
import { useSy } from "../../store";
import { Panel } from "../../components/ui";
import type { ScreenProps } from "../../nav";
import { TINTS } from "../search/Search";
import type { Tint } from "../search/EngravingBackground";
import { readPref, writePref } from "../../components/collapse";
import { tourUi } from "../tour/steps";
import { PluginsSection } from "./PluginsSection";
import { CliInstallCard } from "./CliInstallCard";
import { LanguageSetting } from "./LanguageSetting";
import { UpdatesPanel } from "../updates/UpdatesPanel";
import { useT } from "../../i18n";

/** Réglages : 1) Apparence & Interface, 2) Configuration & Prise en main, 3) Avancé (profil TOML replié par défaut). */
export function Settings({ ascii, setAscii, liquidGlass = false, setLiquidGlass, go }: ScreenProps) {
  const { t, lang } = useT();
  const { b, toast, refresh, startTour } = useSy();
  const [toml, setToml] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [allowUrlFetch, setAllowUrlFetch] = useState(false);
  const [tint, setTint] = useState<Tint>(() => readPref<Tint>("sy.search.tint", "theme"));
  const [autoSyncRemote, setAutoSyncRemote] = useState(false);
  const [launchAtLogin, setLaunchAtLoginState] = useState(false);
  const pickTint = (t: Tint) => {
    setTint(t);
    writePref("sy.search.tint", t);
  };
  useEffect(() => {
    if (!b) return;
    let cancelled = false;
    setLoaded(false);
    setLoadError(null);
    b.getProfile()
      .then((text) => {
        if (cancelled) return;
        setToml(text);
        setLoaded(true);
      })
      .catch((e) => {
        if (cancelled) return;
        setLoadError(String(e));
        toast(String(e), "error");
      });
    b.profileJson?.()
      .then((prof) => {
        if (!cancelled) {
          setAllowUrlFetch(Boolean(prof.app?.allow_url_fetch));
          setAutoSyncRemote(Boolean(prof.app?.auto_sync_remote));
          setLaunchAtLoginState(Boolean(prof.app?.launch_at_login));
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [b, toast]);

  const toggleAllowUrlFetch = () => {
    if (!b || typeof b.setAllowUrlFetch !== "function") return;
    const next = !allowUrlFetch;
    b.setAllowUrlFetch(next)
      .then((saved) => {
        setAllowUrlFetch(saved);
        if (typeof b.getProfile === "function") {
          b.getProfile().then((text) => setToml(text)).catch(() => {});
        }
        toast(saved ? t("settings.webOn") : t("settings.webOff"), "ok");
        refresh();
      })
      .catch((e) => toast(String(e), "error"));
  };

  const canSave = loaded && !loadError && toml.trim().length > 0;
  const toggleLaunchAtLogin = async () => {
    const next = !launchAtLogin;
    try {
      const saved = await b?.setLaunchAtLogin?.(next);
      setLaunchAtLoginState(saved ?? next);
      toast(next ? t("settings.autostartOn") : t("settings.autostartOff"), "ok");
      refresh();
    } catch (e) {
      toast(String(e), "error");
    }
  };

  const toggleAutoSyncRemote = async () => {
    if (!b?.profileJson || !b?.saveProfileJson) return;
    const next = !autoSyncRemote;
    try {
      const prof = await b.profileJson();
      await b.saveProfileJson({ ...prof, app: { ...prof.app, auto_sync_remote: next } });
      setAutoSyncRemote(next);
      toast(next ? t("settings.gitSyncOn") : t("settings.gitSyncOff"), "ok");
      refresh();
    } catch (e) {
      toast(String(e), "error");
    }
  };

  const handleExportProfile = async () => {
    try {
      const saved = await b?.exportProfile?.();
      if (saved) toast(t("settings.profileExported", { saved }), "ok");
    } catch (e) {
      toast(String(e), "error");
    }
  };

  const handleImportProfile = async () => {
    try {
      const loadedPath = await b?.importProfile?.();
      if (!loadedPath) return;
      const nextToml = await b?.getProfile();
      if (typeof nextToml === "string") setToml(nextToml);
      toast(t("settings.profileImported", { loadedPath }), "ok");
      refresh();
    } catch (e) {
      toast(String(e), "error");
    }
  };

  return (
    <div className="stack">
      <Panel title={t("settings.appearance")}>
        <div className="settings-rows">
          <LanguageSetting />
          <div className="setting">
            <div>
              <b>{t("settings.liquid")}</b>
              <p className="hint">
                {t("settings.liquidHint")}
              </p>
            </div>
            <button
              className="switch"
              role="switch"
              aria-checked={liquidGlass}
              aria-label={t("settings.liquid")}
              onClick={() => setLiquidGlass?.(!liquidGlass)}
            />
          </div>
          <div className="setting">
            <div>
              <b>{t("settings.ascii")}</b>
              <p className="hint">{t("settings.asciiHint")}</p>
            </div>
            <button className="switch" role="switch" aria-checked={ascii} aria-label={t("settings.ascii")} onClick={() => setAscii(!ascii)} />
          </div>
          <div className="setting">
            <div>
              <b>{t("settings.engraving")}</b>
              <p className="hint">{t("settings.engravingHint")}</p>
            </div>
            <div className="segmented" role="group" aria-label={t("settings.engravingTint")}>
              {TINTS.map(([id, label]) => (
                <button key={id} aria-pressed={tint === id} onClick={() => pickTint(id)}>
                  {t(label)}
                </button>
              ))}
            </div>
          </div>
        </div>
      </Panel>

      <Panel title={t("settings.setup")} tour="tour-restart">
        <div className="settings-rows">
          <div className="setting">
            <div>
              <b>{t("settings.webCapture")}</b>
              <p className="hint">
                {t("settings.webCaptureHint")}
              </p>
            </div>
            <button
              className="switch"
              role="switch"
              aria-checked={allowUrlFetch}
              aria-label={t("settings.webCapture")}
              onClick={toggleAllowUrlFetch}
            />
          </div>
          <div className="setting">
            <div>
              <b>{t("settings.gitSync")}</b>
              <p className="hint">
                {t("settings.gitSyncHint")}
              </p>
            </div>
            <button
              className="switch"
              role="switch"
              aria-checked={autoSyncRemote}
              aria-label={t("settings.gitSync")}
              onClick={toggleAutoSyncRemote}
            />
          </div>
          <div className="setting">
            <div>
              <b>{t("settings.autostart")}</b>
              <p className="hint">
                {t("settings.autostartHint")}
              </p>
            </div>
            <button
              className="switch"
              role="switch"
              aria-checked={launchAtLogin}
              aria-label={t("settings.autostart")}
              onClick={toggleLaunchAtLogin}
            />
          </div>
          <div className="setting">
            <div>
              <b>{t("settings.share")}</b>
              <p className="hint">{t("settings.shareHint")}</p>
            </div>
            <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
              <button className="btn" onClick={handleExportProfile}>
                {t("settings.exportProfile")}
              </button>
              <button className="btn" onClick={handleImportProfile}>
                {t("settings.importProfile")}
              </button>
            </div>
          </div>
          <div className="setting">
            <div>
              <b>{t("settings.wizard")}</b>
              <p className="hint">
                {t("settings.wizardHint")}
              </p>
            </div>
            <button className="btn btn-primary" onClick={() => go("onboarding")}>
              {t("settings.launch")}
            </button>
          </div>
          <div className="setting">
            <div>
              <b>{t("settings.guide")}</b>
              <p className="hint">{t("settings.guideHint")}</p>
            </div>
            <button className="btn" onClick={() => go("howto")}>
              {t("settings.howto")}
            </button>
          </div>
          <div className="setting">
            <div>
              <b>{t("settings.tour")}</b>
              <p className="hint">{t("settings.tourHint")}</p>
            </div>
            <button className="btn" onClick={startTour}>
              {tourUi(lang).restart}
            </button>
          </div>
        </div>
      </Panel>

      <CliInstallCard b={b} toast={toast} />

      <UpdatesPanel b={b} toast={toast} />

      <PluginsSection />

      <Panel title={t("settings.advanced")}>
        <p className="hint" style={{ marginBottom: 10 }}>
          {t("settings.tomlIntro1")} <code>profile.toml</code> {t("settings.tomlIntro2")}
        </p>
        {loadError && (
          <div className="callout warn" role="alert" style={{ marginBottom: 10 }}>
            {t("settings.profileLoadError")} {loadError}
          </div>
        )}
        <details className="toml-details" open={Boolean(loadError)}>
          <summary>
            {t("settings.showToml")}
          </summary>
          <div className="row" style={{ justifyContent: "flex-end", marginBottom: 8 }}>
            <button
              className="btn btn-sm btn-primary"
              disabled={!canSave}
              onClick={() =>
                b!
                  .saveProfile(toml)
                  .then(() => (toast(t("settings.profileSaved"), "ok"), refresh()))
                  .catch((e) => toast(String(e), "error"))
              }
            >
              {t("settings.validateSave")}
            </button>
          </div>
          <textarea className="code" rows={20} spellCheck={false} value={toml} onChange={(e) => setToml(e.target.value)} aria-label={t("settings.tomlLabel")} />
        </details>
      </Panel>
    </div>
  );
}
