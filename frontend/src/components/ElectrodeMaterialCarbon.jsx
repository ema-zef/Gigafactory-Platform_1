const materialNames = {
  active_material_kg: "Active material",
  additive_kg: "Additive",
  binder_kg: "Binder",
  solvent_kg: "Solvent",
  collector_kg: "Current collector",
};

const format = value => value == null ? "—" : Number(value).toLocaleString(undefined, { maximumSignificantDigits: 7 });

export default function ElectrodeMaterialCarbon({ carbon }) {
  const electrodes = ["cathode", "anode"].filter(side => Object.keys(carbon?.[`${side}_materials`]?.items ?? {}).length > 0);
  if (!electrodes.length) return null;
  return <section aria-label="Electrode material emissions" style={{ marginBlock: 20 }}>
    <h3>Electrode material emissions</h3>
    <p>Total CO₂e is <strong>{format(carbon.total)} kg/day</strong>.</p>
    {electrodes.map(side => <MaterialBreakdown key={side} side={side} materials={carbon[`${side}_materials`]} />)}
  </section>;
}

function MaterialBreakdown({ side, materials }) {
  const rows = Object.entries(materials.items);
  const materialName = key => materialNames[key.slice(side.length + 1)];
  const electrodeName = side === "cathode" ? "Cathode" : "Anode";
  const missing = rows.filter(([, item]) => item.nominal_kgco2e_day == null);
  const singleBounds = rows.filter(([, item]) => item.nominal_kgco2e_day != null && (item.factor_min == null || item.factor_max == null));
  return <section aria-label={`${electrodeName} material emissions`} style={{ marginBlock: 16 }}>
    <h4>{electrodeName} materials</h4>
    <p><strong>{format(materials.nominal)} kg CO₂e/day</strong> from configured factors.</p>
    {materials.lower != null && <p>{electrodeName} material range {format(materials.lower)}–{format(materials.upper)} kg CO₂e/day.</p>}
    {missing.length > 0 && <p role="status">Missing emission factors for {missing.map(([key]) => materialName(key)).join(", ")}. Reported material emissions are partial.</p>}
    {singleBounds.length > 0 && <p>Using the single available factor for {singleBounds.map(([key]) => materialName(key)).join(", ")}.</p>}
    <div style={{ overflowX: "auto" }}>
      <table className="results-table">
        <thead><tr>{["Material", "Demand (kg/day)", "Minimum factor (kg CO₂e/kg)", "Maximum factor (kg CO₂e/kg)", "Nominal emissions (kg CO₂e/day)"].map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead>
        <tbody>{rows.map(([key, item]) => <tr key={key}>
          <th scope="row">{materialName(key)}</th><td>{format(item.quantity_kg_day)}</td>
          <td>{format(item.factor_min)}</td><td>{format(item.factor_max)}</td><td>{format(item.nominal_kgco2e_day)}</td>
        </tr>)}</tbody>
      </table>
    </div>
  </section>;
}
