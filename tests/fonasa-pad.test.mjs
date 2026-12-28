import test from 'node:test';
import assert from 'node:assert/strict';
import { PAD_PAGES, parsePadPage, emptyPadState, reconcilePad, padUsable, padPromptLines, syncPad, currentPadPromptLines } from '../knowledge/fonasa-pad.js';

// Same structure as Fonasa's page on 2026-12-28.
const cell = text => `<td style="width: 14%;" width="87">${text}</td>`;
const copy = ({ level, code = '2501059', year = 2026, total = '4.667.700', copay = '2.333.850', loan = '1.983.770', age = '65' } = {}) => `
<h2 class="tabcontent__title">Requisitos de los PAD de Cirugía Bariátrica</h2><div>Pueden acceder beneficiarios entre 18 y ${age} años que cumplan:
<ul><li>Sobre 40 con o sin morbilidad asociada.</li><li>Entre 35 y 40 con morbilidad asociada (1 criterio mayor + 1 menor o 3 menores).</li>
<li>Entre 30 y 35 en caso de ser portador de DM2 de difícil manejo (o 2 criterios mayores + 1 menor).</li></ul></div>
<span>Valor (arancel ${year}) </span><${level} class="tabcontent__title d-block">Valor (arancel ${year})</${level}><div><table width="542"><tbody>
<tr>${['CÓDIGO', 'PRESTACIÓN', 'TOTAL $', 'COPAGO $', 'PRÉSTAMO %', 'PRÉSTAMO $'].map(cell).join('')}</tr>
<tr>${[code, 'Cirugía Bariátrica', total, copay, '85%', loan].map(cell).join('')}</tr></tbody></table></div>
<p>Finalmente, las cirugías revisionales no se podrán realizar con bono PAD.</p>`;
// Desktop and mobile versions of the same content.
const page = (options = {}, mobile = options) => copy({ ...options, level: 'h2' }) + copy({ ...mobile, level: 'h3' });
const at = text => Date.parse(text);
const now = at('2026-12-28T15:00:00Z');
const DAY = 86400_000;
const read = (options, code = '2501059') => parsePadPage(page({ code, ...options }), code);
const raised = { year: 2027, total: '4.900.000', copay: '2.450.000', loan: '2.082.500' };

test('reads the official table and recognises the requirements', () => {
  assert.deepEqual(read(), { year: 2026, total: 4667700, copay: 2333850, loan: 1983770, requirementsUnchanged: true });
  assert.equal(read({ age: '60' }).requirementsUnchanged, false);
});
test('a changed layout, another code or inconsistent amounts is an error, never a guess', () => {
  assert.throws(() => parsePadPage('<html>Acceso denegado</html>', '2501059'), /price_heading_not_found/);
  assert.throws(() => parsePadPage(page({ code: '2501058' }), '2501059'), /price_code_not_found/);
  assert.throws(() => read({ copay: '233.385' }), /price_inconsistent/);
  assert.throws(() => parsePadPage(page({}, { total: '4.900.000', copay: '2.450.000', loan: '2.082.500' }), '2501059'), /price_copies_differ/);
  assert.throws(() => read({ total: 'por definir' }), /price_not_numeric/);
  assert.throws(() => parsePadPage(page().replaceAll('COPAGO $', 'APORTE $'), '2501059'), /price_not_numeric/);
});
test('nothing is usable before a live reading; the known price is usable at once', () => {
  const state = emptyPadState('2501059');
  assert.equal(padUsable(state, now), false);
  assert.equal(padUsable(reconcilePad(state, read(), now), now), true);
});
test('a new price is withheld until a later reading repeats it', () => {
  let state = reconcilePad(emptyPadState('2501059'), read(), at('2027-03-15T15:00:00Z'));
  const changed = at('2027-03-16T15:00:00Z');
  state = reconcilePad(state, read(raised), changed);
  assert.equal(padUsable(state, changed), false);
  state = reconcilePad(state, read(raised), changed + 3600_000);
  assert.equal(padUsable(state, changed + 3600_000), false);
  state = reconcilePad(state, read(raised), changed + DAY);
  assert.equal(state.accepted.copay, 2450000);
  assert.equal(padUsable(state, changed + DAY), true);
});
test('an implausible jump or an older year is never accepted automatically', () => {
  for (const odd of [{ total: '9.000.000', copay: '4.500.000', loan: '3.825.000' }, { ...raised, year: 2025 }]) {
    let state = reconcilePad(emptyPadState('2501059'), read(), now);
    for (let day = 1; day < 5; day += 1) state = reconcilePad(state, read(odd), now + day * DAY);
    assert.equal(state.accepted.copay, 2333850);
    assert.equal(state.needsReview, true);
    assert.equal(padUsable(state, now + 4 * DAY), false);
  }
});
test('a price expires without readings, and last year\'s tariff expires after April', () => {
  const state = reconcilePad(emptyPadState('2501059'), read(), now);
  assert.equal(padUsable(state, now + 8 * DAY), false);
  for (const [date, expected] of [['2027-01-10T15:00:00Z', true], ['2027-04-30T15:00:00Z', true], ['2027-05-02T15:00:00Z', false]])
    assert.equal(padUsable(reconcilePad(state, read(), at(date)), at(date)), expected, date);
});
test('the prompt gives figures only when verified and never claims availability', () => {
  const none = padPromptLines(new Map(), now).join('\n');
  assert.doesNotMatch(none, /\$\d/);
  assert.match(none, /No des ninguna cifra/);
  const states = new Map([['2501059', reconcilePad(emptyPadState('2501059'), read(), now)]]);
  const some = padPromptLines(states, now).join('\n');
  assert.match(some, /Manga gástrica: copago \$2\.333\.850/);
  assert.match(some, /Bypass gástrico: sin valor verificado/);
  assert.match(some, /No afirmes que la persona califica/);
  states.get('2501059').requirementsUnchanged = false;
  assert.doesNotMatch(padPromptLines(states, now).join('\n'), /18 a 65|tramo B/);
});

