"""Reference poses from lib/body/limb.ts, in LH, RH, LF, RF order."""

import numpy as np
import pytest

from services.motion.body import evaluate


HEIGHT = 162.0
RUBY_HIP = np.array([577.0, 247.0, 0.24 * HEIGHT])
RUBY_ENDS = np.array([[511.5, 289.3], [576.8, 250.5], [539.4, 215.2], [635, 211.9]])


def test_ruby_matches_planner_swivels_and_3d_segment_lengths():
    # Ruby move 10, no playback-specific swivel preference.
    pose = evaluate([RUBY_HIP], [RUBY_ENDS], [[True] * 4], HEIGHT, 1, 1)
    assert pose.valid.tolist() == [True]
    np.testing.assert_array_equal(pose.psi[0], [60, 40, 100, 100])
    np.testing.assert_allclose(pose.angles[0], [93.61790058, 86.45291536, 100.28164230, 75.42959389])
    np.testing.assert_allclose(
        pose.strain[0], [0.0616224395, 0.0233189814, 0.1468384587, 0.00163282194]
    )
    np.testing.assert_allclose(pose.joints[0], [
        [535.46783108, 273.23529011, 29.33642912],
        [606.93464882, 265.03176026, 23.95597605],
        [558.15914223, 207.62657117, 41.50188741],
        [607.19564173, 210.56834360, 36.83494608],
    ], atol=1e-7, rtol=0)
    roots = RUBY_HIP + HEIGHT * np.array([
        [-0.1295, 0.288, -0.11], [0.1295, 0.288, -0.11],
        [-0.09, 0, 0], [0.09, 0, 0],
    ])
    wall = np.column_stack((RUBY_ENDS, np.zeros(4)))
    near = np.linalg.norm(pose.joints[0] - roots, axis=1)
    far = np.linalg.norm(pose.joints[0] - wall, axis=1)
    np.testing.assert_allclose(near / HEIGHT, [0.186, 0.186, 0.245, 0.245])
    np.testing.assert_allclose(far / HEIGHT, [0.254, 0.254, 0.285, 0.285])


def test_wide_feet_reject_collapsed_knees_only_when_both_planted():
    hips = np.repeat([[584, 234, 0.24 * HEIGHT]], 3, axis=0)
    ends = np.repeat([RUBY_ENDS], 3, axis=0)
    active = [[0, 0, 1, 1], [0, 0, 0, 1], [0, 0, 1, 0]]
    pose = evaluate(hips, ends, active, HEIGHT, 1, 1)
    assert pose.valid.tolist() == [False, True, True]
    assert np.all(pose.angles[0, 2:] > 0)
    assert pose.joints[0, 3, 0] - pose.joints[0, 2, 0] < 0.06 * HEIGHT


def test_mirroring_and_height_scale_leave_swivels_and_strain_unchanged():
    original = evaluate([RUBY_HIP], [RUBY_ENDS], [[1] * 4], HEIGHT, 1, 1)
    mirror = np.array([-1, 1, 1]) * (180 / HEIGHT)
    opposite = [1, 0, 3, 2]
    pose = evaluate([RUBY_HIP * mirror], [RUBY_ENDS[opposite] * mirror[:2]], [[1] * 4], 180, 1, 1)
    assert pose.valid.all()
    np.testing.assert_allclose(pose.joints[0], original.joints[0, opposite] * mirror)
    np.testing.assert_allclose(pose.strain[0], original.strain[0, opposite])
    np.testing.assert_array_equal(pose.psi[0], original.psi[0, opposite])


def test_mobility_tiers_keep_lowest_usable_solution_and_normal_strain_scale():
    hips = np.repeat([[0, 0, 0.24 * HEIGHT]], 4, axis=0)
    ends = np.zeros((4, 4, 2))
    ends[:2, 1] = [[10, 45], [20, 45]]
    ends[2:, 3] = [[0, 10], [0, 25]]
    active = [[0, 1, 0, 0]] * 2 + [[0, 0, 0, 1]] * 2
    stiff, normal, flexible = [
        evaluate(hips, ends, active, HEIGHT, 1, mobility) for mobility in (0.8, 1, 1.2)
    ]
    assert not stiff.valid.any()
    assert normal.valid.tolist() == [True, False, True, False]
    assert flexible.valid.all()
    np.testing.assert_allclose(normal.joints[::2], flexible.joints[::2])
    np.testing.assert_allclose(flexible.strain.sum(axis=1), [0.874130455, 1, 0.53555865, 1])


def test_longer_arms_extend_reach_without_changing_the_legs():
    ends = RUBY_ENDS.copy()
    ends[1] = RUBY_HIP[:2] + [40, 110]
    short, long = [evaluate([RUBY_HIP], [ends], [[1] * 4], HEIGHT, ape, 1) for ape in (1, 1.1)]
    assert not short.valid[0]
    assert long.valid[0]
    np.testing.assert_allclose(short.joints[0, 2:], long.joints[0, 2:])


def test_support_and_collision_filters_ignore_free_limbs_and_return_finite_values():
    hips = np.repeat([[0, 0, 0.24 * HEIGHT]], 7, axis=0)
    hips[2, 2] = 0.11 * HEIGHT
    hips[5, 2] = 0
    ends = np.full((7, 4, 2), np.nan)
    ends[0, 3] = [37, 10]  # The foot would sit too far above the knee.
    ends[1, 1] = [-18, 29]  # Midpoint of the upper arm intersects the torso.
    ends[2, 1] = [0, 15]  # Too little space between the torso and the wall.
    ends[3, 1] = [0, 500]  # Out of reach.
    ends[4, 1] = [42, 100]
    ends[5, 1] = [42, 100]
    active = [[0, 0, 0, 1]] + [[0, 1, 0, 0]] * 6
    pose = evaluate(hips, ends, active, HEIGHT, 1, 1.2)
    assert pose.valid.tolist() == [False, False, False, False, True, False, False]
    for values in (pose.joints, pose.angles, pose.strain, pose.psi):
        assert np.isfinite(values).all()
        assert not values[~pose.valid].any()
        assert not values[~np.asarray(active, bool)].any()


@pytest.mark.parametrize("count", [0, 6000])
def test_batches_preserve_frame_indices_and_shapes(count):
    hips = np.broadcast_to(RUBY_HIP, (count, 3))
    ends = np.broadcast_to(RUBY_ENDS, (count, 4, 2)).copy()
    active = np.ones((count, 4), dtype=bool)
    ends[::3, 0] = [0, 0]
    active[::2, 0] = False
    pose = evaluate(hips, ends, active, HEIGHT, 1, 1)
    assert pose.joints.shape == (count, 4, 3)
    assert pose.angles.shape == pose.psi.shape == pose.strain.shape == (count, 4)
    assert pose.valid.dtype == bool
    np.testing.assert_array_equal(pose.valid, np.arange(count) % 6 != 3)
