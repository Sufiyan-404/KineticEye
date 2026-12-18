import { AngleWaveform } from "./AngleWaveform";
import { useState } from "react";
import { buildWorkoutReport, comparisonGroups, exerciseName, filterWorkouts, formGroups, workoutStats } from "../lib/workoutAnalytics";
import type { WorkoutFilters } from "../lib/workoutAnalytics";
import type { WorkoutRecord } from "../lib/workoutHistory";
import type { useWorkoutHistory } from "./useWorkoutHistory";
import { WorkoutMetrics } from "./WorkoutMetrics";
import "./workoutHistory.css";

type History = ReturnType<typeof useWorkoutHistory>;
const date = (value: number) => new Date(value).toLocaleString(undefined, {dateStyle: "medium", timeStyle: "short"});
const shortDate = (value: number) => new Date(value).toLocaleDateString(undefined, {month: "short", day: "numeric"});
function duration(value: number | null) {
  if (value == null) return "Unavailable";
  return value < 60 ? `${value.toFixed(1)} s` : `${(value / 60).toFixed(1)} min`;
}

function HistoryStatus({history}: {history: History}) {
  if (history.loading) return <p role="status">Loading workout history…</p>;
  if (history.error) return <p role="alert">Workout history is unavailable. Check browser storage settings.{" "}
    <button type="button" className="review-back" onClick={history.refresh}>Retry</button>
  </p>;
  return null;
}

function comparisonLabel(group: ReturnType<typeof comparisonGroups>[number]) {
  const source = group.source === "live" ? "Live" : "Recorded";
  const provenance = group.engine && group.device ? `${group.engine} / ${group.device}` : "Engine or device unknown";
  return `${exerciseName[group.exercise]} · ${source} · ${provenance} · ${group.configuration ? group.configuration.slice(0, 8) : "Settings unrecorded"} · ${group.version ?? "Version unknown"}`;
}

export function DashboardHistory({history, onHistory}: {history: History; onHistory: () => void}) {
  const stats = workoutStats(history.records);
  return <section className="dashboard-grid real-workouts" aria-label="Saved workout overview">
    <div className="week-card">
      <div className="card-head"><h3>Training totals</h3></div>
      <HistoryStatus history={history} />
      {!history.loading && !history.error && <>
        <div className="workout-stat-grid">
          <div><b>{stats.completed.length}</b><span>Completed workouts</span></div>
          <div><b>{stats.totalRepetitions}</b><span>Total repetitions</span></div>
          <div><b>{duration(stats.totalDuration)}</b><span>Analyzed duration</span></div>
          <div><b>{stats.movements.pushup.reps} / {stats.movements.squat.reps}</b><span>Push-up / squat reps</span></div>
          <div><b>{stats.thisWeek.length}</b><span>Workouts this week</span></div>
          <div><b>{stats.streak}</b><span>Consecutive training days</span></div>
        </div>
        {stats.completed.length > 0 && stats.durations < stats.completed.length &&
          <p>Duration is available for {stats.durations} of {stats.completed.length} workouts.</p>}
        {stats.averageScores.length ? <ul>{stats.averageScores.map(group =>
          <li key={group.key}>{comparisonLabel(group)} · average {group.score.toFixed(1)} / 100 · {group.count} scored</li>)}</ul>
          : <p>Average form score unavailable.</p>}
      </>}
    </div>
    <div className="recent-card">
      <div className="card-head"><h3>Last completed workout</h3><button onClick={onHistory}>View performance →</button></div>
      {!history.loading && !history.error && (stats.latest ? <div className="recent-row">
        <div><b>{exerciseName[stats.latest.telemetry.exercise]}</b><span>{date(stats.latest.completedAt)}</span></div>
        <strong>{stats.latest.telemetry.completed_repetitions} reps</strong>
      </div> : <p>No completed workouts yet. Start live tracking or analyze a recording.</p>)}
    </div>
  </section>;
}

