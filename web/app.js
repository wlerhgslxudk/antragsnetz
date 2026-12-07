"use strict";

const TOKEN = document.querySelector('meta[name="token"]').content;
const PING_MS = 20000;
const POLL_MS = 500;
const TOP_N = 15;
const ACTIVE_N = 25;
const PROFILE_TOP = 12;
const PROFILE_ENTRIES = 40;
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

/** HTML table; a cell is a string (escaped) or {html} (already safe). */
const table = (head, rows, numCols = []) => `<table><thead><tr>${head.map((h, c) => `<th${numCols.includes(c) ? ' class="num"' : ""}>${escapeHtml(h)}</th>`).join("")}</tr></thead>
  <tbody>${rows.map((r) => `<tr>${r.map((v, c) => `<td${numCols.includes(c) ? ' class="num"' : ""}>${v?.html ?? escapeHtml(v)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
const profileButton = (a) => ({ html: `<button type="button" class="link" data-profile="${a}">${escapeHtml(DATA.actors[a].name)}</button>` });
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
  $("a-search").value = "";
  $("a-type").value = "all";
  renderActive();
  renderPairs();
  $("p-search").value = "";
  $("p-matches").replaceChildren();
  $("profile").replaceChildren();
  const amendments = new Map();
  entries.forEach((e) => { if (e.parent !== null) amendments.set(e.parent, (amendments.get(e.parent) || 0) + 1); });
  ranking($("top-motions"), amendments, (i) => `${entries[i].prefix} ${entries[i].title}`);

  const rows = entries.map((e, i) => {
    const title = e.parent !== null ? entries[e.parent].title : e.title;
    const names = byEntry[i].init.map((a) => actorLabel(actors[a])).join(", ");
    const tr = el("tr");
    const link = el("a", e.prefix || "–");
    link.href = e.url;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    const first = el("td");
    first.append(link);
    tr.append(first, el("td", title), el("td", names), el("td", fmt(byEntry[i].supp), "num"));
    tr.dataset.search = `${e.prefix} ${title} ${names}`.toLowerCase();
    return tr;
  });
  $("entries").replaceChildren(...rows);
  $("filter").value = "";
  $("filter").oninput = () => {
    const q = $("filter").value.toLowerCase();
    rows.forEach((r) => { r.hidden = !r.dataset.search.includes(q); });
  };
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

function ranking(list, counts, label) {
  const top = [...counts].sort((a, b) => b[1] - a[1]).slice(0, TOP_N);
  list.replaceChildren(...top.map(([k, n]) => {
    const li = el("li");
    li.append(el("span", label(k)), el("span", fmt(n), "count"));
    return li;
  }));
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
  const q = $("a-search").value.trim().toLowerCase();
  const type = $("a-type").value;
  const rows = DATA.actors.map((a, i) => i)
    .filter((i) => (type === "all" || DATA.actors[i].type === type) && (!q || OV.search[i].includes(q)))
    .map((i) => [i, OV.initCount.get(i) || 0, OV.suppCount.get(i) || 0])
    .sort((x, y) => y[1] + y[2] - (x[1] + x[2]) || y[1] - x[1])
    .slice(0, ACTIVE_N);
  $("t-active").innerHTML = table(["Name", "KV", "Art", "eigene Anträge/ÄA", "Unterstützungen", "zusammen"],
    rows.map(([i, n1, n0]) => [profileButton(i), DATA.actors[i].kv, DATA.actors[i].type === "person" ? "Person" : "Gremium",
      fmt(n1), fmt(n0), fmt(n1 + n0)]), [3, 4, 5]);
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
  const top = [...pairs].filter(([, n]) => n > 1).sort((x, y) => y[1] - x[1]).slice(0, TOP_N);
  $("t-pairs").innerHTML = top.length
    ? table(["Person", "Person", "gemeinsam"], top.map(([key, n]) => {
      const [a, b] = key.split("|").map(Number);
      return [profileButton(a), profileButton(b), fmt(n)];
    }), [2])
    : '<p class="hint">Keine Personen, die mehr als einen Eintrag gemeinsam gestellt haben.</p>';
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
  const top = (m) => [...m].sort((x, y) => y[1] - x[1]).slice(0, PROFILE_TOP);
  const rows = (m, denom) => top(m).map(([a, n]) => [profileButton(a), DATA.actors[a].kv, fmt(n), denom ? pct(n / denom) : ""]);
  const block = (title, note, label, m, denom) => `<div><h4>${title}</h4><p class="hint">${note}</p>${
    m.size ? table(["Name", "KV", label, "Anteil"], rows(m, denom), [2, 3]) : '<p class="hint">niemand</p>'}</div>`;
  const entryRows = mine.slice(0, PROFILE_ENTRIES).map(([e, r]) => {
    const x = DATA.entries[e];
    return [{ html: `<a href="${escapeHtml(x.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(x.prefix || "–")}</a>` }, entryTitle(e), ROLE_LABEL[r]];
  });
  const a = DATA.actors[a0];
  const inNet = Object.values(DATA.net).some((net) => net.group[a0] !== null);
  $("profile").innerHTML = `<div class="profile">
    <p><strong>${escapeHtml(a.name)}</strong>${a.kv ? ` · ${escapeHtml(a.kv)}` : ""} · ${a.type === "person" ? "Person" : "Gremium"}
      · ${fmt(mine.length)} Einträge, davon ${fmt(asInit)} als Antragsteller*in und ${fmt(mine.length - asInit)} als Unterstützer*in
      ${inNet ? ` · <button type="button" class="link" data-mark="${a0}">im Netzwerk zeigen</button>` : ""}</p>
    <div class="profile-grid">
      ${block("Häufig gemeinsam unter Anträgen mit", `Anteil an den ${fmt(mine.length)} Einträgen dieser Person.`, "gemeinsam", together, mine.length)}
      ${block("Hat Anträge von diesen Antragsteller*innen unterstützt", `Anteil an den ${fmt(mine.length - asInit)} eigenen Unterstützungen.`, "unterstützt", supported, mine.length - asInit)}
      ${block("Wird unterstützt von", `Anteil an den ${fmt(asInit)} eigenen Anträgen/ÄA.`, "Unterstützungen", supportedBy, asInit)}
      <div><h4>Einträge</h4><p class="hint">${mine.length > PROFILE_ENTRIES ? `die ersten ${PROFILE_ENTRIES} von ${fmt(mine.length)}` : "alle"}</p>
        ${table(["Kürzel", "Titel", "Rolle"], entryRows)}</div>
    </div></div>`;
  $("profile").scrollIntoView({ behavior: "smooth", block: "start" });
}

$("a-search").addEventListener("input", renderActive);
$("a-type").addEventListener("change", renderActive);
$("p-search").addEventListener("input", (ev) => renderMatches(ev.target.value.trim().toLowerCase()));
document.addEventListener("click", (ev) => {
  const b = ev.target.closest("button[data-profile]");
  if (b) showProfile(Number(b.dataset.profile));
});
