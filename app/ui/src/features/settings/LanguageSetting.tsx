import { useT, translate, type Lang } from "../../i18n";
import { useSy } from "../../store";

const LANGS: [Lang, string][] = [
  ["fr", "Français"],
  ["en", "English"],
];

/** Réglages › Langue : bascule `profile.app.language` (fr / en), appliquée aussitôt à l'interface. */
export function LanguageSetting({ disabled, commit }: {
  disabled?: boolean;
  commit?: (mutate: () => Promise<void>) => Promise<void>;
} = {}) {
  const { b, toast, setCachedProfile, ready } = useSy();
  const { t, lang } = useT();

  /** Enregistre la langue dans le profil puis met à jour le cache (l'interface se retraduit). */
  const pick = async (next: Lang) => {
    if (next === lang || !b?.profileJson || !b?.saveProfileJson) return;
    const save = async () => {
      const prof = await b.profileJson();
      const saved = { ...prof, app: { ...prof.app, language: next } };
      await b.saveProfileJson(saved, prof);
      setCachedProfile?.(saved);
      toast(translate(next, "settings.languageSaved"), "ok");
    };
    try { await (commit ? commit(save) : save()); } catch (e) {
      toast(String(e), "error");
    }
  };

  return (
    <div className="setting">
      <div>
        <b>{t("settings.language")}</b>
        <p className="hint">{t("settings.languageHint")}</p>
      </div>
      <div className="segmented" role="group" aria-label={t("settings.language")}>
        {LANGS.map(([id, label]) => (
          <button key={id} type="button" disabled={disabled || ready === false || !b?.profileJson || !b.saveProfileJson} lang={id} translate="no" aria-pressed={lang === id} onClick={() => pick(id)}>
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}
