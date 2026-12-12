"""Discrete trajectory optimization. Each layer is a physical event, not a new climbing move."""

from dataclasses import dataclass
import numpy as np

from .body import evaluate, swivel_changed
from .balance import distribute


@dataclass
class Timeline:
    hips: np.ndarray        # Start, then load, touch, settle per move
    ends: np.ndarray        # Physical contacts at each event
    support: np.ndarray     # Zero load on the releasing / arriving limb
    duration: np.ndarray    # Seconds per segment


def timeline(candidate):
    n = len(candidate.moves)
    hips = [candidate.start]
    points = [np.array(candidate.contacts, dtype=float)]
    support = np.ones((3 * n + 1, 4), dtype=bool)
    for i, move in enumerate(candidate.moves):
        hips.extend((move.load, move.touch, move.end))
        after = points[-1].copy()
        after[move.limb] = move.target
        points.extend((points[-1], after, after))
        support[3*i+1:3*i+3, move.limb] = False
    return Timeline(np.array(hips, dtype=float), np.stack(points), support,
                    np.tile([.300, .450, .350], n))


def proposals(t, height):
    """Keep first contact fixed so the graph's reach, signature and hold order stay valid."""
    offsets = np.array([
        [0, 0, 0], [-1, 0, 0], [1, 0, 0], [0, -1, 0], [0, 1, 0],
        [-1, -1, 0], [1, -1, 0], [-1, 1, 0], [1, 1, 0],
        [0, -2, 0], [0, 2, 0], [-2, 0, 0], [2, 0, 0],
        [0, 0, -1], [0, 0, 1], [0, 1, -1], [0, -1, 1],
        [-1, 2, -1.6], [1, 2, -1.6],
    ]) * (.025 * height)
    fixed = np.arange(len(t.hips)) % 3 == 2
    fixed[0] = True
    hips = t.hips[:, None, :] + offsets
    hips[fixed] = t.hips[fixed, None, :]
    # Include the constant-speed point between neighbouring reference poses.
    mid = t.hips.copy()
    ratio = t.duration[:-1] / (t.duration[1:] + t.duration[:-1])
    mid[1:-1] = t.hips[:-2] + ratio[:, None] * (t.hips[2:] - t.hips[:-2])
    mid = t.hips + np.clip(mid - t.hips, -.05 * height, .05 * height)
    mid[fixed] = t.hips[fixed]
    hips = np.concatenate([hips, mid[:, None, :]], axis=1)
    hips[:, :, 2] = np.clip(hips[:, :, 2], .11 * height, .24 * height)
    # Candidate zero is the original path, including any round-off in hip depth.
    hips[:, 0] = t.hips
    return hips, fixed


