const format = value => value.toLocaleString(undefined, { maximumSignificantDigits: 7 });

export default function SlurryDemandTable({ geometry }) {
  const rows = ["cathode", "anode"].flatMap(side => {
    const demand = geometry?.[side]?.slurry_demand;
    return demand ? [{ side, demand }] : [];
  });
  if (!rows.length) return null;

  return <section aria-label="Reverse slurry demand" style={{ marginBlock: 20 }}>
    <h3>Reverse slurry demand</h3>
    <p>Coated area × mass loading gives dry coating demand. Dividing by the solids fraction gives wet slurry demand. Upstream input also accounts for the yields of the preceding steps.</p>
    <div style={{ overflowX: "auto" }}>
      <table className="results-table">
        <thead><tr>{["Electrode", "Coated area (m²/day)", "Mass loading (kg/m²)", "Solids (w%)", "Dry coating (kg/day)", "Wet slurry required (kg/day)", "Upstream slurry input (kg/day)"].map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead>
        <tbody>{rows.map(({ side, demand }) => <tr key={side}>
          <th scope="row">{side === "cathode" ? "Cathode" : "Anode"}</th>
          <td>{format(demand.coated_area_m2_day)}</td>
          <td>{format(demand.mass_loading_kg_m2)}</td>
          <td>{format(demand.solids_content_w_pct)}</td>
          <td>{format(demand.dry_coating_kg_day)}</td>
          <td>{format(demand.wet_slurry_required_kg_day)}</td>
          <td>{format(demand.upstream_slurry_input_kg_day)}</td>
        </tr>)}</tbody>
      </table>
    </div>
  </section>;
}
