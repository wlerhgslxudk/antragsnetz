"use strict";

const TOKEN = document.querySelector('meta[name="token"]').content;
const PING_MS = 20000;
const POLL_MS = 500;
const DT_CHUNK = 200; // table rows added at a time while scrolling
const DT_MORE_PX = 400; // add rows when the end of a table is this close
const MIN_SEARCH = 2;
const MAX_MATCHES = 12;
const ROLE_LABEL = ["Unterstützer*in", "Antragsteller*in"];
let OV = null; // overview indexes of the current event
const $ = (id) => document.getElementById(id);
let DATA = null; // the one event currently shown

const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const api = (path, body) => fetch(path, {
  method: body === undefined ? "GET" : "POST",
  headers: { "X-Token": TOKEN, "Content-Type": "application/json" },
  body: body === undefined ? undefined : JSON.stringify(body),
}).then((r) => r.json());

const el = (tag, text, cls) => {
  const e = document.createElement(tag);
  if (text !== undefined) e.textContent = text;
  if (cls) e.className = cls;
  return e;
};
const fmt = (n) => n.toLocaleString("de-DE");
const pct = (x) => x.toLocaleString("de-DE", { style: "percent", maximumFractionDigits: 1 });

const numText = (x) => x.toLocaleString("de-DE", { maximumFractionDigits: 3 });
const compare = (x, y) => (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), "de"));

/**
 * Table that can be filtered (all text columns), sorted (click a heading) and scrolled to the end; rows are added in
 * chunks while scrolling, so tables with many thousand rows stay quick. Filter and sorting survive a re-render of the
 * same table. cols: [{label, num?, value: (row) => number|string|null (sort and filter), html?: (row) => safe HTML}].
 */
function dataTable(box, cols, rows, { empty = "Keine Einträge.", note = "" } = {}) {
  const key = cols.map((c) => c.label).join("|");
  const st = box.dt?.key === key ? box.dt : { key, q: "", col: -1, dir: 1 };
  box.dt = st;
  if (!rows.length) { box.innerHTML = `<p class="hint">${escapeHtml(empty)}</p>`; return; }
  const cell = (c, r) => {
    if (c.html) return c.html(r);
    const v = c.value(r);
    return v === null || v === undefined ? "" : typeof v === "number" ? numText(v) : escapeHtml(v);
  };
  const texts = cols.filter((c) => !c.num);
  let search = null; // lower-case row texts, built on the first filter
  box.innerHTML = `<div class="dt"><div class="dt-bar"><input type="search" class="dt-filter" placeholder="Tabelle filtern" aria-label="Tabelle filtern">
    <span class="hint dt-count"></span></div><div class="dt-scroll"><table><thead><tr>${cols.map((c, i) => `<th class="sortable${c.num ? " num" : ""}"
    data-col="${i}" title="sortieren">${escapeHtml(c.label)}</th>`).join("")}</tr></thead><tbody></tbody></table></div>${note}</div>`;
  const input = box.querySelector(".dt-filter");
  const scroll = box.querySelector(".dt-scroll");
  const body = box.querySelector("tbody");
  let view = rows;
  let shown = 0;
  const more = () => {
    const next = view.slice(shown, shown + DT_CHUNK);
    shown += next.length;
    body.insertAdjacentHTML("beforeend", next.map((r) => `<tr>${cols.map((c) => `<td${c.num ? ' class="num"' : ""}>${cell(c, r)}</td>`).join("")}</tr>`).join(""));
  };
  const refresh = () => {
    const q = st.q.trim().toLowerCase();
    if (q && !search) search = rows.map((r) => texts.map((c) => c.value(r) ?? "").join(" ").toLowerCase());
    view = q ? rows.filter((_, i) => search[i].includes(q)) : rows;
    if (st.col >= 0) {
      const v = cols[st.col].value;
      view = view.map((r) => [v(r), r]).sort((x, y) => (x[0] === null) - (y[0] === null) || st.dir * compare(x[0], y[0])).map((x) => x[1]);
    }
    body.replaceChildren();
    shown = 0;
    scroll.scrollTop = 0;
    more();
    box.querySelector(".dt-count").textContent = q ? `${fmt(view.length)} von ${fmt(rows.length)} Zeilen` : `${fmt(rows.length)} Zeilen`;
    box.querySelectorAll("th").forEach((th, i) => th.setAttribute("aria-sort", i !== st.col ? "none" : st.dir > 0 ? "ascending" : "descending"));
  };
  input.value = st.q;
  input.addEventListener("input", () => { st.q = input.value; refresh(); });
  box.querySelectorAll("th").forEach((th, i) => th.addEventListener("click", () => {
    st.dir = st.col === i ? -st.dir : cols[i].num ? -1 : 1;
    st.col = i;
    refresh();
  }));
  scroll.addEventListener("scroll", () => {
    if (shown < view.length && scroll.scrollTop + scroll.clientHeight > scroll.scrollHeight - DT_MORE_PX) more();
  });
  refresh();
}

