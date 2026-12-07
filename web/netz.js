"use strict";
// Network tab: co-signing and support network of the event (computed in netz.py), laid out with d3-force on a canvas.
// Uses $, el, fmt, pct, escapeHtml, actorLabel, showTab, MIN_SEARCH and DATA from app.js.

const NET_TICKS = 300;
const NET_MIN_GROUP = 5;
const NET_GROUPS_SHOWN = 20;
const NET_TOP_MEMBERS = 3;
const NET_HIGHLIGHT_MAX = 3;
const NET_INPUT_PAUSE = 400; // ms
const NODE_R = [1.5, 12];
const EGO_PARTNERS = 10;
const HIT_PX = 8;
const FADE = 0.12;
const MARK_MAX_MATCHES = 12;
const CENTRAL_N = 15;
const CLOSE_PAIRS_N = 25;
// Co-signing layout: attraction grows only with the log of the distance (LinLog, as in Gephi's ForceAtlas2) and with
// closeness, so closely tied actors form clumps apart from the rest; a minimum spacing keeps clumps readable.
// Tuned on the 51st BDK: groups separate clearly (silhouette 0.6 vs 0.3 before) and no points sit on top of each other.
// The support network keeps the plain layout: LinLog separated its groups worse there.
const ATTRACTION = 6;
const REPULSION = 3;
const GRAVITY = 0.05;
const SPACING = 5;
const SUPPORT_FULL_W = 16; // support edges of this weight or more get the widest line
// Lines: a few widths, one canvas path each (tens of thousands of lines would otherwise stall zooming).
const LINE_WIDTHS = 4;
const LINE_ALPHA = [0.03, 0.12]; // fainter the more lines there are
const LINE_ALPHA_LINES = 2000;

const KIND = {
  cosign: {
    minLabel: "mind. gemeinsame Einträge",
    metrics: { partners: "Partner*innen", entries: "gezeichnete Einträge" },
    topBy: "partners",
    pull: (l) => l.s,
    layout: (sim, links, nb) => sim
      .force("pull", linLog(links))
      .force("charge", d3.forceManyBody().strength((d) => -REPULSION * Math.sqrt(nb[d.k].size + 1)).theta(0.9))
      .force("space", d3.forceCollide(SPACING))
      .force("x", d3.forceX().strength(GRAVITY)).force("y", d3.forceY().strength(GRAVITY)),
  },
  support: {
    minLabel: "Mindeststärke",
    metrics: { pagerank: "PageRank", betweenness: "Vermittlung", partners: "Partner*innen", supportIn: "erhaltene Unterstützungen" },
    sizes: ["pagerank", "supportIn", "partners"],
    topBy: "pagerank",
    pull: (l) => Math.min(1, Math.log2(l.w) / Math.log2(SUPPORT_FULL_W)),
    layout: (sim, links) => sim
      .force("link", d3.forceLink(links).distance(18))
      .force("charge", d3.forceManyBody().strength(-12).theta(0.9).distanceMax(400))
      .force("x", d3.forceX().strength(0.04)).force("y", d3.forceY().strength(0.04)),
  },
};

const NET = { kind: "cosign", edges: [], view: null, viewKey: "", transform: d3.zoomIdentity, selected: null, highlight: [], marked: new Set(), top: null };
let netZoom;
const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const curNet = () => DATA.net[NET.kind];
const options = (labels, keys) => keys.map((k) => `<option value="${k}">${escapeHtml(labels[k])}</option>`).join("");

