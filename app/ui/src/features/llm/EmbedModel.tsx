import { useEffect, useState } from "react";
import type { Backend, LlmDetection } from "../../ipc/api";
import { Panel } from "../../components/ui";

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
        toast(saved ? `Recherche hybride avec « ${saved} » : lance une réindexation pour calculer les embeddings.` : "Recherche en plein texte seul.", "ok");
        onSaved();
      })
      .catch((e) => toast(String(e), "error"))
      .finally(() => setBusy(false));
  };
  const suggestions = (det?.ollama.models ?? []).filter((m) => /embed|bge|e5|minilm/i.test(m));

  return (
    <Panel title="Recherche sémantique" help="recherche-hybride">
      <p className="hint">
        Un modèle d'embeddings local (Ollama, ex. <code>nomic-embed-text</code>) active la recherche hybride : plein texte et sens fusionnés. Sans modèle, la recherche reste en plein texte. Rien ne quitte ta machine.
      </p>
      <form
        className="row"
        onSubmit={(ev) => {
          ev.preventDefault();
          save(draft.trim() || null);
        }}
      >
        <input id="embed-model" aria-label="Modèle d'embeddings" value={draft} onChange={(ev) => setDraft(ev.target.value)} placeholder="nomic-embed-text" spellCheck={false} disabled={busy} />
        <button type="submit" className="btn btn-sm btn-primary" disabled={busy || draft.trim() === (current ?? "")}>
          Enregistrer
        </button>
        {current && (
          <button type="button" className="btn btn-sm" disabled={busy} onClick={() => save(null)}>
            Plein texte seul
          </button>
        )}
      </form>
      <Suggestions models={suggestions} current={current} busy={busy} onPick={save} />
    </Panel>
  );
}

/** Pastilles des modèles d'embeddings détectés dans Ollama (choix en un clic). */
function Suggestions({ models, current, busy, onPick }: { models: string[]; current?: string; busy: boolean; onPick: (m: string) => void }) {
  if (models.length === 0) return null;
  return (
    <div className="chips" aria-label="Modèles d'embeddings détectés">
      {models.map((m) => (
        <button key={m} type="button" className={`chip${current === m ? " on" : ""}`} aria-pressed={current === m} disabled={busy} onClick={() => onPick(m)}>
          {m}
        </button>
      ))}
    </div>
  );
}