/** dataTable for rows given as arrays; a cell is a string, a number (shown formatted) or {html, sort}. */
function showTable(box, head, rows, numCols = [], opts = {}) {
  dataTable(box, head.map((label, i) => ({
    label,
    num: numCols.includes(i),
    value: (r) => (r[i]?.html !== undefined ? r[i].sort : r[i]),
    html: (r) => (r[i]?.html !== undefined ? r[i].html : typeof r[i] === "number" ? numText(r[i]) : escapeHtml(r[i] ?? "")),
  })), rows, opts);
}
const profileButton = (a) => ({ sort: DATA.actors[a].name, html: `<button type="button" class="link" data-profile="${a}">${escapeHtml(DATA.actors[a].name)}</button>` });
/** Amendments have no own title: show the motion they amend. */
const entryTitle = (i) => {
  const e = DATA.entries[i];
  return e.parent !== null ? `zu: ${DATA.entries[e.parent].title}` : e.title || "(ohne Titel)";
};
const actorLabel = (a) => (a.kv ? `${a.name} (${a.kv})` : a.name);

setInterval(() => api("/api/ping", {}), PING_MS);
api("/api/ping", {});

function showTab(name) {
  document.querySelectorAll(".tab[data-tab]").forEach((b) => b.classList.toggle("active", b.dataset.tab === name));
  document.querySelectorAll("[data-panel]").forEach((p) => { p.hidden = p.id !== name; });
  if (name === "network") renderNet();
  if (name === "regions") renderRegions();
}
document.querySelectorAll(".tab[data-tab]").forEach((b) => b.addEventListener("click", () => showTab(b.dataset.tab)));

$("quit").addEventListener("click", async () => {
  await api("/api/quit", {}).catch(() => {});
  document.body.replaceChildren(el("p", "Antragsnetz ist beendet, alle Daten sind gelöscht. Dieses Fenster kann geschlossen werden.", "bye"));
});

$("start").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  $("error").hidden = true;
  $("result").hidden = true;
  const res = await api("/api/start", { url: $("url").value });
  if (res.error) return showError(res.error);
  $("progress").hidden = false;
  poll();
});

function showError(msg) {
  $("progress").hidden = true;
  $("error").textContent = msg;
  $("error").hidden = false;
}

async function poll() {
  let s;
  try {
    s = await api("/api/status");
  } catch (err) { // a single failed request (e.g. while the network is computed) must not end the polling
    console.warn("status", err);
    return setTimeout(poll, POLL_MS);
  }
  if (s.phase === "error") return showError(s.error);
  if (s.phase === "done") {
    $("progress").hidden = true;
    return render(await api("/api/data"));
  }
  $("progress-text").textContent = s.phase === "network" ? "Berechne das Netzwerk …"
    : s.total ? `Lese Anträge und Unterstützende: ${fmt(s.done)} von ${fmt(s.total)} Seiten`
    : "Lese die Startseite der Veranstaltung …";
  $("progress-bar").value = s.total ? s.done / s.total : 0;
  setTimeout(poll, POLL_MS);
}