function setupNet() {
  $("n-kind").addEventListener("change", (ev) => { setKind(ev.target.value); renderNet(); });
  $("n-size").addEventListener("change", () => { drawNet(); renderNetLegend(); });
  $("n-rank").addEventListener("change", renderCentral);
  $("n-search").addEventListener("input", (ev) => renderNetMatches(ev.target.value.trim().toLowerCase()));
  document.addEventListener("click", (ev) => {
    const mark = ev.target.closest("button[data-mark]");
    if (mark) markActor(Number(mark.dataset.mark));
    const unmark = ev.target.closest("button[data-unmark]");
    if (unmark) { NET.marked.delete(Number(unmark.dataset.unmark)); drawNet(); renderMarked(); }
    if (ev.target.closest("#n-clear")) { NET.marked.clear(); drawNet(); renderMarked(); }
    const grp = ev.target.closest("button[data-group]");
    if (grp) toggleGroup(Number(grp.dataset.group));
  });
  let timer;
  ["n-min", "n-max", "n-close"].forEach((id) => $(id).addEventListener("input", () => {
    $("n-max-out").textContent = fmt(Number($("n-max").value));
    $("n-close-out").textContent = pct(Number($("n-close").value) / 100);
    clearTimeout(timer);
    timer = setTimeout(renderNet, NET_INPUT_PAUSE);
  }));
  const canvas = $("n-canvas");
  netZoom = d3.zoom().scaleExtent([0.05, 30]).on("zoom", (ev) => { NET.transform = ev.transform; drawNet(); });
  d3.select(canvas).call(netZoom).on("dblclick.zoom", null);
  canvas.addEventListener("mousemove", netTip);
  canvas.addEventListener("mouseleave", () => { $("n-tip").hidden = true; });
  canvas.addEventListener("click", (ev) => { NET.selected = netHit(ev)?.k ?? null; drawNet(); renderNetInfo(); });
  addEventListener("resize", () => { if (!$("network").hidden) drawNet(); });
}

/** Called once per new event. */
function resetNet() {
  NET.marked.clear();
  $("n-search").value = "";
  $("n-matches").replaceChildren();
  setKind("cosign");
}

/** Switches between co-signing and support network: controls, texts, edges and group colours. */
function setKind(kind) {
  const k = KIND[kind];
  const net = DATA.net[kind];
  NET.kind = kind;
  $("n-kind").value = kind;
  $("n-min-label").textContent = k.minLabel;
  $("n-min").min = net.minEdge;
  $("n-min").value = net.minEdge;
  $("n-close").value = 0;
  $("n-close-out").textContent = pct(0);
  $("n-size").innerHTML = options(k.metrics, k.sizes ?? Object.keys(k.metrics));
  $("n-rank").innerHTML = options(k.metrics, Object.keys(k.metrics));
  document.querySelectorAll("#network [data-kind]").forEach((x) => { x.hidden = x.dataset.kind !== kind; });
  const E = net.edges;
  NET.edges = [];
  for (let j = 0; j < E.length; j += net.stride) NET.edges.push([E[j], E[j + 1], E[j + 2], net.stride === 4 ? E[j + 3] : null]);
  const members = new Map();
  net.group.forEach((g, a) => { if (g !== null) { if (!members.has(g)) members.set(g, []); members.get(g).push(a); } });
  const by = net[k.topBy];
  NET.top = new Map([...members].map(([g, as]) => [g, as.sort((x, y) => by[y] - by[x]).slice(0, NET_TOP_MEMBERS)]));
  NET.highlight = net.groups.size.slice(0, NET_HIGHLIGHT_MAX).map((_, g) => g);
  NET.viewKey = "";
  NET.view = null;
  NET.selected = null;
}

async function renderNet() {
  const net = curNet();
  const minW = Math.max(net.minEdge, Number($("n-min").value) || net.minEdge);
  const minS = NET.kind === "cosign" ? Number($("n-close").value) / 100 : 0;
  const maxN = Number($("n-max").value);
  const key = `${NET.kind}|${minW}|${minS}|${maxN}`;
  if (key !== NET.viewKey) {
    $("n-loading").hidden = false;
    await new Promise((r) => setTimeout(r, 30)); // let the notice paint before the layout blocks the page
    NET.view = buildView(minW, minS, maxN);
    $("n-loading").hidden = true;
    NET.viewKey = key;
    NET.selected = null;
    fitNet();
  }
  drawNet();
  renderNetLegend();
  renderNetInfo();
  renderMarked();
  renderGroups();
  renderCentral();
  renderClosePairs();
}

/** LinLog attraction along each link, scaled by how closely the two are tied (l.p, 0–1). */
function linLog(links) {
  const force = (alpha) => {
    for (const l of links) {
      const a = l.source;
      const b = l.target;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d = Math.hypot(dx, dy) || 1e-6;
      const m = (alpha * ATTRACTION * l.p * Math.log1p(d)) / d;
      a.vx += dx * m; a.vy += dy * m; b.vx -= dx * m; b.vy -= dy * m;
    }
  };
  force.initialize = () => {};
  return force;
}

