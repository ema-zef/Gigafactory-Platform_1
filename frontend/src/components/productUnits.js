// Product Configurator display units only. Do not convert stored values.
export const productUnits = Object.freeze({
  cell_specific_capacity_ah: "Ah",
  capacity_of_one_stack_in_cell_mah: "mAh",
  cathode_area_m_2: "m²",
  cathode_mat_rate_mah_mm_2: "mAh/m²",
  cath_mix_kwh_kg: "KWh/Kg",
  cathode_coll_area_m_2: "m²",
  cathode_thickness_mm: "m",
  cath_weight_g: "g",
  "cath_prec_material_price_€": "€",
  cathode_voltage: "V",
  cath_am_kgco2_eq_kg_inv_min: "Kgco2_Eq/kg",
  cath_am_kgco2_eq_kg_inv_max: "Kgco2_Eq/kg",
  cath_add_kgco2_eq_kg_inv_min: "Kgco2_Eq/kg",
  cath_add_kgco2_eq_kg_inv_max: "Kgco2_Eq/kg",
  cath_binder_kgco2_eq_kg_inv_min: "Kgco2_Eq/kg",
  cath_binder_kgco2_eq_kg_inv_max: "Kgco2_Eq/kg",
  cath_solvent_kgco2_eq_kg_inv_min: "Kgco2_Eq/kg",
  cath_solvent_kgco2_eq_kg_inv_max: "Kgco2_Eq/kg",
  cath_curr_coll_kgco2_eq_kg_inv_min: "Kgco2_Eq/kg",
  cath_curr_coll_kgco2_eq_kg_inv_max: "Kgco2_Eq/kg",
  "cathode_am_w%": "W%",
  "cathode_additive_w%": "W%",
  "cathode_binder_w%": "W%",
  "cathode_solid_content_min_w%": "W%",
  "cathode_solid_content_max_w%": "W%",
  anode_area_m_2: "m²",
  anode_mat_rate_mah_mm_2: "m²",
  anode_material_kwh_kg: "KWh/Kg",
  anode_coll_area_m_2: "m²",
  anode_thickness_mm: "m",
  anode_voltage: "V",
  anode_binder_price: "€",
  separator_thickness: "m",
  housing_price: "€",
  electrolyte_l_cell: "l/cell",
  separator_kgco2_eq_kg_inv_min: "Kgco2_Eq/kg",
  separator_kgco2_eq_kg_inv_max: "Kgco2_Eq/kg",
  housing_kgco2_eq_kg_inv_min: "Kgco2_Eq/kg",
  housing_kgco2_eq_kg_inv_max: "Kgco2_Eq/kg",
  electrolite_kgco2_eq_kg_inv_min: "Kgco2_Eq/kg",
  electrolite_kgco2_eq_kg_inv_max: "Kgco2_Eq/kg",
  sealing_price_kg: "€/Kg",
  ano_weight_g: "g",
  targeted_electrode_loading_mah: "mAh",
  actual_specific_capacity_ah: "Ah",
  "ano_raw_material_price_€": "€",
  total_c_molecula_weight_g_mol: "g/mol",
  molecular_weight_of_compound_g_mol: "g/mol",
  separater_price_e_kg: "€/g",
  solvent_price_c: "€",
  solvent_price_a: "€",
  additive_price: "€",
  binder_price: "€",
  ano_am_kgco2_eq_kg_inv_min: "Kgco2_Eq/kg",
  ano_am_kgco2_eq_kg_inv_max: "Kgco2_Eq/kg",
  ano_add_kgco2_eq_kg_inv_min: "Kgco2_Eq/kg",
  ano_add_kgco2_eq_kg_inv_max: "Kgco2_Eq/kg",
  ano_binder_kgco2_eq_kg_inv_min: "Kgco2_Eq/kg",
  ano_binder_kgco2_eq_kg_inv_max: "Kgco2_Eq/kg",
  ano_solvent_kgco2_eq_kg_inv_min: "Kgco2_Eq/kg",
  ano_solvent_kgco2_eq_kg_inv_max: "Kgco2_Eq/kg",
  ano_curr_coll_kgco2_eq_kg_inv_min: "Kgco2_Eq/kg",
  ano_curr_coll_kgco2_eq_kg_inv_max: "Kgco2_Eq/k",
});

export function productUnitFor(name) {
  if (Object.hasOwn(productUnits, name)) return productUnits[name];
  const n = name.toLowerCase();
  if (n.includes("w%") || n.endsWith("_percent") || n.endsWith("_percentage")) return "%";
  if (n.includes("kg_m2")) return "kg/m²";
  if (n.includes("g_cell")) return "g/cell";
  if (n.includes("kg_cell")) return "kg/cell";
  if (n.endsWith("_kwh")) return "kWh";
  if (n.endsWith("_m2")) return "m²";
  if (n.endsWith("_m")) return "m";
  return "";
}
