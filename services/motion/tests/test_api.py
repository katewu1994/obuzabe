"""Exercise the ASGI boundary in-process, without any socket or service credentials."""

import os
from concurrent.futures import ThreadPoolExecutor
from json import dumps
from threading import Event
from unittest import TestCase
from unittest.mock import patch

from fastapi.testclient import TestClient

from services.motion.main import MAX_BODY_BYTES, app
from services.motion.solver import solve_candidate


def candidate(limb=2):
    return {
        "start": [-10, 75, 17.82],
        "contacts": [[-20, 145], [10, 140], [-25, 10], [12, 0]],
        "moves": [{
            "limb": limb, "target": [-35, 30],
            "load": [-5, 74, 19], "touch": [-8, 75, 23], "end": [-12, 82, 38.88],
        }],
    }


def payload(*candidates):
    return {
        "version": 1, "heightCm": 162, "ape": 1, "mobility": 1,
        "candidates": list(candidates) or [candidate()],
    }


def solved(**changes):
    move = {
        "load": [-5, 74, 19], "touch": [-8, 75, 23], "end": [-12, 82, 38.88],
        "loads": [.2, .3, 0, .5], "angles": [35, 20, 65, 46],
    }
    return {"cost": 2.4, "improvement": .1, "moves": [{**move, **changes}]}


