import { test } from "node:test";
import assert from "node:assert/strict";
import { isChatwootPayload, parseChatwootInbound } from "../chatwoot-adapter/parse.js";
import { stripConversationNamespace } from "../chatwoot-adapter/client.js";

const incoming = {
  event: "message_created",
  message_type: "incoming",
  id: 9001,
  content: "Hola, quiero agendar",
  account: { id: 162472 },
  sender: { id: 55, name: "Juana Pérez", phone_number: "+56912345678" },
  conversation: { id: 1038, channel: "Channel::Whatsapp", inbox_id: 107690 },
  inbox: { id: 107690, name: "WhatsApp Soporte" },
};

test("isChatwootPayload detecta message_created y descarta Sunco", () => {
  assert.equal(isChatwootPayload(incoming), true);
  assert.equal(isChatwootPayload({ events: [{}], app: { id: "x" } }), false); // Sunco
  assert.equal(isChatwootPayload({ event: "conversation_updated" }), false);
  assert.equal(isChatwootPayload(null), false);
});

test("parseChatwootInbound normaliza un incoming al shape de Antonia", () => {
  const info = parseChatwootInbound(incoming);
  assert.equal(info.eventType, "conversation:message");
  assert.equal(info.authorType, "user");
  assert.equal(info.conversationId, "cw:1038");
  assert.equal(info.userText, "Hola, quiero agendar");
  assert.equal(info.transport, "chatwoot");
  assert.equal(info.channelDisplayName, "+56912345678");
  assert.equal(info.sourceProfileName, "Juana Pérez");
  assert.equal(info.appId, "162472");
  assert.equal(info.messageId, "9001");
});

test("outgoing (agente/bot) → authorType business y sin userText", () => {
  const info = parseChatwootInbound({ ...incoming, message_type: "outgoing", content: "respuesta" });
  assert.equal(info.authorType, "business");
  assert.equal(info.userText, "");
});

test("cae a conversation.meta.sender si no hay sender top-level", () => {
  const info = parseChatwootInbound({
    event: "message_created",
    message_type: "incoming",
    content: "x",
    conversation: { id: 7, meta: { sender: { phone_number: "+569" } } },
  });
  assert.equal(info.channelDisplayName, "+569");
  assert.equal(info.conversationId, "cw:7");
});

test("stripConversationNamespace quita el prefijo cw:", () => {
  assert.equal(stripConversationNamespace("cw:1038"), "1038");
  assert.equal(stripConversationNamespace("1038"), "1038");
});

// --- Refinamiento takeover: agente humano vs bot ---
test("outgoing de agente humano (sender.type 'user') → isHumanAgent true", () => {
  const info = parseChatwootInbound({
    ...incoming,
    message_type: "outgoing",
    content: "te ayudo yo",
    sender: { id: 2, name: "Agente", type: "user" },
  });
  assert.equal(info.authorType, "business");
  assert.equal(info.senderType, "user");
  assert.equal(info.isHumanAgent, true);
  assert.equal(info.businessText, "te ayudo yo");
});

test("outgoing del bot (sender.type 'agent_bot') → isHumanAgent false (echo, no takeover)", () => {
  const info = parseChatwootInbound({
    ...incoming,
    message_type: "outgoing",
    content: "soy Antonia",
    sender: { id: 3, name: "Antonia", type: "agent_bot" },
  });
  assert.equal(info.senderType, "agent_bot");
  assert.equal(info.isHumanAgent, false);
});

test("incoming (paciente) nunca es human agent", () => {
  assert.equal(parseChatwootInbound(incoming).isHumanAgent, false);
});

test("sender_type top-level capitalizado ('User') también cuenta como agente", () => {
  const info = parseChatwootInbound({
    ...incoming,
    message_type: "outgoing",
    content: "x",
    sender: { id: 2, name: "A" },
    sender_type: "User",
  });
  assert.equal(info.isHumanAgent, true);
});


test("parsea contexto referral de anuncio Meta y expone la imagen", () => {
  const info = parseChatwootInbound({
    ...incoming,
    content: "¡Hola! Quiero más información.",
    content_attributes: {
      referral: {
        headline: "Agenda tu evaluación",
        body: "Información de abdominoplastia y guatita delantal",
        image_url: "https://cdn.example.com/ad.jpg",
        media_type: "image",
        source_type: "ad",
        source_url: "https://fb.me/example",
      },
    },
  });
  assert.equal(info.referralContext.headline, "Agenda tu evaluación");
  assert.equal(info.referralContext.sourceType, "ad");
  assert.deepEqual(info.imageUrls, ["https://cdn.example.com/ad.jpg"]);
  assert.equal(info.hasVisualInput, true);
  assert.equal(info.hasUserImageAttachment, false);
});

test("imagen adjunta sin texto no se descarta y se entrega a visión", () => {
  const info = parseChatwootInbound({
    ...incoming,
    content: "",
    attachments: [
      {
        id: 88,
        file_type: "image",
        data_url: "https://cdn.example.com/paciente.png",
      },
    ],
  });
  assert.equal(info.userText, "Te envío una imagen.");
  assert.deepEqual(info.imageUrls, ["https://cdn.example.com/paciente.png"]);
  assert.equal(info.hasUserImageAttachment, true);
  assert.equal(info.hasVisualInput, true);
});

test("nota de voz sin texto no se descarta en silencio", () => {
  const info = parseChatwootInbound({
    ...incoming,
    content: "",
    attachments: [{ id: 89, file_type: "audio", data_url: "https://cdn.example.com/nota.ogg" }],
  });
  assert.match(info.userText, /nota de voz/);
  assert.equal(info.eventType, "conversation:message");
  assert.deepEqual(info.imageUrls, []);
});

test("audio con texto conserva el texto del paciente y un audio saliente no crea turno", () => {
  const audio = [{ id: 90, file_type: "audio", data_url: "https://cdn.example.com/nota.ogg" }];
  assert.equal(parseChatwootInbound({ ...incoming, content: "Hola", attachments: audio }).userText, "Hola");
  assert.equal(parseChatwootInbound({ ...incoming, message_type: "outgoing", content: "", attachments: audio }).userText, "");
});

test("modo de prueba: sólo atiende los teléfonos configurados y conserva el control humano", () => {
  const event = (message_type, phone_number, type) => parseChatwootInbound({
    event: "message_created", id: 1, message_type, content: "hola", account: { id: 162472 },
    conversation: { id: 7 }, sender: { phone_number, type },
  });
  const previous = process.env.ANTONIA_TEST_PHONES;
  try {
    process.env.ANTONIA_TEST_PHONES = "+56 9 0000 0001, +56900000002";
    assert.equal(event("incoming", "+56900000001").eventType, "conversation:message");
    assert.equal(event("incoming", "+56900000003").skipReason, "test_mode");
    assert.equal(event("incoming", undefined).eventType, "conversation:ignored");
    assert.equal(event("outgoing", undefined, "user").eventType, "conversation:message");
    process.env.ANTONIA_TEST_PHONES = "true";
    assert.equal(event("incoming", undefined).skipReason, "test_mode");
    delete process.env.ANTONIA_TEST_PHONES;
    assert.equal(event("incoming", "+56900000003").eventType, "conversation:message");
  } finally {
    if (previous === undefined) delete process.env.ANTONIA_TEST_PHONES; else process.env.ANTONIA_TEST_PHONES = previous;
  }
});
