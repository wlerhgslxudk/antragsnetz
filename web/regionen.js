"use strict";
// Regions tab: persons by district (via their KV) on a map, states, East/West, district types, support across
// borders. Uses $, fmt, escapeHtml, css and DATA from app.js / netz.js. Boundaries © GeoBasis-DE / BKG.

const MAP_H = 720;
const MAP_W_MAX = 760;
const PER = 100000;
const RATE_CAP_Q = 0.95; // colour scale tops out here, so a few outliers do not wash out the rest
const BUBBLE_R = [0, 22];
const TOP_KREISE = 15;
const TOP_UNASSIGNED = 15;
const QUALITY_LABEL = {
  sicher: "eindeutig über den Kreisnamen", stadt: "gleichnamige Stadt (bloßer Name)", korrektur: "über die Korrekturliste",
  gemeinde: "über den Gemeindenamen", teile: "alle Namensteile im selben Kreis", mehrdeutig: "nur Land (mehrere Kreise möglich)",
  unsicher: "nur Land (KV über mehrere Kreise oder Tippfehler)", "nur Land": "nur Land (Landesverband)", unklar: "nicht zugeordnet",
  "ohne KV": "ohne KV",
};
let GEO = null;
const dec = (x) => x.toLocaleString("de-DE", { maximumFractionDigits: 1 });
const pct = (x) => x.toLocaleString("de-DE", { style: "percent", maximumFractionDigits: 1 });

function setupRegions() {
  $("r-metric").addEventListener("change", renderRegions);
  $("r-links").addEventListener("change", renderRegions);
  $("r-min").addEventListener("input", renderRegions);
  addEventListener("resize", () => { if (!$("regions").hidden) renderRegions(); });
}

async function renderRegions() {
  try {
    GEO ??= await Promise.all(["kreise", "laender"].map((f) => fetch(`geo/${f}.json`).then((r) => r.json())));
  } catch (err) {
    $("r-map").textContent = `Kartendaten konnten nicht geladen werden: ${err.message}`;
    return;
  }
  const st = regionStats();
  renderMap(st);
  renderTopKreise(st);
  renderLaender(st);
  renderGroupTables(st);
  renderBorders();
  renderQuality();
}

/** Persons and initiators per district and state. */
function regionStats() {
  const { actors, kreise, parts } = DATA;
  const initiator = new Set(parts.filter((p) => p[2] === 1).map((p) => p[1]));
  const actorsK = new Uint32Array(kreise.length);
  const initK = new Uint32Array(kreise.length);
  const byLand = new Map();
  actors.forEach((a, i) => {
    if (a.type !== "person") return;
    if (a.kreis !== null) { actorsK[a.kreis]++; if (initiator.has(i)) initK[a.kreis]++; }
    if (a.land) {
      const L = byLand.get(a.land) || byLand.set(a.land, { actors: 0, init: 0 }).get(a.land);
      L.actors++;
      if (initiator.has(i)) L.init++;
    }
  });
  return { actorsK, initK, byLand };
}

