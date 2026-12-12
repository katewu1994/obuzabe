"""Batched wall-contact IK matching the planning branch of lib/body/limb.ts."""

from dataclasses import dataclass

import numpy as np
from numpy.typing import ArrayLike, NDArray


@dataclass
class Evaluation:
    valid: NDArray[np.bool_]
    angles: NDArray[np.float64]
    strain: NDArray[np.float64]
    joints: NDArray[np.float64]
    psi: NDArray[np.float64]


def swivel_changed(reference, joints, height):
    """Keep elbow/knee edits within the same 5% H envelope as the hips.

    Bend angles alone cannot detect a switch to the opposite swivel
    branch. Only compare poses where the reference solves successfully.
    """
    return (np.linalg.norm(joints - reference, axis=-1) > .05 * height + 1e-6).any(axis=-1)


# Signed swivel-plane azimuth knots for thetaMax in lib/body/rom.ts.
# Negative values turn inward. Arm flexion and abduction agree at +90°.
_ARM = (
    (145, (-120, -90, -60, 90, 120), (40, 120, 165, 165, 40)),
    (150, (-120, -90, -60, 90, 120), (50, 130, 180, 180, 50)),
    (155, (-120, -90, -60, 90, 120), (60, 140, 180, 180, 60)),
)
_LEG = (
    (135, (-120, -90, -15, 45, 90, 120), (10, 15, 105, 105, 35, 10)),
    (145, (-120, -90, -20, 55, 90, 120), (15, 20, 115, 115, 45, 15)),
    (150, (-120, -90, -25, 70, 90, 120), (20, 25, 125, 125, 55, 20)),
)
_MOBILITY = (0.8, 1.0, 1.2)
_SWIVELS = np.arange(0.0, 360.0, 10.0)
_COS = np.cos(np.deg2rad(_SWIVELS))
_SIN = np.sin(np.deg2rad(_SWIVELS))
_KNEE_RADIUS = 0.03
_BLOCK = 1024  # Bound the number of limb × 36 swivel candidates in memory.


def _acos(x):
    return np.rad2deg(np.arccos(np.clip(x, -1.0, 1.0)))


def _front(height, hip_z, x, y, pad):
    """Wall-facing torso surface at a hip-relative point, or infinity outside."""
    torso = 0.288 * height
    f = np.clip(y / torso, 0.0, 1.0)
    inside = (
        (y >= -0.06 * height - pad)
        & (y <= torso + 0.04 * height + pad)
        & (np.abs(x) <= height * (0.1 + 0.0295 * f) + pad)
    )
    front = (hip_z - 0.06 * height) * (1 - f) + 0.065 * height * f
    return np.where(inside, front, np.inf)