/** The most closely tied actors among the edges that pass the filters, laid out once per setting. */
function buildView(minW, minS, maxN) {
  const kept = NET.edges.filter(([, , w, s]) => w >= minW && (s === null || s >= minS));
  const tie = NET.kind === "cosign" ? (e) => e[3] : (e) => e[2];
  const strength = new Float64Array(DATA.actors.length);
  kept.forEach((e) => { strength[e[0]] += tie(e); strength[e[1]] += tie(e); });
  const linked = [...strength.keys()].filter((i) => strength[i] > 0);
  const top = new Set(linked.sort((x, y) => strength[y] - strength[x]).slice(0, maxN));
  const raw = kept.filter(([a, b]) => top.has(a) && top.has(b));
  const used = [...new Set(raw.flatMap(([a, b]) => [a, b]))];
  const nodes = used.map((i, k) => ({ i, k }));
  const byActor = new Map(nodes.map((d) => [d.i, d]));
  const pull = KIND[NET.kind].pull;
  const links = raw.map(([a, b, w, s]) => {
    const l = { source: byActor.get(a), target: byActor.get(b), w, s };
    l.p = pull(l);
    return l;
  });
  const nb = nodes.map(() => new Set());
  links.forEach((l) => { nb[l.source.k].add(l.target.k); nb[l.target.k].add(l.source.k); });
  const sim = KIND[NET.kind].layout(d3.forceSimulation(nodes).stop(), links, nb);
  for (let t = 0; t < NET_TICKS; t++) sim.tick();
  const byWidth = Array.from({ length: LINE_WIDTHS }, () => []);
  links.forEach((l) => byWidth[Math.min(LINE_WIDTHS - 1, Math.floor(l.p * LINE_WIDTHS))].push(l));
  return { nodes, links, byWidth, nb, minW, minS, available: linked.length, quad: d3.quadtree(nodes, (d) => d.x, (d) => d.y), byActor };
}

function fitNet() {
  const { nodes } = NET.view;
  const canvas = $("n-canvas");
  if (!nodes.length) return;
  const [x0, x1] = d3.extent(nodes, (d) => d.x);
  const [y0, y1] = d3.extent(nodes, (d) => d.y);
  const w = canvas.clientWidth || 800;
  const h = canvas.clientHeight || 600;
  const k = 0.92 * Math.min(w / (x1 - x0 || 1), h / (y1 - y0 || 1));
  d3.select(canvas).call(netZoom.transform, d3.zoomIdentity.translate(w / 2, h / 2).scale(k).translate(-(x0 + x1) / 2, -(y0 + y1) / 2));
}

const palette = () => ({ s: [css("--series-1"), css("--series-2"), css("--series-3")], light: css("--node-other"), surface: css("--bg") });

function netColor(a, pal) {
  const slot = NET.highlight.indexOf(curNet().group[a]);
  return slot >= 0 ? pal.s[slot] : pal.light;
}

const lineWidth = (b, t) => (0.3 + (1.5 * (b + 0.5)) / LINE_WIDTHS) / t.k;

function drawLines(ctx, t, keep) {
  NET.view.byWidth.forEach((ls, b) => {
    ctx.lineWidth = lineWidth(b, t);
    ctx.beginPath();
    for (const l of ls) if (keep(l)) { ctx.moveTo(l.source.x, l.source.y); ctx.lineTo(l.target.x, l.target.y); }
    ctx.stroke();
  });
}

