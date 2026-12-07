"""Two networks of the one event read by scrape.read_event.

support  Edge A–B: A supported an entry initiated by B, or the other way round; w = number of such supports.
mutual   Edge A–B: A supported an entry initiated by B and B one initiated by A; w = supports both ways together.
cosign   Edge A–B: A and B are both on the same entry (initiator or supporter); w = number of shared entries,
         only pairs with at least MIN_SHARED of them (two people on one long list say little).
Closeness s of a cosign edge (0–1, Jaccard): w / (entries of A + entries of B – w), i.e. the share of everything
the two signed that they signed together. (Not for support: supporters and initiators differ so much in activity
that the share is tiny for every pair.)

Per actor (index into data["actors"]):
  group        Louvain community (seed 1), numbered by size (0 = largest); support weighted by w, cosign by s
  partners     number of neighbours
  support only: supportIn = supports received; pagerank directed supporter -> initiator, 1 = average;
                betweenness sampled, unweighted: how often an actor lies on shortest paths between others
  cosign only:  entries = number of entries signed
per group: size and cohesion = mean best Jaccard overlap with further Louvain runs (1 = stable);
edges for drawing, flat with actor indices and `stride` numbers per edge: support [a, b, w, ...] from weight
MIN_EDGE on, mutual [a, b, w, ...] all pairs, cosign [a, b, w, s, ...].
"""
from collections import Counter, defaultdict
from itertools import combinations

import networkx as nx

SEED = 1
STABILITY_SEEDS = (2, 3, 4, 5)
BETWEENNESS_K = 300
MIN_EDGE = 2
MIN_SHARED = 3
DAMPING = 0.85
PAGERANK_ITER = 100
PAGERANK_TOL = 1e-10
DIGITS = 6
S_DIGITS = 3


def supports(parts: list[list[int]]) -> Counter:
    """(supporter, initiator) -> count."""
    roles = defaultdict(lambda: ([], []))
    for e, a, role in parts:
        roles[e][role].append(a)
    return Counter((s, i) for sup, ini in roles.values() for s in sup for i in ini if s != i)


def pagerank(directed: Counter, nodes: list) -> dict:
    """Weighted PageRank by power iteration (networkx' own needs scipy)."""
    out_w, incoming = Counter(), defaultdict(list)
    for (s, i), w in directed.items():
        out_w[s] += w
        incoming[i].append((s, w))
    n = len(nodes)
    rank = dict.fromkeys(nodes, 1 / n)
    for _ in range(PAGERANK_ITER):
        dangling = DAMPING * sum(rank[v] for v in nodes if not out_w[v]) / n
        new = {v: (1 - DAMPING) / n + dangling + DAMPING * sum(rank[s] * w / out_w[s] for s, w in incoming[v])
               for v in nodes}
        if sum(abs(new[v] - rank[v]) for v in nodes) < PAGERANK_TOL:
            return new
        rank = new
    return rank


def closeness(w: int, total_a: int, total_b: int) -> float:
    return round(w / (total_a + total_b - w), S_DIGITS)


def fill_groups(net: dict, g: nx.Graph, weight: str) -> None:
    """Louvain groups by size, their cohesion and the number of partners per actor."""
    groups = sorted(nx.community.louvain_communities(g, weight=weight, seed=SEED), key=len, reverse=True)
    runs = [nx.community.louvain_communities(g, weight=weight, seed=s) for s in STABILITY_SEEDS]

    def best(grp, run):
        return max(len(grp & other) / len(grp | other) for other in run if grp & other)
    for k, grp in enumerate(groups):
        for v in grp:
            net["group"][v] = k
    for v in g:
        net["partners"][v] = g.degree(v)
    net["groups"] = {"size": [len(grp) for grp in groups],
                     "cohesion": [round(sum(best(grp, run) for run in runs) / len(runs), 3) for grp in groups]}


def support_network(directed: Counter, n: int) -> dict:
    net = {"group": [None] * n, "partners": [0] * n, "supportIn": [0] * n, "pagerank": [0] * n,
           "betweenness": [0] * n, "groups": {"size": [], "cohesion": []}, "edges": [], "minEdge": MIN_EDGE, "stride": 3}
    if not directed:
        return net
    g = nx.Graph()
    for (s, i), w in directed.items():
        g.add_edge(s, i, weight=g[s][i]["weight"] + w if g.has_edge(s, i) else w)
    nodes = list(g)
    fill_groups(net, g, "weight")
    pr = pagerank(directed, nodes)
    bt = nx.betweenness_centrality(g, k=min(BETWEENNESS_K, len(nodes)), seed=SEED)
    for (_, i), w in directed.items():
        net["supportIn"][i] += w
    for v in nodes:
        net["pagerank"][v] = round(pr[v] * len(nodes), DIGITS)
        net["betweenness"][v] = round(bt[v], DIGITS)
    net["edges"] = [x for a, b, w in g.edges(data="weight") if w >= MIN_EDGE for x in (a, b, w)]
    return net


def mutual_network(directed: Counter, n: int) -> dict:
    net = {"group": [None] * n, "partners": [0] * n, "groups": {"size": [], "cohesion": []}, "edges": [], "minEdge": 1, "stride": 3}
    g = nx.Graph()
    g.add_weighted_edges_from((a, b, w + directed[(b, a)]) for (a, b), w in directed.items() if a < b and (b, a) in directed)
    if not g.number_of_edges():
        return net
    fill_groups(net, g, "weight")
    net["edges"] = [x for a, b, w in g.edges(data="weight") for x in (a, b, w)]
    return net


def cosign_network(parts: list[list[int]], n: int) -> dict:
    signers = defaultdict(set)
    for e, a, _ in parts:
        signers[e].add(a)
    entries = Counter(a for s in signers.values() for a in s)
    shared = Counter()
    for s in signers.values():
        shared.update(combinations(sorted(s), 2))
    net = {"group": [None] * n, "partners": [0] * n, "entries": [entries[a] for a in range(n)],
           "groups": {"size": [], "cohesion": []}, "edges": [], "minEdge": MIN_SHARED, "stride": 4}
    edges = [(a, b, w, closeness(w, entries[a], entries[b])) for (a, b), w in shared.items() if w >= MIN_SHARED]
    if not edges:
        return net
    g = nx.Graph()
    g.add_weighted_edges_from(((a, b, s) for a, b, _, s in edges), weight="s")
    fill_groups(net, g, "s")
    net["edges"] = [x for edge in edges for x in edge]
    return net


def network(data: dict) -> dict:
    n = len(data["actors"])
    directed = supports(data["parts"])
    return {"support": support_network(directed, n), "mutual": mutual_network(directed, n),
            "cosign": cosign_network(data["parts"], n)}
