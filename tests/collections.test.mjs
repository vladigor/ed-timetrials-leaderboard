import assert from 'node:assert/strict';
import test from 'node:test';
import { initCollectionAlphas } from '../static/js/collection-alphas.js';
import { readPeerReviews } from '../static/js/alpha-reviews.js';

function element() {
  return {
    hidden: true, innerHTML: '', textContent: '', dataset: {}, handlers: {},
    addEventListener(event, callback) { this.handlers[event] = callback; },
    querySelectorAll() {
      if (this.inputsHtml !== this.innerHTML) {
        this.inputsHtml = this.innerHTML;
        this.inputs = [...this.innerHTML.matchAll(/value="([^"]+)"\s*(checked)?/g)].map(match => ({
          value: match[1], checked: !!match[2], handlers: {},
          addEventListener(event, callback) { this.handlers[event] = callback; },
        }));
      }
      return this.inputs;
    },
  };
}

function setup(t, flags = { alpha_time_trials: true }) {
  const globals = ['document', 'window', 'localStorage', 'location'];
  const originals = globals.map(name => Object.getOwnPropertyDescriptor(globalThis, name));
  t.after(() => globals.forEach((name, index) => {
    if (originals[index]) Object.defineProperty(globalThis, name, originals[index]);
    else delete globalThis[name];
  }));
  const storage = new Map([['tt_alpha_peer_reviews', '["other"]'], ['tt_filter_cmdr', 'Pilot']]);
  globalThis.localStorage = {
    getItem: key => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
  };
  globalThis.window = { FEATURE_FLAGS: flags };
  globalThis.location = { pathname: '/collections/test-tour', origin: 'http://localhost' };
  const elements = new Map();
  globalThis.document = {
    getElementById(name) {
      if (!elements.has(name)) elements.set(name, element());
      return elements.get(name);
    },
  };
  return { elements, storage };
}

const group = name => ({
  name, alphaSection: element(), alphaTable: element(), reviewStatus: element(),
});
const filters = { onTypes() {}, isTypeSelected: () => true };
const settle = () => new Promise(resolve => setImmediate(resolve));

test('one Alpha fetch groups by start system, sorts independently and shares Tested state', async t => {
  setup(t, { alpha_time_trials_for: ['pilot'] });
  const groups = [group('Sol'), group('Achenar'), group('Empty')];
  let availableTypes;
  const selectedTypes = new Set(['SHIP', 'SRV']);
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => Response.json([
    { key: 'one', name: '<First>', system: 'sOl', type: 'SRV', body: 'Mars', station: 'Beta' },
    { key: 'two', name: 'Second', system: ' SOL ', type: 'SHIP', body: 'Earth', station: 'Alpha' },
    { key: 'three', name: 'Third', system: 'Achenar', type: 'SHIP', body: 'Z', station: 'First' },
    { key: 'four', name: 'Fourth', system: 'Achenar', type: 'SHIP', body: 'A', station: 'Last' },
    { key: 'outside', name: 'Outside', system: 'Solitude', type: 'FIGHTER' },
  ]));
  const render = await initCollectionAlphas(groups, 'Pilot', {
    onTypes: types => { availableTypes = types; },
    isTypeSelected: type => selectedTypes.has(type),
  });
  assert.equal(fetchMock.mock.callCount(), 1);
  assert.equal(fetchMock.mock.calls[0].arguments[0], '/api/alpha-time-trials?commander=Pilot');
  assert.deepEqual(availableTypes, ['SHIP', 'SRV']);
  assert.equal(groups[0].alphaSection.hidden, false);
  const table = groups[0].alphaTable;
  assert.match(table.innerHTML, /&lt;First&gt;/);
  assert.doesNotMatch(table.innerHTML, /Third|Outside|href="\/race\/|finisher/);
  assert.ok(table.innerHTML.indexOf('Earth') < table.innerHTML.indexOf('Mars'));
  const otherTableBefore = groups[1].alphaTable.innerHTML;
  table.handlers.click({ target: { closest: () => ({ dataset: { sort: 'station' } }) } });
  table.handlers.click({ target: { closest: () => ({ dataset: { sort: 'station' } }) } });
  assert.ok(table.innerHTML.indexOf('Beta') < table.innerHTML.indexOf('Alpha'));
  assert.equal(groups[1].alphaTable.innerHTML, otherTableBefore);
  const checkbox = { dataset: { raceKey: 'one' }, checked: true };
  table.handlers.change({ target: { closest: () => checkbox } });
  assert.deepEqual([...readPeerReviews()], ['other', 'one']);
  selectedTypes.delete('SHIP');
  render();
  assert.match(table.innerHTML, /&lt;First&gt;/);
  assert.match(table.innerHTML, / checked/);
  assert.doesNotMatch(table.innerHTML, /Second/);
  assert.match(groups[1].alphaTable.innerHTML, /No Alpha races match/);
  assert.equal(groups[1].alphaSection.hidden, false);
  assert.equal(groups[2].alphaSection.hidden, true);
  assert.equal(groups[2].alphaTable.innerHTML, '');
});

