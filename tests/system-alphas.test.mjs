import assert from 'node:assert/strict';
import test from 'node:test';
import { initSystemAlphas } from '../static/js/system-alphas.js';
import { readPeerReviews } from '../static/js/alpha-reviews.js';

function setup(t, flags, saved = '[]') {
  const globals = ['document', 'window', 'localStorage'];
  const originals = globals.map(name => Object.getOwnPropertyDescriptor(globalThis, name));
  t.after(() => globals.forEach((name, index) => {
    if (originals[index]) Object.defineProperty(globalThis, name, originals[index]);
    else delete globalThis[name];
  }));
  const storage = new Map([['tt_alpha_peer_reviews', saved]]);
  globalThis.localStorage = {
    getItem: key => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
  };
  globalThis.window = { FEATURE_FLAGS: flags };
  const elements = new Map();
  globalThis.document = {
    getElementById(name) {
      if (!elements.has(name)) elements.set(name, {
        hidden: true, innerHTML: '', value: '', handlers: {},
        addEventListener(event, callback) { this.handlers[event] = callback; },
      });
      return elements.get(name);
    },
  };
  return { elements, storage };
}

test('system alpha section matches the canonical system, sorts, filters and shares Tested state', async (t) => {
  const { elements, storage } = setup(t, { alpha_time_trials_for: ['pilot'] }, '["other"]');
  const selectedTypes = new Set(['SHIP', 'SRV']);
  let availableTypes;
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify([
    { key: 'one', name: '<First>', system: 'sOl', type: 'SRV', body: 'Mars', station: 'Beta', creator: 'Pilot' },
    { key: 'two', name: 'Second', system: ' SOL ', type: 'SHIP', body: 'Earth', station: 'Alpha', creator: 'Other' },
    { key: 'three', name: 'Elsewhere', system: 'Solitude', type: 'SRV' },
  ])));
  const render = await initSystemAlphas('Sol', 'Pilot', {
    onTypes: types => { availableTypes = types; },
    isTypeSelected: type => selectedTypes.has(type),
  });
  assert.deepEqual(availableTypes, ['SHIP', 'SRV']);
  assert.equal(fetchMock.mock.calls[0].arguments[0], '/api/alpha-time-trials?commander=Pilot');
  assert.equal(elements.get('system-alphas').hidden, false);
  const table = elements.get('system-alpha-table');
  assert.match(table.innerHTML, /&lt;First&gt;/);
  assert.doesNotMatch(table.innerHTML, /Elsewhere|href="\/race\/|finisher/);
  assert.ok(table.innerHTML.indexOf('Earth') < table.innerHTML.indexOf('Mars'));
  table.handlers.click({ target: { closest: () => ({ dataset: { sort: 'station' } }) } });
  assert.ok(table.innerHTML.indexOf('Alpha') < table.innerHTML.indexOf('Beta'));
  const checkbox = { dataset: { raceKey: 'one' }, checked: true };
  table.handlers.change({ target: { closest: () => checkbox } });
  assert.deepEqual([...readPeerReviews()], ['other', 'one']);
  selectedTypes.delete('SHIP');
  render();
  assert.match(table.innerHTML, /&lt;First&gt;/);
  assert.match(table.innerHTML, / checked/);
  assert.doesNotMatch(table.innerHTML, /Second/);
  assert.deepEqual(JSON.parse(storage.get('tt_alpha_peer_reviews')), ['other', 'one']);
});

test('disabled access and missing profile do not fetch alpha races', async (t) => {
  const { elements } = setup(t, { alpha_time_trials_for: ['pilot'] });
  const fetchMock = t.mock.method(globalThis, 'fetch', () => { throw new Error('unexpected fetch'); });
  const filters = { onTypes() {}, isTypeSelected: () => true };
  await initSystemAlphas('Sol', 'other', filters);
  assert.equal(elements.size, 0);
  window.FEATURE_FLAGS.alpha_time_trials = true;
  await initSystemAlphas('Sol', '', filters);
  assert.match(elements.get('system-alpha-table').innerHTML, /Select a profile/);
  assert.equal(fetchMock.mock.callCount(), 0);
});

test('alpha service errors are visible without affecting published races', async (t) => {
  const { elements } = setup(t, { alpha_time_trials: true });
  t.mock.method(console, 'error', () => {});
  t.mock.method(globalThis, 'fetch', async () => new Response('', { status: 503 }));
  await initSystemAlphas('Sol', 'Pilot', { onTypes() {}, isTypeSelected: () => true });
  assert.match(elements.get('system-alpha-table').innerHTML, /Unable to load Alpha races/);
  assert.equal(elements.has('system-races-table'), false);
});