def path_cost(t, hips, fixed, height, ape, mobility):
    """Optimize the support allocation in each state, then couple states over time."""
    n, k, _ = hips.shape
    x = hips.reshape(-1, 3)
    ends = np.repeat(t.ends, k, axis=0)
    mask = np.repeat(t.support, k, axis=0)
    # At release and touchdown the unloaded limb must still reach its anchor.
    ik = evaluate(x, ends, np.ones_like(mask), height, ape, mobility)
    shares, effort = distribute(x, ends, ik.joints, ik.angles, mask, height)
    loads = shares.reshape(n, k, 4)
    angles = ik.angles.reshape(n, k, 4)
    strain = ik.strain.max(axis=1).reshape(n, k)
    valid = ik.valid.reshape(n, k).copy()
    valid[fixed, 1:] = False
    valid &= strain <= np.maximum(.80, strain[:, :1]) + 1e-8
    valid &= hips[:, :, 1] <= t.ends[:, :2, 1].max(axis=1)[:, None] - .1 * height + 1e-6
    # Do not improve arm extension by dropping the hips below a high foothold.
    high_foot = t.ends[:, 2:, 1].max(axis=1)[:, None]
    valid &= hips[:, :, 1] >= np.minimum(high_foot, t.hips[:, 1:2]) - 1e-6
    # A high step can already be close to a range limit. Don't let an
    # offset produce a new extreme reach on an otherwise comfortable limb.
    root = np.array([[-.1295, .288], [.1295, .288], [-.09, 0], [.09, 0]]) * height
    lengths = np.array([.44 * ape, .44 * ape, .53, .53]) * height
    z = np.column_stack([np.full((len(x), 2), .13 * height), x[:, 2], x[:, 2]])
    reach = np.linalg.norm(ends - x[:, None, :2] - root, axis=-1) / (.95 * np.sqrt(lengths**2 - z**2))
    reach = reach.reshape(n, k, 4)
    valid &= (reach <= np.maximum(.92, reach[:, :1]) + 1e-6).all(axis=2)
    # At each rest the planner has already traded arm extension against
    # strain and reach. Smoothing may not shorten either supporting arm:
    # a cheap weight allocation can otherwise hide a very bent elbow.
    arms = reach[3::3, :, :2]
    valid[3::3] &= (arms >= arms[:, :1] - 1e-8).all(axis=2)
    joints = ik.joints.reshape(n, k, 4, 3)
    valid &= ~(swivel_changed(joints[:, :1], joints, height) & ik.valid.reshape(n, k)[:, :1])
    # Direct cost of sustained deep flexion is load dependent.
    lock = (loads[:, :, :2] * np.maximum(0., (angles[:, :, :2] - 80) / 60)**2).sum(axis=2)
    drift = ((hips - t.hips[:, None, :]) / (.05 * height))**2
    node = effort.reshape(n, k) + 2 * lock + 1.3 * strain**2 + .17 * drift.sum(axis=2)
    # Before releasing a shoe, move toward the other foot if possible.
    # A side pull can support a lateral offset, so this is a soft constraint.
    lifting = np.flatnonzero(~t.support[1::3, 2:].all(axis=1)) * 3 + 1
    supporting = 2 + t.support[lifting, 2:].argmax(axis=1)
    foot_x = t.ends[lifting, supporting, 0]
    gap = np.abs(hips[lifting, :, 0] - foot_x[:, None])
    node[lifting] += .65 * (gap / (.18 * height))**2
    node[~valid] = np.inf

    def changes(values):
        return ((values[1:, None, :, :] - values[:-1, :, None, :])**2).sum(axis=-1)

    dt = t.duration[:, None, None]
    # Integrated squared velocity, including support handoff and joint motion.
    links = (.45 * changes(hips / (.15 * height)) + .15 * changes(angles / 90)
             + .36 * changes(loads)) * (.35 / dt)
    # If the previous foot placement already allows a sustained transfer,
    # keep moving onto that foot at both settle and release. Smoothing may
    # change the rest pose, but must not undo an established weight shift.
    for i, foot, x in zip(lifting, supporting, foot_x):
        if i < 4 or t.support[i-2, foot]:
            continue
        dist = np.abs(hips[i-2:i+1, :, 0] - x)
        progress = -np.diff(dist[:, 0])
        if np.all(progress > 0):
            gain = dist[:-1, :, None] - dist[1:, None, :]
            required = np.minimum(progress, .023 * height)
            links[i-2:i][gain < required[:, None, None] - 1e-8] = np.inf
    return node, links, loads, angles


def minimum_path(node, links):
    """Globally minimize total cost over this discretization, retaining the seed on ties."""
    score = node[0]
    back = []
    for i, link in enumerate(links):
        paths = score[:, None] + link
        back.append(paths.argmin(axis=0))
        score = paths.min(axis=0) + node[i+1]
    j = score.argmin()
    if not np.isfinite(score[j]):
        return None
    total = float(score[j])
    path = [j]
    for parent in reversed(back):
        path.append(parent[path[-1]])
    return np.array(path[::-1]), total