function renderMap(st) {
  const [kreiseGeo, laenderGeo] = GEO;
  const box = $("r-map");
  const W = Math.max(360, Math.min(box.clientWidth || MAP_W_MAX, MAP_W_MAX));
  const proj = d3.geoMercator().fitSize([W, MAP_H], kreiseGeo);
  const path = d3.geoPath(proj);
  const index = new Map(DATA.kreise.map((k, i) => [k.ags, i]));
  const metric = $("r-metric").value;
  const surface = css("--card");
  const empty = d3.interpolateRgb(surface, css("--muted"))(0.15);
  const rate = DATA.kreise.map((k, i) => (st.actorsK[i] / k.bev) * PER);
  const cap = d3.quantile(rate.filter((v) => v > 0).sort(d3.ascending), RATE_CAP_Q) || 1;
  const fill = (i) => (metric === "rate" && st.actorsK[i]
    ? d3.interpolateRgb(surface, css("--series-1"))(0.12 + 0.88 * Math.min(1, rate[i] / cap)) : empty);
  const title = (i) => {
    const k = DATA.kreise[i];
    return `${k.name} (${k.landName})\n${fmt(st.actorsK[i])} Beteiligte, ${dec(rate[i])} je 100.000 Einw.\n${fmt(st.initK[i])} Antragsteller*innen\n${k.typName}`;
  };
  const shapes = kreiseGeo.features.map((f) => {
    const i = index.get(f.properties.ags);
    return `<path d="${path(f)}" fill="${i === undefined ? empty : fill(i)}" stroke="${surface}" stroke-width="0.4"><title>${escapeHtml(i === undefined ? f.properties.ags : title(i))}</title></path>`;
  }).join("");
  const borders = laenderGeo.features.map((f) => `<path d="${path(f)}" fill="none" stroke="${css("--muted")}" stroke-width="0.8"></path>`).join("");
  let overlay = "";
  if (metric === "count") {
    const r = d3.scaleSqrt().domain([0, d3.max(st.actorsK) || 1]).range(BUBBLE_R);
    overlay = [...st.actorsK.keys()].filter((i) => st.actorsK[i]).sort((x, y) => st.actorsK[y] - st.actorsK[x]).map((i) => {
      const [x, y] = proj([DATA.kreise[i].lon, DATA.kreise[i].lat]);
      return `<circle cx="${x}" cy="${y}" r="${r(st.actorsK[i])}" fill="${css("--series-1")}" fill-opacity="0.55" stroke="${surface}" stroke-width="0.8"><title>${escapeHtml(title(i))}</title></circle>`;
    }).join("");
  }
  if ($("r-links").checked) overlay += linkLines(proj);
  box.innerHTML = `<svg width="${W}" height="${MAP_H}" viewBox="0 0 ${W} ${MAP_H}" role="img" aria-label="Karte der Kreise">${shapes}${borders}${overlay}</svg>`;
  $("r-legend").textContent = metric === "rate"
    ? `Beteiligte je 100.000 Einwohner*innen: hell = wenige, dunkel = ab ${dec(cap)}; ganz hell = niemand`
    : "Kreisfläche = Zahl der Beteiligten (am Kreismittelpunkt)";
}

/** Supporter–initiator pairs per (undirected) pair of regions; "=" marks the same region. */
function supportPairs(regionOf) {
  const byEntry = new Map();
  for (const [e, a, role] of DATA.parts) {
    const g = regionOf(DATA.actors[a]);
    if (g === null || g === "" || g === undefined) continue;
    if (!byEntry.has(e)) byEntry.set(e, [[], []]);
    byEntry.get(e)[role].push(g);
  }
  const out = new Map();
  byEntry.forEach(([sup, init]) => sup.forEach((s) => init.forEach((i) => {
    const key = s === i ? `=${s}` : s < i ? `${s}|${i}` : `${i}|${s}`;
    out.set(key, (out.get(key) || 0) + 1);
  })));
  return out;
}

function linkLines(proj) {
  const min = Math.max(1, Number($("r-min").value) || 1);
  const lines = [...supportPairs((a) => a.kreis)].filter(([key, n]) => n >= min && !key.startsWith("=")).sort((x, y) => x[1] - y[1]);
  const max = d3.max(lines, (l) => l[1]) || 1;
  return lines.map(([key, n]) => {
    const [i, j] = key.split("|").map(Number);
    const [x1, y1] = proj([DATA.kreise[i].lon, DATA.kreise[i].lat]);
    const [x2, y2] = proj([DATA.kreise[j].lon, DATA.kreise[j].lat]);
    return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${css("--fg")}" stroke-opacity="${0.15 + 0.6 * (n / max)}" stroke-width="${0.5 + 2.5 * Math.sqrt(n / max)}"><title>${escapeHtml(`${DATA.kreise[i].name} – ${DATA.kreise[j].name}: ${fmt(n)} Unterstützungen`)}</title></line>`;
  }).join("");
}