test('system page loads alphas using canonical name when opened by slug', async (t) => {
  const { elements } = setup(t, { alpha_time_trials: true });
  const original = Object.getOwnPropertyDescriptor(globalThis, 'location');
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'location', original);
    else delete globalThis.location;
  });
  globalThis.location = { pathname: '/system/wregoe-fk-t-b44-8', origin: 'http://localhost' };
  localStorage.setItem('tt_filter_cmdr', 'Pilot');
  const getElement = document.getElementById;
  document.getElementById = name => {
    const element = getElement(name);
    element.dataset ||= {};
    element.querySelectorAll ||= () => [];
    return element;
  };
  t.mock.method(globalThis, 'fetch', async url => new Response(JSON.stringify(
    String(url).includes('/api/alpha-time-trials')
      ? [{ key: 'one', name: 'Slug match', system: 'Wregoe FK-T b44-8', type: 'SHIP' }]
      : String(url).includes('/api/daynight-bulk')
        ? {}
        : { system: { system_name: 'Wregoe FK-T b44-8' }, races: [] }
  )));
  await import('../static/js/system.js?alpha-integration-test');
  await new Promise(resolve => setImmediate(resolve));
  assert.match(elements.get('system-alpha-table').innerHTML, /Slug match/);
});

test('shared filters preserve selections while delayed alpha-only types arrive', async (t) => {
  const { elements } = setup(t, { alpha_time_trials: true });
  const original = Object.getOwnPropertyDescriptor(globalThis, 'location');
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'location', original);
    else delete globalThis.location;
  });
  globalThis.location = { pathname: '/system/Sol', origin: 'http://localhost' };
  localStorage.setItem('tt_filter_cmdr', 'Pilot');
  const getElement = document.getElementById;
  document.getElementById = name => {
    const element = getElement(name);
    element.dataset ||= {};
    element.querySelectorAll ||= function () {
      if (this.inputsHtml !== this.innerHTML) {
        this.inputsHtml = this.innerHTML;
        this.inputs = [...this.innerHTML.matchAll(/value="([^"]+)"\s*(checked)?/g)].map(match => ({
          value: match[1], checked: !!match[2], handlers: {},
          addEventListener(event, callback) { this.handlers[event] = callback; },
        }));
      }
      return this.inputs;
    };
    return element;
  };
  let resolveAlpha;
  const alphaResponse = new Promise(resolve => { resolveAlpha = resolve; });
  t.mock.method(globalThis, 'fetch', async url => {
    if (String(url).includes('/api/alpha-time-trials')) return alphaResponse;
    return new Response(JSON.stringify(String(url).includes('/api/daynight-bulk')
      ? {}
      : { system: { system_name: 'Sol' }, races: [{ key: 'pub', name: 'Published', type: 'SHIP' }] }));
  });
  await import('../static/js/system.js?shared-alpha-filters-test');
  await new Promise(resolve => setImmediate(resolve));
  const filters = elements.get('system-type-filters');
  const ship = filters.querySelectorAll('input')[0];
  ship.checked = false;
  ship.handlers.change();
  resolveAlpha(new Response(JSON.stringify([
    { key: 'a', name: 'Alpha ship', system: 'Sol', type: 'SHIP' },
    { key: 'b', name: 'Alpha SRV', system: 'Sol', type: 'SRV' },
  ])));
  await new Promise(resolve => setImmediate(resolve));
  let inputs = filters.querySelectorAll('input');
  assert.deepEqual(inputs.map(input => [input.value, input.checked]), [['SHIP', false], ['SRV', true]]);
  const alphaTable = elements.get('system-alpha-table');
  assert.doesNotMatch(alphaTable.innerHTML, /Alpha ship/);
  assert.match(alphaTable.innerHTML, /Alpha SRV/);
  inputs[0].checked = true;
  inputs[0].handlers.change();
  assert.match(elements.get('system-races-table').innerHTML, /Published/);
  assert.match(alphaTable.innerHTML, /Alpha ship/);
  inputs[1].checked = false;
  inputs[1].handlers.change();
  assert.doesNotMatch(alphaTable.innerHTML, /Alpha SRV/);
  inputs[0].checked = false;
  inputs[0].handlers.change();
  assert.match(alphaTable.innerHTML, /No Alpha races match/);
  assert.match(elements.get('system-races-table').innerHTML, /No time trials match/);
  const daylight = elements.get('system-daylight-only');
  daylight.checked = true;
  daylight.handlers.change();
  inputs[1].checked = true;
  inputs[1].handlers.change();
  assert.match(alphaTable.innerHTML, /Alpha SRV/);
});
