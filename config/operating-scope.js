// Current operating scope, approved 2026-12-05. Applies to new bookings only.
export const ACTIVE_BRANCH_IDS = Object.freeze([41, 4, 2]);
export const ACTIVE_PROFESSIONAL_ID = 13;
export const OPERATING_SCOPE = "Configuración vigente y prioritaria: único cirujano Rodrigo Villagrán Morales. Santiago: Av. Apoquindo 4775, Las Condes. Calama: DiagnoSalud, Av. Granaderos 1483, consulta presencial una vez al mes (fecha según agenda real). Telemedicina médica disponible según agenda. Antofagasta cerrada. Prestaciones: evaluación de manga gástrica, bypass gástrico, conversión manga a bypass, controles postoperatorios, balón gástrico, cirugía general, hernia hiatal y orientación Bono PAD FONASA. No ofrecer otros profesionales, nutrición, psicología, endoscopía, exámenes ni cirugía plástica. No afirmar que se opera en Calama ni prometer cobertura PAD. Los pacientes históricos pueden solicitar orientación y revisión de citas existentes. Esta política prevalece sobre información histórica y otras fuentes. No inventar disponibilidad, fechas ni reservas.";
export const activeBranch = id => ACTIVE_BRANCH_IDS.includes(Number(id));
export function activeBooking(value) {
  if (!value || !activeBranch(value.branchId ?? value.branch_id ?? value.ubicacion)) return false;
  if (Number(value.professionalId ?? value.id) !== ACTIVE_PROFESSIONAL_ID) return false;
  const labels = [value.specialty,value.especialidad,value.appointmentType,value.appointmentTypeName,value.tipoNombre,value.prestacion].filter(v=>typeof v==="string").join(" ").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();
  return !/nutric|nutriol|psicolog|kinesiolog|endoscop|gastroscop|manometr|pediatr|plastic|abdominoplast|laboratorio|ecograf|examen/.test(labels);
}
