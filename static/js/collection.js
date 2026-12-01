import { esc, ordinal, relativeTime, computeDaynightInfo } from './utils.js';
import { typeBadge, renderTypeTags } from './opportunities.js';

// Module imports do not inherit their parent's cache-busting query.
const alphaModuleUrl = new URL('./collection-alphas.js', import.meta.url);
alphaModuleUrl.search = new URL(import.meta.url).search;
const { initCollectionAlphas } = await import(alphaModuleUrl);

const slug = decodeURIComponent(location.pathname.split('/collections/')[1] || '').split('/')[0];
const STORAGE_PREFIX = 'tt_system_';

let races = [];
let systems = [];
let sortBy = localStorage.getItem(`${STORAGE_PREFIX}sort`) || 'name';
let sortDir = localStorage.getItem(`${STORAGE_PREFIX}sort_dir`) || 'asc';
let daylightOnly = false;
let selectedTypes = null;
let knownTypes = new Set();
let alphaTypes = [];
let renderAlphaRaces = null;
let daynightBulk = null;
const selectedCommander = localStorage.getItem('tt_filter_cmdr') || '';

const breadcrumb = document.getElementById('collection-breadcrumb');
const title = document.getElementById('collection-title');
const blurb = document.getElementById('collection-blurb');
const poster = document.getElementById('system-poster');
const video = document.getElementById('system-video');
const typeFilters = document.getElementById('system-type-filters');
const daylightCheckbox = document.getElementById('system-daylight-only');
const raceCount = document.getElementById('system-race-count');
const systemsContainer = document.getElementById('collection-systems');

async function init() {
  if (!slug) {
    showError('No collection in URL.');
    return;
  }

  daylightCheckbox.checked = daylightOnly;
  daylightCheckbox.addEventListener('change', () => {
    daylightOnly = daylightCheckbox.checked;
    render();
  });

  systemsContainer.addEventListener('click', event => {
    const copyButton = event.target.closest('.copy-btn');
    if (copyButton) {
      void copySystemName(copyButton);
      return;
    }
    if (event.target.closest('.published-races')) handleTableSort(event);
  });

  try {
    await Promise.all([loadCollection(), loadDaynight()]);
    applyDaylight();
    render();
  } catch (error) {
    console.error('Failed to load collection:', error);
    showError('Could not load collection data. Please try again later.');
  }
}

async function loadCollection() {
  const url = new URL(`/api/collections/${encodeURIComponent(slug)}`, location.origin);
  if (selectedCommander) url.searchParams.set('commander_pos', selectedCommander);
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const data = await response.json();
  const page = data.collection;
  systems = data.systems;
  races = systems.flatMap(system => system.races);

  breadcrumb.textContent = page.name;
  title.textContent = page.name;
  blurb.textContent = page.blurb || '';
  blurb.hidden = !page.blurb;

  if (page.video_url) {
    const videoUrl = new URL(page.video_url);
    videoUrl.searchParams.set('autoplay', '1');
    videoUrl.searchParams.set('mute', '1');
    video.innerHTML = `<iframe src="${esc(videoUrl.href)}" title="${esc(page.name)} video" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowfullscreen></iframe>`;
    video.hidden = false;
  } else if (page.thumbnail_path || page.poster_path) {
    const src = page.thumbnail_path || page.poster_path;
    poster.innerHTML = `<a href="/${encodeURIComponentPath(page.poster_path || src)}" target="_blank" rel="noopener"><img src="/${encodeURIComponentPath(src)}" alt="${esc(page.name)} poster"></a>`;
    poster.hidden = false;
  }

  renderCreators();
  systemsContainer.innerHTML = systems.map((system, index) => `
      <section id="collection-system-${index}" class="collection-system">
        <h2 class="cmdr-section-heading">${esc(system.name)}
          <button class="copy-btn" data-copy="${esc(system.name)}" aria-label="Copy system name" title="Copy system name">
            <svg class="copy-icon" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 448 512" width="12" height="12">
              <path fill="currentColor" d="M384 336H192c-8.8 0-16-7.2-16-16V64c0-8.8 7.2-16 16-16l140.1 0L400 115.9V320c0 8.8-7.2 16-16 16zM192 384H384c35.3 0 64-28.7 64-64V115.9c0-12.7-5.1-24.9-14.1-33.9L366.1 14.1c-9-9-21.2-14.1-33.9-14.1H192c-35.3 0-64 28.7-64 64V320c0 35.3 28.7 64 64 64zM64 128c-35.3 0-64 28.7-64 64V448c0 35.3 28.7 64 64 64H256c35.3 0 64-28.7 64-64V416H272v32c0 8.8-7.2 16-16 16H64c-8.8 0-16-7.2-16-16V192c0-8.8 7.2-16 16-16h32V128H64z"/>
            </svg>
          </button>
        </h2>
        <h3>Published races</h3>
        <div id="published-races-${index}" class="system-races-table published-races"></div>
        <section id="alpha-section-${index}" class="system-alphas" hidden>
          <h3>Alpha races</h3>
          <p id="alpha-review-status-${index}" role="alert" hidden></p>
          <div id="alpha-table-${index}" class="system-races-table"></div>
        </section>
      </section>`).join('');
  systems.forEach((system, index) => {
    system.table = document.getElementById(`published-races-${index}`);
    system.alphaSection = document.getElementById(`alpha-section-${index}`);
    system.alphaTable = document.getElementById(`alpha-table-${index}`);
    system.reviewStatus = document.getElementById(`alpha-review-status-${index}`);
  });
  document.getElementById('collection-jump-links').innerHTML = systems.length > 1
    ? systems.map((system, index) => `<a href="#collection-system-${index}">${esc(system.name)}</a>`).join(' · ')
    : '';
  renderTypeFilters();
  void initCollectionAlphas(systems, selectedCommander, {
    onTypes: types => {
      alphaTypes = types;
      renderTypeFilters();
    },
    isTypeSelected: type => selectedTypes === null || selectedTypes.has(type),
  }).then(renderAlpha => { renderAlphaRaces = renderAlpha; }).catch(error => {
    console.error('Failed to initialise Alpha races:', error);
    showError('Could not initialise Alpha races.', false);
  });
}

