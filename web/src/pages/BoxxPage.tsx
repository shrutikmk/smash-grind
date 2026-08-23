import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import BoxxVisual from "../components/boxx/BoxxVisual";
import {
  bootloaderStatus,
  boxxHealth,
  buildFirmware,
  createProfile,
  fetchStudio,
  flashFirmware,
  saveStudio,
} from "../lib/boxx/api";
import { litButtonsFromPad, previewBehavior } from "../lib/boxx/preview";
import {
  BOXX_BUTTONS,
  BUTTON_LABELS,
  DIGITAL_OPTIONS,
  STICK_OPTIONS,
  type BehaviorKind,
  type BoxxButtonId,
  type ButtonBehavior,
  type DigitalOut,
  type LivePadState,
  type MacroFrame,
  type PluginHold,
  type StickOctant,
  type StudioDoc,
  type StudioProfile,
} from "../lib/boxx/types";
import { useGamecubeAdapter } from "../lib/useGamecubeAdapter";
import "./BoxxPage.css";

type Step = "edit" | "flash" | "test";

const HOLD_OPTIONS: PluginHold[] = ["y", "x", "z", "ls", "none"];

function modifiedButtons(profile: StudioProfile | undefined): Set<BoxxButtonId> {
  const set = new Set<BoxxButtonId>();
  if (!profile) return set;
  for (const id of BOXX_BUTTONS) {
    const beh = profile.buttons[id];
    if (beh && beh.kind !== "default") set.add(id);
  }
  return set;
}

function ensureBehavior(profile: StudioProfile, btn: BoxxButtonId): ButtonBehavior {
  return profile.buttons[btn] ?? { kind: "default" };
}

