import test from "node:test";
import assert from "node:assert/strict";
import { FUNNEL_LABELS, deriveFunnelLabels, mergeFunnelLabels, maybeSyncConversationLabels } from "../chatwoot-adapter/conversation-labels.js";

const fact = (field, value, subject = "self") => ({ field, value, subject });

test("prefiere el destino de atención sobre la residencia y reconoce comunas de Santiago", () => {
  assert.ok(deriveFunnelLabels({ conversation: { facts: [fact("residence", "Chillán"), fact("careDestination", "Santiago")] } }).includes("ciudad_santiago"));
  assert.ok(deriveFunnelLabels({ conversation: { facts: [fact("residence", "Ñuñoa")] } }).includes("ciudad_santiago"));
  assert.ok(deriveFunnelLabels({ contactDraft: { c_comuna: "ANTOFAGASTA" } }).includes("ciudad_antofagasta"));
});

test("clasifica procedimientos sin confundir conversión con manga o bypass", () => {
  const label = (v) => deriveFunnelLabels({ conversation: { facts: [fact("interest", v)] } }).find((l) => l.startsWith("proc_"));
  assert.equal(label("Conversión de manga a bypass"), "proc_conversion");
  assert.equal(label("manga gástrica"), "proc_manga");
  assert.equal(label("Bypass"), "proc_bypass");
  assert.equal(label("balón gástrico"), "proc_balon");
  assert.equal(label("hernia hiatal"), "proc_hernia_hiatal");
});

test("sin datos declarados sólo marca la etapa y el origen, no ciudad ni procedimiento", () => {
  assert.deepEqual(deriveFunnelLabels({ system: { fromMetaAd: true } }), ["etapa_1_interesado", "origen_meta_ads"]);
});

test("evaluación agendada exige reserva confirmada", () => {
  assert.ok(deriveFunnelLabels({ booking: { chosenSlot: {}, modelAttempt: { status: "uncertain" } } }).includes("etapa_2_agendando"));
  assert.ok(deriveFunnelLabels({ booking: { modelAttempt: { status: "confirmed" } } }).includes("etapa_3_evaluacion_agendada"));
});

test("conserva etiquetas del equipo y no retrocede la etapa", () => {
  const merged = mergeFunnelLabels(["recepción", "ciudad_calama", "etapa_5_cirugia_realizada"], ["ciudad_santiago", "etapa_1_interesado"]);
  assert.deepEqual(merged, ["recepción", "ciudad_santiago", "etapa_5_cirugia_realizada"]);
});

test("apagado no llama a Chatwoot; encendido combina y no repite; un fallo no lanza", async () => {
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push([opts.method, new URL(url).pathname.split("/").slice(5).join("/"), opts.body && JSON.parse(opts.body)]);
    const payload = url.endsWith("/conversations/7/labels") ? ["recepción"] : FUNNEL_LABELS.map((title) => ({ title }));
    return { ok: true, json: async () => ({ payload }) };
  };
  const state = { conversation: { facts: [fact("residence", "Santiago")] } };
  delete process.env.CHATWOOT_AUTO_LABELS_ENABLED;
  delete process.env.CHATWOOT_ADAPTER_DRY_RUN;
  assert.equal((await maybeSyncConversationLabels({ conversationId: "cw:7", state, fetchImpl })).skipped, "disabled");
  assert.equal(calls.length, 0);
  process.env.CHATWOOT_AUTO_LABELS_ENABLED = "true";
  try {
    assert.equal((await maybeSyncConversationLabels({ conversationId: "cw:7", state, fetchImpl })).synced, true);
    assert.deepEqual(calls.at(-1), ["POST", "conversations/7/labels", { labels: ["recepción", "ciudad_santiago", "etapa_1_interesado"] }]);
    assert.equal((await maybeSyncConversationLabels({ conversationId: "cw:7", state, fetchImpl })).skipped, "unchanged");
    const failed = await maybeSyncConversationLabels({ conversationId: "cw:8", state: {}, fetchImpl: async () => ({ ok: false, status: 500 }) });
    assert.equal(failed.synced, false);
  } finally { delete process.env.CHATWOOT_AUTO_LABELS_ENABLED; }
});
