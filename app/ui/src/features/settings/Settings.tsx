import { useEffect, useState } from "react";
import { useSy } from "../../store";
import { Panel } from "../../components/ui";
import type { ScreenProps } from "../../nav";
import { TINTS } from "../search/Search";
import type { Tint } from "../search/EngravingBackground";
import { readPref, writePref } from "../../components/collapse";
import { TOUR_UI } from "../tour/steps";
import { PluginsSection } from "./PluginsSection";
import { CliInstallCard } from "./CliInstallCard";
import { LanguageSetting } from "./LanguageSetting";
import { UpdatesPanel } from "../updates/UpdatesPanel";

/** Réglages : 1) Apparence & Interface, 2) Configuration & Prise en main, 3) Avancé (profil TOML replié par défaut). */
export function Settings({ ascii, setAscii, liquidGlass = false, setLiquidGlass, go }: ScreenProps) {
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
        toast(saved ? "Capture Web HTTPS activée (SSRF gardée, auditée)" : "Capture Web HTTPS désactivée", "ok");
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
      toast(next ? "Lancement au démarrage activé" : "Lancement au démarrage désactivé", "ok");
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
      toast(next ? "Synchro Git distante automatique activée" : "Synchro Git distante automatique coupée", "ok");
      refresh();
    } catch (e) {
      toast(String(e), "error");
    }
  };

  const handleExportProfile = async () => {
    try {
      const saved = await b?.exportProfile?.();
      if (saved) toast(`Profil exporté : ${saved}`, "ok");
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
      toast(`Profil importé : ${loadedPath}`, "ok");
      refresh();
    } catch (e) {
      toast(String(e), "error");
    }
  };

  return (
    <div className="stack">
      <Panel title="Apparence et interface">
        <div className="settings-rows">
          <LanguageSetting />
          <div className="setting">
            <div>
              <b>Liquid Glass (Apple)</b>
              <p className="hint">
                Surfaces en verre translucide façon macOS, reflets spéculaires et barres flottantes. Désactivé par défaut ; respecte « Réduire la transparence ».
              </p>
            </div>
            <button
              className="switch"
              role="switch"
              aria-checked={liquidGlass}
              aria-label="Liquid Glass (Apple)"
              onClick={() => setLiquidGlass?.(!liquidGlass)}
            />
          </div>
          <div className="setting">
            <div>
              <b>Fond ASCII animé</b>
              <p className="hint">Réagit à la souris et à l'activité. S'arrête fenêtre masquée et respecte « réduire les animations ».</p>
            </div>
            <button className="switch" role="switch" aria-checked={ascii} aria-label="Fond ASCII animé" onClick={() => setAscii(!ascii)} />
          </div>
          <div className="setting">
            <div>
              <b>Gravure de la Recherche</b>
              <p className="hint">Teinte du fond gravé en ASCII derrière la barre de recherche.</p>
            </div>
            <div className="segmented" role="group" aria-label="Teinte de la gravure">
              {TINTS.map(([id, label]) => (
                <button key={id} aria-pressed={tint === id} onClick={() => pickTint(id)}>
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </Panel>

      <Panel title="Configuration et prise en main" tour="tour-restart">
        <div className="settings-rows">
          <div className="setting">
            <div>
              <b>Capture Web (URL HTTPS)</b>
              <p className="hint">
                Autorise la capture d'articles Web depuis Déposer ou la CLI (opt-in, HTTPS seul, garde-fou SSRF strict et journalisé dans Audit).
              </p>
            </div>
            <button
              className="switch"
              role="switch"
              aria-checked={allowUrlFetch}
              aria-label="Capture Web (URL HTTPS)"
              onClick={toggleAllowUrlFetch}
            />
          </div>
          <div className="setting">
            <div>
              <b>Synchronisation Git distante automatique</b>
              <p className="hint">
                Au démarrage puis toutes les 20 minutes, tire et pousse les coffres autorisés (« Synchroniser avec origin », hors contenu secret).
              </p>
            </div>
            <button
              className="switch"
              role="switch"
              aria-checked={autoSyncRemote}
              aria-label="Synchronisation Git distante automatique"
              onClick={toggleAutoSyncRemote}
            />
          </div>
          <div className="setting">
            <div>
              <b>Lancer au démarrage (minimisé dans la barre de menus)</b>
              <p className="hint">
                Démarre Synapse en arrière-plan à l'ouverture de session pour absorber les captures et dossiers suivis sans ouvrir la fenêtre.
              </p>
            </div>
            <button
              className="switch"
              role="switch"
              aria-checked={launchAtLogin}
              aria-label="Lancer au démarrage (minimisé dans la barre de menus)"
              onClick={toggleLaunchAtLogin}
            />
          </div>
          <div className="setting">
            <div>
              <b>Partager ou restaurer la configuration</b>
              <p className="hint">Exporte ou importe un profil complet au format TOML, sans aucune clé API (les secrets restent dans le trousseau OS).</p>
            </div>
            <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
              <button className="btn" onClick={handleExportProfile}>
                Exporter mon profil (sans secrets)
              </button>
              <button className="btn" onClick={handleImportProfile}>
                Importer un profil
              </button>
            </div>
          </div>
          <div className="setting">
            <div>
              <b>Assistant de configuration</b>
              <p className="hint">
                Refais le questionnaire pour régénérer tes coffres, règles et modèles selon ton usage. Ton profil actuel reste intact jusqu'à validation.
              </p>
            </div>
            <button className="btn btn-primary" onClick={() => go("onboarding")}>
              Lancer ✦
            </button>
          </div>
          <div className="setting">
            <div>
              <b>Guide d'utilisation</b>
              <p className="hint">Comprendre en un coup d'œil comment Synapse ingère, aiguille et écrit dans tes coffres.</p>
            </div>
            <button className="btn" onClick={() => go("howto")}>
              Comment ça marche
            </button>
          </div>
          <div className="setting">
            <div>
              <b>Visite interactive de l'interface</b>
              <p className="hint">Tour guidé étape par étape pour retrouver où se trouve chaque écran (quittable avec Échap).</p>
            </div>
            <button className="btn" onClick={startTour}>
              {TOUR_UI.restart}
            </button>
          </div>
        </div>
      </Panel>

      <CliInstallCard b={b} toast={toast} />

      <UpdatesPanel b={b} toast={toast} />

      <PluginsSection />

      <Panel title="Avancé — Profil TOML">
        <p className="hint" style={{ marginBottom: 10 }}>
          Édition directe de <code>profile.toml</code> (aucun secret stocké ici : les clés API restent dans le trousseau de l'OS).
        </p>
        {loadError && (
          <div className="callout warn" role="alert" style={{ marginBottom: 10 }}>
            Impossible de charger le profil : {loadError}
          </div>
        )}
        <details className="toml-details" open={Boolean(loadError)}>
          <summary>
            Afficher l'éditeur TOML brut
          </summary>
          <div className="row" style={{ justifyContent: "flex-end", marginBottom: 8 }}>
            <button
              className="btn btn-sm btn-primary"
              disabled={!canSave}
              onClick={() =>
                b!
                  .saveProfile(toml)
                  .then(() => (toast("Profil enregistré et validé", "ok"), refresh()))
                  .catch((e) => toast(String(e), "error"))
              }
            >
              Valider et enregistrer
            </button>
          </div>
          <textarea className="code" rows={20} spellCheck={false} value={toml} onChange={(e) => setToml(e.target.value)} aria-label="Profil TOML" />
        </details>
      </Panel>
    </div>
  );
}
