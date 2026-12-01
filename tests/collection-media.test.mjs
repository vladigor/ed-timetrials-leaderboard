import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('collection video replaces the poster and requests muted autoplay', async (t) => {
  const globals = ['document', 'location', 'localStorage'];
  const originals = globals.map(name => Object.getOwnPropertyDescriptor(globalThis, name));
  t.after(() => globals.forEach((name, index) => {
    if (originals[index]) Object.defineProperty(globalThis, name, originals[index]);
    else delete globalThis[name];
  }));
  globalThis.location = { pathname: '/collections/sol', origin: 'http://localhost' };
  globalThis.localStorage = { getItem: () => null, setItem: () => {} };

  let pageData;
  t.mock.method(globalThis, 'fetch', async url => new Response(JSON.stringify(
    String(url).includes('/api/daynight-bulk') ? {} : { collection: pageData, systems: [] }
  )));

  async function loadPage(id, media) {
    pageData = { name: 'Sol', blurb: '', ...media };
    const elements = new Map();
    globalThis.document = {
      getElementById(name) {
        if (!elements.has(name)) elements.set(name, {
          hidden: true, innerHTML: '', textContent: '', dataset: {},
          addEventListener() {}, querySelectorAll: () => [],
        });
        return elements.get(name);
      },
    };
    await import(`../static/js/collection.js?media-test=${id}`);
    await new Promise(resolve => setImmediate(resolve));
    return elements;
  }

  const template = await readFile(new URL('../templates/collection.html', import.meta.url), 'utf8');
  const header = template.match(/<header class="system-header">[\s\S]*?<\/header>/)[0];
  assert.match(header, /id="system-poster"/);
  assert.match(header, /id="system-video"/);

  const videoPage = await loadPage('video', {
    video_url: 'https://www.youtube-nocookie.com/embed/abcdefghijk?start=12',
    poster_path: 'system-assets/sol/poster.jpg',
  });
  const video = videoPage.get('system-video');
  assert.equal(video.hidden, false);
  assert.equal(videoPage.get('system-poster').hidden, true);
  const src = video.innerHTML.match(/src="([^"]+)"/)[1].replaceAll('&amp;', '&');
  const url = new URL(src);
  assert.equal(url.searchParams.get('start'), '12');
  assert.equal(url.searchParams.get('autoplay'), '1');
  assert.equal(url.searchParams.get('mute'), '1');
  assert.match(video.innerHTML, /allow="[^"]*autoplay/);

  const posterPage = await loadPage('poster', { poster_path: 'system-assets/sol/poster.jpg' });
  assert.equal(posterPage.get('system-poster').hidden, false);
  assert.match(posterPage.get('system-poster').innerHTML, /poster\.jpg/);
  assert.equal(posterPage.get('system-video').hidden, true);

  const emptyPage = await loadPage('empty', {});
  assert.equal(emptyPage.get('system-poster').hidden, true);
  assert.equal(emptyPage.get('system-video').hidden, true);
});
