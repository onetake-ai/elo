import { API_URL } from "./config.js";
import { START, replay } from "./elo.js";
import { dictionaries } from "./i18n.js";
import { icons, rankBadge } from "./art.js";
import { drawChart } from "./chart.js";

const THEMES = Object.keys(icons);
const PAGE = 5;

const $ = (selector) => document.querySelector(selector);
const store = {
  get: (key) => { try { return localStorage.getItem(key); } catch { return null; } },
  set: (key, value) => {
    try { value === null ? localStorage.removeItem(key) : localStorage.setItem(key, value); } catch { /* private mode */ }
  },
};

let lang = store.get("lang") === "en" ? "en" : "fr";
let t = dictionaries[lang];
let token = store.get("token");
let state = null;
let boards = new Map();
let loadError = null;
let offline = false;
let busy = false;
let draft = null;
let editing = null; // { kind: "player" | "game", id }
let adminLimit = 10;
const limits = new Map();

/* ---------- Helpers ---------- */

const ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = (value) => String(value).replace(/[&<>"']/g, (c) => ESCAPES[c]);
const isAdmin = () => location.hash === "#admin";
const nickname = (id) => state.players.find((p) => p.id === id)?.nickname ?? "?";
const visibleGames = () => state.games.filter((g) => !g.hidden);

function formatDate(day) {
  const [year, month, date] = day.split("-").map(Number);
  return new Intl.DateTimeFormat(lang, { day: "numeric", month: "short", year: "numeric" })
    .format(new Date(year, month - 1, date));
}

const formatPoints = (points) => new Intl.NumberFormat(lang).format(points);

function delta(value) {
  const rounded = Math.round(value);
  const kind = rounded > 0 ? "up" : rounded < 0 ? "down" : "flat";
  const text = rounded > 0 ? `▲ +${rounded}` : rounded < 0 ? `▼ −${-rounded}` : "= 0";
  return `<span class="delta ${kind}">${text}</span>`;
}

function today() {
  const now = new Date();
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()]
    .map((n) => String(n).padStart(2, "0")).join("-");
}

let toastTimer;
function toast(message, isError = false) {
  const box = $("#toast");
  box.textContent = message;
  box.className = isError ? "show error" : "show";
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { box.className = ""; }, isError ? 6000 : 3000);
}

async function api(method, path, body) {
  let response;
  try {
    response = await fetch(API_URL + path, {
      method,
      headers: {
        ...(body && { "Content-Type": "application/json" }),
        ...(token && method !== "GET" && { Authorization: `Bearer ${token}` }),
      },
      body: body && JSON.stringify(body),
    });
  } catch {
    throw new Error("network");
  }
  const data = await response.json().catch(() => ({}));
  if (response.ok) return data;
  if (data.error === "unauthorized") {
    token = null;
    store.set("token", null);
  }
  throw new Error(data.error ?? "server");
}

const errorText = (error) => t.errors[error.message] ?? t.errors.server;

function setState(next) {
  state = next;
  store.set("state", JSON.stringify(next));
  boards = new Map(state.games.map((game) => {
    const matches = state.matches.filter((m) => m.gameId === game.id);
    return [game.id, replay(matches, game.lowestWins)];
  }));
}

async function load() {
  loadError = null;
  render();
  try {
    setState(await api("GET", "/state"));
    offline = false;
  } catch (error) {
    // Without a connection, show the last scores seen on this device.
    const saved = error.message === "network" && !state && store.get("state");
    if (saved) setState(JSON.parse(saved));
    offline = error.message === "network" && Boolean(state);
    if (!state) loadError = error;
  }
  render();
}

// Runs one admin change at a time; every answer carries the new state.
async function change(method, path, body, message) {
  if (busy) return false;
  busy = true;
  document.body.classList.add("busy");
  try {
    setState(await api(method, path, body));
    toast(message);
    return true;
  } catch (error) {
    toast(errorText(error), true);
    if (!token) render();
    return false;
  } finally {
    busy = false;
    document.body.classList.remove("busy");
  }
}

/* ---------- Public page ---------- */

