const TWO_SUM = {
  title: "Two Sum Outpost",
  problemId: "prob_two_sum",
  objective: "Return the indices of two numbers that add up to the target.",
  source: `function twoSum(nums, target) {
  const seen = new Map();
  for (const [i, value] of nums.entries()) {
    const other = target - value;
    if (seen.has(other)) return [seen.get(other), i];
    seen.set(value, i);
  }
}`,
  cases: [
    { args: [[2, 7, 11, 15], 9], expected: [0, 1] },
    { args: [[3, 2, 4], 6], expected: [1, 2] },
    { args: [[3, 3], 6], expected: [0, 1] },
  ],
  solve(nums, target) {
    const seen = new Map();
    for (const [i, value] of nums.entries()) {
      const other = target - value;
      if (seen.has(other)) return [seen.get(other), i];
      seen.set(value, i);
    }
  },
};

const PALINDROME = {
  title: "Palindrome Keep",
  problemId: "prob_valid_palindrome",
  objective: "Check whether the phrase reads the same backward after ignoring spaces and punctuation.",
  source: `function isPalindrome(value) {
  const clean = value.toLowerCase().replace(/[^a-z0-9]/g, "");
  return clean === [...clean].reverse().join("");
}`,
  cases: [
    { args: ["Never odd or even"], expected: true },
    { args: ["Clash of Codes"], expected: false },
    { args: ["A man, a plan, a canal: Panama"], expected: true },
  ],
  solve(value) {
    const clean = value.toLowerCase().replace(/[^a-z0-9]/g, "");
    return clean === [...clean].reverse().join("");
  },
};

export const trainingLessons = { 1: TWO_SUM, 2: PALINDROME };

export const trainingWar = {
  war_id: "guided_training",
  clan_a_id: "training_ember",
  clan_b_id: "training_azure",
  clan_a_name: "Ember Vanguard",
  clan_b_name: "Azure Guard",
  status: "battle",
  problems: [
    { title: "Ember Gate", assigned_to_clan: "training_ember", slot_position: 1, defense_traps: [] },
    { title: "Forge Tower", assigned_to_clan: "training_ember", slot_position: 2, defense_traps: [] },
    ...Object.entries(trainingLessons).map(([slot, lesson]) => ({
      title: lesson.title,
      problem_id: lesson.problemId,
      assigned_to_clan: "training_azure",
      slot_position: Number(slot),
      defense_traps: [],
    })),
  ],
  attacks: [],
};

export function runTrainingCase(lesson, testCase) {
  const actual = JSON.stringify(lesson.solve(...testCase.args));
  const expected = JSON.stringify(testCase.expected);
  return { actual, expected, passed: actual === expected };
}

export function runTrainingAttack(lesson) {
  const passed = lesson.cases.filter((testCase) => runTrainingCase(lesson, testCase).passed).length;
  const total = lesson.cases.length;
  const stars = passed === total ? 3 : passed / total >= 0.5 ? 1 : 0;
  return { passed, total, stars, destruction: Math.round(passed / total * 100) };
}
