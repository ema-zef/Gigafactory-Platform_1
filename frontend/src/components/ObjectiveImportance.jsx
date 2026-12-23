const percent = lambda => Number((lambda * 100).toPrecision(14)).toString();

export function ImportanceInput({ label, value, count, onChange }) {
  const automatic = percent(1 / count);
  return <input aria-label={label} type="number" min="0" max="100" step="any" style={{width: 100}}
    value={count === 1 || value == null ? automatic : value === "" ? "" : percent(Number(value))} placeholder={automatic}
    disabled={count === 1} onChange={event => onChange(event.target.value === "" ? "" : Number(event.target.value) / 100)} />;
}

export function ImportanceSummary({ importance, onReset }) {
  return <div><p>Edit the objective importance percentages directly. Each must be positive and the total must equal 100%. Clear an entry to use its equal-share default. These weights determine the relative priority of the performance objectives, not the matrix relationship weights.</p>
    <p role={importance.valid ? "status" : "alert"}><strong>Total importance: {percent(importance.total)}%</strong>{!importance.valid && " — Adjust the percentages to total 100% before calculating."}{" "}<button type="button" onClick={onReset}>Reset to equal importance</button></p></div>;
}
