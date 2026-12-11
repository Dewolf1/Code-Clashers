import assert from "node:assert/strict";
import test from "node:test";
import { runTrainingAttack, runTrainingCase, trainingLessons, trainingWar } from "../src/lib/training.js";

test("each enemy base has a working sample and a matching training attack", () => {
  const enemies = trainingWar.problems.filter((base) => base.assigned_to_clan === trainingWar.clan_b_id);
  assert.equal(enemies.length, 2);
  for (const base of enemies) {
    const lesson = trainingLessons[base.slot_position];
    assert.equal(base.problem_id, lesson.problemId);
    for (const input of lesson.cases) {
      assert.equal(runTrainingCase(lesson, input).actual, JSON.stringify(input.expected));
    }
    assert.deepEqual(runTrainingAttack(lesson), { passed: 3, total: 3, stars: 3, destruction: 100 });
  }
});
