"""Run from the project root with python -m unittest backend.test_replay."""
import unittest

from backend.main import WINDOWS, _replay_points


def sample(minute, cpu=1, received=50, events="[]"):
    return (minute * 60, cpu, 35, 2, 65, received, 20, 0.1, 80, 20, events)


class ReplayTests(unittest.TestCase):
    def test_regular_windows(self):
        for name, count in (("30m", 30), ("2h", 60), ("6h", 72)):
            with self.subTest(window=name):
                duration, step = WINDOWS[name]
                rows = [sample(i) for i in range(duration // 60)]
                points = _replay_points(rows, step)
                # Include the very first sample as well as each bucket's last.
                expected = {0, *range(step - 60, duration, step)}
                self.assertEqual([p["ts"] for p in points], sorted(expected))
                self.assertLessEqual(len(points), count + 1)
                self.assertFalse(any("gap" in p for p in points))

    def test_preserve_original_frames_and_gaps(self):
        rows = [sample(i) for i in range(30)]
        rows[1] = sample(1, cpu=92)
        rows[6] = sample(6, received=5000)
        rows[11] = sample(11, events='["nginx stopped"]')
        del rows[17]
        points = _replay_points(rows, 300)
        by_minute = {p["ts"] // 60: p for p in points}
        self.assertEqual(by_minute[1]["changes"], {"cpu": 1})
        self.assertEqual(by_minute[2]["changes"], {"cpu": 92})
        self.assertEqual(by_minute[6]["net_in"], 5000)
        self.assertEqual(by_minute[11]["events"], ["nginx stopped"])
        self.assertIn(16, by_minute)
        self.assertTrue(by_minute[18]["gap"])
        self.assertEqual(len(points), len(by_minute))
        self.assertEqual(_replay_points([], 300), [])