const table = (head, rows, numCols = []) => `<table><thead><tr>${head.map((h, c) => `<th${numCols.includes(c) ? ' class="num"' : ""}>${escapeHtml(h)}</th>`).join("")}</tr></thead>
  <tbody>${rows.map((r) => `<tr>${r.map((v, c) => `<td${numCols.includes(c) ? ' class="num"' : ""}>${escapeHtml(v)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;

function renderTopKreise(st) {
  const top = [...st.actorsK.keys()].filter((i) => st.actorsK[i]).sort((x, y) => st.actorsK[y] - st.actorsK[x]).slice(0, TOP_KREISE);
  $("r-top").innerHTML = table(["Kreis", "Land", "Beteiligte", "je 100.000", "Antragsteller*innen"], top.map((i) => {
    const k = DATA.kreise[i];
    return [k.name, k.landName, fmt(st.actorsK[i]), dec((st.actorsK[i] / k.bev) * PER), fmt(st.initK[i])];
  }), [2, 3, 4]);
}

function renderLaender(st) {
  const lands = new Map();
  DATA.kreise.forEach((k) => {
    const l = lands.get(k.land) || lands.set(k.land, { name: k.landName, bev: 0 }).get(k.land);
    l.bev += k.bev;
  });
  const rows = [...lands].map(([code, l]) => ({ ...l, ...(st.byLand.get(code) || { actors: 0, init: 0 }) }))
    .map((l) => ({ ...l, rate: (l.actors / l.bev) * PER })).sort((x, y) => y.rate - x.rate);
  $("r-laender").innerHTML = table(["Land", "Einwohner*innen", "Beteiligte", "je 100.000", "Antragsteller*innen"],
    rows.map((r) => [r.name, fmt(r.bev), fmt(r.actors), dec(r.rate), fmt(r.init)]), [1, 2, 3, 4])
    + '<p class="hint">Hier zählen auch Personen, deren Kreis offen ist, das Land aber feststeht.</p>';
}

function renderGroupTables(st) {
  const grouped = (label, keyOf, order) => {
    const acc = new Map(order.map((g) => [g, { bev: 0, actors: 0, init: 0 }]));
    DATA.kreise.forEach((k, i) => {
      const g = acc.get(keyOf(k));
      if (!g) return;
      g.bev += k.bev; g.actors += st.actorsK[i]; g.init += st.initK[i];
    });
    return table([label, "Einwohner*innen", "Beteiligte", "je 100.000", "Antragsteller*innen je 100.000"],
      [...acc].filter(([, g]) => g.bev).map(([name, g]) => [name, fmt(g.bev), fmt(g.actors), dec((g.actors / g.bev) * PER), dec((g.init / g.bev) * PER)]), [1, 2, 3, 4]);
  };
  const types = [...new Map(DATA.kreise.map((k) => [k.typ, k.typName]))].sort((x, y) => x[0] - y[0]).map((t) => t[1]);
  $("r-ostwest").innerHTML = grouped("Ost/West", (k) => k.ost, ["West", "Ost", "Berlin"]);
  $("r-kreistyp").innerHTML = grouped("Kreistyp (BBSR)", (k) => k.typName, types);
}

/** How often support stays within a region, against what random mixing would give. */
function renderBorders() {
  const kreis = (a) => (a.kreis === null ? null : DATA.kreise[a.kreis]);
  const dims = [
    ["gleicher Kreis", (a) => a.kreis],
    ["gleiches Land", (a) => a.land || null],
    ["gleiche Seite Ost/West/Berlin", (a) => kreis(a)?.ost ?? null],
    ["gleicher Kreistyp", (a) => kreis(a)?.typ ?? null],
  ];
  const rows = dims.map(([label, regionOf]) => {
    const side = new Map();
    let total = 0;
    let same = 0;
    supportPairs(regionOf).forEach((n, key) => {
      const [a, b] = key.startsWith("=") ? [key.slice(1), key.slice(1)] : key.split("|");
      total += n;
      if (key.startsWith("=")) same += n;
      side.set(a, (side.get(a) || 0) + n);
      side.set(b, (side.get(b) || 0) + n);
    });
    const expected = d3.sum([...side.values()], (v) => (v / (2 * total)) ** 2);
    return [label, fmt(total), total ? pct(same / total) : "–", total ? pct(expected) : "–", total ? dec(same / total / expected) : "–"];
  });
  $("r-borders").innerHTML = table(["Unterstützung innerhalb von …", "Paare mit Zuordnung", "beobachtet", "bei zufälliger Mischung", "Faktor"], rows, [1, 2, 3, 4]);
}

function renderQuality() {
  const persons = DATA.actors.filter((a) => a.type === "person");
  const q = d3.rollup(persons, (v) => v.length, (a) => a.regQ);
  const withKreis = persons.filter((a) => a.kreis !== null).length;
  $("r-quality").textContent = `${pct(withKreis / Math.max(persons.length, 1))} der Personen sind einem Kreis zugeordnet. Im Einzelnen: `
    + [...q].sort((x, y) => y[1] - x[1]).map(([k, n]) => `${QUALITY_LABEL[k] || k} ${pct(n / persons.length)}`).join(" · ") + ".";
  const open = d3.rollup(persons.filter((a) => a.kreis === null && a.kv), (v) => v.length, (a) => a.kv);
  const top = [...open].sort((x, y) => y[1] - x[1]).slice(0, TOP_UNASSIGNED);
  $("r-open").innerHTML = top.length ? table(["KV-Angabe ohne Kreis", "Personen"], top.map(([kv, n]) => [kv, fmt(n)]), [1]) : "";
}

setupRegions();