function render(d) {
  DATA = d;
  const { entries, actors, parts } = d;
  const byEntry = entries.map(() => ({ init: [], supp: 0 }));
  const initCount = new Map();
  const suppCount = new Map();
  for (const [e, a, role] of parts) {
    const bucket = role ? initCount : suppCount;
    bucket.set(a, (bucket.get(a) || 0) + 1);
    if (role) byEntry[e].init.push(a);
    else byEntry[e].supp += 1;
  }

  $("event").textContent = d.event || d.url;
  $("event").href = d.url;

  const motions = entries.filter((e) => e.type === "antrag").length;
  const persons = actors.filter((a) => a.type === "person").length;
  const byBodies = byEntry.filter((b) => b.init.some((a) => actors[a].type === "gremium")).length;
  const women = womenShare(entries, byEntry);
  const cards = [
    [fmt(motions), "Anträge"],
    [fmt(entries.length - motions), "Änderungsanträge"],
    [fmt(persons), "beteiligte Personen"],
    [fmt(actors.length - persons), "Gremien"],
    [fmt(parts.filter((p) => !p[2]).length), "Unterstützungen"],
    [`${Math.round((100 * byBodies) / Math.max(entries.length, 1))} %`, "Einträge von Gremien"],
    [women === null ? "–" : `${women.toFixed(1).replace(".", ",")} %`, "Frauenanteil (Selbstangabe)"],
  ];
  $("cards").replaceChildren(...cards.map(([v, l]) => {
    const c = el("div", undefined, "card");
    c.append(el("strong", v), el("span", l));
    return c;
  }));
  const sk = d.skipped;
  $("skipped").textContent = [
    "Frauenanteil: von Antragsgrün je Eintrag aus den Selbstangaben veröffentlicht, hier nach Zahl der Beteiligten gewichtet.",
    sk.applications ? `${sk.applications} Bewerbungen ausgelassen.` : "",
    sk.noInitiators ? `${sk.noInitiators} Seiten ohne Antragsteller*innen (z. B. Beschlüsse) ausgelassen.` : "",
    sk.failed ? `${sk.failed} Seiten konnten nicht geladen werden.` : "",
  ].filter(Boolean).join(" ");

  OV = buildIndex(d, initCount, suppCount);
  renderActive();
  renderPairs();
  renderConcentration();
  $("p-search").value = "";
  $("p-matches").replaceChildren();
  $("profile").replaceChildren();
  const amendments = new Map();
  entries.forEach((e) => { if (e.parent !== null) amendments.set(e.parent, (amendments.get(e.parent) || 0) + 1); });
  showTable($("top-motions"), ["Kürzel", "Antrag", "ÄA"],
    [...amendments].sort((x, y) => y[1] - x[1]).map(([i, n]) => [entries[i].prefix, entries[i].title, n]), [2]);

  const rows = entries.map((e, i) => ({
    i, prefix: e.prefix, title: e.parent !== null ? entries[e.parent].title : e.title,
    names: byEntry[i].init.map((a) => actorLabel(actors[a])).join(", "), supp: byEntry[i].supp,
  }));
  dataTable($("entries"), [
    { label: "Kürzel", value: (r) => r.prefix, html: (r) => `<a href="${escapeHtml(entries[r.i].url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(r.prefix || "–")}</a>` },
    { label: "Titel", value: (r) => r.title },
    { label: "Antragsteller*innen", value: (r) => r.names },
    { label: "Unterstützende", num: true, value: (r) => r.supp },
    { label: "Netzwerk", value: () => null, html: (r) => `<button type="button" class="link" data-entry="${r.i}">zeigen</button>` },
  ], rows);
  resetNet();
  $("result").hidden = false;
  showTab("overview");
}

function womenShare(entries, byEntry) {
  let sum = 0;
  let weight = 0;
  entries.forEach((e, i) => {
    if (e.women === null) return;
    const n = byEntry[i].init.length + byEntry[i].supp;
    sum += e.women * n;
    weight += n;
  });
  return weight ? sum / weight : null;
}

