import unittest
import uuid

from fastapi.testclient import TestClient

from app.main import app


class PracticeTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)
        self.headers = {"Authorization": f"Bearer dev_practice_{uuid.uuid4().hex}"}
        self.client.get("/api/problems/prob_two_sum").raise_for_status()

    def submit(self, code):
        response = self.client.post("/api/submissions", headers=self.headers, json={
            "problem_id": "prob_two_sum", "language": "python", "source_code": code,
        })
        response.raise_for_status()
        return response.json()

    def test_solved_survives_later_failure_and_cases_stay_private(self):
        solution = """nums = list(map(int, input().split(',')))
target = int(input())
for i, n in enumerate(nums):
    if target - n in nums[i+1:]:
        print(i, nums.index(target - n, i+1), sep=',')
        break
"""
        self.assertEqual(self.submit(solution)["status"], "accepted")
        failed = self.submit("print('error')")
        self.assertEqual(failed["status"], "wrong_answer")
        path = "/api/submissions/practice?problem_id=prob_two_sum"
        saved = self.client.get(path, headers=self.headers).json()
        entry, = saved["entries"]
        self.assertEqual(entry["attempts"], 2)
        self.assertTrue(entry["solved"])
        self.assertEqual(entry["last_status"], "wrong_answer")
        self.assertEqual(saved["latest_result"]["submission_id"], failed["submission_id"])
        for result in (failed, saved["latest_result"]):
            cases = result["test_results"]
            self.assertEqual(cases[1]["expected_output"], "1,2")
            self.assertEqual(cases[1]["actual_output"], "error")
            self.assertTrue(cases[2]["is_hidden"])
            for field in ("input", "expected_output", "actual_output"):
                self.assertFalse(cases[2][field])
        other = {"Authorization": f"Bearer dev_other_{uuid.uuid4().hex}"}
        self.assertEqual(self.client.get(path, headers=other).json()["entries"], [])
        response = self.client.get("/api/submissions/" + failed["submission_id"], headers=other)
        self.assertEqual(response.status_code, 404)
