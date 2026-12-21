// Écran Machine (lot E1) : état thermique, charge CPU, profil de régulation et bridage appliqué.
import { useCallback, useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import type { ScreenProps } from "../../nav";
import type { ThermalMode, ThermalStatus } from "../../ipc/api";
import { Panel } from "../../components/ui";
import { Icon } from "../../components/Icon";
import { useSy } from "../../store";
import {
  arcDash,
  arcPath,
  barHeight,
  clampPct,
  formatCooldown,
  gaugeTicks,
  HISTORY_CAP,
  LEVEL,
  loadTone,
  MODES,
  modeLabel,
  POLL_MS,
  powerLabel,
  powerTone,
  pushCapped,
  REGIME,
  type Tone,
} from "./model";
import "./machine.css";
import { useT } from "../../i18n";

interface Point {
  id: number;
  pct: number | null;
}

const GAUGE = { cx: 120, cy: 122, r: 90 };
const TICKS = gaugeTicks(GAUGE, 20, 5);
const ARC = arcPath(GAUGE);

const tone = (t: Tone) => `mc-tone-${t}`;
/** Pastille d'état assortie à la tonalité (le texte du libellé porte l'état : jamais la couleur seule). */
const TAG: Record<Tone, string> = { ok: "tag-ok", warn: "tag-warn", danger: "tag-danger", accent: "tag-accent", muted: "" };
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Mesure l’ordinateur et applique le profil choisi sans inventer de télémétrie. */
export function Machine(_: ScreenProps) {
  const { t, locale } = useT();
  const { b, toast } = useSy();
  const [st, setSt] = useState<ThermalStatus | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [hist, setHist] = useState<Point[]>([]);
  const [busy, setBusy] = useState<ThermalMode | null>(null);
  const seq = useRef(0);

  const record = useCallback((s: ThermalStatus) => {
    setSt(s);
    setErr(null);
    const pct = clampPct(s.sample?.cpu_load ?? s.cpu_load_smoothed);
    setHist((h) => pushCapped(h, { id: seq.current++, pct }, HISTORY_CAP));
  }, []);

  useEffect(() => {
    if (!b) return;
    let alive = true;
    let inflight = false;
    const tick = async () => {
      if (inflight) return;
      inflight = true;
      try {
        const s = await b.thermalStatus();
        if (alive) record(s);
      } catch (e) {
        if (alive) setErr(String(e));
      } finally {
        inflight = false;
      }
    };
    void tick();
    const id = window.setInterval(tick, POLL_MS);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [b, record]);

  const choose = async (mode: ThermalMode) => {
    if (!b || busy || st?.mode === mode) return;
    setBusy(mode);
    try {
      const s = await b.setThermalMode(mode);
      setSt(s);
      toast(t("machine.profileApplied", { mode: modeLabel(mode, t), regime: t(REGIME[s.regime].label).toLowerCase(), reason: s.reason }), "ok");
    } catch (e) {
      toast(t("machine.profileFailed", { v0: String(e) }), "error");
    } finally {
      setBusy(null);
    }
  };

  const load = clampPct(st?.cpu_load_smoothed ?? st?.sample?.cpu_load ?? null);
  const dash = arcDash(GAUGE, load);
  const lt = loadTone(load);
  const sample = st?.sample ?? null;
  const level = LEVEL[sample?.thermal ?? "unknown"];
  const regime = st ? REGIME[st.regime] : null;
  const th = st?.throttle;
  const pad = Math.max(0, HISTORY_CAP - hist.length);

  return (
    <div className="stack mc">
      <p className="mc-intro">{t("machine.intro")}</p>
      {err && <p className="hint mc-tone-danger" role="alert">{t("machine.probeDown")} {err}</p>}

      <Panel title={t("machine.instrument")} actions={<span className="mc-live" aria-hidden="true">● {POLL_MS / 1000} s</span>}>
        <div className="mc-hero">
          <figure className="mc-gauge" aria-label={load == null ? t("machine.cpuUnknown") : t("machine.cpuSmoothed", { v0: Math.round(load) })}>
            <svg viewBox="0 0 240 136" role="img" aria-hidden="true">
              {TICKS.map((t) => (
                <line key={t.pct} x1={t.x1} y1={t.y1} x2={t.x2} y2={t.y2} className={t.major ? "mc-tick major" : "mc-tick"} />
              ))}
              <path d={ARC} className="mc-track" />
              <path
                d={ARC}
                className={`mc-fill ${tone(lt)}`}
                style={{ strokeDasharray: dash.dasharray, strokeDashoffset: dash.dashoffset }}
              />
            </svg>
            <figcaption className="stat mc-readout">
              <span className={`v ${load != null && lt !== "accent" ? tone(lt) : ""}`}>
                {load == null ? "—" : Math.round(load)}
                <small>%</small>
              </span>
              <span className="l">{t("machine.cpuLoad")}</span>
              <span className="d">{t("machine.smoothedRaw")} {sample?.cpu_load == null ? "—" : `${Math.round(sample.cpu_load)} %`}</span>
            </figcaption>
          </figure>

          <div className="mc-tiles">
            <div className="stat">
              <span className="l">{t("machine.thermal")}</span>
              <span className={`v ${tone(level.tone)}`}>{t(level.label)}</span>
              <span className="d">{t(level.note)}</span>
            </div>
            <div className="stat">
              <span className="l">{t("machine.power")}</span>
              <span className={`v ${tone(sample ? powerTone(sample.power, sample.battery_percent) : "muted")}`}>
                {sample ? powerLabel(sample.power, sample.battery_percent, t) : "—"}
              </span>
              <span className="d">{sample?.power === "battery" ? t("machine.sample15") : t("machine.sample5")}</span>
            </div>
            <div className="stat">
              <span className="l">{t("machine.cores")}</span>
              <span className="v">{sample?.logical_cores ?? "—"}</span>
              <span className="d">{t("machine.seenByOs")}</span>
            </div>
            <div className="stat">
              <span className="l">{t("machine.regime")}</span>
              <span className={`v ${regime ? tone(regime.tone) : ""}`}>{regime ? t(regime.label) : "—"}</span>
              <span className="d">{regime ? t(regime.note) : t("machine.waitingProbe")}</span>
            </div>
          </div>
        </div>

        <div className="mc-history">
          <div className="row mc-history-head">
            <span className="mc-label">{t("machine.cpuHistory")}</span>
            <span className="hint">{hist.length} × {POLL_MS / 1000} {t("machine.recentRight")}</span>
          </div>
          <span className="dots mc-dots" aria-label={t("machine.cpuHistoryLabel", { v0: hist.length })} role="img">
            {Array.from({ length: pad }, (_, i) => (
              <i key={`p${i}`} className="cold mc-pad" style={{ "--h": 0 } as CSSProperties} />
            ))}
            {hist.map((p) => (
              <i
                key={p.id}
                className={p.pct == null ? "cold" : p.pct >= 85 ? "mc-hot" : undefined}
                style={{ "--h": barHeight(p.pct) } as CSSProperties}
                title={p.pct == null ? t("machine.unknown") : `${Math.round(p.pct)} %`}
              />
            ))}
          </span>
        </div>
      </Panel>

      <Panel title={t("machine.profile")} help="thermique" tour="machine-modes" actions={busy ? <span className="hint">{t("machine.applying")}</span> : undefined}>
        <div className="mc-modes" role="radiogroup" aria-label={t("machine.profile")} aria-busy={busy != null}>
          {MODES.map((m) => {
            const on = st?.mode === m.id;
            return (
              <label key={m.id} className={`mc-mode${on ? " on" : ""}${st ? "" : " off"}`}>
                <input
                  type="radio"
                  name="mc-mode"
                  value={m.id}
                  checked={on}
                  disabled={!st || busy !== null}
                  onChange={() => void choose(m.id)}
                />
                <span className="mc-mode-head">
                  <span className="mc-radio" aria-hidden="true" />
                  <span className="mc-mode-name">{t(m.label)}</span>
                </span>
                <span className="mc-mode-desc">{t(m.explain)}</span>
              </label>
            );
          })}
        </div>
        <p className="hint mc-modes-foot">{t("machine.profileHint")}</p>
      </Panel>

      <Panel
        title={t("machine.throttling")}
        actions={regime ? <span className={`tag ${TAG[regime.tone]}`}>{t(regime.label)}</span> : undefined}
      >
        <p className="mc-cause">
          <span className="mc-cause-k">{t("machine.cause")}</span>
          <span data-i18n-data={st?.reason ? "" : undefined}>{st?.reason ?? t("machine.waitingProbeDots")}</span>
        </p>
        <dl className="mc-limits">
          <div className={th?.max_concurrent_jobs === 0 ? "mc-limit-alert" : undefined}>
            <dt>{t("machine.concurrentJobs")}</dt>
            <dd className="mc-limit-v">{th ? th.max_concurrent_jobs : "—"}</dd>
            <dd className="mc-limit-d">{th?.max_concurrent_jobs === 0 ? t("machine.noneStarts") : t("machine.atMost")}</dd>
          </div>
          <div>
            <dt>{t("machine.localLlm")}</dt>
            <dd className="mc-limit-v">
              {th ? (
                <span className={`tag ${th.local_llm_paused ? "tag-danger" : "tag-ok"}`}>{th.local_llm_paused ? t("common.paused") : t("machine.active")}</span>
              ) : (
                "—"
              )}
            </dd>
            <dd className="mc-limit-d">{th?.local_llm_paused ? t("machine.resumesCalm") : "via Ollama"}</dd>
          </div>
          <div>
            <dt>{t("machine.jobPause")}</dt>
            <dd className="mc-limit-v">{th ? cap(formatCooldown(th.cooldown_ms, t)) : "—"}</dd>
            <dd className="mc-limit-d">{t("machine.cooldown")}</dd>
          </div>
          <div>
            <dt>{t("machine.ollamaThreads")}</dt>
            <dd className="mc-limit-v">{th ? (th.local.num_thread ?? t("common.default")) : "—"}</dd>
            <dd className="mc-limit-d mono">num_thread</dd>
          </div>
          <div>
            <dt>{t("machine.ollamaCtx")}</dt>
            <dd className="mc-limit-v">{th ? (th.local.num_ctx?.toLocaleString(locale) ?? t("common.default")) : "—"}</dd>
            <dd className="mc-limit-d mono">num_ctx</dd>
          </div>
        </dl>
      </Panel>

      <p className="mc-note">
        <Icon name="info" />
        <span>
          {st && !st.fan_speed_readable
            ? t("machine.fans")
            : t("machine.basis")}
        </span>
      </p>
    </div>
  );
}
