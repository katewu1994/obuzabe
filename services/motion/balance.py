"""Quasi-static vertical support estimates for a vertical wall, not force measurements."""

import numpy as np


def centre_x(hips, ends, joints, height):
    """Approximate lateral mass centre including elbows and knees in wall coordinates."""
    # L/R pairs have equal mass. Their shoulder/hip offsets cancel.
    # 56% trunk/head, 5% per arm, 17% per leg; two uniform links per limb.
    x = hips[:, 0]
    limb_centres = (x[:, None] + 2 * joints[:, :, 0] + ends[:, :, 0]) / 4
    return 0.56 * x + limb_centres @ np.array([0.05, 0.05, 0.17, 0.17])


def distribute(hips, ends, joints, angles, support, height):
    """Minimize effort + squared moment residual over nonnegative support shares.

    The diagonal effort term discourages loading a deeply bent arm. A soft
    moment constraint keeps out-of-base poses comparable, even for a vertical
    stack of holds. No horizontal friction or force sensor data is assumed.
    """
    centre = centre_x(hips, ends, joints, height)
    lever = (ends[:, :, 0] - centre[:, None]) / (height * 0.18)
    bend = (angles / 145) ** 2
    effort = np.array([2.4, 2.4, 1., 1.]) * (1 + bend * [3., 3., .65, .65])
    # min sum(effort * w^2) + 6 * (lever . w)^2, sum(w) = 1.
    # Solve the two multiplier equations. With the rank-one moment term
    # the negative weights form a tail at one end of the lever interval.
    free = support.copy()
    for _ in range(4):
        inv = free / effort
        moment = (inv * lever).sum(axis=1, keepdims=True)
        inertia = (inv * lever**2).sum(axis=1, keepdims=True)
        w = inv * (1 - lever * moment / (1 / 6 + inertia))
        if (w >= 0).all():
            break
        free &= w >= 0
    w = np.maximum(w, 0)
    w /= w.sum(axis=1, keepdims=True)
    residual = (w * lever).sum(axis=1)
    cost = (w**2 * effort).sum(axis=1) + 6 * residual**2
    return w, cost
