import type { Exercise } from "../lib/analysisApi";

export const exerciseDetails = {
  pushup: {
    name: "Push-up", plural: "Push-ups", image: "/images/pushup-form-reference.webp",
    joints: "shoulder, elbow, wrist, hip and ankle",
    ready: "Hold the top of a push-up briefly.",
  },
  squat: {
    name: "Bodyweight squat", plural: "Squats", image: "/images/bodyweight-squat.webp",
    joints: "shoulder, hip, knee and ankle",
    ready: "Stand upright briefly with your feet in place.",
  },
};

export function ExerciseSelector({exercise, onChange, disabled = false}: {
  exercise: Exercise; onChange: (exercise: Exercise) => void; disabled?: boolean;
}) {
  return <label className="review-exercise-choice">
    Exercise
    <select value={exercise} disabled={disabled} onChange={event => onChange(event.target.value as Exercise)}>
      <option value="pushup">Push-up</option>
      <option value="squat">Bodyweight squat</option>
    </select>
  </label>;
}
