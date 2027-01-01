"""
Unit tests for Clash of Codes core backend services:
- elo: K=32 ELO rating calculation and expected score logistics
- fuzzer: Boundary Value Analysis (BVA) & Equivalence Partitioning (EP) adversarial trap generation
- profiler: Empirical Big-O asymptotic curve fitting and benchmark generator
- anti_cheat: Python AST normalization, LLM fingerprinting, and keystroke dynamic telemetry
"""

import math
import subprocess
import unittest
from unittest.mock import patch

from app.services.elo import (
    K_FACTOR,
    INITIAL_ELO,
    expected_score,
    calculate_elo_change,
)
from app.services.fuzzer import (
    generate_adversarial_traps,
    PROBLEM_RECIPES,
    GENERIC_RECIPES,
)
from app.services.profiler import (
    generate_benchmark_input,
    fit_complexity,
    profile_solution,
)
from app.services.anti_cheat import (
    PythonASTNormalizer,
    normalize_code,
    AntiCheatService,
)


class TestEloService(unittest.TestCase):
    """Tests for the ELO calculation engine."""

    def test_expected_score_equal_rating(self):
        """Two equally rated players must have a 0.5 expected win probability."""
        prob = expected_score(1200.0, 1200.0)
        self.assertAlmostEqual(prob, 0.5, places=4)

    def test_expected_score_higher_rated_favorite(self):
        """A 1600 player vs a 1200 player should have ~0.91 win probability."""
        prob = expected_score(1600.0, 1200.0)
        self.assertGreater(prob, 0.90)
        self.assertLess(prob, 0.92)

    def test_calculate_elo_change_equal(self):
        """When equally rated combatants duel, winner gains 16 and loser drops 16 (K=32)."""
        winner_elo, loser_elo = calculate_elo_change(1200.0, 1200.0, k=32)
        self.assertEqual(winner_elo, 1216)
        self.assertEqual(loser_elo, 1184)

    def test_calculate_elo_change_underdog_win(self):
        """When an underdog wins, they should gain significantly more points."""
        winner_elo, loser_elo = calculate_elo_change(1000.0, 1500.0, k=32)
        gain = winner_elo - 1000
        loss = 1500 - loser_elo
        self.assertGreater(gain, 25)
        self.assertEqual(gain, loss)


class TestFuzzerService(unittest.TestCase):
    """Tests for the adversarial boundary value fuzzer."""

    def test_known_problem_two_sum(self):
        """Fuzzer returns curated BVA & EP traps for prob_two_sum."""
        traps = generate_adversarial_traps("prob_two_sum", count=3)
        self.assertEqual(len(traps), 3)
        for trap in traps:
            self.assertIn("trap_name", trap)
            self.assertIn("input", trap)
            self.assertIn("expected_output", trap)

    def test_known_problem_valid_palindrome(self):
        """Fuzzer returns empty string and single character boundary tests."""
        traps = generate_adversarial_traps("prob_valid_palindrome", count=2)
        self.assertEqual(len(traps), 2)
        self.assertTrue(any("Empty" in t["trap_name"] or "Single" in t["trap_name"] for t in traps))

    def test_unknown_problem_fallback(self):
        """Unknown problem gracefully falls back to generic boundary recipes."""
        traps = generate_adversarial_traps("prob_unknown_custom_xyz", count=2)
        self.assertEqual(len(traps), 2)
        for trap in traps:
            self.assertIsInstance(trap["trap_name"], str)
            self.assertIsInstance(trap["input"], str)


class TestProfilerService(unittest.TestCase):
    """Tests for synthetic input generation and Big-O asymptotic classification."""

    def test_benchmark_input_two_sum(self):
        """Input generator builds array of size N and target integer."""
        data = generate_benchmark_input(100, "prob_two_sum")
        lines = data.strip().split("\n")
        self.assertEqual(len(lines), 2)
        nums = lines[0].split(",")
        self.assertEqual(len(nums), 100)

    def test_benchmark_input_longest_substring(self):
        for size in (0, 1, 7, 100, 500, 1000, 2500, 5000):
            with self.subTest(size=size):
                data = generate_benchmark_input(size, "prob_longest_substring")
                self.assertEqual(len(data), size)
                self.assertFalse(any(char.isspace() for char in data))
                self.assertEqual(data, generate_benchmark_input(size, "prob_longest_substring"))

    def test_benchmark_input_palindrome(self):
        """Input generator builds mirrored palindrome string."""
        for size in (0, 1, 7, 50):
            with self.subTest(size=size):
                data = generate_benchmark_input(size, "prob_valid_palindrome")
                self.assertEqual(len(data), size)
                self.assertEqual(data, data[::-1])

    def test_profile_requires_three_successful_measurements(self):
        for successes in range(4):
            with self.subTest(successes=successes):
                # Fail the first size so baseline normalization must use a later sample.
                exit_codes = [1] + [0] * successes + [1] * (4 - successes)
                runs = [subprocess.CompletedProcess([], code) for code in exit_codes]
                clock = [tick for i in range(5) for tick in (float(i), i + 0.01)]
                with patch("app.services.profiler.subprocess.run", side_effect=runs), \
                        patch("app.services.profiler.time.perf_counter", side_effect=clock):
                    report = profile_solution("pass")

                self.assertEqual(len(report["benchmarks"]), 5)
                self.assertEqual(sum(b["time_ms"] > 0 for b in report["benchmarks"]), successes)
                if successes < 3:
                    self.assertEqual(report["status"], "insufficient_data")
                    self.assertIn(f"{successes} of 5", report["error"])
                    self.assertIsNone(report["estimated_complexity"])
                    self.assertEqual(report["baseline_linear"], [])
                    self.assertEqual(report["baseline_quadratic"], [])
                else:
                    self.assertEqual(report["status"], "success")
                    self.assertIn("O(1)", report["estimated_complexity"])
                    for key in ("baseline_linear", "baseline_quadratic"):
                        self.assertEqual(report[key][1], {"n": 500, "time_ms": 10.0})

    def test_crashing_python_profile_does_not_report_success(self):
        report = profile_solution("raise ValueError('benchmark fixture')")
        self.assertEqual(report["status"], "insufficient_data")
        self.assertIn("0 of 5", report["error"])
        self.assertTrue(all(sample["time_ms"] == -1 for sample in report["benchmarks"]))

    def test_fit_complexity_constant(self):
        """Flat timing profile classifies as O(1) Constant Time."""
        points = [
            {"n": 100, "time_ms": 2.0},
            {"n": 500, "time_ms": 2.1},
            {"n": 1000, "time_ms": 2.05},
        ]
        result = fit_complexity(points)
        self.assertIn("O(1)", result)

    def test_fit_complexity_linear(self):
        """Linear timing scaling classifies as O(N) Linear Time."""
        points = [
            {"n": 100, "time_ms": 1.0},
            {"n": 500, "time_ms": 5.0},
            {"n": 1000, "time_ms": 10.0},
        ]
        result = fit_complexity(points)
        self.assertIn("O(N)", result)