function headerView() {
  const letters = [...t.title].map((letter, i) => `<span class="suit-${i % 4}">${letter}</span>`).join("");
  return `
    <h1 class="logo"><a href="#" aria-label="${t.title}"><span aria-hidden="true">${letters}</span></a></h1>
    <nav>
      <button class="link" data-action="lang" lang="${lang === "fr" ? "en" : "fr"}">${t.switchTo}</button>
      ${isAdmin() ? `<a class="link" href="#">${t.back}</a>` : `<a class="link" href="#admin">${t.admin}</a>`}
      ${isAdmin() && token ? `<button class="link" data-action="sign-out">${t.signOut}</button>` : ""}
    </nav>`;
}

function roundView(round, tools = "") {
  const results = round.results.map((r) => `
    <li class="${r.won ? "won" : ""}">
      <span class="who">${esc(nickname(r.playerId))}</span>
      <span class="pts">${formatPoints(r.points)}</span>
      ${delta(r.delta)}
    </li>`).join("");
  return `
    <li class="round">
      <div class="round-head"><time datetime="${round.match.playedOn}">${formatDate(round.match.playedOn)}</time>${tools}</div>
      <ul>${results}</ul>
    </li>`;
}

function boardView(game) {
  const { ranking, rounds } = boards.get(game.id);
  const hidden = new Set(state.players.filter((p) => p.hidden).map((p) => p.id));
  const rows = ranking.filter((p) => !hidden.has(p.playerId)).map((player, i) => `
    <li>
      <button class="row" data-action="player" data-game="${game.id}" data-id="${player.playerId}">
        ${rankBadge(game.theme, i + 1)}
        <span class="name">
          <strong>${esc(nickname(player.playerId))}</strong>
          <small>${t.played(player.played)} · ${t.wins(player.wins)}</small>
        </span>
        <span class="rating"><strong>${Math.round(player.rating)}</strong>${delta(player.history.at(-1).delta)}</span>
      </button>
    </li>`).join("");
  const limit = limits.get(game.id) ?? PAGE;
  const latest = rounds.slice(-limit).reverse().map((round) => roundView(round)).join("");

  return `
    <section class="board theme-${game.theme}" aria-labelledby="game-${game.id}">
      <div class="board-head">
        ${icons[game.theme]}
        <div><h2 id="game-${game.id}">${esc(game.name)}</h2><p>${game.lowestWins ? t.lowest : t.highest}</p></div>
      </div>
      ${rows ? `<ol class="ranking">${rows}</ol>` : `<p class="empty">${t.empty}</p>`}
      ${latest ? `
        <details data-key="recent-${game.id}">
          <summary>${t.recent}</summary>
          <ul class="rounds">${latest}</ul>
          ${rounds.length > limit ? `<button class="button quiet" data-action="more" data-id="${game.id}">${t.more}</button>` : ""}
        </details>` : ""}
    </section>`;
}

function publicView() {
  const games = visibleGames();
  return `
    ${games.length ? `<div class="boards">${games.map(boardView).join("")}</div>` : `<p class="empty">${t.noGames}</p>`}
    <details class="how" data-key="how"><summary>${t.howTitle}</summary>
      <div class="how-text">
        ${t.how.intro.map((text) => `<p>${text}</p>`).join("")}
        <ul>${t.how.rules.map(([rule, why]) => `<li><strong>${rule}</strong> ${why}</li>`).join("")}</ul>
        <p>${t.how.outro}</p>
      </div>
    </details>`;
}

