export function jointFixture() {
  const fields = ["sei_state", "cei_state", "cell_capacity_kwh", "processingtime_min"];
  const ids = fields.map((field, index) => JSON.stringify(index === 3 ? ["equipment_occurrence", "assembly", "formation", field] : ["product_configuration", "1", field]));
  const parameterById = new Map(ids.map((id, index) => [id, { value: id, label: index === 3 ? "Formation_Processingtime_Min" : fields[index], parameterName: fields[index], occurrenceLabel: index === 3 ? "Assembly 5" : undefined, referenceValue: [.001, .001, .00997, 1440][index], referenceUnit: ["nm", "nm", "kWh", ""][index] }]));
  const propagation = ids.map((id, i) => { const nominal = [-.0003, -.0003, .001994, -162][i]; return [id, { nominal, lower: nominal, upper: nominal }]; });
  const inputs = ids.slice(0, 3).map((id, i) => ({ id, label: fields[i], reference: parameterById.get(id).referenceValue, delta: propagation[i][1].nominal, current: parameterById.get(id).referenceValue + propagation[i][1].nominal, unit: parameterById.get(id).referenceUnit }));
  return { inputs, propagation, parameterById, joint: true, importance: new Map([[ids[3], 1]]), analysis: { change: .1125, lower: .1125, upper: .1125, details: [{ id: ids[3], reference: 1440, absolute: 1278, absoluteLower: 1278, absoluteUpper: 1278, finiteChange: -162 }] } };
}
export function kpiFixture() {
  const reference = { source: "saved", name: "R0 pilot", result: { product: { cell_capacity_kwh: .01 }, capacity: { required_good_cells_day: 100 }, overall: { costs: { total: 250 }, carbon: { total: 0 }, energy: { total: 40 } } } };
  const result = { product: { cell_capacity_kwh: .02 }, capacity: { required_good_cells_day: 100 }, overall: { costs: { total: 200 }, carbon: { total: 5 }, energy: { total: 40 } } };
  return { reference, result };
}
