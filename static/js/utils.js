/**
 * Shared utility functions for the Elite TT Leaderboard frontend.
 */

/**
 * Format milliseconds as m:ss.mmm
 * @param {number} ms
 * @returns {string}
 */
export function ordinal(n) {
  const s = ['th','st','nd','rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

export function formatTime(ms) {
  const totalSeconds = Math.floor(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  const millis = ms % 1000;
  return `${minutes}:${String(seconds).padStart(2, '0')}.${String(millis).padStart(3, '0')}`;
}

/**
 * Format an improvement delta (positive = got faster, shown as green "-").
 * @param {number|null} ms
 * @returns {{ text: string, cls: string }}
 */
export function formatImprovement(ms) {
  if (ms == null) return { text: '—', cls: 'improvement-none' };
  if (ms === 0)   return { text: '—', cls: 'improvement-none' };
  if (ms > 0) {
    return { text: `${formatTime(ms)}`, cls: 'improvement-better' };
  }
  return { text: `${formatTime(Math.abs(ms))}`, cls: 'improvement-worse' };
}

/**
 * Format gap to the entry above (always positive, shown as "+X").
 * @param {number|null} ms
 * @returns {string}
 */
export function formatDelta(ms) {
  if (ms == null || ms === 0) return '';
  return `+${formatTime(ms)}`;
}

/**
 * Return relative time string e.g. "3 days ago".
 * For times > 365 days, format as "Xyr Ymo ago".
 * @param {string} isoOrDatetime  datetime string from the API / DB
 * @returns {string}
 */
export function relativeTime(isoOrDatetime) {
  if (!isoOrDatetime) return '';
  // The DB stores "YYYY-MM-DD HH:MM:SS.ffffff" — normalise to ISO
  const normalised = isoOrDatetime.replace(' ', 'T').replace(/(\.\d{1,6}).*$/, '$1') + 'Z';
  const diff = Date.now() - new Date(normalised).getTime();
  const seconds = Math.floor(diff / 1000);
  if (seconds < 60)  return `${seconds}s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60)  return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24)    return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 365)    return `${days}d ago`;

  // For > 365 days, format as years and months
  const years = Math.floor(days / 365);
  const remainingDays = days % 365;
  const months = Math.floor(remainingDays / 30);

  if (months === 0) {
    return `${years}yr ago`;
  }
  return `${years}yr ${months}mo ago`;
}

/**
 * Escape HTML special characters.
 * @param {string} str
 * @returns {string}
 */
export function esc(str) {
  if (str == null) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const INACTIVE_TAG_TITLE = "It's no longer possible to compete in this time trial";

/**
 * Render a single race tag as a badge. Colour is driven by the data-tag
 * attribute (see `.info-badge[data-tag="..."]` in style.css).
 * @param {string} tag
 * @returns {string}
 */
export function tagBadge(tag) {
  const title = tag === 'Inactive' ? INACTIVE_TAG_TITLE : `Tagged race: ${tag}`;
  return `<span class="info-badge" data-tag="${esc(tag)}" title="${esc(title)}">${esc(tag)}</span>`;
}

/**
 * Render a comma-separated tag string as alphabetically sorted badges.
 * @param {string|null|undefined} tags
 * @param {string} [separator]
 * @returns {string}
 */
export function tagBadges(tags, separator = '') {
  return (tags || '')
    .split(',')
    .map(t => t.trim())
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }))
    .map(tagBadge)
    .join(separator);
}

/**
 * Compute the current day/night state and active-until time for a race,
 * using data from the /api/daynight-bulk endpoint.
 *
 * Returns { state: 'day'|'night'|null, until: string|null }
 * where `state` is null when no current or upcoming interval is known.
 *
 * @param {{ state: string, until: string|null, upcoming_intervals: Array }} dn
 * @returns {{ state: string|null, until: string|null }}
 */
export function computeDaynightInfo(dn) {
  const now = Date.now();
  const untilMs = dn.until ? new Date(dn.until).getTime() : Infinity;
  if (now < untilMs) return { state: dn.state, until: dn.until ?? null };
  const intervals = dn.upcoming_intervals || [];
  for (const iv of intervals) {
    const from    = new Date(iv.from).getTime();
    const ivUntil = new Date(iv.until).getTime();
    if (now >= from && now < ivUntil) return { state: iv.state, until: iv.until };
  }
  return { state: null, until: null };
}
