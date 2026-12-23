// Record values and record IDs do not change a parameter's display identity.
export function parameterLabelIdentity(identifier) {
  try {
    const parts = JSON.parse(identifier);
    if (!Array.isArray(parts) || !parts.every(part => typeof part === "string")) return null;
    if (parts.length === 2 && parts[0] === "equipment" && parts[1].trim()) {
      return { key: JSON.stringify(parts), prefix: "P", name: parts[1] };
    }
    if (parts.length === 3 && ["product_configuration", "production_configuration"].includes(parts[0]) && parts[2].trim()) {
      return { key: JSON.stringify([parts[0], parts[2]]), prefix: parts[0] === "product_configuration" ? "IP" : "P", name: parts[2] };
    }
  } catch { /* Unknown legacy IDs retain their full parameter names. */ }
  return null;
}

export function parameterDisplayCode(parameter) {
  if (parameter.code) return parameter.code;
  const identity = parameterLabelIdentity(parameter.value ?? parameter.id);
  // Never invent sequential numbers from the current scenario's order.
  return identity ? `${identity.prefix} · ${identity.name}` : parameter.label;
}

export function withParameterLabels(parameters, labels = {}) {
  return parameters.map(parameter => {
    const code = labels[parameter.labelIdentifier ?? parameter.value];
    return { ...parameter, code: code && parameter.occurrenceLabel ? `${code} (${parameter.occurrenceLabel})` : code };
  });
}

export function parameterExportLabel(parameter) {
  return parameter.code ? `${parameter.code} · ${parameter.label}` : parameter.label;
}

// Interactive editors use compact names; IDs and export labels stay intact.
export function directionalParameterName(parameter) {
  if (parameter.legacy) return parameter.label;
  return parameter.label.split(" / ").at(-1).trim();
}
