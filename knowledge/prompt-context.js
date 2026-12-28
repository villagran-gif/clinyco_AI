import { readAllKnowledge } from "./repository.js";
import { OPERATING_SCOPE } from "../config/operating-scope.js";
import { currentPadPromptLines } from "./fonasa-pad.js";

function listActiveRecords(payload) {
  if (!payload || !Array.isArray(payload.records)) return [];
  return payload.records.filter((record) => record && record.activo !== false);
}

function formatList(values = []) {
  return (Array.isArray(values) ? values : [])
    .filter(Boolean)
    .join(", ");
}

export function buildKnowledgePromptContext() {
  const snapshot = readAllKnowledge();
  const lines = [OPERATING_SCOPE, ...currentPadPromptLines()];

  // --- Profesionales detalle operativo (from "Equipo medico" tab) ---
  const profDetail = (snapshot.professionals_detail?.records || [])
    .filter((r) => r && /rodrigo\s+villagr[aá]n/i.test(r.nombre_profesional || ""))
    .slice(0, 60);
  if (profDetail.length) {
    lines.push("Base de conocimiento operativa:");
    lines.push("- Equipo médico (detalle operativo):");
    for (const p of profDetail) {
      const bits = [
        p.nombre_profesional,
        p.categoria_operativa,
        p.especialidad_web,
        p.horario ? `Horario: ${p.horario}` : null,
        p.valor_interpretado || p.valor ? `Valor: ${p.valor_interpretado || p.valor}` : null,
        p.valor_observacion ? `(${p.valor_observacion})` : null,
        p.previo_pago ? `Previo pago: ${p.previo_pago}` : null,
        p.duracion_interpretada || p.duracion ? `Duración: ${p.duracion_interpretada || p.duracion}` : null,
        p.limites_edad ? `Edad: ${p.limites_edad}` : null,
        p.telemedicina ? `Modalidad: ${p.telemedicina}` : null,
        p.sobrecupo ? `Sobrecupo: ${p.sobrecupo}` : null,
        p.revision_examenes ? `Rev. exámenes: ${p.revision_examenes}` : null,
        p.revision_examenes_dias ? `(${p.revision_examenes_dias})` : null,
        p.observaciones && p.observaciones !== "SIN OBSERVACIONES" ? `Obs: ${p.observaciones}` : null,
        p.notas ? `Notas: ${p.notas}` : null,
        p.agendamiento_web ? `Agenda web: ${p.agendamiento_web}` : null
      ].filter(Boolean);
      lines.push(`  - ${bits.join(" | ")}`);
    }
  }

  // --- Procedimientos ---
  const procedures = listActiveRecords(snapshot.procedures).slice(0, 10);
  if (procedures.length) {
    lines.push("- Procedimientos:");
    for (const procedure of procedures) {
      const bits = [
        procedure.procedimiento,
        procedure.categoria,
        procedure.requiere_peso_estatura ? "Pedir peso y estatura" : null,
        procedure.se_puede_orientar_sin_rut ? "Se puede orientar sin RUT" : null,
        procedure.observaciones,
        procedure.notas_para_bot ? `Bot: ${procedure.notas_para_bot}` : null
      ].filter(Boolean);
      lines.push(`  - ${bits.join(" | ")}`);
    }
  }

  // --- FAQ seguras ---
  const faqs = listActiveRecords(snapshot.faq_medical_safe).filter(f => !/antofagasta|nutricionista|psic[oó]log|endoscop|cirug[ií]a pl[aá]stica/i.test([f.pregunta_frecuente,f.respuesta_aprobada,f.notas_para_bot].join(' '))).slice(0, 10);
  if (faqs.length) {
    lines.push("- FAQ seguras:");
    for (const faq of faqs) {
      const bits = [
        `Pregunta: ${faq.pregunta_frecuente}`,
        `Respuesta: ${faq.respuesta_aprobada}`,
        faq.cuando_derivar ? `Derivar: ${faq.cuando_derivar}` : null,
        faq.no_prometer ? `No prometer: ${faq.no_prometer}` : null,
        faq.notas_para_bot ? `Bot: ${faq.notas_para_bot}` : null
      ].filter(Boolean);
      lines.push(`  - ${bits.join(" | ")}`);
    }
  }

  return lines.join("\n");
}
