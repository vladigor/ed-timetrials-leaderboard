import { esc } from './utils.js';
import { typeBadge } from './opportunities.js';
import { readPeerReviews, showReviewError, reviewCheckbox, handleReviewChange } from './alpha-reviews.js';

export async function initSystemAlphas(systemName, selectedCommander) {
  const flags = globalThis.window?.FEATURE_FLAGS || {};
  const commander = selectedCommander.trim();
  const allowed = (flags.alpha_time_trials_for || []).some(name => name.toLowerCase() === commander.toLowerCase());
  if (!flags.alpha_time_trials && !allowed) return;

  const section = document.getElementById('system-alphas');
  const table = document.getElementById('system-alpha-table');
  const status = document.getElementById('system-alpha-review-status');
  const typeFilter = document.getElementById('system-alpha-type');
  const filterLabel = document.getElementById('system-alpha-filter-label');
  section.hidden = false;
  if (!commander) {
    table.innerHTML = '<p class="empty-state">Select a profile to see Alpha races.</p>';
    return;
  }

  table.innerHTML = '<p class="loading-placeholder">Loading Alpha races…</p>';
  let races;
  try {
    const response = await fetch(`/api/alpha-time-trials?commander=${encodeURIComponent(commander)}`);
    if (!response.ok) throw new Error(`Alpha time trials request failed (${response.status})`);
    const data = await response.json();
    if (!Array.isArray(data)) throw new Error('Invalid Alpha time-trial response');
    races = data.filter(race => race.system.trim().toLowerCase() === systemName.trim().toLowerCase());
  } catch (error) {
    console.error('Failed to load Alpha time trials:', error);
    table.innerHTML = '<p class="empty-state">Unable to load Alpha races. Please try again later.</p>';
    return;
  }

  if (!races.length) {
    table.innerHTML = '<p class="empty-state">No Alpha races start in this system.</p>';
    return;
  }
  const types = [...new Set(races.map(race => race.type).filter(Boolean))].sort();
  typeFilter.innerHTML = '<option value="">All types</option>' +
    types.map(type => `<option value="${esc(type)}">${esc(type)}</option>`).join('');
  filterLabel.hidden = false;
  let sortBy = 'body';
  let sortDir = 'asc';

  function render() {
    let reviewed = new Set();
    try {
      reviewed = readPeerReviews();
    } catch (error) {
      showReviewError(status, error);
    }
    const visible = races.filter(race => !typeFilter.value || race.type === typeFilter.value)
      .sort((a, b) => {
        const result = (a[sortBy] || '').localeCompare(b[sortBy] || '', undefined, { sensitivity: 'base' });
        return sortDir === 'asc' ? result : -result;
      });
    const header = (key, label) => {
      const active = sortBy === key;
      const indicator = active ? (sortDir === 'asc' ? ' ▲' : ' ▼') : '';
      return `<th class="th-sortable${active ? ' th-active' : ''}" data-sort="${key}"${active ? ` aria-sort="${sortDir === 'asc' ? 'ascending' : 'descending'}"` : ''}>${label}${indicator}</th>`;
    };
    const rows = visible.map(race => `<tr>
      <td>${esc(race.name)}</td>
      <td><div class="race-type-cell">${typeBadge(race.type)}</div></td>
      <td>${esc(race.body || '—')}</td>
      <td>${esc(race.station || '—')}</td>
      <td>${esc(race.creator || '—')}</td>
      <td class="alpha-tested">${reviewCheckbox(race, reviewed)}</td>
    </tr>`).join('');
    table.innerHTML = visible.length ? `<table class="results-table">
      <thead><tr>${header('name', 'Race')}${header('type', 'Type')}${header('body', 'Body')}${header('station', 'Station')}${header('creator', 'Creator')}<th class="alpha-tested" scope="col" title="Completed the race and provided feedback">Tested</th></tr></thead>
      <tbody>${rows}</tbody></table>` : '<p class="empty-state">No Alpha races match the selected type.</p>';
  }

  typeFilter.addEventListener('change', render);
  table.addEventListener('change', event => handleReviewChange(event, status));
  table.addEventListener('click', event => {
    const header = event.target.closest('.th-sortable');
    if (!header) return;
    const column = header.dataset.sort;
    if (column === sortBy) sortDir = sortDir === 'asc' ? 'desc' : 'asc';
    else {
      sortBy = column;
      sortDir = 'asc';
    }
    render();
  });
  render();
}
