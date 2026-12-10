import { esc } from './utils.js';

const REVIEW_STORAGE_KEY = 'tt_alpha_peer_reviews';

export function readPeerReviews() {
  const keys = JSON.parse(localStorage.getItem(REVIEW_STORAGE_KEY) || '[]');
  if (!Array.isArray(keys) || !keys.every(key => typeof key === 'string')) {
    throw new Error('Invalid stored Alpha peer reviews');
  }
  return new Set(keys);
}

export function showReviewError(status, error) {
  console.error('Failed to access Alpha peer reviews:', error);
  status.textContent = 'Unable to load or save Tested checkboxes in this browser. Your changes may not be saved.';
  status.hidden = false;
}

export function reviewCheckbox(race, reviewed) {
  return `<input type="checkbox" class="peer-review-checkbox" data-race-key="${esc(race.key)}"
    aria-label="Tested: ${esc(race.name)}" title="Completed the race and provided feedback"${reviewed.has(race.key) ? ' checked' : ''}>`;
}

export function handleReviewChange(event, status) {
  const checkbox = event.target.closest('.peer-review-checkbox');
  if (!checkbox) return false;
  try {
    const reviewed = readPeerReviews();
    if (checkbox.checked) reviewed.add(checkbox.dataset.raceKey);
    else reviewed.delete(checkbox.dataset.raceKey);
    localStorage.setItem(REVIEW_STORAGE_KEY, JSON.stringify([...reviewed]));
    status.hidden = true;
    return true;
  } catch (error) {
    checkbox.checked = !checkbox.checked;
    showReviewError(status, error);
    return false;
  }
}