function openPlayer(gameId, playerId) {
  const game = state.games.find((g) => g.id === gameId);
  const player = boards.get(gameId).ranking.find((p) => p.playerId === playerId);
  const name = nickname(playerId);
  const dialog = $("#dialog");
  const rows = player.history.toReversed().map(({ match, rating, delta: change }) => `
    <tr>
      <td>${formatDate(match.playedOn)}</td>
      <td>${formatPoints(match.scores.find(([id]) => id === playerId)[1])}</td>
      <td>${delta(change)}</td>
      <td>${Math.round(rating)}</td>
    </tr>`).join("");
  const best = Math.max(...player.history.map((h) => h.rating));

  dialog.className = `theme-${game.theme}`;
  dialog.setAttribute("aria-labelledby", "player-name");
  dialog.innerHTML = `
    <div class="board-head">
      ${icons[game.theme]}
      <div><h2 id="player-name">${esc(name)}</h2><p>${esc(game.name)}</p></div>
      <button class="close" data-action="close" aria-label="${t.close}">×</button>
    </div>
    <div class="dialog-body">
      <p class="stats">
        <span><strong>${Math.round(player.rating)}</strong>${t.points}</span>
        <span><strong>${Math.round(best)}</strong>${t.best}</span>
        <span><strong>${player.wins}/${player.played}</strong>${t.wins(2).slice(2)}</span>
      </p>
      <h3>${t.evolution}</h3>
      <div class="chart"></div>
      <h3>${t.history}</h3>
      <div class="table"><table>
        <thead><tr><th>${t.date}</th><th>${t.score}</th><th>${t.change}</th><th>${t.rating}</th></tr></thead>
        <tbody>${rows}</tbody>
      </table></div>
    </div>`;
  dialog.showModal();
  drawChart(dialog.querySelector(".chart"), {
    points: [{ rating: START }, ...player.history],
    label: t.chartLabel(name, START, Math.round(player.rating)),
    describe: ({ match, rating }) => (match ? `${formatDate(match.playedOn)} : ` : "") + Math.round(rating),
  });
}

/* ---------- Admin page ---------- */

function loginView() {
  return `
    <form class="panel login" data-form="login">
      <h2>${t.loginTitle}</h2>
      <label>${t.username}<input name="username" autocomplete="username" autocapitalize="none" required></label>
      <label>${t.password}<input name="password" type="password" autocomplete="current-password" required></label>
      <button class="button">${t.signIn}</button>
    </form>`;
}

const newDraft = (gameId) => ({ id: null, gameId, playedOn: today(), scores: new Map() });

function matchForm() {
  const games = state.games.filter((g) => !g.hidden || g.id === draft?.gameId);
  if (!games.some((g) => g.id === draft?.gameId)) draft = newDraft(games[0]?.id);
  for (const id of draft.scores.keys()) {
    if (!state.players.some((p) => p.id === id)) draft.scores.delete(id);
  }
  const game = games.find((g) => g.id === draft.gameId);
  const players = state.players.filter((p) => !p.hidden || draft.scores.has(p.id));
  const title = draft.id ? t.editMatch : t.newMatch;
  if (!game) return `<section class="panel"><h2>${title}</h2><p>${t.noGames}</p></section>`;
  if (players.length < 2) return `<section class="panel"><h2>${title}</h2><p>${t.needPlayers}</p></section>`;

  const gameChips = games.map((g) => `
    <label class="chip theme-${g.theme}">
      <input type="radio" name="game" value="${g.id}" id="draft-game-${g.id}" ${g.id === game.id ? "checked" : ""} ${draft.id ? "disabled" : ""}>
      <span>${icons[g.theme]}${esc(g.name)}</span>
    </label>`).join("");
  const playerChips = players.map((p) => `
    <label class="chip">
      <input type="checkbox" name="player" value="${p.id}" id="draft-player-${p.id}" ${draft.scores.has(p.id) ? "checked" : ""}>
      <span>${esc(p.nickname)}</span>
    </label>`).join("");
  const scoreInputs = [...draft.scores].map(([id, points]) => `
    <label class="score"><span>${esc(nickname(id))}</span>
      <input type="number" step="any" name="points" data-id="${id}" id="draft-score-${id}" value="${esc(points)}" required>
    </label>`).join("");

  return `
    <form class="panel" id="match-form" data-form="match">
      <h2>${title}</h2>
      <fieldset><legend>${t.game}</legend><div class="chips">${gameChips}</div></fieldset>
      <fieldset><legend>${t.whoPlayed}</legend><div class="chips">${playerChips}</div></fieldset>
      <fieldset><legend>${t.scores} <small>${game.lowestWins ? t.lowest : t.highest}</small></legend>
        ${draft.scores.size < 2 ? `<p class="hint">${t.pickTwo}</p>` : ""}
        <div class="scores">${scoreInputs}</div>
      </fieldset>
      <label class="narrow">${t.date}<input type="date" name="date" id="draft-date" value="${draft.playedOn}" max="${today()}" required></label>
      <div class="actions">
        <button class="button" ${draft.scores.size < 2 ? "disabled" : ""}>${draft.id ? t.save : t.saveMatch}</button>
        ${draft.id ? `<button type="button" class="button quiet" data-action="cancel-match">${t.cancel}</button>` : ""}
      </div>
    </form>`;
}