function buildIndex(d, initCount, suppCount) {
  const byEntry = d.entries.map(() => []);
  const byActor = d.actors.map(() => []);
  for (const [e, a, role] of d.parts) {
    byEntry[e].push([a, role]);
    byActor[a].push([e, role]);
  }
  const search = d.actors.map((a) => actorLabel(a).toLowerCase());
  return { byEntry, byActor, initCount, suppCount, search };
}

function renderActive() {
  const rows = DATA.actors.map((a, i) => [i, OV.initCount.get(i) || 0, OV.suppCount.get(i) || 0])
    .sort((x, y) => y[1] + y[2] - (x[1] + x[2]) || y[1] - x[1]);
  showTable($("t-active"), ["Name", "KV", "Art", "eigene Anträge/ÄA", "Unterstützungen", "zusammen"],
    rows.map(([i, n1, n0]) => [profileButton(i), DATA.actors[i].kv, DATA.actors[i].type === "person" ? "Person" : "Gremium",
      n1, n0, n1 + n0]), [3, 4, 5]);
}

/** Pairs of persons who initiate entries together (initiator lists are short, so this is cheap). */
function renderPairs() {
  const pairs = new Map();
  OV.byEntry.forEach((list) => {
    const init = list.filter(([a, r]) => r === 1 && DATA.actors[a].type === "person").map(([a]) => a).sort((x, y) => x - y);
    for (let i = 0; i < init.length; i++) for (let j = i + 1; j < init.length; j++) {
      const key = `${init[i]}|${init[j]}`;
      pairs.set(key, (pairs.get(key) || 0) + 1);
    }
  });
  const top = [...pairs].filter(([, n]) => n > 1).sort((x, y) => y[1] - x[1]);
  showTable($("t-pairs"), ["Person", "Person", "gemeinsam"], top.map(([key, n]) => {
    const [a, b] = key.split("|").map(Number);
    return [profileButton(a), profileButton(b), n];
  }), [2], { empty: "Keine Personen, die mehr als einen Eintrag gemeinsam gestellt haben." });
}

const CONC_TOPS = [0.01, 0.05, 0.1];
const CONC_POINTS = 200; // points per curve
const CONC_W = 520;
const CONC_H = 330;
const CONC_M = { top: 12, right: 16, bottom: 40, left: 48 };
const CONC_DASH = ["", "7 4", "2 3"]; // second encoding next to colour

/** How unevenly activity is spread: share held by the most active, Gini and a concentration curve. */
function renderConcentration() {
  const values = (m) => [...m.values()].filter((v) => v > 0).sort((x, y) => y - x);
  const supportIn = DATA.net.support.supportIn;
  const measures = [
    ["eigene Anträge/ÄA", "Antragsteller*innen", values(OV.initCount)],
    ["Unterstützungen gegeben", "Unterstützer*innen", values(OV.suppCount)],
    ["Unterstützungen unter eigenen Anträgen", "Antragsteller*innen", values(new Map(supportIn.map((v, a) => [a, v])))],
  ].filter(([, , v]) => v.length);
  const topShare = (v, p) => d3.sum(v.slice(0, Math.max(1, Math.ceil(p * v.length)))) / d3.sum(v);
  const gini = (v) => { // v sorted descending
    const n = v.length;
    const total = d3.sum(v);
    return n < 2 || !total ? 0 : d3.sum(v, (x, i) => (2 * (n - i) - n - 1) * x) / (n * total);
  };
  const cell = (x) => ({ sort: x, html: pct(x) });
  showTable($("t-conc"), ["Maß", "Akteure", ...CONC_TOPS.map((p) => `aktivste ${pct(p)}`), "Gini"],
    measures.map(([label, who, v]) => [label, { sort: v.length, html: `${fmt(v.length)} ${escapeHtml(who)}` },
      ...CONC_TOPS.map((p) => cell(topShare(v, p))), { sort: gini(v), html: numText(Math.round(gini(v) * 100) / 100) }]), [1, 2, 3, 4, 5]);
  drawConcentration(measures);
}

