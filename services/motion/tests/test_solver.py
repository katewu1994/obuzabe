"""Support allocation and whole-path search, independent of the HTTP layer."""

from itertools import product

import numpy as np
import pytest

from services.motion.balance import distribute
from services.motion.body import evaluate
from services.motion.contracts import Candidate, Move
from services.motion.solver import _invalid_segments, solve_candidate
from services.motion.trajectory import minimum_path, path_cost, proposals, timeline


HEIGHT = 162.0


def support_at(x, support):
    """Symmetric contacts and bends isolate the effect of a lateral weight shift."""
    hips = np.array([[v, 80, 24] for v in x], dtype=float)
    ends = np.broadcast_to([[-25, 165], [25, 165], [-30, 10], [30, 10]], (len(x), 4, 2))
    joints = np.broadcast_to(
        [[-30, 108, 25], [30, 108, 25], [-35, 49, 16], [35, 49, 16]], (len(x), 4, 3)
    )
    angles = np.broadcast_to([60, 60, 45, 45], (len(x), 4))
    return distribute(hips, ends, joints, angles, support, HEIGHT)


def test_shifting_toward_each_foot_transfers_support_symmetrically():
    # Include a centre of mass beyond the support interval. No contact can
    # carry a negative share to compensate for the outstanding moment.
    shares, cost = support_at([-60, -15, 0, 15, 60], np.ones((5, 4), dtype=bool))
    assert np.isfinite(cost).all()
    assert (shares >= 0).all()
    np.testing.assert_allclose(shares.sum(axis=1), 1)
    np.testing.assert_allclose(shares, shares[::-1, [1, 0, 3, 2]], atol=1e-12)
    assert shares[1, 2] > shares[2, 2] > shares[3, 2]
    assert shares[3, 3] > shares[2, 3] > shares[1, 3]
    assert cost[0] > cost[2]


def test_unloaded_contact_never_contributes_to_support():
    support = ~np.eye(4, dtype=bool)
    shares, _ = support_at([0] * 4, support)
    np.testing.assert_array_equal(shares.diagonal(), 0)
    np.testing.assert_allclose(shares.sum(axis=1), 1)
    assert (shares >= 0).all()


def test_minimum_path_accounts_for_expensive_future_transitions():
    # The cheapest first hop reaches a dead end or an expensive final hop.
    node = np.array([[0, np.inf], [0, 2], [1, 0]])
    links = np.array([[[0, 1], [0, 0]], [[9, np.inf], [0, 3]]])
    indices, cost = minimum_path(node, links)

    def total(path):
        return sum(node[i, j] for i, j in enumerate(path)) + sum(
            links[i, a, b] for i, (a, b) in enumerate(zip(path, path[1:]))
        )

    expected = min(product(range(2), repeat=3), key=total)
    assert tuple(indices) == expected
    assert cost == pytest.approx(total(expected))
    links[1] = np.inf
    assert minimum_path(node, links) is None


def test_ties_keep_the_original_motion():
    indices, _ = minimum_path(np.ones((4, 3)), np.zeros((3, 3, 3)))
    np.testing.assert_array_equal(indices, [0, 0, 0, 0])


def test_coral_rest_protects_both_arms_and_rejects_an_interior_swivel_flip():
    # Coral 162, planting the right foot before the first hand move.
    step = Move(limb=3, target=(335.5, 58.5), load=(276.788, 91, 24.3),
                touch=(279, 91, 24.3), end=(330.963913, 82.043242, 38.88))
    candidate = Candidate(
        start=(287.96277, 86.384615, 31.029231),
        contacts=((259, 108.1), (318.6, 147.8), (273.4, 50.3), (301.6, 15.7)),
        moves=[step],
    )
    t = timeline(candidate)
    hips = np.repeat(t.hips[:, None], 3, axis=1)
    hips[-1, 1, 0] -= .025 * HEIGHT
    hips[-1, 2, 2] -= .025 * HEIGHT
    planted = evaluate(hips[-1], np.repeat(t.ends[-1:], 3, axis=0),
                       np.ones((3, 4), dtype=bool), HEIGHT, 1, 1)
    assert planted.valid.all()
    # The lateral move shortens both arms even though every anchor fits.
    assert (planted.angles[1, :2] > planted.angles[0, :2]).all()
    node, _, _, _ = path_cost(t, hips, np.array([True, False, True, False]), HEIGHT, 1, 1)
    assert np.isinf(node[-1, 1])
    # The depth-only change preserves reach at rest, but flips a joint
    # during settle. The solver can still improve the earlier load phase.
    assert np.isfinite(node[-1, 2])
    np.testing.assert_array_equal(_invalid_segments(t, hips[:, 2], HEIGHT, 1, 1), [2])
    result = solve_candidate(candidate, HEIGHT, 1, 1)
    assert result is not None and result["improvement"] > 0
    np.testing.assert_allclose(result["moves"][0]["end"], step.end)


