// Etiquetas de embudo en Chatwoot: ciudad, procedimiento, etapa y origen.
//
// Opt-in con CHATWOOT_AUTO_LABELS_ENABLED=true. Reglas:
// - Sólo usa datos declarados por el paciente o reservas confirmadas. El texto de
//   un anuncio sirve para el origen, nunca para deducir ciudad o procedimiento.
// - Conserva las etiquetas del equipo; sólo reemplaza las de sus propios prefijos.
// - La etapa nunca retrocede: las etapas que marca el equipo mandan.
// - Un fallo aquí jamás interrumpe la respuesta al paciente.

const CATALOG = Object.freeze({
  ciudad_santiago: "Se atiende o vive en Santiago",
  ciudad_calama: "Se atiende o vive en Calama",
  ciudad_antofagasta: "Vive en Antofagasta (sede cerrada)",
  ciudad_otra: "Otra ciudad",
  proc_manga: "Manga gástrica",
  proc_bypass: "Bypass gástrico",
  proc_conversion: "Conversión de manga a bypass",
  proc_balon: "Balón gástrico",
  proc_hernia_hiatal: "Hernia hiatal",
  proc_cirugia_general: "Cirugía general",
  proc_bariatrica: "Cirugía bariátrica sin técnica definida",
  proc_otro: "Otro interés",
  etapa_1_interesado: "Conversa con Antonia",
  etapa_2_agendando: "Consultó o eligió cupos",
  etapa_3_evaluacion_agendada: "Reserva confirmada en Medinet",
  etapa_4_evaluacion_realizada: "La marca el equipo",
  etapa_5_cirugia_realizada: "La marca el equipo",
  pide_persona: "Pidió hablar con una persona",
  origen_meta_ads: "Llegó desde un anuncio de Meta",
});
export const FUNNEL_LABELS = Object.freeze(Object.keys(CATALOG));