class MotionApiTests(TestCase):
    def setUp(self):
        self.enterContext(patch.dict(os.environ, {"MOTION_SERVICE_TOKEN": ""}))
        self.solver = self.enterContext(patch("services.motion.main.solve_candidate"))
        self.client = self.enterContext(TestClient(app))

    def test_keeps_order_and_infeasible_candidates(self):
        results = [solved(), None, solved(loads=[0, .2, .3, .5])]
        self.solver.side_effect = results
        response = self.client.post("/v1/solve", json=payload(candidate(), candidate(3), candidate(0)))
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"version": 1, "candidates": results})
        calls = [call.args for call in self.solver.call_args_list]
        self.assertEqual([c.moves[0].limb for c, *_ in calls], [2, 3, 0])
        self.assertEqual(calls[0][1:], (162, 1, 1))

    def test_preserves_the_playback_mobility_limit(self):
        self.solver.return_value = solved()
        data = payload({**candidate(), "mobilityLimit": .8})
        self.assertEqual(self.client.post("/v1/solve", json=data).status_code, 200)
        self.assertEqual(self.solver.call_args.args[-1], .8)

    def test_ruby_left_foot_lift_with_real_solver(self):
        # Two hands on R11/R09, then the left shoe leaves R05 for R08.
        ruby = {
            "start": [589.308461538, 227, 38.88],
            "contacts": [[511.5, 289.3], [576.8, 250.5], [585.5, 155.8], [635, 211.9]],
            "moves": [{
                "limb": 2, "target": [539.4, 215.2],
                "load": [590.43, 227, 38.88], "touch": [588, 244, 38.88], "end": [577, 247, 38.88],
            }],
        }
        unreachable = candidate()
        unreachable["moves"][0]["target"] = [-950, 950]
        self.solver.side_effect = solve_candidate
        response = self.client.post("/v1/solve", json=payload(ruby, unreachable))
        self.assertEqual(response.status_code, 200)
        answer, rejected = response.json()["candidates"]
        self.assertIsNone(rejected)
        move = answer["moves"][0]
        self.assertEqual(move["touch"], ruby["moves"][0]["touch"])
        self.assertEqual(move["loads"][2], 0)
        self.assertAlmostEqual(sum(move["loads"]), 1)
        self.assertGreater(move["loads"][3], max(move["loads"][:2]))

    def test_rejects_invalid_inputs_without_echoing_body(self):
        c = candidate()
        move = c["moves"][0]
        invalid = [
            {"version": True}, {"heightCm": "162"}, {"heightCm": 201},
            {"mobility": .9}, {"ape": 1.2}, {"candidates": []}, {"candidates": [c] * 4},
            {"candidates": [{**c, "mobilityLimit": 1.2}]},
            {"candidates": [{**c, "contacts": [[0, 1]]}]},
            {"candidates": [{**c, "start": [0, 0, 17]}]},
            {"candidates": [{**c, "moves": [move] * 81}]},
        ]
        for bad_move in ({"limb": 4}, {"limb": False}, {"target": [0, 1, 2]},
                         {"touch": [0, 0, 39]}, {"unexpected": "private-field"}):
            invalid.append({"candidates": [{**c, "moves": [{**move, **bad_move}]}]})
        for overrides in invalid:
            with self.subTest(overrides=overrides):
                response = self.client.post("/v1/solve", json={**payload(), **overrides})
                self.assertEqual(response.status_code, 422)
                self.assertEqual(response.json(), {"detail": "Invalid motion request"})
        nonfinite = candidate()
        nonfinite["contacts"][0][0] = float("nan")
        for raw in (b"{", dumps(payload(nonfinite)).encode(), b'{"private-field": "secret"}'):
            response = self.client.post("/v1/solve", content=raw, headers={"Content-Type": "application/json"})
            self.assertEqual(response.status_code, 422)
            self.assertNotIn("private-field", response.text)
        self.solver.assert_not_called()

    def test_limits_announced_and_streaming_bodies(self):
        for body in (b"x" * (MAX_BODY_BYTES + 1), iter([b"x" * MAX_BODY_BYTES, b"x"])):
            response = self.client.post("/v1/solve", content=body, headers={"Content-Type": "application/json"})
            self.assertEqual(response.status_code, 413)
        self.assertEqual(self.client.post("/v1/solve", content=b"{}").status_code, 415)
        self.solver.assert_not_called()

    def test_authentication_precedes_parsing_and_health_is_shallow(self):
        os.environ["MOTION_SERVICE_TOKEN"] = "test-only"
        self.assertEqual(self.client.get("/health").json(), {"status": "ok", "version": 1})
        self.assertEqual(self.client.post("/v1/solve", content=b"{").status_code, 401)
        bad = self.client.post("/v1/solve", json=payload(), headers={"Authorization": "Bearer wrong"})
        self.assertEqual(bad.status_code, 401)
        self.assertNotIn("wrong", bad.text)
        self.solver.assert_not_called()
        self.solver.return_value = None
        ok = self.client.post("/v1/solve", json=payload(), headers={"Authorization": "Bearer test-only"})
        self.assertEqual(ok.status_code, 200)

    def test_invalid_results_and_failures_are_private_and_release_slot(self):
        self.solver.side_effect = [
            RuntimeError("private details"), solved(loads=[.3, .3, .1, .3]),
            solved(loads=[.3, .3, 0, .3]), solved(angles=[10, 20, float("nan"), 40]),
            solved(end=[10, 20, 45]), {**solved(), "moves": solved()["moves"] * 2}, None,
        ]
        for _ in range(6):
            response = self.client.post("/v1/solve", json=payload())
            self.assertEqual(response.status_code, 500)
            self.assertEqual(response.json(), {"detail": "Motion solver failed"})
        self.assertEqual(self.client.post("/v1/solve", json=payload()).status_code, 200)

    def test_busy_solver_does_not_block_health_or_queue_more_jobs(self):
        entered, release = Event(), Event()

        def block(*args):
            entered.set()
            release.wait(timeout=5)

        self.solver.side_effect = block
        with ThreadPoolExecutor(max_workers=1) as pool:
            first = pool.submit(self.client.post, "/v1/solve", json=payload())
            try:
                self.assertTrue(entered.wait(timeout=2))
                self.assertEqual(self.client.get("/health").status_code, 200)
                second = self.client.post("/v1/solve", json=payload())
                self.assertEqual(second.status_code, 503)
                self.assertEqual(second.headers["retry-after"], "1")
            finally:
                release.set()
            self.assertEqual(first.result().status_code, 200)
        self.solver.assert_called_once()
