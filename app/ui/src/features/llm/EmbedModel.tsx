import { useEffect, useState } from "react";
import type { Backend, LlmDetection } from "../../ipc/api";
import { Panel } from "../../components/ui";
import { useT } from "../../i18n";

interface Props {
  b: Backend | null;
  /** Valeur courante du profil (`app.embed_model`). */
  current?: string;
  /** Détection locale : propose les modèles Ollama installés en un clic. */
  det: LlmDetection | null;
  toast: (msg: string, kind?: "info" | "warn" | "error" | "ok") => void;
  /** Appelé après enregistrement pour recharger le profil. */
  onSaved: () => void;
}

/** Réglage de la recherche hybride : modèle d'embeddings local (Ollama) ou plein texte seul. */
export function EmbedModel({ b, current, det, toast, onSaved }: Props) {
  const { t } = useT();
  const [draft, setDraft] = useState(current ?? "");
  const [busy, setBusy] = useState(false);
  useEffect(() => setDraft(current ?? ""), [current]);

  if (!b || typeof b.setEmbedModel !== "function") return null;
  /** Enregistre le modèle (`null` : plein texte seul), puis prévient et recharge le profil. */
  const save = (value: string | null) => {
    setBusy(true);
    b.setEmbedModel!(value)
      .then((saved) => {
        setDraft(saved ?? "");
        toast(saved ? t("llm.embedHybrid", { saved }) : t("llm.embedFts"), "ok");
        onSaved();
      })
      .catch((e) => toast(String(e), "error"))
      .finally(() => setBusy(false));
  };
  const suggestions = (det?.ollama.models ?? []).filter((m) => /embed|bge|e5|minilm/i.test(m));

  return (
    <Panel title={t("llm.semanticSearch")} help="recherche-hybride">
      <p className="hint">
        {t("llm.embedIntro1")} <code>nomic-embed-text</code>{t("llm.embedIntro2")}
      </p>
      <form
        className="row llm-embed-form"
        onSubmit={(ev) => {
          ev.preventDefault();
          save(draft.trim() || null);
        }}
      >
        <input id="embed-model" aria-label={t("llm.embedModel")} value={draft} onChange={(ev) => setDraft(ev.target.value)} placeholder="nomic-embed-text" spellCheck={false} disabled={busy} />
        <button type="submit" className="btn btn-sm btn-primary" disabled={busy || draft.trim() === (current ?? "")}>
          {t("common.save")}
        </button>
        {current && (
          <button type="button" className="btn btn-sm" disabled={busy} onClick={() => save(null)}>
            {t("llm.ftsOnly")}
          </button>
        )}
      </form>
      <Suggestions models={suggestions} current={current} busy={busy} onPick={save} />
    </Panel>
  );
}

/** Pastilles des modèles d'embeddings détectés dans Ollama (choix en un clic). */
function Suggestions({ models, current, busy, onPick }: { models: string[]; current?: string; busy: boolean; onPick: (m: string) => void }) {
  const { t } = useT();
  if (models.length === 0) return null;
  return (
    <div className="chips" aria-label={t("llm.embedDetected")}>
      {models.map((m) => (
        <button key={m} type="button" className={`chip${current === m ? " on" : ""}`} aria-pressed={current === m} disabled={busy} onClick={() => onPick(m)}>
          {m}
        </button>
      ))}
    </div>
  );
}