function rowTools(kind, item, used) {
  return `
    <button class="button quiet" data-action="edit-${kind}" data-id="${item.id}">${t.edit}</button>
    <button class="button quiet" data-action="hide-${kind}" data-id="${item.id}">${item.hidden ? t.show : t.hide}</button>
    ${used ? "" : `<button class="button quiet danger" data-action="delete-${kind}" data-id="${item.id}">${t.remove}</button>`}`;
}

function playersPanel() {
  const used = new Set(state.matches.flatMap((m) => m.scores.map(([id]) => id)));
  const rows = state.players.map((p) =>
    editing?.kind === "player" && editing.id === p.id
      ? `<li><form data-form="edit-player" class="inline">
          <input name="nickname" value="${esc(p.nickname)}" maxlength="24" aria-label="${t.nickname}" required autofocus>
          <button class="button">${t.save}</button>
          <button type="button" class="button quiet" data-action="cancel-edit">${t.cancel}</button>
        </form></li>`
      : `<li class="${p.hidden ? "is-hidden" : ""}">
          <span class="name"><strong>${esc(p.nickname)}</strong>${p.hidden ? `<small>${t.hidden}</small>` : ""}</span>
          <span class="tools">${rowTools("player", p, used.has(p.id))}</span>
        </li>`).join("");
  return `
    <section class="panel">
      <h2>${t.players}</h2>
      <form data-form="add-player" class="inline">
        <input name="nickname" id="new-player" maxlength="24" placeholder="${t.nickname}" aria-label="${t.nickname}" autocomplete="off" required>
        <button class="button">${t.add}</button>
      </form>
      ${rows ? `<ul class="list">${rows}</ul>` : `<p class="hint">${t.noPlayers}</p>`}
    </section>`;
}

function gameFields(game) {
  const looks = THEMES.map((theme) => `
    <label class="chip theme-${theme}">
      <input type="radio" name="theme" value="${theme}" ${theme === game.theme ? "checked" : ""}>
      <span>${icons[theme]}${t.themes[theme]}</span>
    </label>`).join("");
  const rules = [[false, t.highest], [true, t.lowest]].map(([lowest, label]) => `
    <label class="chip"><input type="radio" name="lowest" value="${lowest}" ${lowest === game.lowestWins ? "checked" : ""}><span>${label}</span></label>`).join("");
  return `
    <label>${t.gameName}<input name="name" value="${esc(game.name)}" maxlength="30" autocomplete="off" required></label>
    <fieldset><legend>${t.rule}</legend><div class="chips">${rules}</div></fieldset>
    <fieldset><legend>${t.look}</legend><div class="chips">${looks}</div></fieldset>`;
}

function gamesPanel() {
  const used = new Set(state.matches.map((m) => m.gameId));
  const rows = state.games.map((g) =>
    editing?.kind === "game" && editing.id === g.id
      ? `<li><form data-form="edit-game">${gameFields(g)}
          <div class="actions"><button class="button">${t.save}</button>
          <button type="button" class="button quiet" data-action="cancel-edit">${t.cancel}</button></div>
        </form></li>`
      : `<li class="${g.hidden ? "is-hidden" : ""}">
          <span class="name theme-${g.theme}"><strong>${icons[g.theme]}${esc(g.name)}</strong>
          <small>${g.lowestWins ? t.lowest : t.highest}${g.hidden ? ` · ${t.hidden}` : ""}</small></span>
          <span class="tools">${rowTools("game", g, used.has(g.id))}</span>
        </li>`).join("");
  return `
    <section class="panel">
      <h2>${t.games}</h2>
      <ul class="list">${rows}</ul>
      <details data-key="new-game"><summary>${t.newGame}</summary>
        <form data-form="add-game">${gameFields({ name: "", theme: "dice", lowestWins: false })}
          <button class="button">${t.add}</button>
        </form>
      </details>
    </section>`;
}

