import { useEffect, useState } from "react";
import axios from "axios";
import { withParameterLabels } from "./parameterLabels.js";

const API = import.meta.env.VITE_API_URL || "http://localhost:8000";
const enabled = import.meta.env.VITE_SHARED_PARAMETER_LABELS_ENABLED === "true";

export default function useParameterLabels(parameters) {
  const signature = JSON.stringify([...new Set(parameters.map(parameter => parameter.labelIdentifier ?? parameter.value))].sort());
  const [resolved, setResolved] = useState({ signature: "", labels: {}, error: "" });
  useEffect(() => {
    if (!enabled || signature === "[]") return;
    const controller = new AbortController();
    axios.post(`${API}/parameter-labels/resolve`, { identifiers: JSON.parse(signature) }, { signal: controller.signal }).then(({ data }) => {
      if (!data?.labels || typeof data.labels !== "object" || Array.isArray(data.labels)) throw new Error("Invalid label registry response");
      if (!controller.signal.aborted) setResolved({ signature, labels: data.labels, error: "" });
    }).catch(() => {
      if (!controller.signal.aborted) setResolved({ signature, labels: {}, error: "Shared parameter labels could not be loaded. Parameter names are shown instead." });
    });
    return () => controller.abort();
  }, [signature]);
  const current = resolved.signature === signature;
  return {
    parameters: withParameterLabels(parameters, current ? resolved.labels : {}),
    status: !enabled ? "Shared numbered labels are awaiting setup. P identifies equipment/production parameters; IP identifies product parameters." : current ? resolved.error : "Loading shared parameter labels…",
  };
}
