import { useState } from "react";
import { useSy } from "../../store";
import { useT } from "../../i18n";

/** Champ ÉCRITURE SEULE : la clé part au trousseau de l'OS et ne revient jamais à l'interface. */
export function KeyInput({ provider, onSaved }: { provider: string; onSaved?: () => void }) {
  const { t } = useT();
  const { b, toast, refresh } = useSy();
  const [v, setV] = useState("");
  if (import.meta.env.MODE === "offline-demo") return <p className="hint">{t("llm.keyPlaceholder")}</p>;
  return (
    <form
      className="llm-key"
      onSubmit={(e) => {
        e.preventDefault();
        if (!b || !v) return;
        b.setSecret(provider, v)
          .then(() => {
            setV("");
            toast(t("llm.keySaved"), "ok");
            onSaved?.();
            refresh();
          })
          .catch((err) => toast(String(err), "error"));
      }}
    >
      <input
        type="password"
        autoComplete="off"
        spellCheck={false}
        placeholder={t("llm.keyPlaceholder")}
        value={v}
        onChange={(e) => setV(e.target.value)}
        aria-label={t("llm.keyLabel", { provider })}
      />
      <button className="btn btn-sm" disabled={!v}>
        {t("common.save")}
      </button>
    </form>
  );
}
