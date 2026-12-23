import { parameterExportLabel } from "./parameterLabels.js";
import { scientificOptionText } from "./scientificParameterOptions.js";

export default function ScientificParameterSelect({ options, value, onChange, ariaLabel, excludedValues = [] }) {
  const selected = options.find(option => option.value === value);
  return <select aria-label={ariaLabel} value={selected?.value ?? ""} title={selected ? parameterExportLabel(selected) : undefined} onChange={event => onChange(event.target.value)}>
    <option value="">Select parameter</option>
    {options.map(option => <option key={option.value} value={option.value} title={parameterExportLabel(option)} disabled={excludedValues.includes(option.value)}>{scientificOptionText(option)}</option>)}
  </select>;
}