type Point = {label: string; value: number; key: string};
function MeasuredBars({title, values, unit, limit}: {title: string; values: Point[]; unit: string; limit?: number}) {
  const max = limit ?? Math.max(1, ...values.map(point => point.value));
  return <section className="chart-card measured-chart">
    <h3>{title}</h3>
    {values.length ? <ol aria-label={title}>
      {values.map(point => <li key={point.key}>
        <span>{point.label}</span><span aria-hidden="true" className="measured-track">
          <i style={{width: `${point.value / max * 100}%`}} />
        </span><strong>{Number(point.value.toFixed(1))}{unit}</strong>
      </li>)}
    </ol> : <p>Unavailable for these workouts.</p>}
  </section>;
}

function WorkoutCharts({records}: {records: WorkoutRecord[]}) {
  const [metric, setMetric] = useState("reps");
  const stats = workoutStats(records);
  const sessions = stats.completed.slice(0, 12).reverse();
  const values = (rows: WorkoutRecord[], select: (row: WorkoutRecord) => number | null) =>
    rows.flatMap(row => {
      const value = select(row);
      return value === null ? [] : [{label: `${shortDate(row.completedAt)} · ${exerciseName[row.telemetry.exercise]}`,
        key: row.id, value}];
    });
  return <>
    <div className="workout-chart-picker"><label>Chart
      <select value={metric} onChange={event => setMetric(event.target.value)}>
        <option value="reps">Repetitions per session</option><option value="duration">Duration over time</option>
        <option value="score">Form score by exercise</option><option value="tempo">Rep-tempo consistency</option>
        <option value="movement">Movement consistency</option><option value="distribution">Exercise distribution</option>
      </select></label><small>Up to 12 recent completed sessions per trend.</small></div>
    {metric === "reps" && <MeasuredBars title="Repetitions per session" unit="" values={values(sessions, r => r.telemetry.completed_repetitions)} />}
    {metric === "duration" && <MeasuredBars title="Analyzed duration over time" unit=" s" values={values(sessions, r => r.telemetry.session_duration_seconds)} />}
    {metric === "score" && (formGroups(stats.completed).length ? formGroups(stats.completed).map(group =>
      <MeasuredBars key={group.key} title={`Form score · ${comparisonLabel(group)}`}
        limit={100} unit=" / 100" values={values(group.records.slice(0, 12).reverse(), r => r.telemetry.form_score)} />)
      : <MeasuredBars title="Form score by exercise" values={[]} unit="" />)}
    {(metric === "tempo" || metric === "movement") && (() => {
      const key = metric === "tempo" ? "tempo_cv" : "primary_joint_range_cv";
      const title = metric === "tempo" ? "Rep-duration variation" : "Joint-range variation";
      const groups = comparisonGroups(stats.completed.filter(record => record.telemetry[key] != null));
      return groups.length ? groups.map(group => <MeasuredBars key={group.key}
        title={`${title} · ${comparisonLabel(group)}`} unit="%"
        values={values(group.records.slice(0, 12).reverse(), row => row.telemetry[key] == null ? null : row.telemetry[key] * 100)} />)
        : <MeasuredBars title={title} unit="%" values={[]} />;
    })()}
    {metric === "distribution" && <MeasuredBars title="Completed workouts by exercise" unit="" values={
      Object.entries(stats.movements).map(([key, value]) => ({key, label: exerciseName[key as keyof typeof exerciseName], value: value.sessions}))
    } />}
  </>;
}

