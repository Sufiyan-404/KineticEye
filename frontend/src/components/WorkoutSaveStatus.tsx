export function WorkoutSaveStatus({status, retry}: {
  status: "idle" | "saving" | "saved" | "error";
  retry: () => void;
}) {
  if (status === "idle") return null;
  if (status === "error") return <div role="alert" className="review-error">
    Workout is unsaved. Check that browser storage is available.{" "}
    <button type="button" className="review-back" onClick={retry}>Retry save</button>
  </div>;
  return <p role="status" className="review-notice">
    {status === "saved" ? "Saved to workout history on this browser." : "Saving workout…"}
  </p>;
}
