"use strict";
// Network tab: support network of the event (computed in netz.py), laid out with d3-force on a canvas.
// Uses $, el, fmt, escapeHtml, actorLabel and DATA from app.js.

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
const METRIC_LABEL = { pagerank: "PageRank", betweenness: "Vermittlung", partners: "Partner*innen", supportIn: "erhaltene Unterstützungen" };

const NET = { view: null, viewKey: "", transform: d3.zoomIdentity, selected: null, highlight: [], marked: new Set(), top: null };
let netZoom;
const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

function setupNet() {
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
  ["n-min", "n-max"].forEach((id) => $(id).addEventListener("input", () => {
    $("n-max-out").textContent = fmt(Number($("n-max").value));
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
  const net = DATA.net;
  const members = new Map();
  net.group.forEach((g, k) => { if (g !== null) { if (!members.has(g)) members.set(g, []); members.get(g).push(k); } });
  NET.top = new Map([...members].map(([g, ks]) => [g, ks.sort((x, y) => net.pagerank[y] - net.pagerank[x]).slice(0, NET_TOP_MEMBERS)]));
  NET.highlight = net.groups.size.slice(0, NET_HIGHLIGHT_MAX).map((_, g) => g);
  NET.marked.clear();
  NET.viewKey = "";
  NET.view = null;
  $("n-search").value = "";
  $("n-matches").replaceChildren();
}

async function renderNet() {
  const net = DATA.net;
  const minW = Math.max(net.minEdge, Number($("n-min").value) || net.minEdge);
  const maxN = Number($("n-max").value);
  const key = `${minW}|${maxN}`;
  if (key !== NET.viewKey) {
    $("n-loading").hidden = false;
    await new Promise((r) => setTimeout(r, 30)); // let the notice paint before the layout blocks the page
    NET.view = buildView(net, minW, maxN);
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
}

/** Strongest actors among edges >= minW, laid out once per setting. */
function buildView(net, minW, maxN) {
  const E = net.edges;
  const strength = new Float64Array(DATA.actors.length);
  for (let k = 0; k < E.length; k += 3) if (E[k + 2] >= minW) { strength[E[k]] += E[k + 2]; strength[E[k + 1]] += E[k + 2]; }
  const linked = [...strength.keys()].filter((i) => strength[i] > 0);
  const top = new Set(linked.sort((x, y) => strength[y] - strength[x]).slice(0, maxN));
  const raw = [];
  for (let k = 0; k < E.length; k += 3) if (E[k + 2] >= minW && top.has(E[k]) && top.has(E[k + 1])) raw.push([E[k], E[k + 1], E[k + 2]]);
  const used = [...new Set(raw.flatMap(([a, b]) => [a, b]))];
  const local = new Map(used.map((i, k) => [i, k]));
  const nodes = used.map((i, k) => ({ i, k }));
  const links = raw.map(([a, b, w]) => ({ source: local.get(a), target: local.get(b), w }));
  const sim = d3.forceSimulation(nodes)
    .force("link", d3.forceLink(links).distance(18))
    .force("charge", d3.forceManyBody().strength(-12).theta(0.9).distanceMax(400))
    .force("x", d3.forceX().strength(0.04)).force("y", d3.forceY().strength(0.04))
    .stop();
  for (let t = 0; t < NET_TICKS; t++) sim.tick();
  const nb = nodes.map(() => new Set());
  links.forEach((l) => { nb[l.source.k].add(l.target.k); nb[l.target.k].add(l.source.k); });
  return { nodes, links, nb, minW, available: linked.length, quad: d3.quadtree(nodes, (d) => d.x, (d) => d.y), byActor: new Map(nodes.map((d) => [d.i, d])) };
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
  const slot = NET.highlight.indexOf(DATA.net.group[a]);
  return slot >= 0 ? pal.s[slot] : pal.light;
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
  const metric = DATA.net[$("n-size").value];
  const radius = d3.scaleSqrt().domain([0, d3.max(nodes, (d) => metric[d.i]) || 1]).range(NODE_R);
  const near = (k) => sel === null || k === sel || nb[sel].has(k);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  ctx.translate(t.x, t.y);
  ctx.scale(t.k, t.k);
  ctx.strokeStyle = css("--muted");
  for (const l of links) {
    const ego = sel !== null && (l.source.k === sel || l.target.k === sel);
    ctx.globalAlpha = sel === null ? 0.12 : ego ? 0.7 : 0.03;
    ctx.lineWidth = (0.4 + Math.log2(l.w) * 0.35) / t.k;
    ctx.beginPath(); ctx.moveTo(l.source.x, l.source.y); ctx.lineTo(l.target.x, l.target.y); ctx.stroke();
  }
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
  const rect = ev.target.getBoundingClientRect();
  tip.innerHTML = `<strong>${escapeHtml(a.name)}</strong>${a.kv ? ` · ${escapeHtml(a.kv)}` : ""}<br>Gruppe ${DATA.net.group[d.i] + 1} · ${fmt(DATA.net.partners[d.i])} Partner*innen`;
  tip.style.left = `${Math.min(ev.clientX - rect.left + 12, rect.width - 290)}px`;
  tip.style.top = `${ev.clientY - rect.top + 12}px`;
  tip.hidden = false;
}

function renderNetLegend() {
  // classes instead of inline colours: the page's CSP forbids style attributes
  const sw = (cls, label) => `<span><span class="swatch ${cls}"></span>${escapeHtml(label)}</span>`;
  const items = [...NET.highlight.map((g, i) => sw(`sw-${i + 1}`, `Gruppe ${g + 1}`)), sw("sw-other", "andere Gruppen")];
  const { nodes, links, minW, available } = NET.view;
  const maxN = Number($("n-max").value);
  const scope = !nodes.length ? " – keine Verbindungen ab dieser Stärke"
    : available <= maxN ? ` (alle mit Verbindungen ab dieser Stärke)` : ` von ${fmt(available)} mit Verbindungen ab dieser Stärke`;
  $("n-legend").innerHTML = items.join("")
    + `<span>${fmt(nodes.length)} Akteure${escapeHtml(scope)}, ${fmt(links.length)} Verbindungen ab Stärke ${minW} · Größe: ${escapeHtml(METRIC_LABEL[$("n-size").value])}</span>`;
}

function renderNetInfo() {
  const v = NET.view;
  if (!v || NET.selected === null) { $("n-info").innerHTML = ""; return; }
  const net = DATA.net;
  const k = v.nodes[NET.selected].i;
  const E = net.edges;
  const partners = [];
  for (let j = 0; j < E.length; j += 3) {
    if (E[j] === k) partners.push([E[j + 1], E[j + 2]]);
    else if (E[j + 1] === k) partners.push([E[j], E[j + 2]]);
  }
  partners.sort((x, y) => y[1] - x[1]);
  $("n-info").innerHTML = `<p>${actorButton(k)} · <button type="button" class="link" data-profile="${k}">Profil</button> · Gruppe ${net.group[k] + 1} · PageRank ${net.pagerank[k].toFixed(2).replace(".", ",")} · ${fmt(net.partners[k])} Partner*innen · ${fmt(net.supportIn[k])} erhaltene Unterstützungen</p>
    <p class="hint">Stärkste Verbindungen (ab Stärke ${net.minEdge}): ${partners.slice(0, EGO_PARTNERS).map(([p, w]) => `${actorButton(p)} (${fmt(w)})`).join(", ") || "keine"}</p>`;
}

function toggleGroup(g) {
  NET.highlight = NET.highlight.includes(g) ? NET.highlight.filter((x) => x !== g)
    : NET.highlight.length < NET_HIGHLIGHT_MAX ? [...NET.highlight, g] : NET.highlight;
  drawNet();
  renderNetLegend();
  renderGroups();
}

function renderGroups() {
  const { groups } = DATA.net;
  const rows = groups.size.map((size, g) => ({ g, size, coh: groups.cohesion[g] })).filter((r) => r.size >= NET_MIN_GROUP).slice(0, NET_GROUPS_SHOWN);
  const body = rows.map((r) => `<tr><td>Gruppe ${r.g + 1}</td><td class="num">${fmt(r.size)}</td>
    <td class="num">${r.coh.toFixed(2).replace(".", ",")}${r.coh < 0.5 ? " (unsicher)" : ""}</td>
    <td>${NET.top.get(r.g).map(actorButton).join(", ")}</td>
    <td><button type="button" class="ghost" data-group="${r.g}">${NET.highlight.includes(r.g) ? "nicht mehr hervorheben" : "hervorheben"}</button></td></tr>`).join("");
  $("t-groups").innerHTML = rows.length
    ? `<table><thead><tr><th>Gruppe</th><th class="num">Mitglieder</th><th class="num">Zusammenhalt</th><th>wichtigste Mitglieder (PageRank)</th><th></th></tr></thead><tbody>${body}</tbody></table>
       <p class="hint">${fmt(groups.size.length)} Gruppen insgesamt, hier die mit mindestens ${NET_MIN_GROUP} Mitgliedern.</p>`
    : '<p class="hint">Keine Gruppen – in dieser Veranstaltung gibt es kaum Unterstützungen.</p>';
}

function renderCentral() {
  const net = DATA.net;
  const v = net[$("n-rank").value];
  const top = [...v.keys()].filter((k) => net.group[k] !== null).sort((x, y) => v[y] - v[x]).slice(0, CENTRAL_N);
  const num = (x) => x.toLocaleString("de-DE", { maximumFractionDigits: 3 });
  $("t-central").innerHTML = `<table><thead><tr><th>Name</th><th>KV</th><th>Gruppe</th><th class="num">PageRank</th><th class="num">Vermittlung</th>
    <th class="num">Partner*innen</th><th class="num">erhaltene Unterstützungen</th></tr></thead><tbody>${top.map((k) => `<tr>
    <td><button type="button" class="link" data-mark="${k}">${escapeHtml(DATA.actors[k].name)}</button></td><td>${escapeHtml(DATA.actors[k].kv)}</td>
    <td>Gruppe ${net.group[k] + 1}</td><td class="num">${num(net.pagerank[k])}</td><td class="num">${num(net.betweenness[k])}</td>
    <td class="num">${fmt(net.partners[k])}</td><td class="num">${fmt(net.supportIn[k])}</td></tr>`).join("")}</tbody></table>`;
}
setupNet();
