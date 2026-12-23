import { useState } from "react";
import { evaluateVariationBatch } from "./parameterVariation.js";

export default function InfluenceBatch({ kind, columns, disabled, evaluate, onCapture }) {
  const [values, setValues] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const joint = kind === "joint";

  function run() {
    setNotice("");
    setError("");
    try {
      const points = evaluateVariationBatch(values, columns.length, evaluate);
      if (onCapture(points) === false) {
        setError("Cases captured locally, but not added to the shared R0 map. See the scenario comparison status below.");
        return;
      }
      setNotice(`Added ${points.length} ${kind} ${points.length === 1 ? "case" : "cases"} to the Influence Map.`);
    } catch (failure) {
      setError(failure.message);
    }
  }

  return <details style={{ marginTop: 12 }}>
    <summary>Run a batch of {kind} changes</summary>
    <p>{joint ? "Enter one combination per line, with comma-separated values in the order shown below." : "Enter one value per line for the selected parameter."} Each case starts from the reference values.</p>
    <p>{columns.join(" → ")}</p>
    <label>{joint ? "Joint combinations" : "Single-parameter variations"}<br />
      <textarea rows={4} cols={36} placeholder={joint ? columns.map(() => "5").join(", ") : "-5\n0\n5"} value={values} onChange={event => {
        setValues(event.target.value);
        setNotice("");
        setError("");
      }} />
    </label><br />
    <button type="button" disabled={disabled || !values.trim()} onClick={run}>Run and capture {kind} batch</button>
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert">{error}</p>}
  </details>;
}
