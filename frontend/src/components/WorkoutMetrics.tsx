import type { WorkoutTelemetry } from "../lib/analysisApi";

function seconds(value: number | null) {
  return value == null ? "Unavailable" : `${value.toFixed(2)} s`;
}

export function WorkoutMetrics({ workout }: { workout: WorkoutTelemetry }) {
  const quality = workout.movement_quality;
  const score = (value: number | null) => value == null ? "Insufficient data" : `${value} / 100`;
  return (
    <section className="review-workout" aria-label="Measured workout metrics">
      <h2>Workout metrics</h2>
      <div className="review-stats">
        <article><small>ANALYZED DURATION</small><strong>{seconds(workout.session_duration_seconds)}</strong></article>
        <article><small>ESTIMATED TIME UNDER TENSION</small><strong>{seconds(workout.estimated_time_under_tension_seconds)}</strong></article>
        <article><small>FORM SCORE · PROVISIONAL</small><strong>{score(workout.form_score)}</strong></article>
        <article><small>TRACKING COVERAGE</small><strong>{workout.tracking.coverage == null ? "Unavailable" : `${Math.round(workout.tracking.coverage * 100)}%`}</strong></article>
      </div>
      <details>
        <summary>Measurement coverage and consistency</summary>
        <dl>
          <dt>Frames eligible for form measurement</dt><dd>{percent(workout.tracking.eligible_coverage ?? null)}</dd>
          <dt>Scoring coverage</dt><dd>{percent(workout.scoring_coverage)}</dd>
          <dt>Bilateral symmetry</dt><dd>Unavailable from the supported side view</dd>
          <dt>Rep-duration variation</dt><dd>{percent(workout.tempo_cv)}</dd>
          <dt>Joint-range variation</dt><dd>{percent(workout.primary_joint_range_cv)}</dd>
          <dt>Provisional form-score change</dt><dd>{formTrend(workout)}</dd>
          {Object.entries(workout.angle_range_degrees).map(([name, value]) => (
            <div key={name}><dt>{name.replace("_angle", "")} range</dt><dd>{value}°</dd></div>
          ))}
        </dl>
      </details>
      {quality && <details>
        <summary>Completed-rep movement quality</summary>
        <dl>
          {([
            ["duration", "Mean rep duration", "s", false],
            ["lowering", "Mean lowering time", "s", false],
            ["rising", "Mean rising time", "s", false],
            ["depth", "Depth variation (standard deviation)", workout.exercise === "squat" ? "% of measured leg length" : "°", true],
            ["trunk", workout.exercise === "squat" ? "Mean peak trunk inclination" : "Mean minimum hip angle", "°", false],
          ] as const).map(([key, label, unit, spread]) => {
            const metric = quality.completed_rep_metrics[key];
            const measured = spread ? metric?.sd : metric?.mean;
            const value = measured == null ? null : measured * (key === "depth" && workout.exercise === "squat" ? 100 : 1);
            return <div key={key}><dt>{label}</dt><dd>{value == null ? "Unavailable" :
              `${value.toFixed(2)} ${unit} · ${metric?.count} eligible reps`}</dd></div>;
          })}
        </dl>
        <p>Comparisons use completed reps with sufficient tracking. Timing summaries also require trusted timestamps.</p>
      </details>}
      {workout.form_observations.length > 0 && <ul>{workout.form_observations.map(message => <li key={message}>{message}</li>)}</ul>}
      {workout.repetitions.length > 0 && <details>
        <summary>Completed repetition measurements</summary>
        {workout.repetitions_omitted > 0 && <p>Showing the most recent {workout.repetitions.length} repetitions.</p>}
        <ol>
          {workout.repetitions.map(rep => (
            <li key={rep.number}>
              <strong>Rep {rep.number}</strong> · {seconds(rep.duration_seconds)} total · {seconds(rep.eccentric_seconds)} lowering · {seconds(rep.concentric_seconds)} rising
              {Object.entries(rep.angle_range_degrees).map(([joint, value]) => <span key={joint}> · {joint.replace("_angle", "")} range {value}°</span>)}
              {rep.form_observations.length > 0 && <p>{rep.form_observations.join(" ")}</p>}
            </li>
          ))}
        </ol>
      </details>}
    </section>
  );
}

function percent(value: number | null) {
  return value == null ? "Unavailable" : `${Math.round(value * 100)}%`;
}

function formTrend(workout: WorkoutTelemetry) {
  if (workout.movement_quality?.trend_status === "incomparable_measurements") {
    return "Unavailable · early and late measurements are not comparable";
  }
  if (workout.movement_quality?.trend_status === "insufficient_repetitions") {
    return "Unavailable · at least six completed reps are needed";
  }
  if (workout.form_score_change_points == null) return "Unavailable";
  return workout.movement_quality?.trend_status === "available"
    ? `${workout.form_score_change_points} points across comparable reps`
    : `${workout.form_score_change_points} points · older record, comparability unavailable`;
}