async function loadDaynight() {
  try {
    const response = await fetch('/api/daynight-bulk');
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    daynightBulk = await response.json();
  } catch (error) {
    console.warn('Could not load bulk daylight data:', error);
    daynightBulk = null;
  }
}

function applyDaylight() {
  if (!daynightBulk) return;
  for (const race of races) {
    const data = daynightBulk[race.key];
    if (!data) continue;
    const { state } = computeDaynightInfo(data);
    if (state !== null) race.daylight_state = state;
  }
}

function encodeURIComponentPath(path) {
  return String(path || '').split('/').map(part => encodeURIComponent(part)).join('/');
}

function renderCreators() {
  const creators = [...new Set(races.map(race => race.creator).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b));
  const container = document.getElementById('system-creators');
  if (!creators.length) {
    container.hidden = true;
    return;
  }
  container.innerHTML = `<strong>Race creator${creators.length !== 1 ? 's' : ''}:</strong> ${creators.map(creator =>
    `<a href="/creator/${encodeURIComponent(creator)}">${esc(creator)}</a>`
  ).join(', ')}`;
  container.hidden = false;
}

function renderTypeFilters() {
  const types = [...new Set([...races.map(race => race.type), ...alphaTypes].filter(Boolean))].sort();
  if (selectedTypes === null) {
    selectedTypes = new Set(types);
  } else {
    for (const type of types) {
      if (!knownTypes.has(type)) selectedTypes.add(type);
    }
  }
  knownTypes = new Set(types);
  typeFilters.innerHTML = types.map(type => `
    <label class="filter-toggle system-type-option">
      <input type="checkbox" value="${esc(type)}" ${selectedTypes.has(type) ? 'checked' : ''}>
      ${esc(type)}
    </label>
  `).join('');

  typeFilters.querySelectorAll('input[type="checkbox"]').forEach(input => {
    input.addEventListener('change', () => {
      if (input.checked) selectedTypes.add(input.value);
      else selectedTypes.delete(input.value);
      render();
      if (renderAlphaRaces) renderAlphaRaces();
    });
  });
}

function handleTableSort(event) {
  const header = event.target.closest('.th-sortable');
  if (!header) return;
  const column = header.dataset.sort;
  if (sortBy === column) sortDir = sortDir === 'asc' ? 'desc' : 'asc';
  else {
    sortBy = column;
    sortDir = column === 'created' || column === 'last_activity' ? 'desc' : 'asc';
  }
  localStorage.setItem(`${STORAGE_PREFIX}sort`, sortBy);
  localStorage.setItem(`${STORAGE_PREFIX}sort_dir`, sortDir);
  render();
}