function drawConcentration(measures) {
  const colors = ["--series-1", "--series-2", "--series-3"].map(css);
  const curves = measures.map(([label, , v]) => {
    const total = d3.sum(v);
    const cum = d3.cumsum(v);
    const step = Math.max(1, Math.floor(v.length / CONC_POINTS));
    const pts = [[0, 0]];
    for (let i = step - 1; i < v.length; i += step) pts.push([(i + 1) / v.length, cum[i] / total]);
    if (pts.at(-1)[0] < 1) pts.push([1, 1]);
    return { label, pts };
  });
  const x = d3.scaleLinear([0, 1], [CONC_M.left, CONC_W - CONC_M.right]);
  const y = d3.scaleLinear([0, 1], [CONC_H - CONC_M.bottom, CONC_M.top]);
  const line = d3.line((p) => x(p[0]), (p) => y(p[1]));
  const ticks = [0, 0.25, 0.5, 0.75, 1];
  const muted = css("--muted");
  const grid = css("--line");
  $("c-chart").innerHTML = `<svg viewBox="0 0 ${CONC_W} ${CONC_H}" role="img" aria-label="Konzentrationskurven">
    ${ticks.map((t) => `<line x1="${x(0)}" x2="${x(1)}" y1="${y(t)}" y2="${y(t)}" stroke="${grid}"/>
      <text x="${x(0) - 6}" y="${y(t)}" text-anchor="end" dominant-baseline="middle" fill="${muted}" font-size="11">${pct(t)}</text>
      <text x="${x(t)}" y="${y(0) + 16}" text-anchor="middle" fill="${muted}" font-size="11">${pct(t)}</text>`).join("")}
    <text x="${x(0.5)}" y="${CONC_H - 4}" text-anchor="middle" fill="${muted}" font-size="11">Anteil der Akteure, aktivste zuerst</text>
    <line x1="${x(0)}" y1="${y(0)}" x2="${x(1)}" y2="${y(1)}" stroke="${muted}" stroke-dasharray="3 4"/>
    <text x="${x(0.62)}" y="${y(0.58)}" fill="${muted}" font-size="11" transform="rotate(-31 ${x(0.62)} ${y(0.58)})">gleich verteilt</text>
    ${curves.map((c, i) => `<path d="${line(c.pts)}" fill="none" stroke="${colors[i]}" stroke-width="2" stroke-dasharray="${CONC_DASH[i]}"/>`).join("")}
    <line id="c-cross" y1="${y(0)}" y2="${y(1)}" stroke="${muted}" visibility="hidden"/>
    <rect id="c-hit" x="${x(0)}" y="${y(1)}" width="${x(1) - x(0)}" height="${y(0) - y(1)}" fill="transparent"/></svg>
    <div class="legend">${curves.map((c, i) => `<span><svg width="26" height="10" aria-hidden="true"><line x1="0" x2="26" y1="5" y2="5" stroke="${colors[i]}" stroke-width="2" stroke-dasharray="${CONC_DASH[i]}"/></svg> ${escapeHtml(c.label)}</span>`).join("")}</div>
    <div id="c-tip" class="tip" hidden></div>`;
  const svg = $("c-chart").querySelector("svg");
  const at = (pts, px) => pts[Math.max(0, d3.bisector((p) => p[0]).left(pts, px))][1];
  $("c-hit").addEventListener("mousemove", (ev) => {
    const r = svg.getBoundingClientRect();
    const px = Math.min(1, Math.max(0, x.invert(((ev.clientX - r.left) / r.width) * CONC_W)));
    $("c-cross").setAttribute("x1", x(px));
    $("c-cross").setAttribute("x2", x(px));
    $("c-cross").setAttribute("visibility", "visible");
    const tip = $("c-tip");
    tip.innerHTML = `<strong>Die aktivsten ${pct(px)}</strong><br>${curves.map((c) => `${escapeHtml(c.label)}: ${pct(at(c.pts, px))}`).join("<br>")}`;
    tip.style.left = `${Math.min(ev.clientX - r.left + 12, r.width - 260)}px`;
    tip.style.top = `${ev.clientY - r.top + 12}px`;
    tip.hidden = false;
  });
  $("c-hit").addEventListener("mouseleave", () => { $("c-tip").hidden = true; $("c-cross").setAttribute("visibility", "hidden"); });
}

