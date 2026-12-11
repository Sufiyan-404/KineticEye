import { useState } from "react";
import type { WorkoutTelemetry } from "../lib/analysisApi";
import { angleJoints, angleNames, angleRuns, type AngleJoint } from "../lib/angleTimeline";

export function AngleWaveform({workout}: {workout: WorkoutTelemetry}) {
  const keys = angleJoints[workout.exercise];
  const [joint, setJoint] = useState<AngleJoint>(keys[0]);
  const timeline = workout.angle_series;
  if (!timeline) return <p>Joint-angle time series are unavailable for this workout.</p>;
  const {samples, boundaries} = timeline;
  if (!samples.length) return <p>Joint-angle time series contain no sampled timestamps.</p>;
  const runs = angleRuns(samples, joint);
  const start = samples[0].time;
  const end = samples[samples.length - 1].time;
  const span = Math.max(end - start, .001);
  const x = (time: number) => 48 + (time - start) / span * 652;
  const y = (degrees: number) => 205 - degrees / 180 * 175;
  return <section className="workout-angle-chart" aria-label="Measured joint-angle analytics">
    <h4>Measured joint angles</h4>
    <label>Joint <select value={joint} onChange={event => setJoint(event.target.value as AngleJoint)}>
      {keys.map(key => <option key={key} value={key}>{angleNames[key]}</option>)}
    </select></label>
    <p>Side-view estimates up to {timeline.sample_hz} Hz. Showing {start.toFixed(2)}–{end.toFixed(2)} s from the first sampled timestamp.
      {" "}{samples.filter(point => point.valid && point.angles[joint] !== undefined).length} of {samples.length} samples have this angle.
      {" "}Breaks indicate missing measurements or lost continuity.</p>
    {timeline.truncated && <p>Latest retained window. {timeline.evicted_samples
      ? `${timeline.evicted_samples} earlier samples were discarded.` : "Earlier samples were discarded."}</p>}
    {timeline.boundaries_truncated && <p>Some repetition markers in this window were discarded after reaching the marker limit.</p>}
    {runs.length ? <>
      <svg role="img" aria-label={`${angleNames[joint]} degrees versus elapsed time. Dashed markers indicate captured repetition boundaries.`}
        viewBox="0 0 720 248" width="100%" style={{maxWidth: 760, color: "#a7beb3"}}>
        {[0, 45, 90, 135, 180].map(value => <g key={value}>
          <line x1="48" x2="700" y1={y(value)} y2={y(value)} stroke="#365246" />
          <text x="40" y={y(value) + 4} textAnchor="end" fill="currentColor" fontSize="12">{value}°</text>
        </g>)}
        {(end > start ? [start, start + span / 2, end] : [start]).map(value =>
          <text key={value} x={x(value)} y="225" textAnchor={value === start ? "start" : value === end ? "end" : "middle"}
            fill="currentColor" fontSize="12">{value.toFixed(2)} s</text>)}
        {boundaries.flatMap(rep => (["start", "end"] as const).flatMap(edge => rep[edge] < start || rep[edge] > end ? [] : [
          <line key={`${rep.number}-${edge}`} x1={x(rep[edge])} x2={x(rep[edge])} y1="25" y2="205"
            stroke={edge === "start" ? "#92c5fb" : "#d7b972"} strokeDasharray={edge === "start" ? "5 4" : "2 4"}>
            <title>{`Rep ${rep.number} ${edge} · ${rep[edge]} seconds`}</title>
          </line>,
        ]))}
        {runs.map((run, index) => run.length === 1
          ? <circle key={index} cx={x(run[0].time)} cy={y(run[0].angle)} r="3" fill="#70ebbc" />
          : <polyline key={index} points={run.map(point => `${x(point.time)},${y(point.angle)}`).join(" ")}
            fill="none" stroke="#70ebbc" strokeWidth="2" />)}
      </svg>
      <p>{boundaries.length ? "Dashed markers show captured rep starts and ends." : "Repetition boundaries are unavailable for this window."}</p>
      <details><summary>Read recent sampled values and boundaries</summary>
        <table><caption>{angleNames[joint]} measurements · last {Math.min(25, samples.length)} samples</caption>
          <thead><tr><th scope="col">Elapsed time</th><th scope="col">Angle</th></tr></thead>
          <tbody>{samples.slice(-25).map(point => <tr key={point.time}>
            <td>{point.time.toFixed(3)} s</td><td>{point.angles[joint] === undefined ? "Unavailable" :
              `${point.angles[joint]}°${point.breaks?.includes(joint) ? " (after gap)" : ""}`}</td>
          </tr>)}</tbody>
        </table>
        {!!boundaries.length && <ul>{boundaries.map(rep => <li key={rep.number}>Rep {rep.number} · {rep.start}–{rep.end} s</li>)}</ul>}
      </details>
    </> : <p>No valid {angleNames[joint].toLowerCase()} measurements were captured.</p>}
  </section>;
}