function getVisibleRaces(source) {
  let visible = source.filter(race => !hasInactiveTag(race.tags));
  if (selectedTypes !== null) {
    visible = visible.filter(race => selectedTypes.has(race.type));
  }
  if (daylightOnly) {
    visible = visible.filter(race => race.daylight_state === 'day');
  }

  return visible.sort((a, b) => {
    let comparison = 0;
    switch (sortBy) {
      case 'name':
        comparison = (a.name || '').localeCompare(b.name || '');
        break;
      case 'type':
        comparison = (a.type || '').localeCompare(b.type || '');
        break;
      case 'body':
        comparison = (a.body || '').localeCompare(b.body || '');
        break;
      case 'station':
        comparison = (a.station || '').localeCompare(b.station || '');
        break;
      case 'created':
        comparison = (a.created_at || '').localeCompare(b.created_at || '');
        break;
      case 'creator':
        comparison = (a.creator || '').localeCompare(b.creator || '');
        break;
      case 'position':
        comparison = (a.cmdr_position ?? Infinity) - (b.cmdr_position ?? Infinity);
        break;
      case 'last_activity': {
        const aTime = a.last_activity ? new Date(a.last_activity.replace(' ', 'T') + 'Z').getTime() : 0;
        const bTime = b.last_activity ? new Date(b.last_activity.replace(' ', 'T') + 'Z').getTime() : 0;
        comparison = aTime - bTime;
        break;
      }
    }
    return sortDir === 'desc' ? -comparison : comparison;
  });
}

function render() {
  let count = 0;
  for (const system of systems) {
    const visible = getVisibleRaces(system.races);
    count += visible.length;
    renderPublishedTable(system.table, visible);
  }
  raceCount.textContent = `Displaying ${count} published race${count !== 1 ? 's' : ''}`;
}

function renderPublishedTable(tableContainer, visible) {
  if (!visible.length) {
    tableContainer.innerHTML = '<p class="empty-state">No time trials match the current filters.</p>';
    return;
  }

  const rows = visible.map(renderRow).join('');
  tableContainer.innerHTML = `
    <table class="results-table">
      <thead><tr>
        ${sortableHeader('name', 'Race')}
        ${sortableHeader('type', 'Type')}
        ${sortableHeader('body', 'Body')}
        ${sortableHeader('station', 'Station')}
        ${sortableHeader('created', 'Created')}
        ${sortableHeader('position', 'Position')}
        ${sortableHeader('last_activity', 'Last Activity')}
      </tr></thead>
      <tbody>${rows}</tbody>
    </table>
  `;
}

function sortableHeader(column, label) {
  const active = sortBy === column;
  const indicator = active ? (sortDir === 'asc' ? ' ▲' : ' ▼') : '';
  return `<th class="th-sortable ${active ? 'th-active' : ''}" data-sort="${column}" ${active ? `aria-sort="${sortDir === 'asc' ? 'ascending' : 'descending'}"` : ''}>${label}${indicator}</th>`;
}

function renderRow(race) {
  const type = race.type
    ? typeBadge(race.type)
    : '—';
  const tags = renderTypeTags(race.tags || '');
  const dayBadge = race.daylight_state === 'day'
    ? ' <span title="Daylight">☀️</span>'
    : race.daylight_state === 'night'
      ? ' <span title="Night">🌙</span>'
      : '';
  const entries = Number(race.entry_count) || 0;
  const position = selectedCommander && race.cmdr_position != null
    ? `${ordinal(race.cmdr_position)} of ${entries}`
    : `${entries} finisher${entries !== 1 ? 's' : ''}`;

  return `
    <tr>
      <td><a href="/race/${encodeURIComponent(race.key)}">${esc(race.name)}</a>${dayBadge}</td>
      <td><div class="race-type-cell">${type}${tags}</div></td>
      <td>${esc(race.body || '—')}</td>
      <td>${esc(race.station || '—')}</td>
      <td class="muted">${formatDate(race.created_at)}</td>
      <td class="muted">${position}</td>
      <td class="muted">${race.last_activity ? relativeTime(race.last_activity) : '—'}</td>
    </tr>
  `;
}

function hasInactiveTag(tags) {
  return String(tags || '').split(',').some(tag => tag.trim().toLowerCase() === 'inactive');
}

function formatDate(value) {
  if (!value) return '—';
  const date = new Date(value.replace(' ', 'T') + 'Z');
  if (Number.isNaN(date.getTime())) return '—';
  return date.toISOString().slice(0, 10);
}

async function copySystemName(button) {
  try {
    await navigator.clipboard.writeText(button.dataset.copy);
    button.classList.add('copied');
    setTimeout(() => button.classList.remove('copied'), 2000);
  } catch (error) {
    console.error('Failed to copy system name:', error);
    showError('Could not copy the system name.', false);
  }
}

function showError(message, fatal = true) {
  const status = document.getElementById('collection-status');
  status.textContent = message;
  status.hidden = false;
  if (fatal) systemsContainer.innerHTML = '';
}

init();
