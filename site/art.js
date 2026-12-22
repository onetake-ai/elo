// Original artwork for each game style. Shapes use the current text colour.

const svg = (body, box = 24) =>
  `<svg viewBox="0 0 ${box} ${box}" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;

export const icons = {
  cards: svg('<rect x="3" y="6" width="10" height="14" rx="2" transform="rotate(-10 8 13)"/><rect x="11" y="4" width="10" height="14" rx="2" transform="rotate(10 16 11)" fill="currentColor"/>'),
  tiles: svg('<rect x="5" y="3" width="14" height="18" rx="2.5"/><circle cx="12" cy="8.5" r="2.2"/><circle cx="12" cy="15.5" r="2.2"/>'),
  castle: svg('<path d="M4 21V5h3v3h3V5h4v3h3V5h3v16z"/><path d="M10 21v-4a2 2 0 0 1 4 0v4"/>'),
  dice: svg('<rect x="4" y="4" width="16" height="16" rx="3.5"/><g fill="currentColor" stroke="none"><circle cx="8.5" cy="8.5" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="15.5" cy="15.5" r="1.6"/></g>'),
  pawn: svg('<circle cx="12" cy="6.5" r="3.5"/><path d="M9 11h6M10.5 11c0 4-1.5 5.5-3.5 7h10c-2-1.5-3.5-3-3.5-7M6 21h12"/>'),
  star: svg('<path d="M12 3l2.7 5.7 6.3.8-4.6 4.3 1.2 6.2-5.6-3.1-5.6 3.1 1.2-6.2L3 9.5l6.3-.8z"/>'),
};

// Circle layouts, as on "circle" tiles: positions on a 3 by 3 grid.
const PIPS = {
  1: [4], 2: [1, 7], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8],
  6: [0, 2, 3, 5, 6, 8], 7: [0, 1, 2, 4, 6, 7, 8], 8: [0, 1, 2, 3, 5, 6, 7, 8], 9: [0, 1, 2, 3, 4, 5, 6, 7, 8],
};
const PIP_COLORS = ["#0b7a4b", "#c4212f", "#1f5fbf"];

function tilePips(rank) {
  if (!PIPS[rank]) return "";
  const radius = rank === 1 ? 8 : 3.6;
  const circles = PIPS[rank].map((spot, i) => {
    const x = 7 + (spot % 3) * 9;
    const y = 7 + Math.floor(spot / 3) * 9;
    const color = PIP_COLORS[rank === 1 ? 1 : i % 3];
    return `<circle cx="${x}" cy="${y}" r="${radius}" fill="none" stroke="${color}" stroke-width="${rank === 1 ? 3 : 2}"/><circle cx="${x}" cy="${y}" r="${radius / 3}" fill="${color}"/>`;
  });
  return `<svg viewBox="0 0 32 32" aria-hidden="true">${circles.join("")}</svg>`;
}

export function rankBadge(theme, rank) {
  if (theme === "tiles") return `<span class="badge badge-tiles"><b>${rank}</b>${tilePips(rank)}</span>`;
  if (theme === "cards") {
    return `<span class="badge badge-cards suit-${(rank - 1) % 4}"><i aria-hidden="true">${rank}</i><b>${rank}</b></span>`;
  }
  return `<span class="badge badge-${theme}"><b>${rank}</b></span>`;
}
