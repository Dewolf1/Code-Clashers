import unittest
from unittest.mock import AsyncMock, patch

from fastapi import HTTPException
from app.routers.submissions import execute_in_sandbox, judge0_client
from app.services.profiler import generate_benchmark_input, profile_solution

GO = '''package main
import "fmt"
func main() { var x int; fmt.Scan(&x); fmt.Println(2*x) }
'''


class RunnerTests(unittest.IsolatedAsyncioTestCase):
    @patch.object(judge0_client, "submit_batch", new_callable=AsyncMock, side_effect=ConnectionError)
    async def test_local_verdicts(self, remote):
        cases = [{"input": "3", "expected_output": "6"},
                 {"input": "-5", "expected_output": "-10", "hidden": True},
                 {"input": "8", "expected_output": "0"}]
        results, _, _ = await execute_in_sandbox(GO, "go", cases)
        self.assertEqual([r.passed for r in results], [True, True, False])
        with self.assertRaises(HTTPException) as error:
            await execute_in_sandbox("nonsense", "unknown", cases)
        self.assertEqual(error.exception.status_code, 422)

    def test_profiler(self):
        self.assertEqual(generate_benchmark_input(3, "prob_max_subarray"), "-9,-8,-7")
        points = profile_solution(GO, "prob_max_subarray", "golang")["benchmarks"]
        self.assertEqual(len(points), 5)
        self.assertTrue(all(p["time_ms"] >= 0 for p in points))
