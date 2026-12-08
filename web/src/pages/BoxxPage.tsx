import { useCallback, useEffect, useMemo, useState } from "react";
import BoxxVisual from "../components/boxx/BoxxVisual";
import MacroBoard from "../components/boxx/MacroBoard";
import PluginHoldMenu from "../components/boxx/PluginHoldMenu";
import ProfilePicker, { blankProfileName, holdInUse } from "../components/boxx/ProfilePicker";
import {
  bootloaderStatus,
  boxxHealth,
  buildFirmware,
  createProfile,
  fetchStudio,
  flashFirmware,
  saveStudio,
} from "../lib/boxx/api";
import { litButtonsFromPad } from "../lib/boxx/preview";
import {
  canonicalChord,
  chordCaption,
  pluginButtonsOf,
  type StudioDoc,
  type StudioProfile,
} from "../lib/boxx/types";
import { useGamecubeAdapter } from "../lib/useGamecubeAdapter";
import "./BoxxPage.css";

type Step = "edit" | "flash" | "test";
type Screen = "pick" | "studio";

export default function BoxxPage() {
  const [screen, setScreen] = useState<Screen>("pick");
  const [step, setStep] = useState<Step>("edit");
  const [studio, setStudio] = useState<StudioDoc | null>(null);
  const [loading, setLoading] = useState(true);
  const [profileId, setProfileId] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [creating, setCreating] = useState(false);
  const [health, setHealth] = useState<{ haybox: boolean; pio: boolean; bootloader: boolean } | null>(
    null,
  );
  const [bootMounted, setBootMounted] = useState(false);

  const gc = useGamecubeAdapter();

  const profile = useMemo(
    () => studio?.profiles.find((p) => p.id === profileId) ?? null,
    [studio, profileId],
  );

  const load = useCallback(async () => {
    setError(null);
    setLoading(true);
    try {
      const [doc, h] = await Promise.all([fetchStudio(), boxxHealth()]);
      setStudio(doc);
      setHealth(h);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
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

  const openProfile = (id: string) => {
    setProfileId(id);
    setStep("edit");
    setStatus(null);
    setConfirmDelete(false);
    setScreen("studio");
  };

  const saveDoc = async (next: StudioDoc) => {
    setBusy(true);
    setError(null);
    try {
      await saveStudio(next);
      setStudio(next);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const onArchive = async (id: string) => {
    if (!studio) return;
    const next: StudioDoc = {
      ...studio,
      profiles: studio.profiles.map((item) => (item.id === id ? { ...item, archived: true } : item)),
    };
    const ok = await saveDoc(next);
    if (ok && profileId === id) {
      setProfileId(null);
      setConfirmDelete(false);
      setScreen("pick");
    }
  };

  const onRestore = async (id: string) => {
    if (!studio) return;
    const target = studio.profiles.find((item) => item.id === id);
    if (!target) return;
    if (studio.profiles.filter((item) => !item.archived).length >= 8) {
      setError("Firmware holds eight active profiles.");
      return;
    }
    const dropHold = holdInUse(target, studio.profiles);
    const next: StudioDoc = {
      ...studio,
      profiles: studio.profiles.map((item) => {
        if (item.id !== id) return item;
        const restored: StudioProfile = {
          ...item,
          pluginButtons: dropHold ? [] : canonicalChord(pluginButtonsOf(item)),
        };
        delete restored.archived;
        delete restored.pluginHold;
        return restored;
      }),
    };
    await saveDoc(next);
  };

  const onDelete = async (id: string) => {
    if (!studio) return;
    const next: StudioDoc = {
      ...studio,
      profiles: studio.profiles.filter((item) => item.id !== id),
    };
    const ok = await saveDoc(next);
    if (!ok) return;
    setConfirmDelete(false);
    if (profileId === id) {
      setProfileId(null);
      setScreen("pick");
    }
  };

  const onCreateBlank = async () => {
    const profiles = studio?.profiles ?? [];
    setBusy(true);
    setCreating(true);
    setError(null);
    try {
      const { studio: next, profile: created } = await createProfile(blankProfileName(profiles));
      setStudio(next);
      openProfile(created.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
      setCreating(false);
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

  if (screen === "pick") {
    return (
      <ProfilePicker
        profiles={studio?.profiles ?? []}
        loading={loading}
        error={error}
        busy={busy}
        creating={creating}
        onOpen={openProfile}
        onCreateBlank={() => void onCreateBlank()}
        onArchive={(id) => void onArchive(id)}
        onRestore={(id) => void onRestore(id)}
        onDelete={(id) => void onDelete(id)}
        onRetry={() => void load()}
      />
    );
  }

  return (
    <div className="boxx">
      <header className="boxx__bar">
        <button type="button" className="boxx__back" onClick={() => setScreen("pick")}>
          ← Profiles
        </button>
        <div className="boxx__brand">
          <h1>{profile?.name ?? "B0XX"}</h1>
          <p>{profile ? chordCaption(pluginButtonsOf(profile)) : "firmware studio"}</p>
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
          <div className="boxx__grid boxx__grid--edit">
            <aside className="boxx__rail">
              {profile ? (
                <div className="boxx__meta">
                  <label>
                    Name
                    <input
                      value={profile.name}
                      onChange={(e) => updateProfile({ ...profile, name: e.target.value })}
                    />
                  </label>
                  <PluginHoldMenu
                    buttons={pluginButtonsOf(profile)}
                    others={(studio?.profiles ?? []).filter((item) => item.id !== profile.id)}
                    onChange={(buttons) => {
                      const next: StudioProfile = { ...profile, pluginButtons: buttons };
                      delete next.pluginHold;
                      updateProfile(next);
                    }}
                  />
                  <p className="boxx__hint">
                    Buttons without a macro card keep the stock RoA layout.
                  </p>
                  {confirmDelete ? <p className="boxx__hint">Delete this profile? Its macros are removed.</p> : null}
                </div>
              ) : null}
              <div className="boxx__actions boxx__actions--pair">
                {confirmDelete ? (
                  <>
                    <button key="confirm-delete" type="button" className="boxx__danger" onClick={() => profile && void onDelete(profile.id)} disabled={busy || !profile}>
                      Delete
                    </button>
                    <button key="keep" type="button" className="boxx__ghost" onClick={() => setConfirmDelete(false)} disabled={busy}>
                      Keep
                    </button>
                  </>
                ) : (
                  <>
                    <button key="archive" type="button" className="boxx__ghost" onClick={() => profile && void onArchive(profile.id)} disabled={busy || !profile}>
                      Archive
                    </button>
                    <button key="ask-delete" type="button" className="boxx__danger" onClick={() => setConfirmDelete(true)} disabled={busy || !profile}>
                      Delete
                    </button>
                  </>
                )}
                <button type="button" className="boxx__ghost" onClick={() => void persist()} disabled={busy}>
                  Save
                </button>
                <button type="button" className="boxx__primary" onClick={() => void onBuild()} disabled={busy}>
                  Build UF2
                </button>
              </div>
              {profile ? <BoxxVisual flush lit={pluginButtonsOf(profile)} /> : null}
              {health ? (
                <p className="boxx__health">
                  HayBox {health.haybox ? "ok" : "missing"} · pio {health.pio ? "ok" : "missing"}
                </p>
              ) : null}
            </aside>

            {profile ? (
              <section className="boxx__stage boxx__stage--cards">
                <MacroBoard profile={profile} onChange={updateProfile} />
              </section>
            ) : (
              <p className="boxx__hint">This profile is missing.</p>
            )}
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
            <BoxxVisual
              lit={gc.pad ? litButtonsFromPad(gc.pad) : undefined}
              stick={gc.pad ? { x: gc.pad.stickX, y: gc.pad.stickY } : null}
              cStick={gc.pad ? { x: gc.pad.cStickX, y: gc.pad.cStickY } : null}
            />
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