const TIMEOUT_MS = 2500;
const norm = (v) => String(v ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
const METRO = new Set(["santiago", "santiago centro", "region metropolitana", "cerrillos", "cerro navia", "conchali",
  "el bosque", "estacion central", "huechuraba", "independencia", "la cisterna", "la florida", "la granja", "la pintana",
  "la reina", "las condes", "lo barnechea", "lo espejo", "lo prado", "macul", "maipu", "nunoa", "padre hurtado",
  "pedro aguirre cerda", "penalolen", "providencia", "pudahuel", "puente alto", "quilicura", "quinta normal", "recoleta",
  "renca", "san bernardo", "san joaquin", "san miguel", "san ramon", "vitacura", "colina", "lampa", "buin", "paine",
  "talagante", "penaflor", "melipilla"]);

function declared(state, field) {
  const facts = (state.conversation?.facts || []).filter((f) => f.field === field);
  return (facts.find((f) => f.subject === "self") || facts.at(-1))?.value;
}

function cityLabel(state) {
  const city = norm(declared(state, "careDestination") || declared(state, "residence") || state.contactDraft?.c_comuna);
  if (!city) return null;
  if (METRO.has(city)) return "ciudad_santiago";
  if (city === "calama") return "ciudad_calama";
  if (city === "antofagasta") return "ciudad_antofagasta";
  return "ciudad_otra";
}

function procedureLabel(state) {
  const interest = norm(declared(state, "interest") || state.dealDraft?.dealInteres);
  if (!interest) return null;
  if (/conversion|revision/.test(interest) || (/manga/.test(interest) && /\ba bypass\b/.test(interest))) return "proc_conversion";
  if (/balon/.test(interest)) return "proc_balon";
  if (/bypass/.test(interest)) return "proc_bypass";
  if (/manga/.test(interest)) return "proc_manga";
  if (/hiatal/.test(interest)) return "proc_hernia_hiatal";
  if (/hernia|vesicula|colecist|cirugia general/.test(interest)) return "proc_cirugia_general";
  if (/bariatric|bajar de peso|obesidad/.test(interest)) return "proc_bariatrica";
  return "proc_otro";
}

function stageLabel(state) {
  const booking = state.booking || {};
  if (booking.modelAttempt?.status === "confirmed") return "etapa_3_evaluacion_agendada";
  if (booking.chosenSlot || booking.pendingSlots?.length) return "etapa_2_agendando";
  return "etapa_1_interesado";
}

export function deriveFunnelLabels(state = {}, { humanRequested = false } = {}) {
  return [cityLabel(state), procedureLabel(state), stageLabel(state),
    humanRequested ? "pide_persona" : null,
    state.system?.fromMetaAd ? "origen_meta_ads" : null].filter(Boolean);
}

const stageRank = (label) => Number(/^etapa_(\d)_/.exec(label)?.[1] || 0);

export function mergeFunnelLabels(current = [], derived = []) {
  const stage = [...current, ...derived].filter((l) => stageRank(l)).sort((a, b) => stageRank(b) - stageRank(a))[0];
  const replaced = ["ciudad_", "proc_"].filter((prefix) => derived.some((l) => l.startsWith(prefix)));
  const kept = current.filter((l) => !stageRank(l) && !replaced.some((prefix) => l.startsWith(prefix)));
  return [...new Set([...kept, ...derived.filter((l) => !stageRank(l)), ...(stage ? [stage] : [])])];
}

function client(fetchImpl) {
  const base = (process.env.CHATWOOT_API_URL || "https://app.chatwoot.com").replace(/\/+$/, "");
  const account = process.env.CHATWOOT_ACCOUNT_ID || "162472";
  return async (path, body) => {
    const res = await fetchImpl(`${base}/api/v1/accounts/${account}${path}`, {
      method: body ? "POST" : "GET",
      headers: { "Content-Type": "application/json", api_access_token: process.env.CHATWOOT_API_TOKEN || "" },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`Chatwoot labels failed ${res.status}`);
    const payload = (await res.json())?.payload;
    if (!Array.isArray(payload) && !body) throw new Error("Chatwoot labels invalid response");
    return payload;
  };
}

let catalogReady = false;
async function ensureCatalog(call) {
  if (catalogReady) return;
  const existing = new Set((await call("/labels")).map((l) => l.title));
  for (const [title, description] of Object.entries(CATALOG)) {
    if (!existing.has(title)) await call("/labels", { title, description, color: "#1F93FF", show_on_sidebar: false });
  }
  catalogReady = true;
}

export async function maybeSyncConversationLabels({ conversationId, state, humanRequested = false, fetchImpl = fetch } = {}) {
  if (process.env.CHATWOOT_AUTO_LABELS_ENABLED !== "true") return { skipped: "disabled" };
  if (process.env.CHATWOOT_ADAPTER_DRY_RUN === "true") return { skipped: "dry_run" };
  const id = String(conversationId || "").replace(/^cw:/, "");
  if (!/^\d+$/.test(id)) return { skipped: "not_chatwoot" };
  try {
    const derived = deriveFunnelLabels(state, { humanRequested });
    const fingerprint = derived.join("|");
    state.system ||= {};
    if (state.system.funnelLabels === fingerprint) return { skipped: "unchanged" };
    const call = client(fetchImpl);
    await ensureCatalog(call);
    const current = await call(`/conversations/${id}/labels`);
    const labels = mergeFunnelLabels(current, derived);
    // Este endpoint reemplaza la lista completa: por eso se lee y combina antes.
    if (labels.length !== current.length || labels.some((l) => !current.includes(l)))
      await call(`/conversations/${id}/labels`, { labels });
    state.system.funnelLabels = fingerprint;
    return { synced: true, labels };
  } catch (error) {
    console.warn("CHATWOOT_LABELS_SYNC_WARNING", error.message);
    return { synced: false, error: error.message };
  }
}