def _solve(hips, ends, rows, limbs, arm, height, ape, level, solved, out):
    """Solve a block of individual arms or legs, mirroring left limbs."""
    if arm:
        a, b = 0.186 * height * ape, 0.254 * height * ape
        jx, jy = 0.259 * height / 2, 0.288 * height
        pad, limits = 0.025 * height, _ARM
    else:
        a, b = 0.245 * height, 0.285 * height
        jx, jy = 0.18 * height / 2, 0.0
        pad, limits = _KNEE_RADIUS * height, _LEG

    hx, hy, hz = hips[rows].T
    side = np.where(limbs % 2 == 0, -1.0, 1.0)
    jz = np.full_like(hz, 0.13 * height) if arm else hz
    dx = side * (ends[rows, limbs, 0] - (hx + side * jx))
    dy = ends[rows, limbs, 1] - (hy + jy)
    planar2 = dx * dx + dy * dy
    dist2 = planar2 + jz * jz
    phi = _acos((dist2 - a * a - b * b) / (2 * a * b))
    keep = (
        (planar2 <= 0.95**2 * ((a + b) ** 2 - jz * jz))
        & (phi <= limits[level][0])
        & (_front(height, hz, jx + dx, jy + dy, 0) >= 0.06 * height)
    )
    if not keep.any():
        return
    rows, limbs, side = rows[keep], limbs[keep], side[keep]
    dx, dy, jz, hz, phi = (v[keep, None] for v in (dx, dy, jz, hz, phi))

    # The sphere intersection is a circle perpendicular to root → hold.
    # Swivel zero points outwards. Each column tests one distinct swivel.
    dist = np.sqrt(dist2[keep, None])
    ux, uy, uz = dx / dist, dy / dist, -jz / dist
    along = (a * a - b * b + dist2[keep, None]) / (2 * dist)
    radius = np.sqrt(np.maximum(0, a * a - along * along))
    norm = np.sqrt(uy * uy + uz * uz)
    rx = ux * along + _COS * (radius * norm)
    ry = uy * along + _COS * (-radius * ux * uy / norm) + _SIN * (radius * uz / norm)
    rz = uz * along + _COS * (-radius * ux * uz / norm) + _SIN * (-radius * uy / norm)
    x, y, z = jx + rx, jy + ry, jz + rz

    def collides(px, py, pz):
        front = _front(height, hz, px, py, pad)
        return (pz >= front - pad) & (pz <= front + 0.13 * height + pad)

    feasible = z >= pad
    if not arm:
        feasible &= y - (jy + dy) >= b * np.cos(np.deg2rad(100.0))
    feasible &= ~collides(x, y, z)
    feasible &= ~collides((x + jx) / 2, (y + jy) / 2, (z + jz) / 2)
    feasible &= ~collides((x + (jx + dx)) / 2, (y + (jy + dy)) / 2, z / 2)

    theta = _acos(-ry / a)
    alpha = np.rad2deg(np.arctan2(rx, -rz))
    normal = np.interp(alpha, *limits[1][1:])
    # ROM increases monotonically. Count exceeded lower tiers, then use the
    # normal tier for the common strain scale, even for flexible climbers.
    tier = np.zeros_like(feasible, dtype=np.int8)
    for i in range(level + 1):
        bend, knots, angles = limits[i]
        maximum = normal if i == 1 else np.interp(alpha, knots, angles)
        allowed = (phi <= bend) & (theta <= maximum)
        if i == level:
            feasible &= allowed
        else:
            tier += ~allowed
    strain = np.clip(2 * np.maximum(phi / limits[1][0], theta / normal) - 1, 0, 1) ** 2
    if arm:
        posture = 0.18 * (1 - _SIN) + 0.25 * (1 - _COS)
    else:
        posture = 0.36 * (1 - _COS) + 1.4 * np.maximum(0, -rx / a)
    cost = np.where(feasible, strain + posture + 4 * tier, np.inf)
    # argmin chooses the first swivel on equal costs, like the TS scan.
    i = np.flatnonzero(feasible.any(axis=1))
    k = cost.argmin(axis=1)[i]
    rows, limbs = rows[i], limbs[i]
    solved[rows, limbs] = True
    out.angles[rows, limbs] = phi[i, 0]
    out.strain[rows, limbs] = strain[i, k]
    out.psi[rows, limbs] = _SWIVELS[k]
    out.joints[rows, limbs, 0] = hips[rows, 0] + side[i] * x[i, k]
    out.joints[rows, limbs, 1] = hips[rows, 1] + y[i, k]
    out.joints[rows, limbs, 2] = z[i, k]


def evaluate(
    hips: ArrayLike,
    ends: ArrayLike,
    active: ArrayLike,
    height: float,
    ape: float,
    mobility: float,
) -> Evaluation:
    """Evaluate N poses in wall coordinates (cm), ordered LH, RH, LF, RF.

    hips has shape (N, 3), ends (N, 4, 2), active (N, 4). Inactive contacts
    never constrain a pose. Unsolved and inactive limbs have zeroed outputs.
    Bends and swivels are degrees, with a straight limb at zero bend.
    """
    hips = np.asarray(hips, dtype=np.float64)
    ends = np.asarray(ends, dtype=np.float64)
    active = np.asarray(active, dtype=bool)
    if hips.ndim != 2 or hips.shape[1] != 3:
        raise ValueError("hips must have shape (N, 3)")
    n = len(hips)
    if ends.shape != (n, 4, 2) or active.shape != (n, 4):
        raise ValueError("ends and active must have shapes (N, 4, 2) and (N, 4)")
    if not (np.isfinite(height) and height > 0 and np.isfinite(ape) and ape > 0):
        raise ValueError("height and ape must be finite and positive")
    level = _MOBILITY.index(mobility)
    valid = np.isfinite(hips).all(axis=1) & (hips[:, 2] > 0)
    out = Evaluation(valid, np.zeros((n, 4)), np.zeros((n, 4)),
                     np.zeros((n, 4, 3)), np.zeros((n, 4)))
    solved = ~active
    usable = active & valid[:, None] & np.isfinite(ends).all(axis=2)
    for first in (0, 2):
        rows, limbs = np.nonzero(usable[:, first:first + 2])
        limbs += first
        for start in range(0, len(rows), _BLOCK):
            block = slice(start, start + _BLOCK)
            _solve(hips, ends, rows[block], limbs[block], first == 0, height, ape,
                   level, solved, out)
    valid &= solved.all(axis=1)

    # Only a planted foot on each side of the hips requires paired clearance.
    both = valid & active[:, 2] & active[:, 3]
    hx = hips[both, 0]
    lf, rf = ends[both, 2, 0], ends[both, 3, 0]
    width = 0.18 * height
    wide = (lf < hx - width / 2) & (rf > hx + width / 2)
    left = hx - out.joints[both, 2, 0]
    right = out.joints[both, 3, 0] - hx
    gap = np.clip(rf - lf - 2 * width, 2 * _KNEE_RADIUS * height, 2 * width)
    valid[both] &= ~wide | ((np.maximum(left, right) >= width / 2) & (left + right >= gap))
    return out