function matchesPanel() {
  const rounds = new Map([...boards.values()].flatMap((b) => b.rounds.map((r) => [r.match.id, r])));
  const names = new Map(state.games.map((g) => [g.id, g]));
  const rows = state.matches.slice(-adminLimit).reverse().map((match) => {
    const game = names.get(match.gameId);
    return roundView(rounds.get(match.id), `
      <strong class="theme-${game.theme}">${icons[game.theme]}${esc(game.name)}</strong>
      <span class="tools">
        <button class="button quiet" data-action="edit-match" data-id="${match.id}">${t.edit}</button>
        <button class="button quiet danger" data-action="delete-match" data-id="${match.id}">${t.remove}</button>
      </span>`);
  }).join("");
  return `
    <section class="panel">
      <h2>${t.matches}</h2>
      ${rows ? `<ul class="rounds">${rows}</ul>` : `<p class="hint">${t.noMatches}</p>`}
      ${state.matches.length > adminLimit ? `<button class="button quiet" data-action="more-admin">${t.more}</button>` : ""}
    </section>`;
}

const adminView = () =>
  `<div class="admin"><div>${matchForm()}${matchesPanel()}</div><div>${playersPanel()}${gamesPanel()}</div></div>`;

/* ---------- Rendering ---------- */

function render() {
  const focused = document.activeElement?.id;
  const open = new Set([...document.querySelectorAll("details[open]")].map((d) => d.dataset.key));
  document.documentElement.lang = lang;
  document.title = t.title;
  $("#header").innerHTML = headerView();

  let view;
  if (isAdmin() && !token) view = loginView();
  else if (state) view = isAdmin() ? adminView() : publicView();
  else if (loadError) {
    view = `<div class="empty"><p>${errorText(loadError)}</p><button class="button" data-action="retry">${t.retry}</button></div>`;
  } else view = `<p class="empty">${t.loading}</p>`;
  $("#main").innerHTML = (offline ? `<p class="offline">${t.offline}</p>` : "") + view;

  for (const details of document.querySelectorAll("details")) details.open = open.has(details.dataset.key);
  if (focused) document.getElementById(focused)?.focus();
}

/* ---------- Events ---------- */

const byId = (list, id) => list.find((item) => item.id === id);

async function removeItem(path, question) {
  if (confirm(question) && await change("DELETE", path, undefined, t.removed)) render();
}

const actions = {
  lang() {
    lang = lang === "fr" ? "en" : "fr";
    t = dictionaries[lang];
    store.set("lang", lang);
    render();
  },
  "sign-out"() {
    token = null;
    store.set("token", null);
    draft = editing = null;
    render();
  },
  retry: load,
  close: () => $("#dialog").close(),
  player: ({ game, id }) => openPlayer(game, id),
  more({ id }) {
    limits.set(id, (limits.get(id) ?? PAGE) + 10);
    render();
  },
  "more-admin"() {
    adminLimit += 20;
    render();
  },
  "cancel-edit"() {
    editing = null;
    render();
  },
  "edit-player"({ id }) {
    editing = { kind: "player", id };
    render();
    $('[data-form="edit-player"] input').select();
  },
  "edit-game"({ id }) {
    editing = { kind: "game", id };
    render();
    $('[data-form="edit-game"] input').select();
  },
  async "hide-player"({ id }) {
    const hidden = !byId(state.players, id).hidden;
    if (await change("PATCH", `/players/${id}`, { hidden }, t.saved)) render();
  },
  async "hide-game"({ id }) {
    const hidden = !byId(state.games, id).hidden;
    if (await change("PATCH", `/games/${id}`, { hidden }, t.saved)) render();
  },
  "delete-player": ({ id }) => removeItem(`/players/${id}`, t.confirmPlayer(nickname(id))),
  "delete-game": ({ id }) => removeItem(`/games/${id}`, t.confirmGame(byId(state.games, id).name)),
  async "delete-match"({ id }) {
    if (draft?.id === id) draft = null;
    await removeItem(`/matches/${id}`, t.confirmMatch);
  },
  "edit-match"({ id }) {
    const match = byId(state.matches, id);
    draft = { id, gameId: match.gameId, playedOn: match.playedOn, scores: new Map(match.scores) };
    render();
    $("#match-form").scrollIntoView({ behavior: "smooth" });
  },
  "cancel-match"() {
    draft = newDraft(draft.gameId);
    render();
  },
};

