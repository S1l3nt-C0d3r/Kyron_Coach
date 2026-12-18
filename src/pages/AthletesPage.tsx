import { useEffect, useState } from "react";
import type { Athlete, TrainingSession, WorkoutLog } from "../types";
import { formatDate } from "../utils/date";
import AthletePerformanceCard from "../components/AthletePerformanceCard";
import SessionCard from "../components/SessionCard";
import { apiFetch } from "../lib/api";

type AthletePassportSnapshot = {
  athleteName?: string;
  athleteProfile?: { name?: string; email?: string; discipline?: string; weightClass?: string; location?: string; bio?: string };
  profile?: { headline?: string; careerGoal?: string; biography?: string; pathways?: string[] };
  roadmap?: { goal?: string | null; startCheckpoint?: string | null; progress?: Record<string, string> };
  records?: Array<{ id: string; type: string; title: string; issuer?: string; description?: string; issuedOn?: string | null }>;
};

const passportGoalLabels: Record<string, string> = {
  professional_sport: "Professional Sport Route",
  promotional_fighter: "Promotional Fighter Route",
  self_defence: "Self-Defence Specialist Route",
};

const passportCheckpointLabels: Record<string, string> = {
  sport_foundation: "Foundation & technical development", sport_readiness: "Competition readiness", sport_local: "Local / district competition", sport_state: "State-level progression", sport_national: "National-level competition", sport_elite: "Elite / international pathway", sport_olympic: "Olympic qualification pathway",
  promo_foundation: "Technical foundation", promo_amateur_ready: "Amateur fight preparation", promo_amateur_record: "Amateur competition record", promo_advanced_amateur: "Advanced amateur level", promo_pro_ready: "Professional readiness assessment", promo_debut: "Professional debut", promo_entry: "Promotion entry & progression",
  defence_awareness: "Personal safety foundation", defence_physical: "Physical fundamentals", defence_practical: "Practical defensive skills", defence_advanced: "Advanced scenario competence", defence_specialist: "Specialist development", defence_instructor: "Optional instructor pathway",
};
const passportRouteCheckpoints: Record<string, string[]> = {
  professional_sport: ["sport_foundation", "sport_readiness", "sport_local", "sport_state", "sport_national", "sport_elite", "sport_olympic"],
  promotional_fighter: ["promo_foundation", "promo_amateur_ready", "promo_amateur_record", "promo_advanced_amateur", "promo_pro_ready", "promo_debut", "promo_entry"],
  self_defence: ["defence_awareness", "defence_physical", "defence_practical", "defence_advanced", "defence_specialist", "defence_instructor"],
};
const passportStartLabels: Record<string, string> = {
  beginner: "Complete beginner", recreational: "Recreational practitioner", trained: "Trained practitioner", novice: "Novice competitor", amateur: "Established amateur", elite: "Elite amateur", contender: "National / international contender", professional: "Professional fighter", scenario: "Scenario-trained practitioner", advanced: "Advanced practitioner", specialist: "Specialist practitioner", instructor: "Instructor / aspiring instructor",
};

type Props = {
  athletes: Athlete[];
  loadingAthletes: boolean;
  athleteError: string;
  onRetryLoadAthletes: () => void;
  onInviteAthlete: (details: { name: string; age: number; weightClass: string; category: string; power: number; speed: number; endurance: number }, email: string, message?: string) => Promise<void>;
  invitationStatuses?: Array<{id:string;athleteName:string;athleteEmail:string;status:string;createdAt:string;respondedAt?:string|null}>;
  onDeleteAthlete: (id: string) => Promise<void>;
  onUpdateAthlete?: (
    id: string,
    stats: { power: number; speed: number; endurance: number },
  ) => Promise<Athlete>;
  workoutLogs: WorkoutLog[];
  setWorkoutLogs: React.Dispatch<React.SetStateAction<WorkoutLog[]>>;
  sessions: TrainingSession[];
  selectedAthleteId: string | null;
  onSelectAthlete: (id: string) => void;
  onBackToRoster: () => void;
};

