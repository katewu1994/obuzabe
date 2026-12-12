"""Constrained trajectory search over one fixed sequence of wall contacts."""

import numpy as np

from .body import evaluate, swivel_changed
from .contracts import Candidate
from .trajectory import minimum_path, path_cost, proposals, timeline


def _invalid_segments(t, path, height, ape, mobility):
    """Check interior contacts at the same time and spatial samples as playback."""
    positions, reference, masks, contacts, owners = [], [], [], [], []
    for i, delta in enumerate(np.diff(path, axis=0)):
        # Endpoints are already verified. Do not allocate unbounded sample
        # arrays for malicious coordinates or discontinuous input sequences.
        span = np.linalg.norm(delta)
        if span > height:
            return np.array([i])
        if span < 1e-8:
            continue
        steps = max(4, int(np.ceil(span / 3)))
        times = np.arange(50, round(1000 * t.duration[i]), 50) / (1000 * t.duration[i])
        ease = np.where(times < .5, 2 * times**2, 1 - 2 * (1 - times)**2)
        u = np.unique(np.r_[np.arange(1, steps) / steps, ease])
        positions.append(path[i] + u[:, None] * delta)
        reference.append(t.hips[i] + u[:, None] * (t.hips[i+1] - t.hips[i]))
        # The moving limb is released only between load and first contact.
        active = t.support[i] if i % 3 == 1 else np.ones(4, dtype=bool)
        masks.extend([active] * len(u))
        contacts.extend([t.ends[i]] * len(u))
        owners.extend([i] * len(u))
    if not positions:
        return np.empty(0, dtype=int)
    positions, reference = np.concatenate(positions), np.concatenate(reference)
    result = evaluate(positions, contacts, masks, height, ape, mobility)
    invalid = ~result.valid
    # Even if the two event poses stay on the seed's swivel branches, a
    # smoothed segment can briefly force a supporting elbow or knee to flip.
    changed = ~invalid & np.any(np.abs(positions - reference) > 1e-8, axis=1)
    if changed.any():
        original = evaluate(reference[changed], np.asarray(contacts)[changed],
                            np.asarray(masks)[changed], height, ape, mobility)
        invalid[changed] = original.valid & swivel_changed(original.joints, result.joints[changed], height)
    return np.unique(np.asarray(owners)[invalid])


def solve_candidate(candidate: Candidate, height: float, ape: float, mobility: float):
    t = timeline(candidate)
    hips, fixed = proposals(t, height)
    node, links, loads, angles = path_cost(t, hips, fixed, height, ape, mobility)
    baseline = float(node[:, 0].sum() + links[:, 0, 0].sum())
    rows = np.arange(len(hips))

    # Lazy constraints: check the whole winning chain, cut *only* infeasible
    # transitions, then solve again. Bound work even on hostile input.
    for _ in range(5):
        solution = minimum_path(node, links)
        if solution is None:
            return None
        indices, cost = solution
        path = hips[rows, indices]
        bad = _invalid_segments(t, path, height, ape, mobility)
        if not bad.size:
            break
        links[bad, indices[bad], indices[bad+1]] = np.inf
    else:
        # Touches (rows 2, 5, 8, ...) are fixed. Restore only the block
        # between touches containing a bad segment, keeping improvements
        # elsewhere. Recheck both its event poses and interior samples.
        indices[np.isin(rows // 3, (bad + 1) // 3)] = 0
        path = hips[rows, indices]
        cost = float(node[rows, indices].sum() + links[rows[:-1], indices[:-1], indices[1:]].sum())
        if not np.isfinite(cost) or _invalid_segments(t, path, height, ape, mobility).size:
            return None

    moves = []
    for i in range(1, len(rows), 3):
        moves.append({
            'load': path[i].tolist(), 'touch': path[i+1].tolist(), 'end': path[i+2].tolist(),
            'loads': loads[i, indices[i]].tolist(), 'angles': angles[i, indices[i]].tolist(),
        })
    improvement = max(0., 1 - cost / baseline) if 0 < baseline < np.inf else 0.
    return {'cost': cost / len(rows), 'improvement': improvement, 'moves': moves}
