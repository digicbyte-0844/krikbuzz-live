import { initials, teamColor } from '../lib/teams.js';

export function Crest({ team, size = 48 }) {
  return (
    <svg className="crest" width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" focusable="false">
      <path d="M32 3 57 11v21c0 15-10 24-25 29C17 56 7 47 7 32V11z" fill={teamColor(team)} stroke="#fff" strokeWidth="3" />
      <path d="M32 3 57 11v21c0 15-10 24-25 29z" fill="#000" opacity="0.16" />
      <text x="32" y="39" textAnchor="middle" fontSize="21" fontWeight="700" fill="#fff">
        {initials(team)}
      </text>
    </svg>
  );
}