export default function BoxxPage() {
  const [step, setStep] = useState<Step>("edit");
  const [studio, setStudio] = useState<StudioDoc | null>(null);
  const [profileId, setProfileId] = useState<string | null>(null);
  const [selectedBtn, setSelectedBtn] = useState<BoxxButtonId | null>("ms");
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [health, setHealth] = useState<{ haybox: boolean; pio: boolean; bootloader: boolean } | null>(
    null,
  );
  const [bootMounted, setBootMounted] = useState(false);
  const [previewPad, setPreviewPad] = useState<LivePadState | null>(null);

  const gc = useGamecubeAdapter();

  const profile = useMemo(
    () => studio?.profiles.find((p) => p.id === profileId) ?? studio?.profiles[0] ?? null,
    [studio, profileId],
  );

  const load = useCallback(async () => {
    setError(null);
    try {
      const [doc, h] = await Promise.all([fetchStudio(), boxxHealth()]);
      setStudio(doc);
      setHealth(h);
      setProfileId((prev) => prev ?? doc.profiles[0]?.id ?? null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Poll bootloader while on flash step.
  useEffect(() => {
    if (step !== "flash") return;
    let alive = true;
    const tick = async () => {
      try {
        const b = await bootloaderStatus();
        if (alive) setBootMounted(b.mounted);
      } catch {
        /* ignore */
      }
    };
    void tick();
    const id = window.setInterval(() => void tick(), 1500);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [step]);

  // Macro preview on selected button (edit step).
  useEffect(() => {
    if (step !== "edit" || !profile || !selectedBtn) {
      setPreviewPad(null);
      return;
    }
    const beh = ensureBehavior(profile, selectedBtn);
    if (beh.kind !== "holdLoop" && beh.kind !== "oneShot") {
      setPreviewPad(null);
      return;
    }
    return previewBehavior(beh, (pad) => setPreviewPad(pad));
  }, [step, profile, selectedBtn, profile?.buttons[selectedBtn ?? "a"]]);

  const updateProfile = (next: StudioProfile) => {
    if (!studio) return;
    const profiles = studio.profiles.map((p) => (p.id === next.id ? next : p));
    setStudio({ ...studio, profiles });
  };

  const persist = async () => {
    if (!studio) return;
    setBusy(true);
    setError(null);
    setStatus("Saving…");
    try {
      await saveStudio(studio);
      setStatus("Saved.");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setStatus(null);
    } finally {
      setBusy(false);
    }
  };

  const onNewProfile = async () => {
    const used = new Set((studio?.profiles ?? []).map((p) => p.pluginHold));
    const free = HOLD_OPTIONS.find((h) => h === "none" || !used.has(h)) ?? "none";
    setBusy(true);
    setError(null);
    try {
      const { studio: next, profile: created } = await createProfile(free);
      setStudio(next);
      setProfileId(created.id);
      setStatus(`Created ${created.name}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const onBuild = async () => {
    if (!studio) return;
    setBusy(true);
    setError(null);
    setStatus("Saving + building UF2 (PlatformIO)…");
    try {
      await saveStudio(studio);
      const result = await buildFirmware();
      setStatus(`Built ${(result.size / 1024).toFixed(0)} KB — ready to flash.`);
      setStep("flash");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setStatus(null);
    } finally {
      setBusy(false);
    }
  };

  const onFlash = async () => {
    setBusy(true);
    setError(null);
    setStatus("Copying UF2 to RPI-RP2…");
    try {
      const result = await flashFirmware();
      setStatus(result.note ?? "Flashed. Unplug, then replug with your hold into the adapter.");
      setStep("test");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setStatus(null);
    } finally {
      setBusy(false);
    }
  };

  const setButtonBehavior = (btn: BoxxButtonId, beh: ButtonBehavior | null) => {
    if (!profile) return;
    const buttons = { ...profile.buttons };
    if (!beh || beh.kind === "default") {
      delete buttons[btn];
    } else {
      buttons[btn] = beh;
    }
    updateProfile({ ...profile, buttons });
  };

  const lit =
    step === "test" && gc.pad
      ? litButtonsFromPad(gc.pad)
      : step === "edit" && previewPad
        ? litButtonsFromPad(previewPad)
        : selectedBtn
          ? new Set<BoxxButtonId>([selectedBtn])
          : new Set<BoxxButtonId>();

  const stick =
    step === "test" && gc.pad
      ? { x: gc.pad.stickX, y: gc.pad.stickY }
      : previewPad
        ? { x: previewPad.stickX, y: previewPad.stickY }
        : null;
  const cStick =
    step === "test" && gc.pad ? { x: gc.pad.cStickX, y: gc.pad.cStickY } : null;

  return (
    <div className="boxx">
      <header className="boxx__bar">
        <Link className="boxx__back" to="/">
          ← Home
        </Link>
        <div className="boxx__brand">
          <h1>B0XX</h1>
          <p>firmware studio</p>
        </div>
        <nav className="boxx__steps" aria-label="Studio steps">
          {(
            [
              ["edit", "Edit"],
              ["flash", "Build & flash"],
              ["test", "Test"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              className={`boxx__step ${step === id ? "boxx__step--on" : ""}`}
              onClick={() => setStep(id)}
            >
              {label}
            </button>
          ))}
        </nav>
      </header>

      <main className="boxx__main">
        {error ? <p className="boxx__error">{error}</p> : null}
        {status ? <p className="boxx__status">{status}</p> : null}

        {step === "edit" ? (
          <div className="boxx__grid">
            <aside className="boxx__rail">
              <div className="boxx__rail-head">
                <h2>Profiles</h2>
                <button type="button" className="boxx__ghost" onClick={() => void onNewProfile()} disabled={busy}>
                  + New
                </button>
              </div>
              <ul className="boxx__profiles">
                {(studio?.profiles ?? []).map((p) => (
                  <li key={p.id}>
                    <button
                      type="button"
                      className={`boxx__profile ${p.id === profile?.id ? "boxx__profile--on" : ""}`}
                      onClick={() => setProfileId(p.id)}
                    >
                      <span className="boxx__profile-hold">{p.pluginHold === "none" ? "—" : p.pluginHold.toUpperCase()}</span>
                      <span>{p.name}</span>
                    </button>
                  </li>
                ))}
              </ul>
              {profile ? (
                <div className="boxx__meta">
                  <label>
                    Name
                    <input
                      value={profile.name}
                      onChange={(e) => updateProfile({ ...profile, name: e.target.value })}
                    />
                  </label>
                  <label>
                    Plugin hold
                    <select
                      value={profile.pluginHold}
                      onChange={(e) =>
                        updateProfile({ ...profile, pluginHold: e.target.value as PluginHold })
                      }
                    >
                      {HOLD_OPTIONS.map((h) => (
                        <option key={h} value={h}>
                          {h === "none" ? "none (runtime only)" : `Hold ${h.toUpperCase()}`}
                        </option>
                      ))}
                    </select>
                  </label>
                  <p className="boxx__hint">
                    New profiles default to Rivals of Aether / Generic. Edit buttons for macros &amp; remaps.
                  </p>
                </div>
              ) : null}
              <div className="boxx__actions">
                <button type="button" className="boxx__ghost" onClick={() => void persist()} disabled={busy}>
                  Save
                </button>
                <button type="button" className="boxx__primary" onClick={() => void onBuild()} disabled={busy}>
                  Build UF2
                </button>
              </div>
              {health ? (
                <p className="boxx__health">
                  HayBox {health.haybox ? "ok" : "missing"} · pio {health.pio ? "ok" : "missing"}
                </p>
              ) : null}
            </aside>

            <section className="boxx__stage">
              <BoxxVisual
                selected={selectedBtn}
                lit={lit}
                modified={modifiedButtons(profile ?? undefined)}
                stick={stick}
                onSelect={setSelectedBtn}
              />
            </section>

            <aside className="boxx__inspector">
              {profile && selectedBtn ? (
                <ButtonInspector
                  buttonId={selectedBtn}
                  behavior={ensureBehavior(profile, selectedBtn)}
                  onChange={(beh) => setButtonBehavior(selectedBtn, beh)}
                />
              ) : (
                <p className="boxx__hint">Select a button on the box.</p>
              )}
            </aside>
          </div>
        ) : null}

        {step === "flash" ? (
          <section className="boxx__panel">
            <h2>Build &amp; flash</h2>
            <ol className="boxx__olist">
              <li>Save your profiles (Build UF2 from Edit does this).</li>
              <li>
                Hold <strong>Start + C-Down</strong> while plugging the B0XX into USB until <code>RPI-RP2</code>{" "}
                appears.
              </li>
              <li>Click Flash — the studio copies the latest UF2 onto the volume.</li>
              <li>Unplug, then plug into your GameCube adapter while holding the profile button (Y / X / Z / LS).</li>
            </ol>
            <p className={`boxx__boot ${bootMounted ? "boxx__boot--on" : ""}`}>
              <span className="boxx__dot" aria-hidden="true" />
              {bootMounted ? "RPI-RP2 mounted — ready to flash" : "Waiting for RPI-RP2…"}
            </p>
            <div className="boxx__actions">
              <button type="button" className="boxx__ghost" onClick={() => void onBuild()} disabled={busy}>
                Rebuild
              </button>
              <button
                type="button"
                className="boxx__primary"
                onClick={() => void onFlash()}
                disabled={busy || !bootMounted}
              >
                Flash latest UF2
              </button>
              <a className="boxx__ghost" href="/api/boxx/builds/latest" download="boxx-studio.uf2">
                Download UF2
              </a>
            </div>
          </section>
        ) : null}

        {step === "test" ? (
          <section className="boxx__panel boxx__panel--test">
            <h2>Live test</h2>
            <p className="boxx__hint">
              Plug the B0XX into the official Nintendo GameCube adapter (with your profile hold). Outputs light the
              same visual.
            </p>
            <div className="boxx__hid-row">
              <p className={`boxx__boot ${gc.adapterDetected ? "boxx__boot--on" : ""}`}>
                <span className="boxx__dot" aria-hidden="true" />
                {gc.adapterDetected ? "Adapter detected" : "Adapter not detected"}
              </p>
              <p className={`boxx__boot ${gc.controllerDetected ? "boxx__boot--on" : ""}`}>
                <span className="boxx__dot" aria-hidden="true" />
                {gc.controllerDetected
                  ? `Controller on port ${gc.activePort ?? "?"}`
                  : "Controller not detected"}
              </p>
              {!gc.adapterDetected ? (
                <button
                  type="button"
                  className="boxx__ghost"
                  onClick={() => void gc.requestAccess()}
                  disabled={gc.busy || !gc.supported}
                >
                  Allow adapter
                </button>
              ) : null}
            </div>
            <BoxxVisual lit={lit} stick={stick} cStick={cStick} />
            {gc.pad ? (
              <pre className="boxx__pad-dump">
                stick {gc.pad.stickX},{gc.pad.stickY} · c {gc.pad.cStickX},{gc.pad.cStickY} · L{gc.pad.triggerL} R
                {gc.pad.triggerR}
                {"\n"}
                {[
                  gc.pad.a && "A",
                  gc.pad.b && "B",
                  gc.pad.x && "X",
                  gc.pad.y && "Y",
                  gc.pad.z && "Z",
                  gc.pad.l && "L",
                  gc.pad.r && "R",
                  gc.pad.start && "Start",
                ]
                  .filter(Boolean)
                  .join(" ") || "(neutral)"}
              </pre>
            ) : null}
          </section>
        ) : null}
      </main>
    </div>
  );
}

function ButtonInspector({
  buttonId,
  behavior,
  onChange,
}: {
  buttonId: BoxxButtonId;
  behavior: ButtonBehavior;
  onChange: (beh: ButtonBehavior | null) => void;
}) {
  const kind = behavior.kind;
  const frames = behavior.frames ?? [];

  const setKind = (next: BehaviorKind) => {
    if (next === "default") {
      onChange(null);
      return;
    }
    if (next === "remap") {
      onChange({ kind: "remap", remapTo: behavior.remapTo ?? "a" });
      return;
    }
    onChange({
      kind: next,
      frames:
        frames.length > 0
          ? frames
          : [{ stick: "neutral", digital: [] }],
    });
  };

  const updateFrame = (index: number, frame: MacroFrame) => {
    const next = frames.slice();
    next[index] = frame;
    onChange({ ...behavior, kind, frames: next });
  };

  const addFrame = () => {
    onChange({
      ...behavior,
      kind: kind === "default" ? "holdLoop" : kind,
      frames: [...frames, { stick: "neutral", digital: [] }],
    });
  };

  const removeFrame = (index: number) => {
    const next = frames.filter((_, i) => i !== index);
    onChange({ ...behavior, frames: next });
  };

  return (
    <div className="boxx-insp">
      <h2>{BUTTON_LABELS[buttonId]}</h2>
      <label>
        Behavior
        <select value={kind} onChange={(e) => setKind(e.target.value as BehaviorKind)}>
          <option value="default">Default (RoA / Generic)</option>
          <option value="remap">Remap</option>
          <option value="holdLoop">Hold loop (60 Hz)</option>
          <option value="oneShot">One-shot</option>
        </select>
      </label>

      {kind === "remap" ? (
        <label>
          Remap to
          <select
            value={behavior.remapTo ?? "a"}
            onChange={(e) => onChange({ kind: "remap", remapTo: e.target.value as DigitalOut })}
          >
            {DIGITAL_OPTIONS.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        </label>
      ) : null}

      {kind === "holdLoop" || kind === "oneShot" ? (
        <div className="boxx-insp__frames">
          <div className="boxx__rail-head">
            <h3>Frames</h3>
            <button type="button" className="boxx__ghost" onClick={addFrame}>
              + Frame
            </button>
          </div>
          {frames.map((fr, i) => (
            <div key={i} className="boxx-insp__frame">
              <span className="boxx-insp__phase">F{i + 1}</span>
              <select
                value={fr.stick}
                onChange={(e) =>
                  updateFrame(i, { ...fr, stick: e.target.value as StickOctant })
                }
              >
                {STICK_OPTIONS.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
              <div className="boxx-insp__digs">
                {DIGITAL_OPTIONS.map((d) => {
                  const on = fr.digital.includes(d);
                  return (
                    <button
                      key={d}
                      type="button"
                      className={`boxx-insp__chip ${on ? "boxx-insp__chip--on" : ""}`}
                      onClick={() => {
                        const digital = on ? fr.digital.filter((x) => x !== d) : [...fr.digital, d];
                        updateFrame(i, { ...fr, digital });
                      }}
                    >
                      {d}
                    </button>
                  );
                })}
              </div>
              <button type="button" className="boxx__ghost" onClick={() => removeFrame(i)}>
                ✕
              </button>
            </div>
          ))}
          <p className="boxx__hint">
            {kind === "holdLoop"
              ? "Loops while held; release stops immediately."
              : "Plays once on press; release before re-trigger."}
          </p>
        </div>
      ) : (
        <p className="boxx__hint">Uses stock RoA digital map and MX/MY tilt angles.</p>
      )}
    </div>
  );
}