test('an empty Alpha response hides every Alpha section after loading and filtering', async t => {
  setup(t);
  const groups = [group('Sol'), group('Achenar')];
  let resolveResponse;
  t.mock.method(globalThis, 'fetch', () => new Promise(resolve => { resolveResponse = resolve; }));
  const loading = initCollectionAlphas(groups, 'Pilot', filters);
  groups.forEach(system => {
    assert.equal(system.alphaSection.hidden, false);
    assert.match(system.alphaTable.innerHTML, /Loading Alpha races/);
  });
  resolveResponse(Response.json([]));
  const render = await loading;
  render();
  groups.forEach(system => {
    assert.equal(system.alphaSection.hidden, true);
    assert.equal(system.alphaTable.innerHTML, '');
  });
});

test('disabled access and missing profile never fetch', async t => {
  setup(t, { alpha_time_trials_for: ['pilot'] });
  const groups = [group('Sol')];
  const fetchMock = t.mock.method(globalThis, 'fetch', () => { throw new Error('unexpected fetch'); });
  await initCollectionAlphas(groups, 'Other', filters);
  assert.equal(groups[0].alphaSection.hidden, true);
  window.FEATURE_FLAGS.alpha_time_trials = true;
  await initCollectionAlphas(groups, '', filters);
  assert.match(groups[0].alphaTable.innerHTML, /Select a profile/);
  assert.equal(fetchMock.mock.callCount(), 0);
});

test('Alpha service failure is shown under every system', async t => {
  setup(t);
  const groups = [group('Sol'), group('Achenar')];
  t.mock.method(console, 'error', () => {});
  t.mock.method(globalThis, 'fetch', async () => new Response('', { status: 503 }));
  await initCollectionAlphas(groups, 'Pilot', filters);
  groups.forEach(system => {
    assert.equal(system.alphaSection.hidden, false);
    assert.match(system.alphaTable.innerHTML, /Unable to load Alpha races/);
  });
});