function drawNet() {
  if (!NET.view || $("network").hidden) return;
  const canvas = $("n-canvas");
  const dpr = devicePixelRatio || 1;
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  const ctx = canvas.getContext("2d");
  const t = NET.transform;
  const pal = palette();
  const { nodes, links, nb } = NET.view;
  const sel = NET.selected;
  const metric = curNet()[$("n-size").value];
  const radius = d3.scaleSqrt().domain([0, d3.max(nodes, (d) => metric[d.i]) || 1]).range(NODE_R);
  const near = (k) => sel === null || k === sel || nb[sel].has(k);
  const ego = (l) => l.source.k === sel || l.target.k === sel;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  ctx.translate(t.x, t.y);
  ctx.scale(t.k, t.k);
  ctx.strokeStyle = css("--muted");
  const alpha = Math.max(LINE_ALPHA[0], Math.min(LINE_ALPHA[1], LINE_ALPHA_LINES / Math.max(links.length, 1)));
  ctx.globalAlpha = sel === null ? alpha : LINE_ALPHA[0] / 2;
  drawLines(ctx, t, sel === null ? () => true : (l) => !ego(l));
  if (sel !== null) { ctx.globalAlpha = 0.7; drawLines(ctx, t, ego); }
  const scale = 1 / Math.sqrt(t.k);
  for (const d of nodes) {
    ctx.globalAlpha = near(d.k) ? 1 : FADE;
    ctx.beginPath(); ctx.arc(d.x, d.y, radius(metric[d.i]) * scale, 0, 2 * Math.PI);
    ctx.fillStyle = netColor(d.i, pal); ctx.fill();
    ctx.strokeStyle = pal.surface; ctx.lineWidth = 0.8 / t.k; ctx.stroke();
    if (d.k === sel) { ctx.strokeStyle = css("--fg"); ctx.lineWidth = 2 / t.k; ctx.stroke(); }
  }
  ctx.globalAlpha = 1;
  drawMarks(ctx, t, radius, metric, scale, pal);
}

/** Searched actors: ring and name on top of everything. */
function drawMarks(ctx, t, radius, metric, scale, pal) {
  ctx.font = `600 ${12 / t.k}px system-ui, sans-serif`;
  ctx.textBaseline = "middle";
  NET.marked.forEach((a) => {
    const d = NET.view.byActor.get(a);
    if (!d) return;
    const r = radius(metric[d.i]) * scale + 3 / t.k;
    const label = DATA.actors[a].name;
    ctx.beginPath(); ctx.arc(d.x, d.y, r, 0, 2 * Math.PI);
    ctx.strokeStyle = css("--fg"); ctx.lineWidth = 2.5 / t.k; ctx.stroke();
    ctx.lineWidth = 4 / t.k; ctx.strokeStyle = pal.surface; ctx.strokeText(label, d.x + r + 3 / t.k, d.y);
    ctx.fillStyle = css("--fg"); ctx.fillText(label, d.x + r + 3 / t.k, d.y);
  });
}

const actorButton = (a) => `<button type="button" class="link" data-mark="${a}">${escapeHtml(actorLabel(DATA.actors[a]))}</button>`;

function renderNetMatches(q) {
  if (!NET.view || q.length < MIN_SEARCH) { $("n-matches").replaceChildren(); return; }
  const hits = [];
  for (let a = 0; a < DATA.actors.length && hits.length < MARK_MAX_MATCHES; a++) {
    if (actorLabel(DATA.actors[a]).toLowerCase().includes(q)) hits.push(a);
  }
  hits.sort((x, y) => Number(NET.view.byActor.has(y)) - Number(NET.view.byActor.has(x)));
  $("n-matches").innerHTML = hits.length
    ? hits.map((a) => actorButton(a) + (NET.view.byActor.has(a) ? "" : " <span class=\"hint\">(nicht im Bild)</span>")).join(" · ")
    : '<span class="hint">Kein Treffer.</span>';
}

function markActor(a) {
  if (!NET.view) return;
  showTab("network");
  NET.marked.add(a);
  const d = NET.view.byActor.get(a);
  if (d) {
    NET.selected = d.k;
    const canvas = $("n-canvas");
    d3.select(canvas).call(netZoom.transform, d3.zoomIdentity.translate(canvas.clientWidth / 2, canvas.clientHeight / 2)
      .scale(Math.max(NET.transform.k, 2)).translate(-d.x, -d.y));
  }
  drawNet();
  renderNetInfo();
  renderMarked();
}

function renderMarked() {
  const items = [...NET.marked].map((a) => `<span class="chip">${escapeHtml(DATA.actors[a].name)}${NET.view?.byActor.has(a) ? "" : " (nicht im Bild)"}
    <button type="button" class="link" data-unmark="${a}" aria-label="Markierung entfernen">×</button></span>`);
  $("n-marked").innerHTML = items.length ? `Markiert: ${items.join(" ")} <button type="button" class="link" id="n-clear">alle entfernen</button>` : "";
}

