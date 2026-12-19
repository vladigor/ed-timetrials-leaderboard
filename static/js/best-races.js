import { esc, formatTime, ordinal } from './utils.js';
import { matchesRaceFilters } from './race-filters.js';
import { typeBadge, renderTypeTags } from './opportunities.js';

const container = document.getElementById('best-races-container');
const intro = document.getElementById('best-races-intro');
const minEntriesInput = document.getElementById('filter-min-entries');
const typeFilter = document.getElementById('filter-type');
const hideRemoteCheckbox = document.getElementById('filter-hide-dw3');
const explainer = document.getElementById('best-races-explainer');
const PAGE_SIZE = 25;

const queryParams = new URLSearchParams(location.search);
const commander = (
  queryParams.get('commander')
  || queryParams.get('cmdr')
  || localStorage.getItem('tt_filter_cmdr')
  || ''
).trim();

const GAME_YEAR_OFFSET = 1286;
const GAME_YEAR_BASE = 3300;
const currentYear = new Date().getUTCFullYear();
const normaliseYear = year => (year >= GAME_YEAR_BASE ? year - GAME_YEAR_OFFSET : year);
let selectedYear = /^\d{4}$/.test(queryParams.get('year') || '') ? normaliseYear(Number(queryParams.get('year'))) : null;

const yearCheckbox = document.getElementById('filter-year');
document.getElementById('filter-year-text').textContent = `${currentYear + GAME_YEAR_OFFSET} only`;
document.getElementById('filter-year-label').title = `Only count results achieved in ${currentYear + GAME_YEAR_OFFSET} (${currentYear})`;
yearCheckbox.checked = selectedYear === currentYear;

hideRemoteCheckbox.checked = localStorage.getItem('tt_filter_hide_dw3') === '1';

let data = null;
let showAll = false;

async function load() {
  if (!commander) {
    intro.textContent = '';
    container.innerHTML = '<p class="empty-state">Select a commander profile to see your best races. <a href="/">Choose profile</a></p>';
    return;
  }
  container.innerHTML = '<p class="loading-placeholder">Loading your best races…</p>';
  try {
    const minEntries = Math.max(2, parseInt(minEntriesInput.value, 10) || 8);
    const params = new URLSearchParams({ commander, min_entries: String(minEntries) });
    if (selectedYear) params.set('year', String(selectedYear));
    const response = await fetch(`/api/best-races?${params}`);
    if (!response.ok) throw new Error(`Request failed: ${response.status}`);
    data = await response.json();
    showAll = false;
    render();
  } catch (_) {
    container.innerHTML = '<p class="empty-state">Could not load best races.</p>';
  }
}

function render() {
  const type = typeFilter.value;
  const hideRemote = hideRemoteCheckbox.checked;
  const races = data.races.filter(race =>
    (!type || race.type.toUpperCase() === type) && matchesRaceFilters(race, { hideRemote })
  );
  const topNames = data.top_racers.map(name => esc(name)).join(', ');
  const hl = value => `<strong class="pct-highlight">${value}</strong>`;
  intro.innerHTML = `Races ranked by how well ${hl(esc(data.commander))} did against the field and against the top racers (${topNames}) — commanders with ${hl(data.top_racer_min_medals + '+')} podium finishes or ${hl(data.top_racer_min_gold + '+')} wins. Only races with at least ${hl(data.min_entries)} pilots are included.${data.year ? ` Only results achieved in ${hl(data.year)} (${hl(data.game_year)}) are counted.` : ''}`;

  explainer.querySelectorAll('[data-fill]').forEach(el => { el.textContent = data[el.dataset.fill]; });
  explainer.hidden = false;

  if (!races.length) {
    container.innerHTML = '<p class="empty-state">No races found. Try lowering the minimum number of pilots.</p>';
    return;
  }

  const visible = showAll ? races : races.slice(0, PAGE_SIZE);
  const rows = visible.map((race, index) => `
    <tr>
      <td class="stats-rank">${index + 1}</td>
      <td><a href="/race/${encodeURIComponent(race.key)}">${esc(race.name)}</a></td>
      <td class="num"><div class="race-type-cell">${typeBadge(race.type)}${renderTypeTags(race.tags)}</div></td>
      <td>${ordinal(race.position)} of ${race.total_entries}</td>
      <td>${Math.round(100 * race.pilots_beaten / (race.total_entries - 1) || 0)}%</td>
      <td class="improvement-cell">${formatTime(race.time)}${race.position === 1 ? '' : ` (+${race.pct_behind_winner}%)`}</td>
      <td class="improvement-cell">${race.lead_pct == null ? '<span class="improvement-none">—</span>' : `<span class="improvement-better">+${race.lead_pct}%</span>`}</td>
      <td>${renderTopRacers(race)}</td>
    </tr>
  `).join('');

  container.innerHTML = `
    <div class="table-scroll">
      <table class="stats-table">
        <thead><tr><th>#</th><th>Race</th><th>Type</th><th>Position</th><th>Pilots beaten</th><th>Your time (vs winner)</th><th>Lead over 2nd</th><th>Top racers</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
    ${!showAll && races.length > PAGE_SIZE
      ? `<p><a href="#" id="best-races-more">Show all ${races.length} races</a></p>`
      : ''}
  `;
  document.getElementById('best-races-more')?.addEventListener('click', (event) => {
    event.preventDefault();
    showAll = true;
    render();
  });
}

function renderTopRacers(race) {
  if (!race.top_racers.length) return '<span class="improvement-none">None entered</span>';
  const chips = race.top_racers.map(top => `
    <span class="${top.ahead ? 'improvement-better' : 'improvement-worse'}"
      title="${esc(top.commander)} is ${top.pct_diff}% ${top.ahead ? 'slower' : 'faster'} than you">${top.ahead ? '✓' : '✗'}&nbsp;<a href="/cmdr/${encodeURIComponent(top.commander)}">${esc(top.commander === 'SHAYE BLACKWOOD' ? 'SHAYE' : top.commander)}</a> ${top.ahead ? '+' : '−'}${top.pct_diff}%</span>
  `).join('<br>');
  return `<strong>${race.top_beaten}/${race.top_racers.length} beaten</strong><br>${chips}`;
}

let debounce;
minEntriesInput.addEventListener('input', () => {
  clearTimeout(debounce);
  debounce = setTimeout(load, 400);
});
typeFilter.addEventListener('change', () => data && render());
yearCheckbox.addEventListener('change', () => {
  selectedYear = yearCheckbox.checked ? currentYear : null;
  const url = new URL(location.href);
  if (selectedYear) url.searchParams.set('year', String(selectedYear + GAME_YEAR_OFFSET));
  else url.searchParams.delete('year');
  history.replaceState(null, '', url);
  load();
});
hideRemoteCheckbox.addEventListener('change', () => {
  localStorage.setItem('tt_filter_hide_dw3', hideRemoteCheckbox.checked ? '1' : '0');
  if (data) render();
});
load();
