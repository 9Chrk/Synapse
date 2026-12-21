import { useCallback, useEffect, useRef, useState } from "react";
import { useSy } from "../../store";
import { Panel } from "../../components/ui";
import type { ScreenProps } from "../../nav";
import { TINTS } from "../search/Search";
import type { Tint } from "../search/EngravingBackground";
import { readPref, writePref } from "../../components/collapse";
import { tourUi } from "../tour/steps";
import { PluginsSection } from "./PluginsSection";
import { CliInstallCard } from "./CliInstallCard";
import { AppearanceSettings } from "./AppearanceSettings";
import { useProfileEditor } from "./useProfileEditor";
import { LanguageSetting } from "./LanguageSetting";
import { UpdatesPanel } from "../updates/UpdatesPanel";
import { useT } from "../../i18n";

/** Réglages : 1) Apparence & Interface, 2) Configuration & Prise en main, 3) Avancé (profil TOML replié par défaut). */
export function Settings({ ascii, setAscii, go }: ScreenProps) {
  const { t, lang } = useT();
  const { b, toast, startTour } = useSy();
  const editor = useProfileEditor();
  const [mutating, setMutating] = useState(false);
  const saving = useRef(false);
  const busy = mutating || editor.busy;
  const [profileVersion, setProfileVersion] = useState(0);
  const [allowUrlFetch, setAllowUrlFetch] = useState(false);
  const [tint, setTint] = useState<Tint>(() => readPref<Tint>("sy.search.tint", "theme"));
  const [autoSyncRemote, setAutoSyncRemote] = useState(false);
  const [launchAtLogin, setLaunchAtLoginState] = useState(false);
  const pickTint = (t: Tint) => {
    setTint(t);
    writePref("sy.search.tint", t);
  };
  useEffect(() => {
    let cancelled = false;
    b?.profileJson?.().then((profile) => {
      if (cancelled) return;
      setAllowUrlFetch(Boolean(profile.app?.allow_url_fetch));
      setAutoSyncRemote(Boolean(profile.app?.auto_sync_remote));
      setLaunchAtLoginState(Boolean(profile.app?.launch_at_login));
    }).catch((e) => { if (!cancelled) toast(String(e), "error"); });
    return () => { cancelled = true; };
  }, [b, toast, profileVersion]);

  /** Empêche deux actions de l’écran de sauvegarder en parallèle des profils contradictoires. */
  const commit = useCallback(async (mutate: () => Promise<boolean | void>) => {
    if (saving.current || editor.busy) return;
    saving.current = true;
    setMutating(true);
    try {
      if (await mutate() !== false) await editor.changed();
    } catch (e) { toast(String(e), "error"); }
    finally { saving.current = false; setMutating(false); }
  }, [editor.busy, editor.changed, toast]);

  /** Active la lecture d’URL uniquement après confirmation par le moteur. */
  const toggleAllowUrlFetch = () => commit(async () => {
    if (!b?.setAllowUrlFetch) return false;
    const saved = await b.setAllowUrlFetch(!allowUrlFetch);
    setAllowUrlFetch(saved);
    toast(t(saved ? "settings.webOn" : "settings.webOff"), "ok");
  });

  /** Reflète le choix appliqué par le système au démarrage. */
  const toggleLaunchAtLogin = () => commit(async () => {
    if (!b?.setLaunchAtLogin) return false;
    const saved = await b.setLaunchAtLogin(!launchAtLogin);
    setLaunchAtLoginState(saved);
    toast(t(saved ? "settings.autostartOn" : "settings.autostartOff"), "ok");
  });

  /** Part d’une lecture fraîche pour conserver les autres réglages du profil. */
  const toggleAutoSyncRemote = () => commit(async () => {
    if (!b?.profileJson || !b?.saveProfileJson) return false;
    const next = !autoSyncRemote;
    const prof = await b.profileJson();
    await b.saveProfileJson({ ...prof, app: { ...prof.app, auto_sync_remote: next } }, prof);
    setAutoSyncRemote(next);
    toast(t(next ? "settings.gitSyncOn" : "settings.gitSyncOff"), "ok");
  });

  const handleExportProfile = async () => {
    try {
      const saved = await b?.exportProfile?.();
      if (saved) toast(t("settings.profileExported", { saved }), "ok");
    } catch (e) {
      toast(String(e), "error");
    }
  };

  /** Un import explicite actualise les interrupteurs, le cache et le texte du profil. */
  const handleImportProfile = () => commit(async () => {
    const loadedPath = await b?.importProfile?.();
    if (!loadedPath) return false;
    setProfileVersion((version) => version + 1);
    toast(t("settings.profileImported", { loadedPath }), "ok");
  });

  return (
    <div className="stack">
      <Panel title={t("settings.appearance")}>
        <div className="settings-rows">
          <LanguageSetting disabled={busy} commit={commit} />
          <AppearanceSettings ascii={ascii} setAscii={setAscii} />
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
              disabled={busy}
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
              disabled={busy}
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
              disabled={busy}
              onClick={toggleLaunchAtLogin}
            />
          </div>
          <div className="setting">
            <div>
              <b>{t("settings.share")}</b>
              <p className="hint">{t("settings.shareHint")}</p>
            </div>
            <div className="row" style={{ gap: "var(--space-2)", flexWrap: "wrap" }}>
              <button className="btn" onClick={handleExportProfile}>
                {t("settings.exportProfile")}
              </button>
              <button className="btn" disabled={busy || editor.dirty} title={editor.dirty ? t("settings.finishDraft") : undefined} onClick={handleImportProfile}>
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

      <UpdatesPanel key={profileVersion} b={b} toast={toast} onSaved={() => void editor.read()} />

      <PluginsSection />

      <Panel title={t("settings.advanced")}>
        <p className="hint" style={{ marginBottom: "var(--space-3)" }}>
          {t("settings.tomlIntro1")} <code>profile.toml</code> {t("settings.tomlIntro2")}
        </p>
        {editor.error && (
          <div className="callout warn" role="alert" style={{ marginBottom: "var(--space-3)" }}>
            {t("settings.profileLoadError")} {editor.error}
          </div>
        )}
        <details className="toml-details" open={Boolean(editor.error || editor.stale) || undefined}>
          <summary>
            {t("settings.showToml")}
          </summary>
          {editor.stale && <div className="callout warn" role="alert">{t("settings.profileConflict")}</div>}
          <div className="row" style={{ justifyContent: "flex-end", marginBottom: "var(--space-2)" }}>
            <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void editor.read(true)}>
              {t(editor.dirty ? "settings.discardDraft" : "settings.reload")}
            </button>
            <button
              className="btn btn-sm btn-primary"
              disabled={!editor.canSave || mutating}
              onClick={async () => { if (await editor.save()) setProfileVersion((version) => version + 1); }}
            >
              {t("settings.validateSave")}
            </button>
          </div>
          <textarea className="code" rows={20} spellCheck={false} readOnly={busy} value={editor.draft} onChange={(e) => editor.setDraft(e.target.value)} aria-label={t("settings.tomlLabel")} />
        </details>
      </Panel>
    </div>
  );
}