function netHit(ev) {
  if (!NET.view) return null;
  const rect = ev.target.getBoundingClientRect();
  const [x, y] = NET.transform.invert([ev.clientX - rect.left, ev.clientY - rect.top]);
  return NET.view.quad.find(x, y, HIT_PX / NET.transform.k) || null;
}

function netTip(ev) {
  const d = netHit(ev);
  const tip = $("n-tip");
  if (!d) { tip.hidden = true; return; }
  const a = DATA.actors[d.i];
  const net = curNet();
  const rect = ev.target.getBoundingClientRect();
  tip.innerHTML = `<strong>${escapeHtml(a.name)}</strong>${a.kv ? ` · ${escapeHtml(a.kv)}` : ""}<br>Gruppe ${net.group[d.i] + 1} · ${fmt(net.partners[d.i])} Partner*innen`;
  tip.style.left = `${Math.min(ev.clientX - rect.left + 12, rect.width - 290)}px`;
  tip.style.top = `${ev.clientY - rect.top + 12}px`;
  tip.hidden = false;
}

function renderNetLegend() {
  // classes instead of inline colours: the page's CSP forbids style attributes
  const sw = (cls, label) => `<span><span class="swatch ${cls}"></span>${escapeHtml(label)}</span>`;
  const items = [...NET.highlight.map((g, i) => sw(`sw-${i + 1}`, `Gruppe ${g + 1}`)), sw("sw-other", "andere Gruppen")];
  const { nodes, links, minW, minS, available } = NET.view;
  const maxN = Number($("n-max").value);
  const filter = NET.kind === "cosign" ? `ab ${minW} gemeinsamen Einträgen${minS ? ` und ${pct(minS)} Enge` : ""}` : `ab Stärke ${minW}`;
  const scope = !nodes.length ? " – keine Verbindungen mit diesen Einstellungen"
    : available <= maxN ? " (alle mit solchen Verbindungen)" : ` von ${fmt(available)} mit solchen Verbindungen`;
  $("n-legend").innerHTML = items.join("")
    + `<span>${fmt(nodes.length)} Akteure${escapeHtml(scope)}, ${fmt(links.length)} Verbindungen ${escapeHtml(filter)} · Größe: ${escapeHtml(KIND[NET.kind].metrics[$("n-size").value])}</span>`;
}

const closeText = (w, s) => (s === null ? fmt(w) : `${pct(s)}, ${fmt(w)} gemeinsam`);

function renderNetInfo() {
  const v = NET.view;
  if (!v || NET.selected === null) { $("n-info").innerHTML = ""; return; }
  const net = curNet();
  const k = v.nodes[NET.selected].i;
  const partners = NET.edges.filter(([a, b]) => a === k || b === k).map(([a, b, w, s]) => [a === k ? b : a, w, s]);
  partners.sort((x, y) => (y[2] ?? 0) - (x[2] ?? 0) || y[1] - x[1]);
  const facts = NET.kind === "cosign"
    ? `${fmt(net.entries[k])} gezeichnete Einträge`
    : `PageRank ${net.pagerank[k].toFixed(2).replace(".", ",")} · ${fmt(net.supportIn[k])} erhaltene Unterstützungen`;
  const title = NET.kind === "cosign" ? "Engste Partner*innen (Enge, gemeinsame Einträge)" : `Stärkste Verbindungen (ab Stärke ${net.minEdge})`;
  const g = net.group[k];
  const groupButton = `<button type="button" class="link" data-group="${g}">${NET.highlight.includes(g) ? "nicht mehr hervorheben" : "hervorheben"}</button>`;
  $("n-info").innerHTML = `<p>${actorButton(k)} · <button type="button" class="link" data-profile="${k}">Profil</button> · Gruppe ${g + 1} (${groupButton}) · ${fmt(net.partners[k])} Partner*innen · ${facts}</p>
    <p class="hint">${title}: ${partners.slice(0, EGO_PARTNERS).map(([p, w, s]) => `${actorButton(p)} (${closeText(w, s)})`).join(", ") || "keine"}</p>`;
}

