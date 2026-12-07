"use strict";
// Network tab: co-signing and support network of the event (computed in netz.py), laid out with d3-force on a canvas.
// Uses $, fmt, pct, numText, escapeHtml, actorLabel, showTab, showTable, dataTable, entryTitle, MIN_SEARCH, OV and DATA
// from app.js.

const NET_TICKS = 300;
const NET_MIN_GROUP = 5;
const NET_TOP_MEMBERS = 3;
const NET_HIGHLIGHT_MAX = 3;
const NET_INPUT_PAUSE = 400; // ms
const NODE_R = [1.5, 16];
const EGO_PARTNERS = 10;
const HIT_PX = 8;
const FADE = 0.12;
const MARK_MAX_MATCHES = 12;
const MATRIX_MAX = 12; // groups shown in the group matrix
const HEAT_STEPS = 5;
const GROUP_PROFILE_TOP = 5;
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
const RING_PX = [1.2, 4]; // ring around initiators, thicker with more own entries

const METRIC = {
  supportIn: "Unterstützungen unter eigenen Anträgen",
  own: "eigene Anträge/ÄA",
  entries: "gezeichnete Einträge",
  partners: "Partner*innen",
  bridge: "Brücke zwischen Gruppen",
  pagerank: "PageRank",
  betweenness: "Vermittlung",
};
const KIND = {
  cosign: {
    minLabel: "mind. gemeinsame Einträge",
    metrics: ["partners", "supportIn", "own", "entries", "bridge"],
    topBy: "partners",
    pull: (l) => l.s,
    tie: (e) => e[3],
    layout: (sim, links, nb) => sim
      .force("pull", linLog(links))
      .force("charge", d3.forceManyBody().strength((d) => -REPULSION * Math.sqrt(nb[d.k].size + 1)).theta(0.9))
      .force("space", d3.forceCollide(SPACING))
      .force("x", d3.forceX().strength(GRAVITY)).force("y", d3.forceY().strength(GRAVITY)),
  },
  support: {
    minLabel: "Mindeststärke",
    metrics: ["pagerank", "supportIn", "own", "partners", "betweenness", "bridge"],
    topBy: "pagerank",
    pull: (l) => Math.min(1, Math.log2(l.w) / Math.log2(SUPPORT_FULL_W)),
    tie: (e) => e[2],
    layout: (sim, links) => sim
      .force("link", d3.forceLink(links).distance(18))
      .force("charge", d3.forceManyBody().strength(-12).theta(0.9).distanceMax(400))
      .force("x", d3.forceX().strength(0.04)).force("y", d3.forceY().strength(0.04)),
  },
};
KIND.mutual = {
  ...KIND.support,
  label: "Gegenseitige Unterstützung",
  minLabel: "mind. Unterstützungen (beide Richtungen)",
  metrics: ["partners", "supportIn", "own", "bridge"],
  topBy: "partners",
};
KIND.cosign.label = "Kozeichnung";
KIND.support.label = "Unterstützung";
const COLOR_MODES = { group: "Gruppe", role: "Rolle", ostwest: "Ost/West" };

const NET = {
  kind: "cosign", edges: [], m: {}, view: null, viewKey: "", transform: d3.zoomIdentity, selected: null,
  highlight: [], marked: new Set(), top: null, members: new Map(), entry: null, groupProfile: null, landName: new Map(), landSide: null,
};
let netZoom;
const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const curNet = () => DATA.net[NET.kind];
const groupLabel = (g) => (g === null || g === undefined ? "–" : `Gruppe ${g + 1}`);
const options = (keys, label) => keys.map((k) => `<option value="${escapeHtml(k)}">${escapeHtml(label(k))}</option>`).join("");
const landOf = (a) => NET.landName.get(DATA.actors[a].land) || "";

