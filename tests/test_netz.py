"""Network tests on a tiny made-up event."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent.parent))
import netz  # noqa: E402


def test_mutual_support_gives_weighted_edge_and_groups():
    # entry 0: actor 0 initiates, 1 and 2 support; entry 1: 0 initiates, 1 supports; entry 2: 1 initiates, 0 supports
    data = {"actors": [{}, {}, {}, {}], "parts": [[0, 0, 1], [0, 1, 0], [0, 2, 0], [1, 0, 1], [1, 1, 0], [2, 1, 1], [2, 0, 0]]}
    net = netz.network(data)
    edges = {(min(a, b), max(a, b)): w for a, b, w in zip(*[iter(net["edges"])] * 3)}
    assert edges == {(0, 1): 3}  # 0–2 has weight 1, below MIN_EDGE
    assert net["supportIn"][:3] == [3, 1, 0] and net["partners"][:3] == [2, 1, 1]
    assert net["group"][3] is None  # no supports at all -> not in the network
    assert sum(net["groups"]["size"]) == 3


def test_no_supports_returns_empty_network():
    net = netz.network({"actors": [{}], "parts": [[0, 0, 1]]})
    assert net["edges"] == [] and net["group"] == [None]
