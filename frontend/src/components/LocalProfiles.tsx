import { useState, type FormEvent } from "react";
import { trainingGoals, type Experience } from "../lib/eyeContext";
import { blankProfile, measurementParts, newLocalProfile, practiceTimes, toCanonical,
  type LocalProfile, type MeasurementUnit, type PracticeTime, type ProfilePreferences } from "../lib/localProfile";
import { demoProfileKey } from "../lib/workoutHistory";
import { profileRepository, workoutRepository } from "../lib/workoutRepository";

export function Profiles({profiles, active, onOpen, onCreate, onClose}: {
  profiles: LocalProfile[]; active: string; onOpen: (id: string) => void;
  onCreate: () => void; onClose: () => void;
}) {
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  async function recover(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const email = String(new FormData(event.currentTarget).get("legacy") ?? "");
    setPending(true);
    setError("");
    try {
      const profile = await profileRepository().recover(await demoProfileKey(email));
      if (!profile) setError("No history for that identifier was found in this browser origin.");
      else onOpen(profile.id);
    } catch { setError("Could not access local profile storage."); }
    finally { setPending(false); }
  }
  return <main className="local-profile-page">
    <h1>Local profiles</h1>
    <p>Profiles and workout history are stored in this browser. Anyone using this browser profile can open them. There is no online sign-in.</p>
    <div className="profile-list">
      {profiles.map(profile => <button className="button button-secondary" key={profile.id}
        onClick={() => onOpen(profile.id)} disabled={pending}>
        {profile.name || `Local profile ${profile.id.slice(-6)}`}{active === profile.id ? " · Current" : ""}
      </button>)}
    </div>
    <div className="local-actions">
      <button className="button button-primary" onClick={onCreate} disabled={pending}>Create local profile</button>
      <button className="button button-secondary" onClick={() => onOpen("guest")} disabled={pending}>Continue as guest</button>
      <button className="button button-ghost" onClick={onClose} disabled={pending}>Back</button>
    </div>
    <details>
      <summary>Recover earlier local workout history</summary>
      <p>Enter the identifier you previously used on this browser origin. It is hashed in the browser and never saved or sent.</p>
      <form onSubmit={recover}>
        <label>Previous demo email<input name="legacy" type="email" required maxLength={254} autoComplete="off" /></label>
        <button className="button button-secondary" disabled={pending}>Find local history</button>
      </form>
      {error && <p role="alert">{error}</p>}
    </details>
  </main>;
}

function Measurement({kind, value, onChange}: {kind: "height" | "weight"; value: number | null; onChange: (n: number | null) => void}) {
  const height = kind === "height";
  const choices: MeasurementUnit[] = height ? ["cm", "m", "ft"] : ["kg", "lb", "st"];
  const [unit, setUnit] = useState(choices[0]);
  const [draft, setDraft] = useState(() => value === null ? ["", ""] : [String(value), ""]);
  const compound = unit === "ft" || unit === "st";
  const secondaryLabel = height ? "inches" : "remaining pounds";
  const update = (index: number, input: string) => {
    const next = [...draft];
    next[index] = input;
    setDraft(next);
    onChange(next.every(part => part === "") ? null : toCanonical(unit, Number(next[0]), Number(next[1])));
  };
  return <fieldset className="local-measurement">
    <legend>{height ? "Height" : "Weight"} (optional)</legend>
    <label>Unit<select value={unit} onChange={event => {
      const next = event.target.value as MeasurementUnit;
      setUnit(next);
      const parts = value === null ? ["", ""] : measurementParts(next, value);
      setDraft([String(parts[0]), String(parts[1] ?? "")]);
    }}>{choices.map(choice => <option key={choice} value={choice}>{choice === "ft" ? "ft / in" : choice === "st" ? "st + lb" : choice}</option>)}</select></label>
    <div className="split-fields">
      <label>{compound ? (height ? "Feet" : "Stone") : height ? "Height" : "Weight"}<input type="number" min="0" step={compound ? 1 : "any"} value={draft[0]} onChange={event => update(0, event.target.value)} /></label>
      {compound && <label>{secondaryLabel}<input type="number" min="0" step="any" max={height ? 11.999 : 13.999} value={draft[1]} onChange={event => update(1, event.target.value)} /></label>}
    </div>
    {value !== null && <button type="button" className="review-back" onClick={() => { setDraft(["", ""]); onChange(null); }}>Remove {kind}</button>}
  </fieldset>;
}

function Preferences({draft, setDraft}: {draft: ProfilePreferences; setDraft: (next: ProfilePreferences) => void}) {
  return <>
    <fieldset className="local-goals">
      <legend>Fitness goals (optional)</legend>
      <div className="choice-grid">{trainingGoals.map(goal => <label key={goal}>
        <input type="checkbox" checked={draft.goals.includes(goal)} onChange={event => setDraft({...draft,
          goals: event.target.checked ? [...draft.goals, goal] : draft.goals.filter(value => value !== goal)})} /> {goal}
      </label>)}</div>
    </fieldset>
    <label>Exercise experience<select value={draft.experience} onChange={event => setDraft({...draft, experience: event.target.value as Experience})}>
      <option value="">No preference</option><option value="beginner">Getting started</option><option value="regular">Regular practice</option>
    </select></label>
    <label>Available practice time<select value={draft.minutes ?? ""} onChange={event => setDraft({...draft, minutes: Number(event.target.value) as PracticeTime || null})}>
      <option value="">No preference</option>{practiceTimes.map(time => <option key={time} value={time}>{time} minutes</option>)}
    </select></label>
  </>;
}

