import { useState } from "react";
import {
  BOXX_BUTTONS,
  BUTTON_LABELS,
  chordCaption,
  chordKey,
  chordMark,
  pluginButtonsOf,
  type StudioProfile,
} from "../../lib/boxx/types";
import "./ProfilePicker.css";

export function isActive(profile: StudioProfile): boolean {
  return profile.archived !== true;
}

export function holdInUse(profile: StudioProfile, profiles: StudioProfile[]): boolean {
  const key = chordKey(pluginButtonsOf(profile));
  if (!key) return false;
  return profiles.some(
    (other) => other.id !== profile.id && isActive(other) && chordKey(pluginButtonsOf(other)) === key,
  );
}

export function blankProfileName(profiles: StudioProfile[]): string {
  const names = new Set(profiles.map((p) => p.name));
  if (!names.has("Blank")) return "Blank";
  let n = 2;
  while (names.has(`Blank ${n}`)) n += 1;
  return `Blank ${n}`;
}

function customized(profile: StudioProfile) {
  return BOXX_BUTTONS.filter((id) => {
    const behavior = profile.buttons[id];
    return behavior != null && behavior.kind !== "default";
  });
}

function summary(profile: StudioProfile): string {
  const changed = customized(profile);
  if (changed.length === 0) return "Blank slate. Stock RoA on every button.";
  const labels = changed.map((id) => BUTTON_LABELS[id]).join(" ");
  const noun = changed.length === 1 ? "button" : "buttons";
  return `${changed.length} ${noun} · ${labels}`;
}

type Props = {
  profiles: StudioProfile[];
  loading: boolean;
  error: string | null;
  busy: boolean;
  creating?: boolean;
  onOpen: (id: string) => void;
  onCreateBlank: () => void;
  onArchive: (id: string) => void;
  onRestore: (id: string) => void;
  onDelete: (id: string) => void;
  onRetry: () => void;
};

export default function ProfilePicker({
  profiles,
  loading,
  error,
  busy,
  creating = false,
  onOpen,
  onCreateBlank,
  onArchive,
  onRestore,
  onDelete,
  onRetry,
}: Props) {
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const active = profiles.filter(isActive);
  const archived = profiles.filter((profile) => profile.archived === true);
  const full = active.length >= 8;

  return (
    <div className="profile-pick">
      <div className="profile-pick__atmosphere" aria-hidden="true" />

      <header className="profile-pick__brand">
        <h1>B0XX</h1>
        <p>pick a profile</p>
      </header>

      {error ? (
        <p className="profile-pick__error" role="alert">
          {error}{" "}
          <button type="button" onClick={onRetry}>
            Retry
          </button>
        </p>
      ) : null}

      <button
        type="button"
        className="profile-pick__blank"
        onClick={onCreateBlank}
        disabled={busy || loading || full}
      >
        <span className="profile-pick__hold profile-pick__hold--blank" aria-hidden="true">
          +
        </span>
        <span className="profile-pick__copy">
          <span className="profile-pick__kicker">
            {full ? "Firmware holds eight profiles" : "No plug-in hold"}
          </span>
          <span className="profile-pick__name">Blank profile</span>
          <span className="profile-pick__summary">
            {full
              ? "Archive or delete one before starting another."
              : "No macros yet. Every button stays stock RoA until you change it."}
          </span>
        </span>
        <span className="profile-pick__cta">{full ? "Full" : creating ? "Creating…" : "Start blank"}</span>
      </button>

      <main className="profile-pick__grid" aria-label="Saved profiles" aria-busy={loading || busy}>
        {loading ? <p className="profile-pick__loading">Loading profiles…</p> : null}

        {active.map((profile) => (
          <article key={profile.id} className="profile-pick__card">
            <button
              type="button"
              className="profile-pick__open"
              onClick={() => onOpen(profile.id)}
              disabled={busy}
            >
              <span
                className={`profile-pick__hold ${chordMark(pluginButtonsOf(profile)).length > 2 ? "profile-pick__hold--chord" : ""}`}
                aria-hidden="true"
              >
                {chordMark(pluginButtonsOf(profile))}
              </span>
              <span className="profile-pick__copy">
                <span className="profile-pick__kicker">{chordCaption(pluginButtonsOf(profile))}</span>
                <span className="profile-pick__name">{profile.name}</span>
                <span className="profile-pick__summary">{summary(profile)}</span>
              </span>
              <span className="profile-pick__cta">
                Open
                <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <path d="M3 8h10M9 4l4 4-4 4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </span>
            </button>
            {pendingDelete === profile.id ? (
              <div className="profile-pick__confirm">
                <p>Delete this profile? Its macros are removed.</p>
                <button type="button" className="profile-pick__text profile-pick__text--danger" onClick={() => onDelete(profile.id)} disabled={busy}>
                  Delete
                </button>
                <button type="button" className="profile-pick__text" onClick={() => setPendingDelete(null)} disabled={busy}>
                  Keep
                </button>
              </div>
            ) : (
              <div className="profile-pick__manage">
                <button type="button" className="profile-pick__text" onClick={() => onArchive(profile.id)} disabled={busy}>
                  Archive
                </button>
                <button
                  type="button"
                  className="profile-pick__text profile-pick__text--danger"
                  onClick={() => setPendingDelete(profile.id)}
                  disabled={busy}
                >
                  Delete
                </button>
              </div>
            )}
          </article>
        ))}
      </main>

      {archived.length > 0 ? (
        <section className="profile-pick__archive" aria-label="Archived profiles">
          <h2>Archived</h2>
          <p>Off the controller. The plug-in hold is free until you restore it.</p>
          <ul>
            {archived.map((profile) => {
              const taken = holdInUse(profile, profiles);
              const blocked = full;
              return (
                <li key={profile.id}>
                  <span
                    className={`profile-pick__hold profile-pick__hold--small ${chordMark(pluginButtonsOf(profile)).length > 2 ? "profile-pick__hold--chord" : ""}`}
                    aria-hidden="true"
                  >
                    {chordMark(pluginButtonsOf(profile))}
                  </span>
                  <span className="profile-pick__copy">
                    <span className="profile-pick__name">{profile.name}</span>
                    <span className="profile-pick__summary">{summary(profile)}</span>
                  </span>
                  {pendingDelete === profile.id ? (
                    <span className="profile-pick__manage">
                      <span className="profile-pick__summary">Remove it for good?</span>
                      <button type="button" className="profile-pick__text profile-pick__text--danger" onClick={() => onDelete(profile.id)} disabled={busy}>
                        Delete
                      </button>
                      <button type="button" className="profile-pick__text" onClick={() => setPendingDelete(null)} disabled={busy}>
                        Keep
                      </button>
                    </span>
                  ) : (
                    <span className="profile-pick__manage">
                      <button
                        type="button"
                        className="profile-pick__text"
                        onClick={() => onRestore(profile.id)}
                        disabled={busy || blocked}
                      >
                        {blocked ? "Full" : taken ? "Restore without hold" : "Restore"}
                      </button>
                      <button
                        type="button"
                        className="profile-pick__text profile-pick__text--danger"
                        onClick={() => setPendingDelete(profile.id)}
                        disabled={busy}
                      >
                        Delete
                      </button>
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
