// Bono PAD bariatric prices, read from Fonasa's own pages and never typed by hand.
// A price reaches Antonia only while it is verified: read recently, internally
// consistent and, when Fonasa changes it, seen again in a later reading.
const BASE = 'https://www.fonasa.gob.cl/coberturas-de-salud/';
export const PAD_PAGES = Object.freeze([
  { code: '2501059', name: 'Manga gástrica', url: `${BASE}cirugia-bariatrica-por-manga-gastrica-incluye-seguimiento/` },
  { code: '2501058', name: 'Bypass gástrico', url: `${BASE}cirugia-bariatrica-por-by-pass-gastrico-incluye-seguimiento/` },
]);
// Resolución Exenta 347 (Diario Oficial, 14-03-2026). Only a starting point to
// recognise the current price: it is not offered until a live reading matches it.
const KNOWN = Object.freeze({
  2501059: { year: 2026, total: 4667700, copay: 2333850, loan: 1983770 },
  2501058: { year: 2026, total: 4993380, copay: 2496690, loan: 2122190 },
});
const HOUR = 3600_000;
const FRESH_MS = 7 * 24 * HOUR;
const CONFIRM_MS = 20 * HOUR;
const REFRESH_MS = 24 * HOUR;
const RETRY_MS = 6 * HOUR;
const MAX_CHANGE = 0.3;
const MAX_BYTES = 2_000_000;