function WorkoutDetails({record, onDelete}: {record: WorkoutRecord; onDelete: () => void}) {
  const [open, setOpen] = useState(false);
  const report = buildWorkoutReport(record);
  const workout = report.telemetry;
  return <details className="workout-detail" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary><span><b>{exerciseName[workout.exercise]}</b><small>{date(record.completedAt)}</small></span>
      <span>{record.source === "live" ? "Live" : "Recorded"} · {record.status === "completed" ? "Completed" : "Partial"}</span>
      <strong>{workout.completed_repetitions} reps</strong></summary>
    {open && <div className="workout-detail-content">
      <p>Pose engine and device · {workout.pose_engine ?? "Unavailable"} / {workout.pose_device ?? "Unavailable"}</p>
      <WorkoutMetrics workout={workout} />
      {workout.repetitions.length > 0 && <MeasuredBars title="Measured time by repetition" unit=" s"
        values={workout.repetitions.map(rep => ({label: `Rep ${rep.number}`, key: String(rep.number), value: rep.duration_seconds}))} />}
      {!workout.repetitions.length && <p>Per-repetition timing is unavailable.</p>}
      {!Object.keys(workout.angle_range_degrees).length && <p>Joint ranges are unavailable.</p>}
      <AngleWaveform workout={workout} />
      {(workout.measurement_limitations ?? []).map(note => <p key={note}>{note}</p>)}
      {report.recommendations.length > 0 && <><h4>Deterministic coaching</h4>
        <ul>{report.recommendations.map(note => <li key={note}>{note}</li>)}</ul></>}
      <button type="button" className="review-back" onClick={onDelete}>Delete workout</button>
    </div>}
  </details>;
}

export function WorkoutPerformance({history}: {history: History}) {
  const [filters, setFilters] = useState<WorkoutFilters>({exercise: "", source: "", from: "", to: ""});
  const [error, setError] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const update = <K extends keyof WorkoutFilters>(key: K, value: WorkoutFilters[K]) =>
    setFilters(previous => ({...previous, [key]: value}));
  const visible = filterWorkouts(history.records, filters);
  const remove = async (id?: string) => {
    if (deleting || !window.confirm(id ? "Delete this workout from this browser?" :
      "Clear all workout history for this local profile?")) return;
    setDeleting(true);
    setError(false);
    try {
      if (id) await history.remove(id);
      else await history.clear();
    } catch { setError(true); }
    finally { setDeleting(false); }
  };
  return <div className="analytics real-workouts">
    <header className="app-title"><div><p>MY PERFORMANCE</p><h1>Your movement, over time.</h1>
      <span>Measured workouts saved in this browser. Charts count completed workouts.</span></div></header>
    <HistoryStatus history={history} />
    {error && <p role="alert" className="review-error">Workout deletion failed. Please retry.</p>}
    {!history.loading && !history.error && <>
      <div className="workout-filters">
        <label>Exercise<select value={filters.exercise} onChange={e => update("exercise", e.target.value as WorkoutFilters["exercise"])}>
          <option value="">All exercises</option><option value="pushup">Push-up</option><option value="squat">Squat</option>
        </select></label>
        <label>Source<select value={filters.source} onChange={e => update("source", e.target.value as WorkoutFilters["source"])}>
          <option value="">All sources</option><option value="live">Live</option><option value="recorded">Recorded</option>
        </select></label>
        <label>From date<input type="date" value={filters.from} max={filters.to || undefined}
          onChange={e => update("from", e.target.value)} /></label>
        <label>Through date<input type="date" value={filters.to} min={filters.from || undefined}
          onChange={e => update("to", e.target.value)} /></label>
      </div>
      {visible.some(record => record.status === "completed") ? <WorkoutCharts records={visible} />
        : visible.length > 0 && <p>Charts are available after a completed workout.</p>}
      <section className="history" aria-label="Workout history">
        <div className="card-head"><h2>Workout history</h2>{history.records.length > 0 &&
          <button type="button" className="review-back" disabled={deleting} onClick={() => void remove()}>Clear history</button>}</div>
        {visible.length ? visible.map(record => <WorkoutDetails key={record.id} record={record} onDelete={() => void remove(record.id)} />)
          : <p>{history.records.length ? "No workouts match these filters." : "No saved workouts yet."}</p>}
      </section>
    </>}
  </div>;
}