function fakePool() {
  const rows = new Map();
  const query = async (sql, args = []) => {
    if (/^SELECT/.test(sql)) return { rows: rows.has(args[0]) ? [{ state: JSON.parse(rows.get(args[0])) }] : [] };
    if (/^INSERT/.test(sql) && !rows.has(args[0])) rows.set(args[0], args[1]);
    if (/^UPDATE/.test(sql)) rows.set(args[0], args[1]);
    return { rows: [] };
  };
  return { rows, query, connect: async () => ({ query, release() {} }) };
}
const quiet = { info() {}, warn() {} };
const site = (options = {}) => async url => {
  const { code } = PAD_PAGES.find(item => item.url === url);
  const prices = code === '2501058' ? { total: '4.993.380', copay: '2.496.690', loan: '2.122.190' } : {};
  return { ok: true, status: 200, url, text: async () => page({ code, ...prices }), ...options };
};
test('sync stores both prices, reads once a day and feeds the prompt', async () => {
  const pool = fakePool(); let calls = 0; const clock = now;
  const fetchImpl = async url => { calls += 1; return site()(url); };
  await syncPad({ pool, fetchImpl, now: () => clock, log: quiet });
  await syncPad({ pool, fetchImpl, now: () => clock + 3600_000, log: quiet });
  assert.equal(calls, 2);
  assert.match(currentPadPromptLines(now).join('\n'), /Bypass gástrico: copago \$2\.496\.690/);
  await syncPad({ pool, fetchImpl, now: () => clock + DAY, log: quiet });
  assert.equal(calls, 4);
});
test('a blocked site or a redirect elsewhere keeps the last reading and its expiry', async () => {
  const pool = fakePool(); const clock = now;
  await syncPad({ pool, fetchImpl: site(), now: () => clock, log: quiet });
  for (const [bad, error] of [[site({ ok: false, status: 403 }), 'http_403'], [site({ url: 'https://example.test/' }), 'unexpected_host'], [async () => { throw new TypeError('fetch failed'); }, 'unreachable']]) {
    const copy = fakePool(); for (const entry of pool.rows) copy.rows.set(...entry);
    const states = await syncPad({ pool: copy, fetchImpl: bad, now: () => clock + 2 * DAY, log: quiet });
    const state = states.get('2501059');
    assert.equal(state.error, error);
    assert.equal(state.lastOkAt, clock);
    assert.equal(padUsable(state, clock + 8 * DAY), false);
  }
});
