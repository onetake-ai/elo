// Line chart of one player's rating, match after match.

export function drawChart(box, { points, label, describe }) {
  const width = Math.max(260, box.clientWidth);
  const height = 200;
  const pad = { top: 24, right: 44, bottom: 24, left: 44 };
  const ratings = points.map((p) => p.rating);
  const span = Math.max(40, Math.max(...ratings) - Math.min(...ratings));
  const step = [10, 20, 50, 100, 200, 500, 1000].find((s) => span / s <= 4) ?? 2000;
  const low = Math.floor((Math.min(...ratings) - 1) / step) * step;
  const high = Math.ceil((Math.max(...ratings) + 1) / step) * step;
  const x = (i) => pad.left + (i / (points.length - 1)) * (width - pad.left - pad.right);
  const y = (r) => pad.top + ((high - r) / (high - low)) * (height - pad.top - pad.bottom);

  let grid = "";
  for (let tick = low; tick <= high; tick += step) {
    grid += `<line class="grid" x1="${pad.left}" x2="${width - pad.right}" y1="${y(tick)}" y2="${y(tick)}"/>
      <text class="tick" x="${pad.left - 8}" y="${y(tick) + 4}" text-anchor="end">${tick}</text>`;
  }
  const last = points.length - 1;
  const line = points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(p.rating).toFixed(1)}`).join("");
  box.innerHTML = `
    <svg width="${width}" height="${height}" role="img" tabindex="0">
      ${grid}
      <path class="line" d="${line}"/>
      <circle class="dot" cx="${x(last)}" cy="${y(points[last].rating)}" r="5"/>
      <text class="end" x="${x(last) + 9}" y="${y(points[last].rating) + 4}">${Math.round(points[last].rating)}</text>
      <g class="cursor" hidden><line y1="${pad.top}" y2="${height - pad.bottom}"/><circle class="dot" r="5"/></g>
    </svg>
    <div class="tooltip" hidden></div>`;

  const svg = box.querySelector("svg");
  const cursor = box.querySelector(".cursor");
  const tooltip = box.querySelector(".tooltip");
  svg.setAttribute("aria-label", label);
  let current = last;

  const show = (index) => {
    current = Math.min(last, Math.max(0, index));
    const left = x(current);
    const top = y(points[current].rating);
    cursor.removeAttribute("hidden");
    cursor.querySelector("line").setAttribute("x1", left);
    cursor.querySelector("line").setAttribute("x2", left);
    cursor.querySelector("circle").setAttribute("cx", left);
    cursor.querySelector("circle").setAttribute("cy", top);
    tooltip.hidden = false;
    tooltip.textContent = describe(points[current]);
    const half = tooltip.offsetWidth / 2;
    tooltip.style.left = `${Math.min(width - half, Math.max(half, left))}px`;
    tooltip.style.top = `${top > 70 ? top - 44 : top + 14}px`;
  };
  const hide = () => {
    cursor.setAttribute("hidden", "");
    tooltip.hidden = true;
  };

  const follow = (event) => {
    const position = event.clientX - svg.getBoundingClientRect().left - pad.left;
    show(Math.round((position / (width - pad.left - pad.right)) * last));
  };
  svg.addEventListener("pointermove", follow);
  svg.addEventListener("pointerdown", follow);
  svg.addEventListener("pointerleave", hide);
  svg.addEventListener("blur", hide);
  svg.addEventListener("keydown", (event) => {
    const move = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!move) return;
    event.preventDefault();
    show(current + move);
  });
}