export function ProfileEditor({profile, onSave, onCancel}: {
  profile?: LocalProfile; onSave: (profile: LocalProfile) => void; onCancel?: () => void;
}) {
  const [draft, setDraft] = useState<ProfilePreferences>(profile ?? blankProfile);
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const creating = !profile;
  const validMeasurements = (draft.heightCm === null || (draft.heightCm >= 80 && draft.heightCm <= 250))
    && (draft.weightKg === null || (draft.weightKg >= 25 && draft.weightKg <= 350));

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!validMeasurements || busy) return;
    if (creating && step === 0) { setStep(1); return; }
    setBusy(true);
    setStatus("");
    try {
      const saved = await profileRepository().save(profile ? {...profile, ...draft} : newLocalProfile(draft), creating);
      onSave(saved);
      setStatus("Profile saved.");
    } catch { setStatus("Could not save this local profile. Browser storage may be unavailable."); }
    finally { setBusy(false); }
  }

  return <form onSubmit={submit} className="local-editor">
    {creating && <p>Step {step + 1} of 2 · {step === 0 ? "Profile details" : "Training preferences"}</p>}
    <fieldset disabled={busy}>
      {(!creating || step === 0) && <>
        <label>Display name (optional)<input value={draft.name} maxLength={48} autoComplete="off"
          onChange={event => setDraft({...draft, name: event.target.value})} /></label>
        <p>Measurements are for your own reference and stay in this browser.</p>
        <div className="split-fields">
          <Measurement kind="height" value={draft.heightCm} onChange={heightCm => setDraft({...draft, heightCm})} />
          <Measurement kind="weight" value={draft.weightKg} onChange={weightKg => setDraft({...draft, weightKg})} />
        </div>
        {!validMeasurements && <p role="alert">Enter a height of 80–250 cm and a weight of 25–350 kg, or clear either field.</p>}
      </>}
      {(!creating || step === 1) && <>
        <Preferences draft={draft} setDraft={setDraft} />
        <div className="local-toggles">
          <label><input type="checkbox" checked={draft.voice} onChange={event => setDraft({...draft, voice: event.target.checked})} /> Start workouts with local voice coaching</label>
          <label><input type="checkbox" checked={draft.ghost} onChange={event => setDraft({...draft, ghost: event.target.checked})} /> Show Ghost Trainer by default</label>
          <label><input type="checkbox" checked={draft.reducedMotion} onChange={event => setDraft({...draft, reducedMotion: event.target.checked})} /> Reduce interface motion</label>
        </div>
      </>}
      <div className="local-actions">
        {creating && <button className="button button-ghost" type="button" onClick={() => step ? setStep(0) : onCancel?.()}>Back</button>}
        <button className="button button-primary" disabled={!validMeasurements}>{creating ? step ? "Save local profile" : "Continue" : "Save changes"}</button>
        {creating && step === 0 && <button className="button button-secondary" type="button"
          onClick={() => { setDraft({...draft, name: "", heightCm: null, weightKg: null}); setStep(1); }}>Skip personal details</button>}
      </div>
    </fieldset>
    {status && <p role="status">{status}</p>}
  </form>;
}

export function ProfilePrivacy({profile, clear, onDelete}: {
  profile?: LocalProfile; clear: () => Promise<void>; onDelete: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  async function perform(action: "clear" | "delete" | "export") {
    if (action !== "export" && !window.confirm(action === "delete"
      ? "Delete this local profile, its preferences, and all of its saved workouts?"
      : "Clear all saved workouts for this profile?")) return;
    setBusy(true);
    setStatus("");
    try {
      if (action === "delete" && profile) { await profileRepository().remove(profile.id); onDelete(); }
      else if (action === "clear") { await clear(); setStatus("Workout history cleared."); }
      else {
        const workouts = await workoutRepository(profile?.id ?? "guest").list();
        const data = JSON.stringify({version: 1, profile: profile ?? null, workouts}, null, 2);
        const url = URL.createObjectURL(new Blob([data], {type: "application/json"}));
        const link = document.createElement("a");
        link.href = url;
        link.download = "kineticeye-local-data.json";
        link.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        setStatus("Local data exported.");
      }
    } catch { setStatus("The action could not finish. Check browser storage and try again."); }
    finally { setBusy(false); }
  }
  return <section className="local-privacy" aria-labelledby="privacy-heading">
    <h2 id="privacy-heading">Privacy and local data</h2>
    <p>Profile details, preferences and saved workout measurements live in this browser for this site address. Clearing site data or changing browsers or addresses can make them unavailable. This storage is accessible to people using your browser and provides no secure account isolation.</p>
    <p>Camera access starts after you choose to enable preview or start the live camera. Setup preview stays in the browser. Live analysis sends sampled frames to the configured backend. Recorded analysis uploads the selected file. A local backend processes it on your computer, while a hosted backend processes it remotely.</p>
    <p>The backend uses temporary upload files and removes them when processing finishes or cancellation cleanup completes. An abrupt server stop can interrupt cleanup. Browser workout history contains no raw footage.</p>
    <p>The Eye receives your question, exercise, bounded workout measurements and selected training preferences. Display name, height, weight and profile identifier are excluded. Hosted coaching is off by default. It requires separate consent and sends only exercise categories, tracking limitations and selected training preferences to the provider. Deleting browser data does not delete server logs or copies you exported.</p>
    <div className="local-actions">
      <button className="button button-secondary" disabled={busy} onClick={() => void perform("export")}>Export local data</button>
      <button className="button button-secondary" disabled={busy} onClick={() => void perform("clear")}>Clear workout history</button>
      {profile && <button className="button button-danger" disabled={busy} onClick={() => void perform("delete")}>Delete local profile</button>}
    </div>
    {status && <p role="status">{status}</p>}
  </section>;
}