def test_ruby_high_step_reduces_effort_with_the_same_touch_and_hold_order():
    # Ruby move 15. Both hands stay on R11 and the right foot leaves R05 for R09.
    step = Move(limb=3, target=(576.8, 252.3), load=(533.262, 208, 38.88),
                touch=(518, 272, 38.88), end=(524, 269, 38.88))
    candidate = Candidate(
        start=(539, 208, 38.88),
        contacts=((511.5, 289.3), (511.5, 289.3), (539.4, 215.2), (585.5, 155.8)),
        moves=[step],
    )
    t = timeline(candidate)
    hips, fixed = proposals(t, HEIGHT)
    node, links, _, _ = path_cost(t, hips, fixed, HEIGHT, 1, 1)
    baseline = node[:, 0].sum() + links[:, 0, 0].sum()
    assert np.isfinite(baseline)

    result = solve_candidate(candidate, HEIGHT, 1, 1)
    assert result is not None
    optimized = result["cost"] * len(t.hips)
    assert 0 <= optimized < baseline
    assert result["improvement"] == pytest.approx(1 - optimized / baseline)
    move, = result["moves"]
    assert tuple(move["touch"]) == step.touch
    assert move["loads"][step.limb] == 0
    poses = [candidate.start, move["load"], move["touch"], move["end"]]
    ik = evaluate(poses, t.ends, np.ones_like(t.support), HEIGHT, 1, 1)
    assert ik.valid.all()
    np.testing.assert_allclose(move["angles"], ik.angles[1])


def test_consecutive_foot_moves_transfer_load_without_releasing_the_hands():
    # Ruby moves 3 and 4, both hands matched on R07.
    right = Move(limb=3, target=(677, 118.7), load=(629.072, 131.4, 38.88),
                 touch=(635, 135, 38.88), end=(639.000769, 129.615385, 38.88))
    left = Move(limb=2, target=(585.5, 155.8), load=(642.43, 125, 38.88),
                touch=(644, 176, 38.88), end=(629.456154, 175.283846, 38.88))
    candidate = Candidate(
        start=(634, 127, 38.88),
        contacts=((635, 210.6), (635, 210.6), (627.4, 64.3), (660.6, 98.1)),
        moves=[right, left],
    )
    t = timeline(candidate)
    assert t.support[:, :2].all()
    np.testing.assert_array_equal(t.support[:, 2:], [
        [1, 1], [1, 0], [1, 0], [1, 1], [0, 1], [0, 1], [1, 1],
    ])
    np.testing.assert_allclose(t.ends[2:, 3], [right.target] * 5)
    np.testing.assert_allclose(t.ends[:5, 2], [candidate.contacts[2]] * 5)
    np.testing.assert_allclose(t.ends[5:, 2], [left.target] * 2)
    result = solve_candidate(candidate, HEIGHT, 1, 1)
    assert result is not None
    first, second = result["moves"]
    assert first["loads"][3] == second["loads"][2] == 0
    assert first["loads"][2] > 0 and second["loads"][3] > 0
    # Move onto the newly planted right shoe throughout settle and release.
    touch, rest, load = (abs(p[0] - right.target[0]) for p in
                         (first["touch"], first["end"], second["load"]))
    assert touch > rest > load


def test_unloaded_foot_still_has_to_fit_at_the_fixed_touch():
    # At this old Ruby touch both legs can reach individually, but planting
    # the left shoe here would fold both knees inward.
    step = Move(limb=2, target=(539.4, 215.2), load=(590.43, 227, 38.88),
                touch=(584, 234, 38.88), end=(577, 247, 38.88))
    candidate = Candidate(
        start=(589.308462, 227, 38.88),
        contacts=((511.5, 289.3), (576.8, 250.5), (585.5, 155.8), (635, 211.9)),
        moves=[step],
    )
    t = timeline(candidate)
    assert evaluate(t.hips, t.ends, t.support, HEIGHT, 1, 1).valid.all()
    planted = evaluate(t.hips, t.ends, np.ones_like(t.support), HEIGHT, 1, 1)
    assert planted.valid.tolist() == [True, True, False, True]
    assert solve_candidate(candidate, HEIGHT, 1, 1) is None
