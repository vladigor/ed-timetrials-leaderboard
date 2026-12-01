import { esc } from './utils.js';
import { typeBadge } from './opportunities.js';
import { readPeerReviews, showReviewError, reviewCheckbox, handleReviewChange } from './alpha-reviews.js';

export async function initCollectionAlphas(systems, selectedCommander, { onTypes, isTypeSelected }) {
  const flags = globalThis.window?.FEATURE_FLAGS || {};
  const commander = selectedCommander.trim();
  const allowed = (flags.alpha_time_trials_for || []).some(name => name.toLowerCase() === commander.toLowerCase());
  if (!flags.alpha_time_trials && !allowed) return;

  const showMessage = message => {
    for (const system of systems) {
      system.alphaSection.hidden = false;
      system.alphaTable.innerHTML = `<p class="empty-state">${esc(message)}</p>`;
    }
  };
  if (!commander) {
    showMessage('Select a profile to see Alpha races.');
    return;
  }

  showMessage('Loading Alpha races…');
  let allRaces;
  try {
    const response = await fetch(`/api/alpha-time-trials?commander=${encodeURIComponent(commander)}`);
    if (!response.ok) throw new Error(`Alpha time trials request failed (${response.status})`);
    const data = await response.json();
    if (!Array.isArray(data)) throw new Error('Invalid Alpha time-trial response');
    const names = new Set(systems.map(system => system.name.trim().toLowerCase()));
    allRaces = data.filter(race => names.has(race.system.trim().toLowerCase()));
  } catch (error) {
    console.error('Failed to load Alpha time trials:', error);
    showMessage('Unable to load Alpha races. Please try again later.');
    return;
  }

  const types = [...new Set(allRaces.map(race => race.type).filter(Boolean))].sort();
  onTypes(types);
  const renderers = systems.map(system => initAlphaTable(
    system,
    allRaces.filter(race => race.system.trim().toLowerCase() === system.name.trim().toLowerCase()),
    isTypeSelected,
  ));
  return () => renderers.forEach(render => render());
}

function initAlphaTable(system, races, isTypeSelected) {
  const table = system.alphaTable;
  const status = system.reviewStatus;
  let sortBy = 'body';
  let sortDir = 'asc';

  function render() {
    if (!races.length) {
      table.innerHTML = '<p class="empty-state">No Alpha races start in this system.</p>';
      return;
    }
    let reviewed = new Set();
    try {
      reviewed = readPeerReviews();
    } catch (error) {
      showReviewError(status, error);
    }
    const visible = races.filter(race => isTypeSelected(race.type))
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
  return render;
}
