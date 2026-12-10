import { useCallback, useEffect, useState } from "react";
import type { Backend, StartupRecovery } from "../ipc/api";
import { Logo } from "../brand/Logo";
import { useT, type Key } from "../i18n";

interface Props {
  recovery: StartupRecovery;
  b: Backend | null;
  onRecovered: () => void;
}

const KIND_LABELS: Record<string, Key> = {
  profile_parse: "recovery.kParse",
  profile_invalid: "recovery.kInvalid",
  profile_read: "recovery.kRead",
  queue_open: "recovery.kQueue",
};

/**
 * Vue dédiée de récupération au démarrage (SY-40) :
 * - affiche `kind`, `message` et `profile_path` ;
 * - permet d'éditer et réparer `profile.toml` quand `can_edit_profile` est vrai ;
 * - fournit un diagnostic SQLite sans édition de profil pour `queue_open`.
 */
export function RecoveryView({ recovery, b, onRecovered }: Props) {
  const { t } = useT();
  const [toml, setToml] = useState("");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [saveErr, setSaveErr] = useState<string | null>(null);

  const canEdit = recovery.can_edit_profile && recovery.kind !== "queue_open";

  const loadRaw = useCallback(() => {
    if (!b || !canEdit) return;
    setLoading(true);
    setLoadErr(null);
    b.readRawProfile()
      .then((content) => setToml(content))
      .catch((err) => setLoadErr(String(err)))
      .finally(() => setLoading(false));
  }, [b, canEdit]);

  useEffect(() => {
    loadRaw();
  }, [loadRaw]);

  const repair = async () => {
    if (!b || saving) return;
    setSaving(true);
    setSaveErr(null);
    try {
      await b.repairProfile(toml);
      onRecovered();
    } catch (err) {
      setSaveErr(String(err));
    } finally {
      setSaving(false);
    }
  };

  const title = KIND_LABELS[recovery.kind] ? t(KIND_LABELS[recovery.kind]) : t("recovery.title");

  return (
    <main className="page recovery-view" role="main" aria-labelledby="recovery-title" style={{ maxWidth: 820, margin: "32px auto", padding: "0 20px" }}>
      <header className="row" style={{ gap: 12, alignItems: "center", marginBottom: 16 }}>
        <Logo size={32} />
        <div>
          <span className="eyebrow">{t("recovery.mode")}</span>
          <h1 id="recovery-title" style={{ margin: 0 }}>
            {title}
          </h1>
        </div>
      </header>

      <div className="callout warn" role="alert" style={{ marginBottom: 16 }}>
        <p>
          <b>{t("recovery.type")}</b> <code>{recovery.kind}</code>
        </p>
        <p style={{ marginTop: 6 }}>{recovery.message}</p>
        <p style={{ marginTop: 6 }}>
          <b>{t("recovery.profilePath")}</b> <code>{recovery.profile_path}</code>
        </p>
      </div>

      {recovery.kind === "queue_open" ? (
        <section className="panel" aria-label={t("recovery.queueDiag")}>
          <h2>{t("recovery.queueDiagLabel")}</h2>
          <p>
            {t("recovery.queueIntro")}
          </p>
          <ul>
            <li>{t("recovery.queueCheck1")}</li>
            <li>{t("recovery.queueCheck2")}</li>
            <li>{t("recovery.queueCheck3a")} <code>-wal</code>/<code>-shm</code> {t("recovery.queueCheck3b")}</li>
          </ul>
          <div className="row" style={{ marginTop: 14, gap: 8 }}>
            <button type="button" className="btn btn-primary" onClick={onRecovered}>
              {t("recovery.retryStart")}
            </button>
          </div>
        </section>
      ) : canEdit ? (
        <section className="panel" aria-label={t("recovery.repair")}>
          <h2>{t("recovery.editRaw")}</h2>
          <p className="hint" style={{ marginBottom: 10 }}>
            {t("recovery.repairHint")}
          </p>
          {loadErr && (
            <div className="callout warn" role="alert" style={{ marginBottom: 10 }}>
              {t("recovery.readError")} {loadErr}
            </div>
          )}
          {saveErr && (
            <div className="callout warn" role="alert" style={{ marginBottom: 10 }}>
              {t("recovery.repairFailed")} {saveErr}
            </div>
          )}
          <label htmlFor="recovery-profile-toml" style={{ display: "block", marginBottom: 6 }}>
            {t("recovery.contentOf")} <code>{recovery.profile_path}</code>
          </label>
          <textarea
            id="recovery-profile-toml"
            rows={18}
            spellCheck={false}
            disabled={loading || saving}
            value={toml}
            onChange={(e) => setToml(e.target.value)}
            style={{ width: "100%", fontFamily: "var(--font-mono)", fontSize: 12.5, lineHeight: 1.5 }}
          />
          <div className="row" style={{ marginTop: 12, gap: 8 }}>
            <button type="button" className="btn btn-primary" disabled={loading || saving} onClick={() => void repair()}>
              {saving ? "Enregistrement…" : t("recovery.saveRestart")}
            </button>
            <button type="button" className="btn" disabled={loading || saving} onClick={loadRaw}>
              {t("recovery.reload")}
            </button>
          </div>
        </section>
      ) : (
        <section className="panel" aria-label={t("recovery.actions")}>
          <p>{t("recovery.actionsHint")}</p>
          <div className="row" style={{ marginTop: 12 }}>
            <button type="button" className="btn btn-primary" onClick={onRecovered}>
              {t("recovery.retryStart")}
            </button>
          </div>
        </section>
      )}
    </main>
  );
}