test('multi-system published tables and delayed Alphas share filters without persisting selections', async t => {
  const { elements, storage } = setup(t);
  storage.set('tt_system_daylight_only', '1');
  storage.set('tt_system_types', '[]');
  let resolveAlpha;
  const alphaResponse = new Promise(resolve => { resolveAlpha = resolve; });
  const fetchMock = t.mock.method(globalThis, 'fetch', async url => {
    if (String(url).includes('/api/alpha-time-trials')) return alphaResponse;
    return Response.json(String(url).includes('/api/daynight-bulk') ? {} : {
      collection: { name: 'Tour <One>' },
      systems: [
        { name: 'Sol', races: [{ key: 'a', name: 'Sol published', type: 'SHIP', creator: 'A', daylight_state: 'day' }] },
        { name: 'Achenar', races: [{ key: 'b', name: 'Achenar published', type: 'SHIP', creator: 'B', daylight_state: 'night' }] },
        { name: 'Empty', races: [] },
      ],
    });
  });
  await import('../static/js/collection.js?grouped-filters');
  await settle();
  const sol = elements.get('published-races-0');
  const achenar = elements.get('published-races-1');
  assert.equal(elements.get('system-daylight-only').checked, false);
  assert.match(sol.innerHTML, /Sol published/);
  assert.match(achenar.innerHTML, /Achenar published/);
  assert.match(elements.get('collection-jump-links').innerHTML, /#collection-system-1/);
  assert.match(elements.get('collection-systems').innerHTML, /data-copy="Achenar"/);
  assert.match(elements.get('system-creators').innerHTML, /\/creator\/A/);
  assert.match(elements.get('system-creators').innerHTML, /\/creator\/B/);
  const typeFilters = elements.get('system-type-filters');
  const ship = typeFilters.querySelectorAll()[0];
  ship.checked = false;
  ship.handlers.change();
  assert.match(sol.innerHTML, /No time trials match/);
  assert.match(achenar.innerHTML, /No time trials match/);
  resolveAlpha(Response.json([
    { key: 'c', name: 'Sol alpha ship', system: 'Sol', type: 'SHIP' },
    { key: 'd', name: 'Achenar alpha SRV', system: 'Achenar', type: 'SRV' },
  ]));
  await settle();
  const inputs = typeFilters.querySelectorAll();
  assert.deepEqual(inputs.map(input => [input.value, input.checked]), [['SHIP', false], ['SRV', true]]);
  assert.doesNotMatch(elements.get('alpha-table-0').innerHTML, /Sol alpha ship/);
  assert.match(elements.get('alpha-table-1').innerHTML, /Achenar alpha SRV/);
  inputs[0].checked = true;
  inputs[0].handlers.change();
  const daylight = elements.get('system-daylight-only');
  daylight.checked = true;
  daylight.handlers.change();
  assert.match(sol.innerHTML, /Sol published/);
  assert.doesNotMatch(achenar.innerHTML, /Achenar published/);
  assert.match(elements.get('alpha-table-0').innerHTML, /Sol alpha ship/);
  assert.match(elements.get('alpha-table-1').innerHTML, /Achenar alpha SRV/);
  assert.equal(fetchMock.mock.calls.filter(call => String(call.arguments[0]).includes('alpha-time-trials')).length, 1);
  assert.equal(storage.get('tt_system_types'), '[]');
});

test('a failed collection request stays visibly failed rather than rendering an empty success', async t => {
  const { elements } = setup(t);
  t.mock.method(console, 'error', () => {});
  t.mock.method(globalThis, 'fetch', async url => String(url).includes('daynight')
    ? Response.json({}) : new Response('', { status: 500 }));
  await import('../static/js/collection.js?failed-request');
  await settle();
  assert.equal(elements.get('collection-status').hidden, false);
  assert.match(elements.get('collection-status').textContent, /Could not load collection data/);
  assert.equal(elements.get('system-race-count').textContent, '');
});

test('valid bulk daylight overrides fallback but expired bulk data does not', async t => {
  const { elements } = setup(t, {});
  t.mock.method(globalThis, 'fetch', async url => Response.json(
    String(url).includes('daynight') ? {
      stale: { state: 'night', until: '2000-01-01T00:00:00Z' },
      live: { state: 'night', until: '9999-01-01T00:00:00Z' },
    } : {
      collection: { name: 'Tour' }, systems: [{ name: 'Sol', races: [
        { key: 'stale', name: 'Fallback day', type: 'SHIP', daylight_state: 'day' },
        { key: 'live', name: 'Bulk night', type: 'SHIP', daylight_state: 'day' },
      ] }],
    },
  ));
  await import('../static/js/collection.js?daylight-regression');
  await settle();
  const table = elements.get('published-races-0');
  assert.match(table.innerHTML, /Fallback day<\/a> <span title="Daylight">/);
  assert.match(table.innerHTML, /Bulk night<\/a> <span title="Night">/);
  const daylight = elements.get('system-daylight-only');
  daylight.checked = true;
  daylight.handlers.change();
  assert.match(table.innerHTML, /Fallback day/);
  assert.doesNotMatch(table.innerHTML, /Bulk night/);
});