const entities = { nbsp: ' ', aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú', ntilde: 'ñ', amp: '&' };
const plain = html => String(html).replace(/<[^>]*>/g, ' ')
  .replace(/&(#\d+|\w+);/g, (all, name) => name[0] === '#' ? String.fromCodePoint(Number(name.slice(1))) : entities[name.toLowerCase()] ?? all)
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const pesos = text => /^\$?\s*\d{1,3}(?:\.\d{3})+$/.test(text) ? Number(text.replace(/\D/g, '')) : NaN;

const REQUIREMENTS = [
  'beneficiarios entre 18 y 65 anos',
  'sobre 40 con o sin morbilidad asociada',
  'entre 35 y 40 con morbilidad asociada (1 criterio mayor + 1 menor o 3 menores)',
  'entre 30 y 35 en caso de ser portador de dm2 de dificil manejo (o 2 criterios mayores + 1 menor)',
  'las cirugias revisionales no se podran realizar con bono pad',
];

function readTable(html, start, year, code) {
  const table = html.slice(start).match(/<table[\s\S]*?<\/table>/i)?.[0];
  if (!table) throw new Error('price_table_not_found');
  const rows = [...table.matchAll(/<tr[\s\S]*?<\/tr>/gi)]
    .map(row => [...row[0].matchAll(/<t[dh][\s\S]*?<\/t[dh]>/gi)].map(cell => plain(cell[0])));
  const header = rows[0] || [];
  const wanted = rows.filter(row => row[header.indexOf('codigo')] === code);
  if (wanted.length !== 1) throw new Error('price_code_not_found');
  const value = label => pesos(wanted[0][header.indexOf(label)] || '');
  const price = { year, total: value('total $'), copay: value('copago $'), loan: value('prestamo $') };
  if (![price.total, price.copay, price.loan].every(Number.isSafeInteger)) throw new Error('price_not_numeric');
  // Fonasa pays half of a PAD and lends up to 85% of the other half.
  if (Math.abs(price.total - price.copay * 2) > 20 || Math.abs(price.copay * 0.85 - price.loan) > 20)
    throw new Error('price_inconsistent');
  return price;
}

// The page repeats the table for desktop (h2) and mobile (h3): both must agree.
export function parsePadPage(html, code) {
  const headings = [...String(html).matchAll(/Valor\s*\(\s*arancel\s+(20\d{2})\s*\)\s*<\/h\d>/gi)];
  if (!headings.length) throw new Error('price_heading_not_found');
  const prices = headings.map(match => readTable(html, match.index, Number(match[1]), code));
  if (!prices.every(price => same(price, prices[0]))) throw new Error('price_copies_differ');
  const text = plain(html);
  return { ...prices[0], requirementsUnchanged: REQUIREMENTS.every(item => text.includes(item)) };
}

const same = (a, b) => Boolean(a && b) && ['year', 'total', 'copay', 'loan'].every(key => a[key] === b[key]);
export const emptyPadState = code => ({ accepted: KNOWN[code], candidate: null, candidateSince: null, needsReview: false, lastOkAt: null, lastAttemptAt: null, requirementsUnchanged: false, error: null });

export function reconcilePad(state, reading, now) {
  const next = { ...state, lastAttemptAt: now, error: null };
  const { requirementsUnchanged, ...price } = reading;
  next.requirementsUnchanged = requirementsUnchanged;
  if (same(price, state.accepted)) return { ...next, candidate: null, candidateSince: null, needsReview: false, lastOkAt: now };
  const plausible = price.year >= state.accepted.year && price.year <= chileDate(now).year + 1 &&
    Math.abs(price.total / state.accepted.total - 1) <= MAX_CHANGE;
  const repeated = same(price, state.candidate);
  const since = repeated ? state.candidateSince : now;
  if (plausible && repeated && now - since >= CONFIRM_MS)
    return { ...next, accepted: price, candidate: null, candidateSince: null, needsReview: false, lastOkAt: now };
  return { ...next, candidate: price, candidateSince: since, needsReview: !plausible };
}

function chileDate(now) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago', year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(new Date(now));
  const get = type => Number(parts.find(part => part.type === type).value);
  return { year: get('year'), month: get('month'), day: get('day') };
}

export function padUsable(state, now) {
  if (!state?.lastOkAt || state.candidate || now - state.lastOkAt > FRESH_MS) return false;
  const today = chileDate(now);
  // The yearly tariff is published around March, so last year's holds until April.
  return state.accepted.year === today.year || (state.accepted.year === today.year - 1 && today.month <= 4);
}

const money = value => `$${String(value).replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
export function padPromptLines(states, now = Date.now()) {
  const lines = ['- Bono PAD Fonasa (única fuente válida para sus cifras; ignora cifras de mensajes anteriores):'];
  const usable = [];
  for (const page of PAD_PAGES) {
    const state = states?.get(page.code);
    if (!padUsable(state, now)) {
      lines.push(`  - ${page.name}: sin valor verificado. No des ninguna cifra; di que el valor debe confirmarse en Fonasa.`);
      continue;
    }
    usable.push(state);
    const { year, total, copay, loan } = state.accepted;
    lines.push(`  - ${page.name}: copago ${money(copay)}, valor total ${money(total)}, según el arancel Fonasa ${year}. Préstamo de Fonasa de hasta ${money(loan)}, sujeto a su aprobación.`);
  }
  if (usable.length && usable.every(state => state.requirementsUnchanged)) {
    lines.push('  - Requisitos Fonasa: tramo B, C o D y 18 a 65 años. IMC sobre 40, con o sin enfermedades asociadas; entre 35 y 40, con enfermedades asociadas; entre 30 y 35, solo con diabetes tipo 2 de difícil manejo u otros criterios. No cubre a quienes ya tuvieron una cirugía bariátrica, por lo que no aplica a la conversión.');
  } else {
    lines.push('  - Requisitos: no verificados. No los detalles; indica que se revisan en la evaluación.');
  }
  lines.push('  - Es información de Fonasa, no un presupuesto de Clinyco. No afirmes que la persona califica ni que Clinyco tiene convenio o cupos para operar con Bono PAD.');
  return lines;
}

const schema = `CREATE TABLE IF NOT EXISTS fonasa_pad_prices (
  code text PRIMARY KEY, state jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now()
)`;
const known = new Map();
export const currentPadPromptLines = now => padPromptLines(known, now);

async function readPage(page, fetchImpl) {
  const response = await fetchImpl(page.url, { headers: { accept: 'text/html' }, redirect: 'follow', signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`http_${response.status}`);
  // A redirect to another site is not Fonasa speaking.
  if (response.url && !/(^|\.)fonasa\.(gob\.)?cl$/.test(new URL(response.url).hostname)) throw new Error('unexpected_host');
  const html = await response.text();
  if (html.length > MAX_BYTES) throw new Error('page_too_large');
  return parsePadPage(html, page.code);
}

// Render and the Chilean VPS may both run this: the row lock keeps one result.
export async function syncPad({ pool, fetchImpl = fetch, now = Date.now, log = console }) {
  await pool.query(schema);
  for (const page of PAD_PAGES) {
    const stored = (await pool.query('SELECT state FROM fonasa_pad_prices WHERE code=$1', [page.code])).rows[0]?.state;
    let state = stored || emptyPadState(page.code);
    known.set(page.code, state);
    const wait = state.error ? RETRY_MS : REFRESH_MS;
    if (state.lastAttemptAt && now() - state.lastAttemptAt < wait) continue;
    let reading, error = null;
    try { reading = await readPage(page, fetchImpl); }
    catch (cause) { error = /^[a-z_0-9]+$/.test(cause.message) ? cause.message : 'unreachable'; }
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('INSERT INTO fonasa_pad_prices(code,state) VALUES($1,$2::jsonb) ON CONFLICT DO NOTHING', [page.code, JSON.stringify(state)]);
      const { rows: [row] } = await client.query('SELECT state FROM fonasa_pad_prices WHERE code=$1 FOR UPDATE', [page.code]);
      state = reading ? reconcilePad(row.state, reading, now()) : { ...row.state, lastAttemptAt: now(), error };
      await client.query('UPDATE fonasa_pad_prices SET state=$2::jsonb,updated_at=now() WHERE code=$1', [page.code, JSON.stringify(state)]);
      await client.query('COMMIT');
    } catch (cause) {
      await client.query('ROLLBACK').catch(() => {});
      throw cause;
    } finally { client.release(); }
    known.set(page.code, state);
    const usable = padUsable(state, now());
    log[usable && !error ? 'info' : 'warn']('[fonasa-pad]', JSON.stringify({ code: page.code, usable, error, year: state.accepted.year, copay: state.accepted.copay, candidate: state.candidate, needsReview: state.needsReview, requirementsUnchanged: state.requirementsUnchanged }));
  }
  return new Map(known);
}

export function startPadSync({ pool, env = process.env, ...options }) {
  if (!pool || env.FONASA_PAD_SYNC_ENABLED === 'false') return () => {};
  const tick = () => syncPad({ pool, ...options }).catch(error => console.warn('[fonasa-pad]', JSON.stringify({ code: 'sync_unavailable', type: error.name })));
  void tick();
  const timer = setInterval(tick, HOUR);
  timer.unref?.();
  return () => clearInterval(timer);
}
