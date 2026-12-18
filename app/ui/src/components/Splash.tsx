import { useEffect, useRef, useState } from "react";
import { Dither } from "../ascii/Dither";
import { Logo } from "../brand/Logo";
import { useSy } from "../store";
import { bootSteps, SLOW_MS, SPLASH_GUARD_MS, stamp } from "./splashSequence";
import "./splash.css";
import { useT } from "../i18n";

const EXIT_MS = 220;

const reducedMotion = () => typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Affiche le journal horodaté du démarrage, sans durée minimale de présentation.
 * sortie immédiate dès que le moteur et les coffres sont prêts.
 */
export function Splash() {
  const { t } = useT();
  const { b, status, ready } = useSy();
  const [reduced] = useState(reducedMotion);
  const [out, setOut] = useState(false);
  const [gone, setGone] = useState(false);
  const [slow, setSlow] = useState(false);
  const t0 = useRef(performance.now());
  const marks = useRef(new Map<string, number>());

  const steps = bootSteps({
    core: !!b,
    vaults: status ? status.vaults.length : null,
    ready,
    pendingJobs: status?.pending_jobs ?? 0,
    providers: status ? status.providers.filter((p) => p.enabled).length : 0,
  }, t);
  for (const s of steps) if (s.done && !marks.current.has(s.key)) marks.current.set(s.key, performance.now() - t0.current);
  const doneCount = steps.filter((s) => s.done).length;
  const allDone = doneCount === steps.length;
  const cur = steps.findIndex((s) => !s.done);

  useEffect(() => {
    const guard = setTimeout(() => setOut(true), SPLASH_GUARD_MS); // ne jamais bloquer l'app
    const lag = setTimeout(() => setSlow(true), SLOW_MS);
    return () => {
      clearTimeout(guard);
      clearTimeout(lag);
    };
  }, []);

  useEffect(() => {
    if (!allDone) return;
    setOut(true);
  }, [allDone]);

  useEffect(() => {
    if (!out) return;
    const id = setTimeout(() => setGone(true), reduced ? 0 : EXIT_MS);
    return () => clearTimeout(id);
  }, [out, reduced]);

  if (gone) return null;
  const readyAt = allDone ? Math.max(...steps.map((s) => marks.current.get(s.key) ?? 0)) : null;
  return (
    <div
      className={`splash${out ? " out" : ""}${reduced ? " still" : ""}`}
      role="progressbar"
      aria-label={t("splash.starting")}
      aria-valuemin={0}
      aria-valuemax={steps.length}
      aria-valuenow={doneCount}
      aria-valuetext={allDone ? t("splash.ready") : steps[cur]?.label}
    >
      <Dither active={false} />
      <div className="splash-stage">
        <div className="splash-mark" aria-hidden="true">
          <Logo size={48} />
        </div>
        <div className="splash-name">Synapse</div>
        <ol className="splash-log" aria-hidden="true">
          {steps.map((s, i) =>
            s.done || i === cur ? (
              <li key={s.key} className={s.done ? "done" : "cur"}>
                <span className="ts">{s.done ? stamp(marks.current.get(s.key) ?? 0) : "·······"}</span>
                <span className="st">{s.done ? "◆" : "◇"}</span>
                <span className="lb">{s.label}</span>
                <span className="in">{s.done ? s.info : slow ? t("splash.wait") : <span className="caret" />}</span>
              </li>
            ) : null,
          )}
          {readyAt !== null && (
            <li className="ok">
              <span className="ts">{stamp(readyAt)}</span>
              <span className="st">◈</span>
              <span className="lb">{t("splash.readyLower")}</span>
              <span className="in" />
            </li>
          )}
        </ol>
      </div>
    </div>
  );
}
