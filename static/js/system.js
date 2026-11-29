import { esc, ordinal, relativeTime, computeDaynightInfo } from './utils.js';
import { typeBadge, renderTypeTags } from './opportunities.js';
import { initSystemAlphas } from './system-alphas.js';

const systemName = decodeURIComponent(location.pathname.split('/system/')[1] || '').split('/')[0];
const STORAGE_PREFIX = 'tt_system_';

let races = [];
let sortBy = localStorage.getItem(`${STORAGE_PREFIX}sort`) || 'name';
let sortDir = localStorage.getItem(`${STORAGE_PREFIX}sort_dir`) || 'asc';
let daylightOnly = false;
let selectedTypes = null;
let knownTypes = new Set();
let alphaTypes = [];
let renderAlphaRaces = null;
let daynightBulk = null;
const selectedCommander = localStorage.getItem('tt_filter_cmdr') || '';

const breadcrumb = document.getElementById('system-breadcrumb');
const title = document.getElementById('system-title');
const blurb = document.getElementById('system-blurb');
const poster = document.getElementById('system-poster');
const video = document.getElementById('system-video');
const typeFilters = document.getElementById('system-type-filters');
const daylightCheckbox = document.getElementById('system-daylight-only');
const raceCount = document.getElementById('system-race-count');
const tableContainer = document.getElementById('system-races-table');

async function init() {
  if (!systemName) {
    showError('No system name in URL.');
    return;
  }

  daylightCheckbox.checked = daylightOnly;
  daylightCheckbox.addEventListener('change', () => {
    daylightOnly = daylightCheckbox.checked;
    render();
  });

  document.getElementById('copy-system-name').addEventListener('click', copySystemName);
  tableContainer.addEventListener('click', handleTableSort);

  await Promise.all([loadSystem(), loadDaynight()]);
  applyDaylight();
  render();
}

async function loadSystem() {
  try {
    const url = new URL(`/api/system/${encodeURIComponent(systemName)}`, location.origin);
    if (selectedCommander) url.searchParams.set('commander_pos', selectedCommander);
    const response = await fetch(url);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    const page = data.system;
    races = data.races || [];

    breadcrumb.textContent = page.system_name;
    title.textContent = page.system_name;
    document.getElementById('copy-system-name').dataset.copy = page.system_name;
    blurb.textContent = page.blurb || '';
    blurb.hidden = !page.blurb;

    const editLink = document.getElementById('edit-system-metadata');
    if (editLink) editLink.href = `/system/${encodeURIComponent(page.system_name)}/add-metadata`;

    if (page.video_url) {
      const videoUrl = new URL(page.video_url);
      videoUrl.searchParams.set('autoplay', '1');
      videoUrl.searchParams.set('mute', '1');
      video.innerHTML = `<iframe src="${esc(videoUrl.href)}" title="${esc(page.system_name)} video" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowfullscreen></iframe>`;
      video.hidden = false;
    } else if (page.thumbnail_path || page.poster_path) {
      const src = page.thumbnail_path || page.poster_path;
      poster.innerHTML = `<a href="/${encodeURIComponentPath(page.poster_path || src)}" target="_blank" rel="noopener"><img src="/${encodeURIComponentPath(src)}" alt="${esc(page.system_name)} poster"></a>`;
      poster.hidden = false;
    }

    renderCreators();
    renderTypeFilters();
    void initSystemAlphas(page.system_name, selectedCommander, {
      onTypes: types => {
        alphaTypes = types;
        renderTypeFilters();
      },
      isTypeSelected: type => selectedTypes === null || selectedTypes.has(type),
    }).then(renderAlpha => { renderAlphaRaces = renderAlpha; });
  } catch (_error) {
    showError('Could not load system data.');
  }
}

async function loadDaynight() {
  try {
    const response = await fetch('/api/daynight-bulk');
    if (response.ok) daynightBulk = await response.json();
  } catch (_error) {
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

function getVisibleRaces() {
  let visible = races.filter(race => !hasInactiveTag(race.tags));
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
  const visible = getVisibleRaces();
  raceCount.textContent = `Displaying ${visible.length} race${visible.length !== 1 ? 's' : ''}`;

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

async function copySystemName() {
  const button = document.getElementById('copy-system-name');
  try {
    await navigator.clipboard.writeText(button.dataset.copy);
    button.classList.add('copied');
    setTimeout(() => button.classList.remove('copied'), 2000);
  } catch (_error) {
    button.blur();
  }
}

function showError(message) {
  breadcrumb.textContent = 'System';
  title.textContent = 'System not found';
  tableContainer.innerHTML = `<p class="empty-state">${esc(message)}</p>`;
}

init();
