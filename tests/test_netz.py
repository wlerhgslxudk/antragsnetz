"""Network tests on a tiny made-up event."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent.parent))
import netz  # noqa: E402


def edges(net):
    rows = zip(*[iter(net["edges"])] * net["stride"])
    return {(min(r[0], r[1]), max(r[0], r[1])): r[2] if net["stride"] == 3 else tuple(r[2:]) for r in rows}


def test_mutual_support_gives_weighted_edge_and_groups():
    # entry 0: actor 0 initiates, 1 and 2 support; entry 1: 0 initiates, 1 supports; entry 2: 1 initiates, 0 supports
    data = {"actors": [{}, {}, {}, {}], "parts": [[0, 0, 1], [0, 1, 0], [0, 2, 0], [1, 0, 1], [1, 1, 0], [2, 1, 1], [2, 0, 0]]}
    net = netz.network(data)["support"]
    assert edges(net) == {(0, 1): 3}  # 0–2 has weight 1, below MIN_EDGE
    assert net["supportIn"][:3] == [3, 1, 0] and net["partners"][:3] == [2, 1, 1]
    assert net["group"][3] is None  # no supports at all -> not in the network
    assert sum(net["groups"]["size"]) == 3


def test_mutual_keeps_only_two_way_support():
    # 0 and 1 support each other (0 twice), 2 supports 0 but 0 never supports 2
    parts = [[0, 0, 1], [0, 1, 0], [0, 2, 0], [1, 0, 1], [1, 1, 0], [2, 1, 1], [2, 0, 0]]
    net = netz.network({"actors": [{}, {}, {}], "parts": parts})["mutual"]
    assert edges(net) == {(0, 1): 3}
    assert net["group"][2] is None and net["partners"][:2] == [1, 1]


def test_cosign_counts_shared_entries_and_closeness():
    # actors 0 and 1 sign entries 0–3 together, actor 1 also signs 4–5, actor 2 only 0–2 (with both)
    parts = [[e, a, 0] for e in range(4) for a in (0, 1)] + [[4, 1, 1], [5, 1, 1]] + [[e, 2, 0] for e in range(3)]
    net = netz.network({"actors": [{}, {}, {}, {}], "parts": parts})["cosign"]
    assert edges(net) == {(0, 1): (4, round(4 / 6, 3)), (0, 2): (3, 0.75), (1, 2): (3, 0.5)}
    assert net["entries"] == [4, 6, 3, 0] and net["partners"][:3] == [2, 2, 2]
    assert net["group"][3] is None and net["minEdge"] == netz.MIN_SHARED


def test_cosign_drops_pairs_below_min_shared():
    parts = [[e, a, 0] for e in range(netz.MIN_SHARED - 1) for a in (0, 1)]
    net = netz.network({"actors": [{}, {}], "parts": parts})["cosign"]
    assert net["edges"] == [] and net["group"] == [None, None] and net["entries"] == [2, 2]


def test_no_supports_returns_empty_network():
    net = netz.network({"actors": [{}], "parts": [[0, 0, 1]]})
    assert net["support"]["edges"] == [] and net["support"]["group"] == [None]
    assert net["cosign"]["edges"] == [] and net["mutual"]["edges"] == []
