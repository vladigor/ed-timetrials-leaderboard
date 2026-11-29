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
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify([
    { key: 'one', name: '<First>', system: 'sOl', type: 'SRV', body: 'Mars', station: 'Beta', creator: 'Pilot' },
    { key: 'two', name: 'Second', system: ' SOL ', type: 'SHIP', body: 'Earth', station: 'Alpha', creator: 'Other' },
    { key: 'three', name: 'Elsewhere', system: 'Solitude', type: 'SRV' },
  ])));
  await initSystemAlphas('Sol', 'Pilot');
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
  const filter = elements.get('system-alpha-type');
  filter.value = 'SRV';
  filter.handlers.change();
  assert.match(table.innerHTML, /&lt;First&gt;/);
  assert.match(table.innerHTML, / checked/);
  assert.doesNotMatch(table.innerHTML, /Second/);
  assert.deepEqual(JSON.parse(storage.get('tt_alpha_peer_reviews')), ['other', 'one']);
});

test('disabled access and missing profile do not fetch alpha races', async (t) => {
  const { elements } = setup(t, { alpha_time_trials_for: ['pilot'] });
  const fetchMock = t.mock.method(globalThis, 'fetch', () => { throw new Error('unexpected fetch'); });
  await initSystemAlphas('Sol', 'other');
  assert.equal(elements.size, 0);
  window.FEATURE_FLAGS.alpha_time_trials = true;
  await initSystemAlphas('Sol', '');
  assert.match(elements.get('system-alpha-table').innerHTML, /Select a profile/);
  assert.equal(fetchMock.mock.callCount(), 0);
});

test('alpha service errors are visible without affecting published races', async (t) => {
  const { elements } = setup(t, { alpha_time_trials: true });
  t.mock.method(console, 'error', () => {});
  t.mock.method(globalThis, 'fetch', async () => new Response('', { status: 503 }));
  await initSystemAlphas('Sol', 'Pilot');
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
