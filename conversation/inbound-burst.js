// People often write one idea across several quick messages. Turns are processed
// one at a time per conversation, so a queued message must be visible to the turn
// that is already running: only the newest one is answered, with all the texts.
// Kept in memory on purpose: every message is already stored in the history.
const MAX_TEXTS = 10;
const numeric = value => /^\d+$/.test(String(value ?? ''));

export function createInboundBursts() {
  const bursts = new Map();
  return {
    // Call before waiting for the conversation lock. Retries of an older id never win.
    arrived(conversationId, messageId) {
      if (!numeric(messageId)) return;
      const burst = bursts.get(conversationId) || { latest: null, turns: [] };
      if (burst.latest === null || BigInt(messageId) > BigInt(burst.latest)) burst.latest = String(messageId);
      bursts.set(conversationId, burst);
    },
    superseded(conversationId, messageId) {
      const latest = bursts.get(conversationId)?.latest;
      return Boolean(latest) && numeric(messageId) && BigInt(latest) > BigInt(messageId);
    },
    // Leave an unanswered turn for the newer message that will answer it.
    defer(conversationId, turn) {
      const burst = bursts.get(conversationId);
      if (burst) burst.turns = [...burst.turns, turn].slice(-MAX_TEXTS);
    },
    // Unanswered earlier turns; the caller becomes responsible for them.
    take(conversationId) {
      const burst = bursts.get(conversationId);
      const turns = burst?.turns || [];
      if (burst) burst.turns = [];
      return turns;
    },
    // Forget the conversation once its newest message has been processed.
    finished(conversationId, messageId) {
      if (bursts.get(conversationId)?.latest === String(messageId)) bursts.delete(conversationId);
    },
  };
}

// Show the burst to the model as a single user turn.
export function mergeBurstHistory(history, texts) {
  if (texts.length < 2) return history;
  const merged = [...history];
  for (let i = 0; i < texts.length && merged.at(-1)?.role === 'user'; i += 1) merged.pop();
  merged.push({ role: 'user', content: texts.join('\n') });
  return merged;
}
