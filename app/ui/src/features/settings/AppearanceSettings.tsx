import { useAppearance } from "../../design/appearance";
import { useT } from "../../i18n";
import type { ScreenProps } from "../../nav";

/** Thème et intensité des deux textures, propres à ce poste. */
export function AppearanceSettings({ ascii, setAscii }: Pick<ScreenProps, "ascii" | "setAscii">) {
  const appearance = useAppearance();
  const { t } = useT();
  return (
    <>
      <div className="setting">
        <b>{t("settings.theme")}</b>
        <div className="segmented" role="group" aria-label={t("settings.theme")}>
          {(["dark", "light"] as const).map((theme) => (
            <button key={theme} aria-pressed={appearance.theme === theme} onClick={() => appearance.update({ theme })}>
              <span className={"theme-sample " + theme} aria-hidden="true" />
              {t(theme === "dark" ? "settings.dark" : "settings.light")}
            </button>
          ))}
        </div>
      </div>
      <div className="setting">
        <div><b>{t("settings.ascii")}</b><p className="hint">{t("settings.asciiHint")}</p></div>
        <button className="switch" role="switch" aria-checked={ascii} aria-label={t("settings.ascii")} onClick={() => setAscii(!ascii)} />
      </div>
      {(["dither", "grain"] as const).map((id) => (
        <label className="setting" key={id}>
          <b>{t(id === "dither" ? "settings.dither" : "settings.grain")}</b>
          <span className="texture-range">
            <input type="range" min="0" max="100" step="5" disabled={!ascii} value={appearance[id]}
              aria-label={t(id === "dither" ? "settings.dither" : "settings.grain")}
              onChange={(e) => appearance.update({ [id]: e.currentTarget.valueAsNumber })} />
            <output>{appearance[id]} %</output>
          </span>
        </label>
      ))}
    </>
  );
}