export default function AthletesPage({
  athletes,
  loadingAthletes,
  athleteError,
  onRetryLoadAthletes,
  onInviteAthlete,
  invitationStatuses = [],
  onDeleteAthlete,
  onUpdateAthlete,
  workoutLogs,
  setWorkoutLogs,
  sessions,
  selectedAthleteId,
  onSelectAthlete,
  onBackToRoster,
}: Props) {
  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState("");
  const [age, setAge] = useState("");
  const [email, setEmail] = useState("");
  const [inviteMessage, setInviteMessage] = useState("");
  const [weightClass, setWeightClass] = useState("60 kg");
  const [category, setCategory] = useState("Elite");
  const [power, setPower] = useState("5");
  const [speed, setSpeed] = useState("5");
  const [endurance, setEndurance] = useState("5");
  const [formError, setFormError] = useState("");
  const [inviteNotice, setInviteNotice] = useState<{ athleteName: string; email: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [editingStats, setEditingStats] = useState(false);
  const [statDraft, setStatDraft] = useState({
    power: "5",
    speed: "5",
    endurance: "5",
  });
  const [athletePassport, setAthletePassport] = useState<AthletePassportSnapshot | null>(null);
  const [passportLoading, setPassportLoading] = useState(false);
  const [passportError, setPassportError] = useState("");
  const [passportRefresh, setPassportRefresh] = useState(0);

  const validScore = (score: string) =>
    score.trim() !== "" &&
    Number.isFinite(Number(score)) &&
    Number(score) >= 0 &&
    Number(score) <= 10;

  const selectedAthlete = athletes.find(
    (athlete) => athlete.id === selectedAthleteId,
  );

  useEffect(() => {
    if (!selectedAthleteId) {
      setAthletePassport(null);
      setPassportError("");
      return;
    }
    let cancelled = false;
    const loadPassport = async () => {
      setPassportLoading(true);
      setPassportError("");
      setAthletePassport(null);
      try {
        const apiUrl = import.meta.env.VITE_API_URL || "http://localhost:4000";
        const response = await apiFetch(`${apiUrl}/api/integrations/athletes/${encodeURIComponent(selectedAthleteId)}/passport`);
        const payload = await response.json();
        if (!response.ok) throw new Error(payload.error || "Could not load athlete Your Career.");
        if (!cancelled) setAthletePassport(payload.passport || null);
      } catch (error) {
        if (!cancelled) setPassportError(error instanceof Error ? error.message : "Your Career is not available.");
      } finally {
        if (!cancelled) setPassportLoading(false);
      }
    };
    void loadPassport();
    return () => { cancelled = true; };
  }, [selectedAthleteId, passportRefresh]);

  const addAthlete = async () => {
    if (
      !name.trim() ||
      !age ||
      Number(age) <= 0 ||
      !/^\S+@\S+\.\S+$/.test(email.trim()) ||
      ![power, speed, endurance].every(validScore)
    ) {
      setFormError(
        "Enter a name, valid age and email address, and all three scores between 0 and 10.",
      );
      return;
    }

    setSaving(true);
    setFormError("");
    try {
      await onInviteAthlete({
        name: name.trim(),
        age: Number(age),
        weightClass,
        category,
        power: Number(power),
        speed: Number(speed),
        endurance: Number(endurance),
      }, email.trim().toLowerCase(), inviteMessage.trim());
      setInviteNotice({ athleteName: name.trim(), email: email.trim().toLowerCase() });
      setName(""); setAge(""); setEmail(""); setInviteMessage("");
      setPower("5"); setSpeed("5"); setEndurance("5"); setShowForm(false);
      setFormError("");
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "Could not create invitation.");
    } finally {
      setSaving(false);
    }
  };

  const removeAthlete = async (id: string) => {
    const athlete = athletes.find((item) => item.id === id);

    if (athlete && !window.confirm(`Remove ${athlete.name}?`)) return;

    try {
      await onDeleteAthlete(id);
      setWorkoutLogs((current) =>
        current.filter((log) => log.athleteId !== id),
      );

      if (selectedAthleteId === id) onBackToRoster();
    } catch (error) {
      window.alert(
        error instanceof Error ? error.message : "Could not remove athlete.",
      );
    }
  };

  const saveStats = async (id: string) => {
    if (
      ![statDraft.power, statDraft.speed, statDraft.endurance].every(validScore)
    ) {
      setFormError("Scores must be between 0 and 10.");
      return;
    }

    if (!onUpdateAthlete) {
      setFormError("The backend athlete update endpoint is not configured.");
      return;
    }

    setSaving(true);
    setFormError("");

    try {
      await onUpdateAthlete(id, {
        power: Number(statDraft.power),
        speed: Number(statDraft.speed),
        endurance: Number(statDraft.endurance),
      });
      setEditingStats(false);
    } catch (error) {
      setFormError(
        error instanceof Error ? error.message : "Could not update scores.",
      );
    } finally {
      setSaving(false);
    }
  };

  const renderWorkoutLog = (log: WorkoutLog) => (
    <div className="workout-log-row" key={log.id}>
      <strong>{log.title}</strong>
      <span>
        {formatDate(log.date)} · {log.category}
      </span>

      <div className="workout-log-details">
        {log.mode !== "time" && (
          <span>
            {log.sets} sets × {log.reps} reps
          </span>
        )}
        {log.mode !== "sets-reps" && (
          <span>
            {log.duration} min
            {log.rounds !== undefined ? ` · ${log.rounds} rounds` : ""}
          </span>
        )}
        <span>Effort: {log.rpe}/10</span>
      </div>

      {log.notes && <small>{log.notes}</small>}
    </div>
  );

  if (selectedAthlete) {
    // Scores are stored in SQLite on a 0–10 scale; never replace them
    // with hardcoded fallback values or rescale them in the profile view.
    const performance = {
      power: selectedAthlete.power ?? 5,
      speed: selectedAthlete.speed ?? 5,
      endurance: selectedAthlete.endurance ?? 5,
    };

    const athleteLogs = workoutLogs
      .filter((log) => log.athleteId === selectedAthlete.id)
      .sort((a, b) => b.date.localeCompare(a.date));

    const athleteSessions = sessions
      .filter((session) => session.athleteIds.includes(selectedAthlete.id))
      .sort(
        (a, b) =>
          new Date(`${a.date}T${a.time}`).getTime() -
          new Date(`${b.date}T${b.time}`).getTime(),
      );

    return (
      <>
        <button className="back-button" onClick={onBackToRoster}>
          ← Back to athletes
        </button>

        {inviteNotice && (
          <div className="invite-notification" role="status" aria-live="polite">
            <span className="invite-notification-icon" aria-hidden="true">✓</span>
            <div>
              <strong>Invitation sent in Akiles</strong>
              <p>{inviteNotice.athleteName} · {inviteNotice.email}</p>
              <small>The athlete will appear in your roster after accepting the invitation.</small>
            </div>
            <button type="button" aria-label="Dismiss notification" onClick={() => setInviteNotice(null)}>×</button>
          </div>
        )}

        <header className="page-header">
          <div>
            <p className="eyebrow">ATHLETE PROFILE</p>
            <h1>{selectedAthlete.name}</h1>
            <p className="muted">
              {selectedAthlete.category} · {selectedAthlete.weightClass} · Age{" "}
              {selectedAthlete.age}
            </p>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <span className="status upcoming">{selectedAthlete.status}</span>
            <button
              className="secondary-button"
              onClick={async () => {
                const athleteEmail = window.prompt(`Enter ${selectedAthlete.name}'s Akiles account email:`);
                if (!athleteEmail) return;
                try {
                  await onInviteAthlete({
                    name: selectedAthlete.name,
                    age: selectedAthlete.age,
                    weightClass: selectedAthlete.weightClass,
                    category: selectedAthlete.category,
                    power: selectedAthlete.power ?? 5,
                    speed: selectedAthlete.speed ?? 5,
                    endurance: selectedAthlete.endurance ?? 5,
                  }, athleteEmail.trim().toLowerCase(), "Your coach has invited you to connect on Akiles.");
                  setInviteNotice({ athleteName: selectedAthlete.name, email: athleteEmail.trim().toLowerCase() });
                } catch (error) {
                  window.alert(error instanceof Error ? error.message : "Could not create invitation.");
                }
              }}
            >
              Create Akiles invitation
            </button>
          </div>
        </header>
        {formError && <div className="empty-state" role="alert">{formError}</div>}

        <section className="section athlete-profile-performance">
          <div className="section-header">
            <div>
              <h2>Performance tracking</h2>
              <p className="muted">
                Current power, speed, and endurance scores.
              </p>
            </div>
            <button
              className="secondary-button"
              onClick={() => {
                setEditingStats(!editingStats);
                setStatDraft({
                  power: String(selectedAthlete.power ?? 5),
                  speed: String(selectedAthlete.speed ?? 5),
                  endurance: String(selectedAthlete.endurance ?? 5),
                });
                setFormError("");
              }}
            >
              {editingStats ? "Cancel editing" : "Edit scores"}
            </button>
          </div>
          {editingStats && (
            <div className="form-card">
              <div className="form-grid">
                {(["power", "speed", "endurance"] as const).map((key) => (
                  <label className="tracker-field" key={key}>
                    {key[0].toUpperCase() + key.slice(1)} (0–10)
                    <input
                      className="form-input"
                      type="number"
                      min="0"
                      max="10"
                      step="0.1"
                      value={statDraft[key]}
                      onChange={(event) =>
                        setStatDraft((current) => ({
                          ...current,
                          [key]: event.target.value,
                        }))
                      }
                    />
                  </label>
                ))}
              </div>

              {formError && <p role="alert">{formError}</p>}

              <button
                className="primary-button"
                disabled={saving}
                onClick={() => saveStats(selectedAthlete.id)}
              >
                {saving ? "Saving…" : "Save scores"}
              </button>
            </div>
          )}

          <AthletePerformanceCard
            athlete={selectedAthlete}
            performance={performance}
            onClick={() => {}}
          />
        </section>

        <section className="section athlete-workout-section">
          <div className="section-header">
            <div>
              <h2>Workout history</h2>
              <p className="muted">
                Completed workouts recorded in the Training section.
              </p>
            </div>
            <span className="muted">
              {athleteLogs.length}{" "}
              {athleteLogs.length === 1 ? "workout" : "workouts"}
            </span>
          </div>

          {athleteLogs.length === 0 ? (
            <div className="empty-state">
              No workouts recorded yet. Completed workouts logged in Training
              will appear here.
            </div>
          ) : (
            <div className="workout-log-list">
              {athleteLogs.map(renderWorkoutLog)}
            </div>
          )}
        </section>

        <section className="section">
          <div className="section-header">
            <div>
              <h2>Scheduled sessions</h2>
              <p className="muted">
                Training sessions assigned to this athlete.
              </p>
            </div>
          </div>

          {athleteSessions.length === 0 ? (
            <div className="empty-state">
              No training sessions assigned yet.
            </div>
          ) : (
            <div className="session-list">
              {athleteSessions.map((session) => (
                <SessionCard
                  key={session.id}
                  session={session}
                  athletes={athletes}
                />
              ))}
            </div>
          )}
        </section>

        <section className="section athlete-career-passport">
          <div className="section-header">
            <div>
              <p className="eyebrow">ATHLETE DEVELOPMENT / CAREER PASSPORT</p>
              <h2>Your Career</h2>
              <p className="muted">The athlete's selected destination, roadmap progress and career records.</p>
            </div>
            <span className="status upcoming">ACTIVE RELATIONSHIP ONLY</span>
          </div>
          {passportLoading ? (
            <div className="empty-state">Loading Your Career…</div>
          ) : passportError ? (
            <div className="empty-state" role="status">{passportError}{" "}<button className="secondary-button" onClick={() => setPassportRefresh((value) => value + 1)}>Refresh Passport</button></div>
          ) : !athletePassport || (!athletePassport.roadmap?.goal && !athletePassport.profile?.headline && !athletePassport.profile?.careerGoal && !athletePassport.profile?.biography && !(athletePassport.records?.length)) ? (
            <div className="empty-state">The athlete has not created a Your Career yet.</div>
          ) : (
            <>
              {athletePassport.athleteProfile && (
                <div className="form-card">
                  <p className="eyebrow">ATHLETE PROFILE SHARED FROM AKILES</p>
                  <h3>{athletePassport.athleteProfile.name || athletePassport.athleteName || selectedAthlete?.name}</h3>
                  <div className="profile-detail-grid">
                    {athletePassport.athleteProfile.email && <span><b>Email</b>{athletePassport.athleteProfile.email}</span>}
                    {athletePassport.athleteProfile.discipline && <span><b>Discipline</b>{athletePassport.athleteProfile.discipline}</span>}
                    {athletePassport.athleteProfile.weightClass && <span><b>Weight class</b>{athletePassport.athleteProfile.weightClass}</span>}
                    {athletePassport.athleteProfile.location && <span><b>Training location</b>{athletePassport.athleteProfile.location}</span>}
                    {athletePassport.athleteProfile.bio && <span className="wide"><b>Athlete bio</b>{athletePassport.athleteProfile.bio}</span>}
                  </div>
                </div>
              )}
              <div className="form-card">
                <p className="eyebrow">CURRENT DESTINATION</p>
                <h3>{passportGoalLabels[athletePassport.roadmap?.goal || ""] || "No roadmap selected"}</h3>
                {athletePassport.profile?.headline && <p>{athletePassport.profile.headline}</p>}
                {athletePassport.profile?.careerGoal && <p className="muted">{athletePassport.profile.careerGoal}</p>}
                {athletePassport.roadmap?.startCheckpoint && <p className="muted">Starting checkpoint: {passportStartLabels[athletePassport.roadmap.startCheckpoint] || passportCheckpointLabels[athletePassport.roadmap.startCheckpoint] || athletePassport.roadmap.startCheckpoint}</p>}
              </div>
              <div className="career-roadmap-panel">
                <div className="career-panel-heading"><div><p className="eyebrow">DEVELOPMENT PATH</p><h3>Roadmap progress</h3></div><span className="career-count">{(passportRouteCheckpoints[athletePassport.roadmap?.goal || ""] || []).length} stages</span></div>
                {(passportRouteCheckpoints[athletePassport.roadmap?.goal || ""] || []).length === 0 ? (
                  <p className="muted">The athlete has not selected a roadmap yet.</p>
                ) : (passportRouteCheckpoints[athletePassport.roadmap?.goal || ""] || []).map((id, index) => {
                  const status = athletePassport.roadmap?.progress?.[id] || "not_started";
                  return (
                    <article className="career-checkpoint" key={id}>
                      <span className={`career-step-marker ${status === "completed" ? "is-complete" : status === "in_progress" ? "is-current" : ""}`}>{status === "completed" ? "✓" : index + 1}</span>
                      <div className="career-step-copy"><b>{passportCheckpointLabels[id] || id}</b><span>Roadmap checkpoint</span></div>
                      <span className={`career-step-status ${status}`}>{status.replace(/_/g, " ")}</span>
                    </article>
                  );
                })}
              </div>
              <div className="career-records-panel">
                <div className="career-panel-heading"><div><p className="eyebrow">ATHLETE HISTORY</p><h3>Career records</h3></div><span className="career-count">{athletePassport.records?.length || 0} records</span></div>
                {athletePassport.records?.length ? athletePassport.records.map((record) => (
                  <article className="passport-record" key={record.id}>
                    <div><b>{record.title}</b><span>{record.type} · {record.issuer || "No issuer listed"}</span>{record.description && <small>{record.description}</small>}</div>
                    
                  </article>
                )) : <p className="muted">No career records have been added yet.</p>}
              </div>
            </>
          )}
        </section>

        <button
          className="danger-button"
          onClick={() => removeAthlete(selectedAthlete.id)}
        >
          Remove Athlete
        </button>
      </>
    );
  }

  return (
    <>
      <header className="page-header">
        <div>
          <p className="eyebrow">ROSTER</p>
          <h1>Athletes</h1>
          <p className="muted">
            Track athlete performance, training history, and progress.
          </p>
        </div>

        <button
          className="primary-button"
          onClick={() => setShowForm((current) => !current)}
        >
          {showForm ? "Cancel" : "+ Add Athlete"}
        </button>
      </header>

      {inviteNotice && (
        <div className="invite-notification" role="status" aria-live="polite">
          <span className="invite-notification-icon" aria-hidden="true">✓</span>
          <div>
            <strong>Invitation sent in Akiles</strong>
            <p>{inviteNotice.athleteName} · {inviteNotice.email}</p>
            <small>The athlete will see it under Onboarding when signed in with this email. They will be added to your roster only after accepting.</small>
          </div>
          <button type="button" aria-label="Dismiss notification" onClick={() => setInviteNotice(null)}>×</button>
        </div>
      )}

      {showForm && (
        <div className="form-card">
          <h2>Add athlete</h2>

          <div className="form-grid">
            <input
              className="form-input"
              placeholder="Athlete name"
              value={name}
              onChange={(event) => setName(event.target.value)}
            />

            <input
              className="form-input"
              type="number"
              min="1"
              placeholder="Age"
              value={age}
              onChange={(event) => setAge(event.target.value)}
            />

            <input
              className="form-input"
              type="email"
              placeholder="Athlete's Akiles email (required)"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
            />
            <input
              className="form-input"
              placeholder="Invitation note (optional)"
              value={inviteMessage}
              onChange={(event) => setInviteMessage(event.target.value)}
              maxLength={1000}
            />
            <select
              className="form-input"
              value={weightClass}
              onChange={(event) => setWeightClass(event.target.value)}
            >
              {[
                "48 kg",
                "51 kg",
                "54 kg",
                "57 kg",
                "60 kg",
                "63.5 kg",
                "67 kg",
                "71 kg",
                "75 kg",
                "80 kg",
                "86 kg",
                "92 kg",
                "92+ kg",
              ].map((weight) => (
                <option key={weight} value={weight}>
                  {weight}
                </option>
              ))}
            </select>

            <select
              className="form-input"
              value={category}
              onChange={(event) => setCategory(event.target.value)}
            >
              {["Youth", "Elite", "Junior", "Sub-Junior"].map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          </div>

          <div className="form-grid" style={{ marginTop: 16 }}>
            {(
              [
                ["Power", power, setPower],
                ["Speed", speed, setSpeed],
                ["Endurance", endurance, setEndurance],
              ] as const
            ).map(([label, value, setter]) => (
              <label className="tracker-field" key={label}>
                {label} (0–10)
                <input
                  className="form-input"
                  type="number"
                  min="0"
                  max="10"
                  step="0.1"
                  value={value}
                  onChange={(event) => setter(event.target.value)}
                  required
                />
              </label>
            ))}
          </div>

          {formError && <p role="alert">{formError}</p>}

          <div className="form-actions">
            <button
              className="secondary-button"
              onClick={() => setShowForm(false)}
            >
              Cancel
            </button>
            <button
              className="primary-button"
              onClick={addAthlete}
              disabled={
                saving ||
                !name.trim() ||
                !age ||
                Number(age) <= 0 ||
                !/^\S+@\S+\.\S+$/.test(email.trim()) ||
                ![power, speed, endurance].every(validScore)
              }
            >
              {saving ? "Creating invitation…" : "Create invitation"}
            </button>
          </div>
        </div>
      )}

      {invitationStatuses.length > 0 && (
        <section className="section" style={{marginBottom:20}}>
          <div className="section-header"><div><h2>Invitation activity</h2><p className="muted">Athletes are added to your roster only after accepting.</p></div></div>
          <div className="session-list">
            {invitationStatuses.slice(0,8).map(inv => (
              <article className="form-card" key={inv.id} style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:16}}>
                <div><b>{inv.athleteName}</b><p className="muted">{inv.athleteEmail}</p><small className="muted">{inv.respondedAt ? `Responded ${new Date(inv.respondedAt).toLocaleString()}` : `Sent ${new Date(inv.createdAt).toLocaleString()}`}</small></div>
                <span className={`status ${inv.status === "accepted" ? "completed" : inv.status === "pending" ? "upcoming" : "cancelled"}`}>{inv.status === "accepted" ? "ACCEPTED" : inv.status.toUpperCase()}</span>
              </article>
            ))}
          </div>
        </section>
      )}

      {athleteError && (
        <div className="empty-state" role="alert">
          {athleteError}{" "}
          <button className="secondary-button" onClick={onRetryLoadAthletes}>
            Retry
          </button>
        </div>
      )}

      {loadingAthletes ? (
        <div className="empty-state">Loading athletes…</div>
      ) : athletes.length === 0 ? (
        <div className="empty-state">
          No athletes yet. Add an athlete to begin tracking performance.
        </div>
      ) : (
        <div className="athlete-grid">
          {athletes.map((athlete) => {
            const logs = workoutLogs.filter(
              (log) => log.athleteId === athlete.id,
            );
            const totalMinutes = logs.reduce(
              (total, log) => total + (log.duration || 0),
              0,
            );

            return (
              <article
                className="athlete-card athlete-roster-card"
                key={athlete.id}
              >
                <button
                  type="button"
                  className="athlete-roster-open"
                  onClick={() => onSelectAthlete(athlete.id)}
                  aria-label={`Open ${athlete.name}'s profile`}
                >
                  <div className="athlete-top">
                    <div className="athlete-avatar">
                      {athlete.name
                        .split(" ")
                        .map((part) => part[0])
                        .join("")
                        .slice(0, 2)
                        .toUpperCase()}
                    </div>
                    <span className="status upcoming">{athlete.status}</span>
                  </div>

                  <h3>{athlete.name}</h3>
                  <p className="athlete-category">{athlete.category}</p>

                  <div className="athlete-details">
                    <div>
                      <span>Age</span>
                      <strong>{athlete.age}</strong>
                    </div>
                    <div>
                      <span>Weight</span>
                      <strong>{athlete.weightClass}</strong>
                    </div>
                  </div>

                  <div className="athlete-details tracker-stats">
                    <div>
                      <span>Workouts</span>
                      <strong>{logs.length}</strong>
                    </div>
                    <div>
                      <span>Training minutes</span>
                      <strong>{totalMinutes}</strong>
                    </div>
                  </div>

                  <span className="athlete-card-link">
                    View tracking profile →
                  </span>
                </button>

                <div className="athlete-card-actions">
                  <button
                    type="button"
                    className="danger-button"
                    onClick={() => removeAthlete(athlete.id)}
                  >
                    Remove
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </>
  );
}