const readGame = (data) => ({
  name: data.get("name"),
  theme: data.get("theme"),
  lowestWins: data.get("lowest") === "true",
});

const forms = {
  async login(data) {
    if (busy) return;
    busy = true;
    try {
      token = (await api("POST", "/login", Object.fromEntries(data))).token;
      store.set("token", token);
      render();
    } catch (error) {
      toast(errorText(error), true);
    } finally {
      busy = false;
    }
  },
  async match() {
    const { id, gameId, playedOn } = draft;
    const scores = [...draft.scores].map(([playerId, points]) => [playerId, Number(points)]);
    const saved = id
      ? await change("PATCH", `/matches/${id}`, { playedOn, scores }, t.saved)
      : await change("POST", "/matches", { gameId, playedOn, scores }, t.savedMatch);
    if (!saved) return;
    // Keep the same table for the next match, and only clear the scores.
    const table = id ? [] : scores.map(([playerId]) => [playerId, ""]);
    draft = { ...newDraft(gameId), playedOn: id ? today() : playedOn, scores: new Map(table) };
    render();
    $('#match-form [name="points"]')?.focus();
  },
  async "add-player"(data) {
    if (await change("POST", "/players", { nickname: data.get("nickname") }, t.saved)) {
      render();
      $("#new-player").focus();
    }
  },
  async "edit-player"(data) {
    if (await change("PATCH", `/players/${editing.id}`, { nickname: data.get("nickname") }, t.saved)) {
      editing = null;
      render();
    }
  },
  async "add-game"(data) {
    if (await change("POST", "/games", readGame(data), t.saved)) render();
  },
  async "edit-game"(data) {
    if (await change("PATCH", `/games/${editing.id}`, readGame(data), t.saved)) {
      editing = null;
      render();
    }
  },
};

document.addEventListener("click", (event) => {
  if (event.target === $("#dialog")) return $("#dialog").close();
  const target = event.target.closest("[data-action]");
  if (target) actions[target.dataset.action](target.dataset);
});

document.addEventListener("submit", (event) => {
  event.preventDefault();
  forms[event.target.dataset.form](new FormData(event.target));
});

// Number fields reject a leading "+", so "+19" is entered as "19".
document.addEventListener("beforeinput", (event) => {
  if (event.target.name !== "points" || !event.data) return;
  const clean = event.data.trim().replace(/\+/g, "").replace(/−/g, "-");
  if (clean === event.data) return;
  event.preventDefault();
  if (clean) document.execCommand("insertText", false, clean);
});

document.addEventListener("input", ({ target }) => {
  if (!target.closest("#match-form")) return;
  if (target.name === "points") draft.scores.set(target.dataset.id, target.value);
  if (target.name === "date") draft.playedOn = target.value;
  if (target.name === "game") {
    draft.gameId = target.value;
    render();
  }
  if (target.name === "player") {
    if (target.checked) draft.scores.set(target.value, "");
    else draft.scores.delete(target.value);
    render();
  }
});

addEventListener("hashchange", () => {
  editing = null;
  render();
  scrollTo(0, 0);
});

addEventListener("online", load);
navigator.serviceWorker?.register("sw.js").catch(() => { /* the site works without it */ });

load();