class TestAntiCheatService(unittest.TestCase):
    """Tests for AST code normalization and anti-cheat telemetry."""

    def setUp(self):
        self.service = AntiCheatService()

    def test_python_ast_normalization(self):
        """Normalizer renames user identifiers while maintaining semantic AST structure."""
        code = "def custom_solve(my_array):\n    total_sum = sum(my_array)\n    return total_sum\n"
        normalized = normalize_code(code, "python")
        self.assertIn("FUNC_0", normalized)
        self.assertNotIn("custom_solve", normalized)
        self.assertNotIn("total_sum", normalized)

    def test_similarity_is_independent_of_paste(self):
        from app.services.anti_cheat import CANONICAL_LLM_CORPUS
        ref = CANONICAL_LLM_CORPUS["prob_two_sum"][0]
        code = ref["code"]
        report = self.service.evaluate_submission("prob_two_sum", code, "python")
        pasted = self.service.evaluate_submission("prob_two_sum", code, "python", {"paste_count": 5})
        self.assertEqual(pasted, {**report, "paste_count": 5})
        self.assertEqual(report["matched_source"], ref["source"])
        self.assertGreater(len(report["spans"]), 0)
        from app.models.schemas import IntegrityReport
        self.assertEqual(IntegrityReport(**report).model_dump(), report)
        self.assertNotIn("plagiarism_risk", report)
        self.assertNotIn("integrity_score", report)
        for span in report["spans"]:
            for excerpt in span.values():
                self.assertIn(excerpt["text"], "\n".join(code.splitlines()[excerpt["start_line"]-1:excerpt["end_line"]]))

    def test_starters_unsupported_and_independent_solution(self):
        import json
        from pathlib import Path
        from app.services.anti_cheat import _STARTERS
        editor = Path(__file__).resolve().parents[2] / "frontend/src/lib/starter-code.json"
        self.assertEqual(_STARTERS, json.loads(editor.read_text()))
        for pid, variants in _STARTERS["problems"].items():
            for lang, code in variants.items():
                self.assertFalse(self.service.evaluate_submission(pid, code, lang)["spans"])
        from app.services.anti_cheat import CANONICAL_LLM_CORPUS
        starter = _STARTERS["problems"]["prob_two_sum"]["python"]
        solution = CANONICAL_LLM_CORPUS["prob_two_sum"][0]["code"]
        mixed = self.service.evaluate_submission("prob_two_sum", starter + solution, "python")
        self.assertTrue(mixed["spans"])
        self.assertTrue(all(span["submission"]["start_line"] > len(starter.splitlines()) for span in mixed["spans"]))
        independent = "def solve(nums, target):\n    for i in range(len(nums)):\n        for j in range(i+1,len(nums)):\n            if nums[i]+nums[j]==target: return i,j"
        self.assertIsNone(self.service.evaluate_submission("prob_two_sum", independent, "python")["matched_source"])
        self.assertEqual(self.service.evaluate_submission("prob_two_sum","package main","go")["reference_count"], 0)


if __name__ == "__main__":
    unittest.main()


class StructuralMatchTests(unittest.TestCase):
    def test_multilingual_renames(self):
        from app.services.anti_cheat import normalize_code, CANONICAL_LLM_CORPUS, anti_cheat_service
        for entries in CANONICAL_LLM_CORPUS.values():
            self.assertTrue({"python", "javascript", "cpp"} <= {e["language"] for e in entries})
        for lang in ("javascript", "cpp"):
            code = next(e["code"] for e in CANONICAL_LLM_CORPUS["prob_max_subarray"] if e["language"] == lang)
            renamed = code.replace("nums", "arr").replace("best", "answer")
            report = anti_cheat_service.evaluate_submission("prob_max_subarray", renamed, lang)
            self.assertEqual(report["highest_similarity_pct"], 100)
        for lang in ("java", "go"):
            self.assertEqual(normalize_code("a=a+b", lang), normalize_code("x=x+y", lang))
            self.assertNotEqual(normalize_code("a=a+b", lang), normalize_code("x=y+y", lang))

    def test_comments(self):
        from app.services.anti_cheat import normalize_code
        self.assertIn("https://", normalize_code('url="https://example.org"; // note', "js"))
