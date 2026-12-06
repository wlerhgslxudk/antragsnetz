"use strict";

const TOKEN = document.querySelector('meta[name="token"]').content;
const PING_MS = 20000;
const POLL_MS = 500;
const TOP_N = 15;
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

  ranking($("top-initiators"), initCount, (a) => actorLabel(actors[a]));
  ranking($("top-supporters"), suppCount, (a) => actorLabel(actors[a]));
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
