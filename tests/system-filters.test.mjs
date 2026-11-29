import assert from 'node:assert/strict';
import test from 'node:test';

test('system filters ignore saved values, work locally, and reset on reload', async (t) => {
  const globals = ['document', 'location', 'localStorage'];
  const originals = globals.map(name => Object.getOwnPropertyDescriptor(globalThis, name));
  t.after(() => globals.forEach((name, index) => {
    if (originals[index]) Object.defineProperty(globalThis, name, originals[index]);
    else delete globalThis[name];
  }));
  const storage = new Map([
    ['tt_system_types', '__none__'],
    ['tt_system_daylight_only', '1'],
    ['tt_system_sort', 'type'],
    ['tt_system_sort_dir', 'desc'],
    ['tt_filter_cmdr', 'Pilot'],
  ]);
  const reads = [];
  const writes = [];
  globalThis.localStorage = {
    getItem: key => { reads.push(key); return storage.get(key) ?? null; },
    setItem: (key, value) => { writes.push(key); storage.set(key, value); },
  };
  globalThis.location = { pathname: '/system/Sol', origin: 'http://localhost' };
  const races = [
    { key: 'one', name: 'Day race', type: 'SRV', daylight_state: 'day', tags: 'Remote, Circuit, DW3, DR1, Colonia, <custom>' },
    { key: 'two', name: 'Night race', type: 'SHIP', daylight_state: 'night' },
  ];
  const requests = [];
  t.mock.method(globalThis, 'fetch', async url => {
    requests.push(String(url));
    return new Response(JSON.stringify(
      String(url).includes('/api/daynight-bulk')
        ? {}
        : { system: { system_name: 'Sol', blurb: '' }, races }
    ));
  });

  async function loadPage(id) {
    const elements = new Map();
    globalThis.document = {
      getElementById(name) {
        if (!elements.has(name)) {
          elements.set(name, {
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
          });
        }
        return elements.get(name);
      },
    };
    await import(`../static/js/system.js?filter-test=${id}`);
    await new Promise(resolve => setImmediate(resolve));
    return elements;
  }

  const page = await loadPage('initial');
  const filters = page.get('system-type-filters').querySelectorAll('input');
  const daylight = page.get('system-daylight-only');
  const table = page.get('system-races-table');
  assert.deepEqual(filters.map(input => [input.value, input.checked]), [['SHIP', true], ['SRV', true]]);
  assert.equal(daylight.checked, false);
  assert.match(table.innerHTML, /Day race/);
  assert.match(table.innerHTML, /Night race/);
  assert.match(table.innerHTML, /Type ▼/);
  assert.match(table.innerHTML, /<div class="race-type-cell"><span class="badge badge-srv">SRV<\/span><div class="race-type-tags">/);
  for (const tag of ['remote', 'circuit', 'dw3', 'dr1', 'colonia', 'inactive']) {
    assert.match(table.innerHTML, new RegExp(`class="info-badge info-badge-${tag}"`));
  }
  assert.match(table.innerHTML, /&lt;custom&gt;/);
  assert.ok(requests.some(url => url.includes('commander_pos=Pilot')));

  daylight.checked = true;
  daylight.handlers.change();
  assert.match(table.innerHTML, /Day race/);
  assert.doesNotMatch(table.innerHTML, /Night race/);
  const srv = filters.find(input => input.value === 'SRV');
  srv.checked = false;
  srv.handlers.change();
  assert.match(table.innerHTML, /No time trials match/);
  assert.equal(writes.includes('tt_system_types'), false);
  assert.equal(writes.includes('tt_system_daylight_only'), false);
  assert.equal(reads.includes('tt_system_types'), false);
  assert.equal(reads.includes('tt_system_daylight_only'), false);

  table.handlers.click({ target: { closest: () => ({ dataset: { sort: 'name' } }) } });
  assert.equal(storage.get('tt_system_sort'), 'name');
  assert.equal(storage.get('tt_system_sort_dir'), 'asc');

  const reloaded = await loadPage('reload');
  assert.equal(reloaded.get('system-daylight-only').checked, false);
  assert.ok(reloaded.get('system-type-filters').querySelectorAll('input').every(input => input.checked));
  assert.match(reloaded.get('system-races-table').innerHTML, /Night race/);
  assert.match(reloaded.get('system-races-table').innerHTML, /Race ▲/);
});

test('system daylight display uses current bulk intervals and valid fallback', async (t) => {
  const globals = ['document', 'location', 'localStorage'];
  const originals = globals.map(name => Object.getOwnPropertyDescriptor(globalThis, name));
  t.after(() => globals.forEach((name, index) => {
    if (originals[index]) Object.defineProperty(globalThis, name, originals[index]);
    else delete globalThis[name];
  }));
  globalThis.location = { pathname: '/system/Sol', origin: 'http://localhost' };
  globalThis.localStorage = { getItem: () => null, setItem: () => {} };
  const elements = new Map();
  globalThis.document = {
    getElementById(name) {
      if (!elements.has(name)) elements.set(name, {
        hidden: true, innerHTML: '', textContent: '', dataset: {}, handlers: {},
        addEventListener(event, callback) { this.handlers[event] = callback; },
        querySelectorAll: () => [],
      });
      return elements.get(name);
    },
  };
  const races = [
    { key: 'expired', name: 'Fallback day', type: 'SHIP', daylight_state: 'day' },
    { key: 'interval', name: 'Current day', type: 'SHIP', daylight_state: 'night' },
    { key: 'unknown', name: 'Unknown', type: 'SHIP', daylight_state: null },
  ];
  const bulk = {
    expired: { state: 'night', until: '2000-01-01T00:00:00Z', upcoming_intervals: [] },
    interval: { state: 'night', until: '2000-01-01T00:00:00Z', upcoming_intervals: [
      { state: 'day', from: '2000-01-01T00:00:00Z', until: '9999-01-01T00:00:00Z' },
    ] },
    unknown: { state: 'night', until: '2000-01-01T00:00:00Z', upcoming_intervals: [] },
  };
  t.mock.method(globalThis, 'fetch', async url => new Response(JSON.stringify(
    String(url).includes('/api/daynight-bulk') ? bulk : { system: { system_name: 'Sol' }, races }
  )));
  await import('../static/js/system.js?daylight-test');
  await new Promise(resolve => setImmediate(resolve));

  const table = elements.get('system-races-table');
  assert.match(table.innerHTML, /Fallback day<\/a> <span title="Daylight">/);
  assert.match(table.innerHTML, /Current day<\/a> <span title="Daylight">/);
  assert.doesNotMatch(table.innerHTML, /title="Night"/);
  assert.match(table.innerHTML, /Unknown<\/a><\/td>/);
  const daylight = elements.get('system-daylight-only');
  daylight.checked = true;
  daylight.handlers.change();
  assert.match(table.innerHTML, /Fallback day/);
  assert.match(table.innerHTML, /Current day/);
  assert.doesNotMatch(table.innerHTML, /Unknown/);
});