/** Adds or removes a group colour; when all colours are taken, the group highlighted first gives up its colour. */
function toggleGroup(g) {
  NET.highlight = NET.highlight.includes(g) ? NET.highlight.filter((x) => x !== g)
    : [...NET.highlight, g].slice(-NET_HIGHLIGHT_MAX);
  drawNet();
  renderNetLegend();
  renderNetInfo();
  renderGroups();
}

function renderGroups() {
  const { groups } = curNet();
  const rows = groups.size.map((size, g) => ({ g, size, coh: groups.cohesion[g] })).filter((r) => r.size >= NET_MIN_GROUP).slice(0, NET_GROUPS_SHOWN);
  const body = rows.map((r) => `<tr><td>Gruppe ${r.g + 1}</td><td class="num">${fmt(r.size)}</td>
    <td class="num">${r.coh.toFixed(2).replace(".", ",")}${r.coh < 0.5 ? " (unsicher)" : ""}</td>
    <td>${NET.top.get(r.g).map(actorButton).join(", ")}</td>
    <td><button type="button" class="ghost" data-group="${r.g}">${NET.highlight.includes(r.g) ? "nicht mehr hervorheben" : "hervorheben"}</button></td></tr>`).join("");
  $("t-groups").innerHTML = rows.length
    ? `<table><thead><tr><th>Gruppe</th><th class="num">Mitglieder</th><th class="num">Zusammenhalt</th><th>wichtigste Mitglieder (${escapeHtml(KIND[NET.kind].metrics[KIND[NET.kind].topBy])})</th><th></th></tr></thead><tbody>${body}</tbody></table>
       <p class="hint">${fmt(groups.size.length)} Gruppen insgesamt, hier die mit mindestens ${NET_MIN_GROUP} Mitgliedern.</p>`
    : '<p class="hint">Keine Gruppen – in dieser Veranstaltung gibt es dafür zu wenige Verbindungen.</p>';
}

function renderCentral() {
  const net = curNet();
  const metrics = KIND[NET.kind].metrics;
  const v = net[$("n-rank").value];
  const top = [...v.keys()].filter((k) => net.group[k] !== null).sort((x, y) => v[y] - v[x]).slice(0, CENTRAL_N);
  const num = (x) => x.toLocaleString("de-DE", { maximumFractionDigits: 3 });
  $("t-central").innerHTML = `<table><thead><tr><th>Name</th><th>KV</th><th>Gruppe</th>${Object.values(metrics).map((m) => `<th class="num">${escapeHtml(m)}</th>`).join("")}</tr></thead>
    <tbody>${top.map((k) => `<tr><td><button type="button" class="link" data-mark="${k}">${escapeHtml(DATA.actors[k].name)}</button></td>
    <td>${escapeHtml(DATA.actors[k].kv)}</td><td>Gruppe ${net.group[k] + 1}</td>${Object.keys(metrics).map((m) => `<td class="num">${num(net[m][k])}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
}

/** Co-signing only: pairs with the highest closeness among those with at least n-min shared entries. */
function renderClosePairs() {
  if (NET.kind !== "cosign") return;
  const minW = NET.view.minW;
  const pairs = NET.edges.filter(([, , w]) => w >= minW).sort((x, y) => y[3] - x[3] || y[2] - x[2]).slice(0, CLOSE_PAIRS_N);
  const group = curNet().group;
  $("t-close").innerHTML = pairs.length
    ? `<table><thead><tr><th>Person</th><th>Person</th><th>Gruppe</th><th class="num">gemeinsame Einträge</th><th class="num">Enge</th></tr></thead><tbody>${pairs.map(([a, b, w, s]) => `<tr>
      <td>${actorButton(a)}</td><td>${actorButton(b)}</td><td>${group[a] === group[b] ? `Gruppe ${group[a] + 1}` : "verschiedene"}</td>
      <td class="num">${fmt(w)}</td><td class="num">${pct(s)}</td></tr>`).join("")}</tbody></table>
      <p class="hint">Paare mit mindestens ${fmt(minW)} gemeinsamen Einträgen (Einstellung oben), nach Enge, bei Gleichstand nach Zahl.</p>`
    : '<p class="hint">Keine Paare mit so vielen gemeinsamen Einträgen.</p>';
}
setupNet();