function setupNet() {
  $("n-kind").addEventListener("change", (ev) => { setKind(ev.target.value); renderNet(); });
  ["n-size", "n-color"].forEach((id) => $(id).addEventListener("change", () => { drawNet(); renderNetLegend(); }));
  $("n-search").addEventListener("input", (ev) => renderNetMatches(ev.target.value.trim().toLowerCase()));
  $("n-entry-search").addEventListener("input", (ev) => renderEntryMatches(ev.target.value.trim().toLowerCase()));
  document.addEventListener("click", (ev) => {
    const at = (sel) => ev.target.closest(sel);
    if (at("button[data-mark]")) markActor(Number(at("button[data-mark]").dataset.mark));
    if (at("button[data-unmark]")) { NET.marked.delete(Number(at("button[data-unmark]").dataset.unmark)); drawNet(); renderMarked(); }
    if (at("#n-clear")) { NET.marked.clear(); drawNet(); renderMarked(); }
    if (at("button[data-group]")) toggleGroup(Number(at("button[data-group]").dataset.group));
    if (at("button[data-gprofile]")) showGroupProfile(Number(at("button[data-gprofile]").dataset.gprofile));
    if (at("[data-gprofile-close]")) { NET.groupProfile = null; renderGroupProfile(); }
    if (at("button[data-entry]")) showEntry(Number(at("button[data-entry]").dataset.entry));
    if (at("#n-entry-clear")) showEntry(null);
  });
  let timer;
  ["n-min", "n-max", "n-close", "n-init", "n-land", "n-core"].forEach((id) => $(id).addEventListener("input", () => {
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
  NET.entry = null;
  NET.landSide = null;
  NET.landName = new Map(DATA.kreise.map((k) => [k.land, k.landName]));
  ["n-search", "n-entry-search"].forEach((id) => { $(id).value = ""; });
  ["n-matches", "n-entry-matches", "n-entry"].forEach((id) => $(id).replaceChildren());
  $("n-color").innerHTML = options(Object.keys(COLOR_MODES).filter((k) => k !== "ostwest" || !DATA.focusLand), (k) => COLOR_MODES[k]);
  const lands = [...new Set(DATA.actors.map((a) => a.land).filter((l) => NET.landName.has(l)))]
    .sort((x, y) => NET.landName.get(x).localeCompare(NET.landName.get(y), "de"));
  $("n-land").innerHTML = '<option value="">alle Länder</option>' + options(lands, (l) => NET.landName.get(l));
  $("n-land-box").hidden = Boolean(DATA.focusLand) || !lands.length;
  setKind("cosign");
}

/** Bridge (participation coefficient): 1 - sum over groups of (share of the actor's ties into that group)^2. */
function bridges(net, tie) {
  const byGroup = DATA.actors.map(() => new Map());
  const add = (a, b, t) => { const g = net.group[b]; byGroup[a].set(g, (byGroup[a].get(g) || 0) + t); };
  NET.edges.forEach((e) => { add(e[0], e[1], tie(e)); add(e[1], e[0], tie(e)); });
  return byGroup.map((m) => {
    const total = d3.sum(m.values());
    return total ? Math.round((1 - d3.sum([...m.values()], (t) => (t / total) ** 2)) * 1000) / 1000 : 0;
  });
}

/** Switches between co-signing and support network: controls, texts, edges, metrics and group colours. */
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
  $("n-size").innerHTML = options(k.metrics.filter((m) => m !== "bridge"), (m) => METRIC[m]);
  document.querySelectorAll("#network [data-kind]").forEach((x) => { x.hidden = !x.dataset.kind.split(" ").includes(kind); });
  $("n-pairs-title").textContent = kind === "cosign" ? "Engste Paare" : "Gegenseitige Paare";
  const E = net.edges;
  NET.edges = [];
  for (let j = 0; j < E.length; j += net.stride) NET.edges.push([E[j], E[j + 1], E[j + 2], net.stride === 4 ? E[j + 3] : null]);
  const own = DATA.actors.map((_, a) => OV.initCount.get(a) || 0);
  NET.m = { ...net, supportIn: DATA.net.support.supportIn, own, entries: DATA.net.cosign.entries, bridge: bridges(net, k.tie) };
  NET.members = new Map();
  net.group.forEach((g, a) => { if (g !== null) { if (!NET.members.has(g)) NET.members.set(g, []); NET.members.get(g).push(a); } });
  const by = NET.m[k.topBy];
  NET.top = new Map([...NET.members].map(([g, as]) => [g, [...as].sort((x, y) => by[y] - by[x]).slice(0, NET_TOP_MEMBERS)]));
  NET.highlight = net.groups.size.slice(0, NET_HIGHLIGHT_MAX).map((_, g) => g);
  NET.groupProfile = null;
  NET.viewKey = "";
  NET.view = null;
  NET.selected = null;
}

async function renderNet() {
  const net = curNet();
  const f = {
    minW: Math.max(net.minEdge, Number($("n-min").value) || net.minEdge),
    minS: NET.kind === "cosign" ? Number($("n-close").value) / 100 : 0,
    maxN: Number($("n-max").value),
    onlyInit: $("n-init").value === "only",
    land: $("n-land-box").hidden ? "" : $("n-land").value,
    core: Math.max(0, Number($("n-core").value) || 0),
  };
  const key = `${NET.kind}|${JSON.stringify(f)}`;
  if (key !== NET.viewKey) {
    $("n-loading").hidden = false;
    await new Promise((r) => setTimeout(r, 30)); // let the notice paint before the layout blocks the page
    NET.view = buildView(f);
    $("n-loading").hidden = true;
    NET.viewKey = key;
    NET.selected = null;
    fitNet();
  }
  drawNet();
  renderNetLegend();
  renderNetInfo();
  renderMarked();
  renderEntry();
  renderGroups();
  renderGroupProfile();
  renderMatrix();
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

/** k-core number of every node (Batagelj–Zaversnik): the largest k such that it is in a part where all have >= k partners. */
function coreNumbers(edges) {
  const nb = new Map();
  const link = (a, b) => { if (!nb.has(a)) nb.set(a, []); nb.get(a).push(b); };
  edges.forEach(([a, b]) => { link(a, b); link(b, a); });
  const deg = new Map([...nb].map(([v, ns]) => [v, ns.length]));
  const bins = [];
  deg.forEach((d, v) => { (bins[d] ??= new Set()).add(v); });
  const core = new Map();
  for (let d = 0; d < bins.length; d++) {
    while (bins[d]?.size) {
      const v = bins[d].values().next().value;
      bins[d].delete(v);
      core.set(v, d);
      for (const u of nb.get(v)) {
        const du = deg.get(u);
        if (core.has(u) || du <= d) continue;
        bins[du].delete(u);
        deg.set(u, du - 1);
        (bins[du - 1] ??= new Set()).add(u);
      }
    }
  }
  return core;
}

/** The most closely tied actors among the edges that pass the filters, laid out once per setting. */
function buildView(f) {
  const own = NET.m.own;
  const inLand = (a) => !f.land || DATA.actors[a].land === f.land;
  let kept = NET.edges.filter(([a, b, w, s]) => w >= f.minW && (s === null || s >= f.minS)
    && (!f.onlyInit || (own[a] && own[b])) && inLand(a) && inLand(b));
  const core = coreNumbers(kept);
  const maxCore = d3.max(core.values()) || 0;
  if (f.core) kept = kept.filter(([a, b]) => core.get(a) >= f.core && core.get(b) >= f.core);
  const tie = KIND[NET.kind].tie;
  const strength = new Float64Array(DATA.actors.length);
  kept.forEach((e) => { strength[e[0]] += tie(e); strength[e[1]] += tie(e); });
  const linked = [...strength.keys()].filter((i) => strength[i] > 0);
  const top = new Set(linked.sort((x, y) => strength[y] - strength[x]).slice(0, f.maxN));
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
  return { nodes, links, byWidth, nb, f, maxCore, available: linked.length, quad: d3.quadtree(nodes, (d) => d.x, (d) => d.y), byActor };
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

const palette = () => ({ s: [css("--series-1"), css("--series-2"), css("--series-3")], light: css("--node-other"), surface: css("--bg"), ring: css("--ring") });

/** East/West/Berlin of an actor: via district, else via state when all its districts agree; null if unknown. */
function ostWest(a) {
  const actor = DATA.actors[a];
  if (actor.kreis !== null && actor.kreis !== undefined) return DATA.kreise[actor.kreis].ost;
  if (!NET.landSide) {
    const sides = d3.rollup(DATA.kreise, (v) => new Set(v.map((k) => k.ost)), (k) => k.land);
    NET.landSide = new Map([...sides].filter(([, s]) => s.size === 1).map(([l, s]) => [l, [...s][0]]));
  }
  return NET.landSide.get(actor.land) ?? null;
}

/** Colour slot 0–2 of an actor in the current colour mode, -1 = grey. */
function colorSlot(a) {
  const mode = $("n-color").value;
  if (mode === "role") return DATA.actors[a].type === "gremium" ? 1 : NET.m.own[a] ? 0 : -1;
  if (mode === "ostwest") return ["West", "Ost", "Berlin"].indexOf(ostWest(a));
  return NET.highlight.indexOf(curNet().group[a]);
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
  const signers = NET.entry === null ? null : new Set(OV.byEntry[NET.entry].map(([a]) => a));
  const metric = NET.m[$("n-size").value];
  const radius = d3.scaleSqrt().domain([0, d3.max(nodes, (d) => metric[d.i]) || 1]).range(NODE_R);
  const near = (d) => (sel === null || d.k === sel || nb[sel].has(d.k)) && (!signers || signers.has(d.i));
  const focus = (l) => (sel === null ? signers.has(l.source.i) && signers.has(l.target.i) : l.source.k === sel || l.target.k === sel);
  const ringMax = Math.log2(1 + (d3.max(nodes, (d) => NET.m.own[d.i]) || 1));
  const rings = $("n-init").value !== "none";
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  ctx.translate(t.x, t.y);
  ctx.scale(t.k, t.k);
  ctx.strokeStyle = css("--muted");
  const alpha = Math.max(LINE_ALPHA[0], Math.min(LINE_ALPHA[1], LINE_ALPHA_LINES / Math.max(links.length, 1)));
  const focused = sel !== null || signers !== null;
  ctx.globalAlpha = focused ? LINE_ALPHA[0] / 2 : alpha;
  drawLines(ctx, t, focused ? (l) => !focus(l) : () => true);
  if (focused) { ctx.globalAlpha = sel !== null ? 0.7 : 0.25; drawLines(ctx, t, focus); }
  const scale = 1 / Math.sqrt(t.k);
  for (const d of nodes) {
    const r = radius(metric[d.i]) * scale;
    const slot = colorSlot(d.i);
    ctx.globalAlpha = near(d) ? 1 : FADE;
    ctx.beginPath(); ctx.arc(d.x, d.y, r, 0, 2 * Math.PI);
    ctx.fillStyle = slot >= 0 ? pal.s[slot] : pal.light; ctx.fill();
    ctx.strokeStyle = pal.surface; ctx.lineWidth = 0.8 / t.k; ctx.stroke();
    const own = NET.m.own[d.i];
    if (rings && own) {
      ctx.beginPath(); ctx.arc(d.x, d.y, r + 1.5 / t.k, 0, 2 * Math.PI);
      ctx.strokeStyle = pal.ring;
      ctx.lineWidth = (RING_PX[0] + (RING_PX[1] - RING_PX[0]) * (Math.log2(1 + own) / ringMax)) / t.k;
      ctx.stroke();
    }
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
    const r = radius(metric[d.i]) * scale + 4 / t.k;
    const label = DATA.actors[a].name;
    ctx.beginPath(); ctx.arc(d.x, d.y, r, 0, 2 * Math.PI);
    ctx.strokeStyle = css("--fg"); ctx.lineWidth = 2.5 / t.k; ctx.stroke();
    ctx.lineWidth = 4 / t.k; ctx.strokeStyle = pal.surface; ctx.strokeText(label, d.x + r + 3 / t.k, d.y);
    ctx.fillStyle = css("--fg"); ctx.fillText(label, d.x + r + 3 / t.k, d.y);
  });
}

const actorButton = (a) => `<button type="button" class="link" data-mark="${a}">${escapeHtml(actorLabel(DATA.actors[a]))}</button>`;
const groupButton = (g) => `<button type="button" class="link" data-group="${g}">${NET.highlight.includes(g) ? "nicht mehr hervorheben" : "hervorheben"}</button>`;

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

function renderEntryMatches(q) {
  if (q.length < MIN_SEARCH) { $("n-entry-matches").replaceChildren(); return; }
  const hits = DATA.entries.map((e, i) => i)
    .filter((i) => `${DATA.entries[i].prefix} ${entryTitle(i)}`.toLowerCase().includes(q)).slice(0, MARK_MAX_MATCHES);
  $("n-entry-matches").innerHTML = hits.length
    ? hits.map((i) => `<button type="button" class="link" data-entry="${i}">${escapeHtml(`${DATA.entries[i].prefix} ${entryTitle(i)}`)}</button>`).join(" · ")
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

/** Highlights everyone who signed one entry (initiators and supporters); null clears it. */
function showEntry(e) {
  NET.entry = e;
  $("n-entry-matches").replaceChildren();
  NET.selected = null;
  if ($("network").hidden) showTab("network"); // renders everything
  else { drawNet(); renderNetInfo(); renderEntry(); }
  if (e !== null) $("n-entry").scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function renderEntry() {
  const e = NET.entry;
  if (e === null || !NET.view) { $("n-entry").replaceChildren(); return; }
  const net = curNet();
  const signers = OV.byEntry[e];
  const inView = signers.filter(([a]) => NET.view.byActor.has(a)).length;
  const byGroup = d3.rollups(signers, (v) => v.length, ([a]) => net.group[a]).sort((x, y) => y[1] - x[1]);
  const x = DATA.entries[e];
  $("n-entry").innerHTML = `<div class="profile"><p><strong>${escapeHtml(x.prefix || "–")}</strong> ${escapeHtml(entryTitle(e))}
    · ${fmt(signers.length)} Unterzeichnende, davon ${fmt(inView)} im Bild ·
    <button type="button" class="link" id="n-entry-clear">nicht mehr zeigen</button></p>
    <p class="hint">Woher die Unterschriften kommen, nach Gruppen im Netz „${KIND[NET.kind].label}“.
    Ein hoher Anteil einer Gruppe heißt: Der Eintrag kommt vor allem aus einem Lager.</p><div id="n-entry-t"></div></div>`;
  showTable($("n-entry-t"), ["Gruppe", "Unterzeichnende", "Anteil"], byGroup.map(([g, n]) => [
    g === null ? "nicht im Netz" : { sort: g + 1, html: `${groupLabel(g)} · ${groupButton(g)}` },
    n, { sort: n / signers.length, html: pct(n / signers.length) }]), [1, 2]);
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
  const rect = ev.target.getBoundingClientRect();
  tip.innerHTML = `<strong>${escapeHtml(a.name)}</strong>${a.kv ? ` · ${escapeHtml(a.kv)}` : ""}<br>${groupLabel(curNet().group[d.i])}
    · ${fmt(NET.m.partners[d.i])} Partner*innen · ${fmt(NET.m.own[d.i])} eigene Anträge/ÄA mit ${fmt(NET.m.supportIn[d.i])} Unterstützungen`;
  tip.style.left = `${Math.min(ev.clientX - rect.left + 12, rect.width - 290)}px`;
  tip.style.top = `${ev.clientY - rect.top + 12}px`;
  tip.hidden = false;
}

function renderNetLegend() {
  // classes instead of inline colours: the page's CSP forbids style attributes
  const sw = (cls, label) => `<span><span class="swatch ${cls}"></span>${escapeHtml(label)}</span>`;
  const mode = $("n-color").value;
  const items = mode === "role" ? [sw("sw-1", "Antragsteller*in"), sw("sw-2", "Gremium"), sw("sw-other", "nur Unterstützer*in")]
    : mode === "ostwest" ? [sw("sw-1", "West"), sw("sw-2", "Ost"), sw("sw-3", "Berlin"), sw("sw-other", "unbekannt")]
      : [...NET.highlight.map((g, i) => sw(`sw-${i + 1}`, groupLabel(g))), sw("sw-other", "andere Gruppen")];
  if ($("n-init").value !== "none") items.push(sw("sw-ring", "Ring: hat eigene Anträge/ÄA (dicker = mehr)"));
  const { nodes, links, f, available, maxCore } = NET.view;
  const filter = [
    NET.kind === "cosign" ? `ab ${f.minW} gemeinsamen Einträgen${f.minS ? ` und ${pct(f.minS)} Enge` : ""}` : `ab Stärke ${f.minW}`,
    f.onlyInit ? "nur zwischen Antragsteller*innen" : "",
    f.land ? `nur ${NET.landName.get(f.land)}` : "",
    f.core ? `nur Kern ab ${f.core} Partner*innen` : "",
  ].filter(Boolean).join(", ");
  const scope = !nodes.length ? " – keine Verbindungen mit diesen Einstellungen"
    : available <= f.maxN ? " (alle mit solchen Verbindungen)" : ` von ${fmt(available)} mit solchen Verbindungen`;
  $("n-legend").innerHTML = items.join("")
    + `<span>${fmt(nodes.length)} Akteure${escapeHtml(scope)}, ${fmt(links.length)} Verbindungen ${escapeHtml(filter)} · Größe: ${escapeHtml(METRIC[$("n-size").value])}
      · dichtester Kern: ${fmt(maxCore)} Partner*innen</span>`;
}

const closeText = (w, s) => (s === null ? fmt(w) : `${pct(s)}, ${fmt(w)} gemeinsam`);

function renderNetInfo() {
  const v = NET.view;
  if (!v || NET.selected === null) { $("n-info").innerHTML = ""; return; }
  const net = curNet();
  const k = v.nodes[NET.selected].i;
  const partners = NET.edges.filter(([a, b]) => a === k || b === k).map(([a, b, w, s]) => [a === k ? b : a, w, s]);
  partners.sort((x, y) => (y[2] ?? 0) - (x[2] ?? 0) || y[1] - x[1]);
  const facts = KIND[NET.kind].metrics.filter((m) => m !== "partners").map((m) => `${METRIC[m]} ${numText(NET.m[m][k])}`).join(" · ");
  const title = NET.kind === "cosign" ? "Engste Partner*innen (Enge, gemeinsame Einträge)" : `Stärkste Verbindungen (ab Stärke ${net.minEdge})`;
  const g = net.group[k];
  $("n-info").innerHTML = `<p>${actorButton(k)} · <button type="button" class="link" data-profile="${k}">Profil</button> · ${groupLabel(g)} (${groupButton(g)})
    · ${fmt(net.partners[k])} Partner*innen · ${facts}</p>
    <p class="hint">${title}: ${partners.slice(0, EGO_PARTNERS).map(([p, w, s]) => `${actorButton(p)} (${closeText(w, s)})`).join(", ") || "keine"}</p>`;
}

/** Adds or removes a group colour; when all colours are taken, the group highlighted first gives up its colour. */
function toggleGroup(g) {
  NET.highlight = NET.highlight.includes(g) ? NET.highlight.filter((x) => x !== g) : [...NET.highlight, g].slice(-NET_HIGHLIGHT_MAX);
  $("n-color").value = "group";
  drawNet();
  renderNetLegend();
  renderNetInfo();
  renderEntry();
  renderGroups();
}

function renderGroups() {
  const { groups } = curNet();
  const rows = groups.size.map((size, g) => ({ g, size, coh: groups.cohesion[g] }));
  dataTable($("t-groups"), [
    { label: "Gruppe", num: true, value: (r) => r.g + 1, html: (r) => groupLabel(r.g) },
    { label: "Mitglieder", num: true, value: (r) => r.size },
    { label: "Zusammenhalt", num: true, value: (r) => r.coh, html: (r) => `${numText(r.coh)}${r.coh < 0.5 ? " (unsicher)" : ""}` },
    { label: `wichtigste Mitglieder (${METRIC[KIND[NET.kind].topBy]})`, value: (r) => NET.top.get(r.g).map((a) => DATA.actors[a].name).join(" "),
      html: (r) => NET.top.get(r.g).map(actorButton).join(", ") },
    { label: "", value: () => null, html: (r) => `<button type="button" class="link" data-gprofile="${r.g}">Profil</button> · ${groupButton(r.g)}` },
  ], rows, { empty: "Keine Gruppen – in dieser Veranstaltung gibt es dafür zu wenige Verbindungen." });
}

/** What a group stands for: own entries, the motions it works on, regions, members. */
function showGroupProfile(g) {
  NET.groupProfile = g;
  renderGroupProfile();
  $("n-gprofile").scrollIntoView({ behavior: "smooth", block: "start" });
}

function renderGroupProfile() {
  const g = NET.groupProfile;
  if (g === null) { $("n-gprofile").replaceChildren(); return; }
  const net = curNet();
  const members = NET.members.get(g) || [];
  const inGroup = new Set(members);
  const ownEntries = DATA.entries.map((_, e) => e).filter((e) => OV.byEntry[e].some(([a, r]) => r === 1 && inGroup.has(a)));
  const withWomen = ownEntries.filter((e) => DATA.entries[e].women !== null);
  const weight = (e) => OV.byEntry[e].length;
  const women = withWomen.length ? d3.sum(withWomen, (e) => DATA.entries[e].women * weight(e)) / d3.sum(withWomen, weight) : null;
  const motion = (e) => DATA.entries[e].parent ?? e;
  const ownByMotion = d3.rollup(ownEntries, (v) => v.length, motion);
  const signedByMotion = d3.rollup(members.flatMap((a) => OV.byActor[a].map(([e]) => motion(e))), (v) => v.length, (m) => m);
  const lands = d3.rollups(members, (v) => v.length, landOf).sort((x, y) => y[1] - x[1]);
  const topMotions = [...ownByMotion].sort((x, y) => y[1] - x[1]).slice(0, GROUP_PROFILE_TOP);
  $("n-gprofile").innerHTML = `<div class="profile"><h4>${groupLabel(g)} · Profil · <button type="button" class="link" data-gprofile-close>schließen</button></h4>
    <p>${fmt(members.length)} Mitglieder, davon ${fmt(members.filter((a) => NET.m.own[a]).length)} mit eigenen Anträgen/ÄA
    · ${fmt(ownEntries.length)} eigene Einträge mit ${fmt(d3.sum(members, (a) => NET.m.supportIn[a]))} Unterstützungen
    · Zusammenhalt ${numText(net.groups.cohesion[g])}
    · Frauenanteil der eigenen Einträge (Selbstangabe) ${women === null ? "–" : `${numText(Math.round(women * 10) / 10)} %`}</p>
    <p class="hint">Eigene Einträge vor allem zu: ${topMotions.map(([m]) => escapeHtml(DATA.entries[m].prefix || DATA.entries[m].title)).join(", ") || "–"}
    · Länder: ${lands.filter(([l]) => l).slice(0, GROUP_PROFILE_TOP).map(([l, n]) => `${escapeHtml(l)} ${fmt(n)}`).join(", ") || "keine zugeordnet"}</p>
    <div class="profile-grid">
      <div><h4>Woran die Gruppe arbeitet</h4><p class="hint">Je Hauptantrag: eigene Einträge der Gruppe (Antrag oder ÄA) und Unterschriften ihrer Mitglieder.</p><div id="gp-motions"></div></div>
      <div><h4>Länder</h4><div id="gp-lands"></div></div>
    </div>
    <h4>Mitglieder</h4><div id="gp-members"></div></div>`;
  showTable($("gp-motions"), ["Kürzel", "Antrag", "eigene Einträge", "Unterschriften"],
    [...signedByMotion].map(([m, n]) => [DATA.entries[m].prefix, DATA.entries[m].title, ownByMotion.get(m) || 0, n])
      .sort((x, y) => y[2] - x[2] || y[3] - x[3]), [2, 3]);
  showTable($("gp-lands"), ["Land", "Mitglieder", "Anteil"], lands.map(([l, n]) => [l || "nicht zugeordnet", n,
    { sort: n / members.length, html: pct(n / members.length) }]), [1, 2]);
  memberTable($("gp-members"), members);
}

/** Actors with all metrics of the current network, sortable and filterable (also by state). */
function memberTable(box, actors) {
  const metrics = KIND[NET.kind].metrics;
  const first = NET.m[metrics[0]];
  dataTable(box, [
    { label: "Name", value: (a) => DATA.actors[a].name, html: actorButton },
    { label: "KV", value: (a) => DATA.actors[a].kv },
    { label: "Land", value: landOf },
    { label: "Gruppe", num: true, value: (a) => curNet().group[a] + 1, html: (a) => groupLabel(curNet().group[a]) },
    ...metrics.map((m) => ({ label: METRIC[m], num: true, value: (a) => NET.m[m][a] })),
  ], [...actors].sort((x, y) => first[y] - first[x]));
}

function renderCentral() {
  memberTable($("t-central"), DATA.actors.map((_, a) => a).filter((a) => curNet().group[a] !== null));
}

/** Share of each group's ties (shared entries or supports) that go to each other group; rows add up to 100 %. */
function renderMatrix() {
  const net = curNet();
  const shown = net.groups.size.map((n, g) => [g, n]).filter(([, n]) => n >= NET_MIN_GROUP).slice(0, MATRIX_MAX).map(([g]) => g);
  const col = new Map(shown.map((g, i) => [g, i]));
  const ties = shown.map(() => new Float64Array(shown.length + 1)); // last column: all other groups
  NET.edges.forEach(([a, b, w]) => {
    const i = col.get(net.group[a]);
    const j = col.get(net.group[b]);
    if (i !== undefined) ties[i][j ?? shown.length] += w;
    if (j !== undefined) ties[j][i ?? shown.length] += w;
  });
  const rows = shown.map((g, i) => ({ g, total: d3.sum(ties[i]), t: ties[i] }));
  const share = (r, j) => (r.total ? r.t[j] / r.total : 0);
  const heat = (x) => `heat-${Math.min(HEAT_STEPS, Math.ceil(x * HEAT_STEPS))}`;
  dataTable($("t-matrix"), [
    { label: "Gruppe", num: true, value: (r) => r.g + 1, html: (r) => groupLabel(r.g) },
    ...[...shown, null].map((g, j) => ({
      label: g === null ? "übrige" : `→ ${g + 1}`, num: true, value: (r) => share(r, j),
      html: (r) => `<span class="heat ${heat(share(r, j))}${r.g === g ? " own" : ""}">${pct(share(r, j))}</span>`,
    })),
  ], rows, { empty: `Keine Gruppen mit mindestens ${NET_MIN_GROUP} Mitgliedern.` });
}

/** Co-signing: all pairs with at least n-min shared entries, closest first. Mutual support: all pairs, strongest first. */
function renderClosePairs() {
  if (NET.kind === "support") return;
  const cosign = NET.kind === "cosign";
  const minW = NET.view.f.minW;
  const group = curNet().group;
  dataTable($("t-close"), [
    { label: "Person", value: (e) => DATA.actors[e[0]].name, html: (e) => actorButton(e[0]) },
    { label: "Person", value: (e) => DATA.actors[e[1]].name, html: (e) => actorButton(e[1]) },
    { label: "Gruppe", value: (e) => (group[e[0]] === group[e[1]] ? groupLabel(group[e[0]]) : "verschiedene") },
    { label: cosign ? "gemeinsame Einträge" : "Unterstützungen (beide Richtungen)", num: true, value: (e) => e[2] },
    ...(cosign ? [{ label: "Enge", num: true, value: (e) => e[3], html: (e) => pct(e[3]) }] : []),
  ], NET.edges.filter(([, , w]) => w >= minW).sort((x, y) => (y[3] ?? 0) - (x[3] ?? 0) || y[2] - x[2]),
  { note: cosign ? `<p class="hint">Paare mit mindestens ${fmt(minW)} gemeinsamen Einträgen (Einstellung oben), nach Enge, bei Gleichstand nach Zahl.
    Paare mit 100 % und vielen Einträgen können auch dieselbe Person mit zwei KV-Schreibweisen sein.</p>`
    : `<p class="hint">Paare, die gegenseitig Anträge oder ÄA der anderen Person unterstützt haben, ab ${fmt(minW)} Unterstützungen.</p>` });
}

setupNet();
