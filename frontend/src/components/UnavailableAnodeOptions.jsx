export default function UnavailableAnodeOptions({ options }) {
  if (!options.length) return null;
  return <optgroup label="Anode product parameters requiring setup">
    {options.map(({ value, label, reason }) => <option key={value} value={value} disabled>{label} ({reason})</option>)}
  </optgroup>;
}
