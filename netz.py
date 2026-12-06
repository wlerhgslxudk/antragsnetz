"""Support network of the one event read by scrape.read_event.

Edge A–B: A supported an entry initiated by B, or the other way round; weight = number of such supports.
Per actor (index into data["actors"]):
  group        Louvain community (seed 1), numbered by size (0 = largest)
  partners     number of neighbours; supportIn = supports received
  pagerank     directed supporter -> initiator, 1 = average
  betweenness  sampled, unweighted: how often an actor lies on shortest paths between others
per group: size and cohesion = mean best Jaccard overlap with further Louvain runs (1 = stable);
edges with weight >= MIN_EDGE for drawing, flat [a, b, w, ...] with actor indices.
"""
from collections import Counter, defaultdict

import networkx as nx

SEED = 1
STABILITY_SEEDS = (2, 3, 4, 5)
BETWEENNESS_K = 300
MIN_EDGE = 2
DAMPING = 0.85
PAGERANK_ITER = 100
PAGERANK_TOL = 1e-10
DIGITS = 6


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


def cohesion(groups: list[set], g: nx.Graph) -> list[float]:
    runs = [nx.community.louvain_communities(g, weight="weight", seed=s) for s in STABILITY_SEEDS]

    def best(grp, run):
        return max(len(grp & other) / len(grp | other) for other in run if grp & other)
    return [round(sum(best(grp, run) for run in runs) / len(runs), 3) for grp in groups]


def network(data: dict) -> dict:
    directed = supports(data["parts"])
    n = len(data["actors"])
    net = {"group": [None] * n, "partners": [0] * n, "supportIn": [0] * n, "pagerank": [0] * n,
           "betweenness": [0] * n, "groups": {"size": [], "cohesion": []}, "edges": [], "minEdge": MIN_EDGE}
    if not directed:
        return net
    g = nx.Graph()
    for (s, i), w in directed.items():
        g.add_edge(s, i, weight=g[s][i]["weight"] + w if g.has_edge(s, i) else w)
    nodes = list(g)
    groups = sorted(nx.community.louvain_communities(g, weight="weight", seed=SEED), key=len, reverse=True)
    pr = pagerank(directed, nodes)
    bt = nx.betweenness_centrality(g, k=min(BETWEENNESS_K, len(nodes)), seed=SEED)
    for k, grp in enumerate(groups):
        for v in grp:
            net["group"][v] = k
    for (_, i), w in directed.items():
        net["supportIn"][i] += w
    for v in nodes:
        net["partners"][v] = g.degree(v)
        net["pagerank"][v] = round(pr[v] * len(nodes), DIGITS)
        net["betweenness"][v] = round(bt[v], DIGITS)
    net["groups"] = {"size": [len(grp) for grp in groups], "cohesion": cohesion(groups, g)}
    net["edges"] = [x for a, b, w in g.edges(data="weight") if w >= MIN_EDGE for x in (a, b, w)]
    return net