function renderMatches(q) {
  if (q.length < MIN_SEARCH) { $("p-matches").replaceChildren(); return; }
  const hits = [];
  for (let a = 0; a < OV.search.length && hits.length < MAX_MATCHES; a++) if (OV.search[a].includes(q)) hits.push(a);
  $("p-matches").innerHTML = hits.length
    ? hits.map((a) => `<button type="button" class="link" data-profile="${a}">${escapeHtml(actorLabel(DATA.actors[a]))}</button>`).join(" · ")
    : '<span class="hint">Kein Treffer.</span>';
}

/** Who appears together with an actor, whom they supported and who supported them. */
function showProfile(a0) {
  showTab("overview");
  const mine = OV.byActor[a0];
  const together = new Map();
  const supported = new Map();
  const supportedBy = new Map();
  const bump = (m, a) => m.set(a, (m.get(a) || 0) + 1);
  for (const [e, myRole] of mine) {
    for (const [a, role] of OV.byEntry[e]) {
      if (a === a0) continue;
      bump(together, a);
      if (myRole === 0 && role === 1) bump(supported, a);
      if (myRole === 1 && role === 0) bump(supportedBy, a);
    }
  }
  const asInit = mine.filter(([, r]) => r === 1).length;
  const a = DATA.actors[a0];
  const inNet = Object.values(DATA.net).some((net) => net.group[a0] !== null);
  const blocks = [
    ["Häufig gemeinsam unter Anträgen mit", `Anteil an den ${fmt(mine.length)} Einträgen dieser Person.`, "gemeinsam", together, mine.length],
    ["Hat Anträge von diesen Antragsteller*innen unterstützt", `Anteil an den ${fmt(mine.length - asInit)} eigenen Unterstützungen.`, "unterstützt", supported, mine.length - asInit],
    ["Wird unterstützt von", `Anteil an den ${fmt(asInit)} eigenen Anträgen/ÄA.`, "Unterstützungen", supportedBy, asInit],
  ];
  $("profile").innerHTML = `<div class="profile">
    <p><strong>${escapeHtml(a.name)}</strong>${a.kv ? ` · ${escapeHtml(a.kv)}` : ""} · ${a.type === "person" ? "Person" : "Gremium"}
      · ${fmt(mine.length)} Einträge, davon ${fmt(asInit)} als Antragsteller*in und ${fmt(mine.length - asInit)} als Unterstützer*in
      ${inNet ? ` · <button type="button" class="link" data-mark="${a0}">im Netzwerk zeigen</button>` : ""}</p>
    <div class="profile-grid">${blocks.map(([title, note], i) => `<div><h4>${title}</h4><p class="hint">${note}</p><div id="pf-${i}"></div></div>`).join("")}
      <div><h4>Einträge</h4><div id="pf-entries"></div></div>
    </div></div>`;
  blocks.forEach(([, , label, m, denom], i) => showTable($(`pf-${i}`), ["Name", "KV", label, "Anteil"],
    [...m].sort((x, y) => y[1] - x[1]).map(([b, n]) => [profileButton(b), DATA.actors[b].kv, n, denom ? { html: pct(n / denom), sort: n / denom } : ""]),
    [2, 3], { empty: "niemand" }));
  showTable($("pf-entries"), ["Kürzel", "Titel", "Rolle"], mine.map(([e, r]) => {
    const x = DATA.entries[e];
    return [{ sort: x.prefix, html: `<a href="${escapeHtml(x.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(x.prefix || "–")}</a>` }, entryTitle(e), ROLE_LABEL[r]];
  }));
  $("profile").scrollIntoView({ behavior: "smooth", block: "start" });
}

$("p-search").addEventListener("input", (ev) => renderMatches(ev.target.value.trim().toLowerCase()));
document.addEventListener("click", (ev) => {
  const b = ev.target.closest("button[data-profile]");
  if (b) showProfile(Number(b.dataset.profile));
});
