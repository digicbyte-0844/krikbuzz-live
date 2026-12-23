/** Team identity for the UI: a colour slot and initials. Colour follows the team, never its position. */
const SLOTS = { 'Mumbai Mavericks': 'a', 'Chennai Chargers': 'b' };

export function teamColor(name) {
  const slot = SLOTS[name] ?? (name.charCodeAt(0) % 2 ? 'a' : 'b');
  return `var(--team-${slot})`;
}

export function initials(name) {
  return name
    .split(/\s+/)
    .map((w) => w[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();
}
