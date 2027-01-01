"""Compare submissions with curated references for the same challenge and language."""

from __future__ import annotations

import ast
import json
import keyword
from bisect import bisect_right
from difflib import SequenceMatcher
from pathlib import Path
import re

# ═══════════════════════════════════════════════════════════════════════
# 1. Corpus of Known LLM-Generated Solutions (RAG Knowledge Base)
# ═══════════════════════════════════════════════════════════════════════
CANONICAL_LLM_CORPUS: dict[str, list[dict[str, str]]] = {
    "prob_two_sum": [
        {
            "source": "GPT-4o Standard",
            "language": "python",
            "code": """
# Time Complexity: O(n)
# Space Complexity: O(n)
def two_sum(nums, target):
    seen = {}
    for i, num in enumerate(nums):
        complement = target - num
        if complement in seen:
            return [seen[complement], i]
        seen[num] = i
    return []
""",
        },
        {
            "source": "Claude 3.5 Sonnet",
            "language": "python",
            "code": """
import sys

def solve():
    lines = sys.stdin.read().strip().split('\\n')
    nums = [int(x) for x in lines[0].split(',')]
    target = int(lines[1])
    lookup = {}
    for idx, val in enumerate(nums):
        diff = target - val
        if diff in lookup:
            print(f"{lookup[diff]},{idx}")
            return
        lookup[val] = idx

if __name__ == '__main__':
    solve()
""",
        },
        {
            "source": "DeepSeek-Coder Brute Force",
            "language": "python",
            "code": """
def solve():
    import sys
    data = sys.stdin.read().split()
    nums = list(map(int, data[0].split(',')))
    target = int(data[1])
    n = len(nums)
    for i in range(n):
        for j in range(i + 1, n):
            if nums[i] + nums[j] == target:
                print(f"{i},{j}")
                return
""",
        },
        {
            "source": "Copilot JS Idiom",
            "language": "javascript",
            "code": """
const fs = require('fs');
const [rawNums, rawTarget] = fs.readFileSync(0, 'utf-8').trim().split('\\n');
const nums = rawNums.split(',').map(Number);
const target = Number(rawTarget);
const map = new Map();
for (let i = 0; i < nums.length; i++) {
    const complement = target - nums[i];
    if (map.has(complement)) {
        console.log(`${map.get(complement)},${i}`);
        process.exit(0);
    }
    map.set(nums[i], i);
}
""",
        },
    ],
    "prob_valid_palindrome": [
        {
            "source": "GPT-4o Two-Pointer",
            "language": "python",
            "code": """
# Two-pointer approach for palindrome validation
def is_palindrome(s: str) -> bool:
    left, right = 0, len(s) - 1
    while left < right:
        while left < right and not s[left].isalnum():
            left += 1
        while left < right and not s[right].isalnum():
            right -= 1
        if s[left].lower() != s[right].lower():
            return False
        left += 1
        right -= 1
    return True
""",
        },
        {
            "source": "Claude 3.5 Sonnet Regex Filter",
            "language": "python",
            "code": """
import sys
import re

def solve():
    raw = sys.stdin.read().strip()
    clean = re.sub(r'[^a-zA-Z0-9]', '', raw).lower()
    print('true' if clean == clean[::-1] else 'false')

if __name__ == '__main__':
    solve()
""",
        },
    ],
}


# ═══════════════════════════════════════════════════════════════════════
# 2. AST-Based Structural Normalizer & Semantic Vectorizer
# ═══════════════════════════════════════════════════════════════════════
class PythonASTNormalizer(ast.NodeTransformer):
    """
    Transforms arbitrary Python code into an isomorphic AST structure:
    - Renames user variables to normalized VAR_0, VAR_1...
    - Renames user functions to FUNC_0, FUNC_1...
    - Preserves control-flow grammar, loops, conditionals, and operators.
    """
    def __init__(self):
        self.var_map: dict[str, str] = {}
        self.func_map: dict[str, str] = {}
        self.counter = 0

    def visit_Name(self, node: ast.Name) -> ast.Name:
        # Preserve standard builtins
        builtins = {
            "print", "range", "len", "enumerate", "int", "str", "float",
            "list", "dict", "set", "map", "filter", "min", "max", "sum",
            "True", "False", "None", "sys", "open", "abs",
        }
        if node.id not in builtins:
            if node.id not in self.var_map:
                self.var_map[node.id] = f"V{self.counter}"
                self.counter += 1
            node.id = self.var_map[node.id]
        return node

    def visit_FunctionDef(self, node: ast.FunctionDef) -> ast.FunctionDef:
        if node.name not in self.func_map:
            self.func_map[node.name] = f"FUNC_{len(self.func_map)}"
        node.name = self.func_map[node.name]
        self.generic_visit(node)
        return node


# Short algorithm references, separate from attributed examples above.
_REFERENCES = {
    "prob_two_sum": {
        "cpp": "vector<int> solve(vector<int>& nums,int target){unordered_map<int,int> seen; for(int i=0;i<nums.size();i++){int d=target-nums[i]; if(seen.count(d)) return {seen[d],i}; seen[nums[i]]=i;} return {};}",
    },
    "prob_valid_palindrome": {
        "javascript": "function valid(s){const clean=s.toLowerCase().replace(/[^a-z0-9]/g,'');return clean===clean.split('').reverse().join('');}",
        "cpp": "bool valid(string s){int l=0,r=s.size()-1;while(l<r){if(!isalnum(s[l])) l++; else if(!isalnum(s[r])) r--; else if(tolower(s[l++])!=tolower(s[r--])) return false;}return true;}",
    },
    "prob_longest_substring": {
        "python": """def longest(s):
    last = {}
    start = best = 0
    for i, c in enumerate(s):
        start = max(start, last.get(c, -1) + 1)
        last[c] = i
        best = max(best, i - start + 1)
    return best""",
        "javascript": "function longest(s){const seen=new Map();let l=0,best=0;for(let r=0;r<s.length;r++){if(seen.has(s[r])) l=Math.max(l,seen.get(s[r])+1);seen.set(s[r],r);best=Math.max(best,r-l+1);}return best;}",
        "cpp": "int longest(string s){unordered_map<char,int> seen;int l=0,best=0;for(int r=0;r<s.size();r++){if(seen.count(s[r])) l=max(l,seen[s[r]]+1);seen[s[r]]=r;best=max(best,r-l+1);}return best;}",
    },
    "prob_max_subarray": {
        "python": """def solve(nums):
    cur = best = nums[0]
    for n in nums[1:]:
        cur = max(n, cur + n)
        best = max(best, cur)
    return best""",
        "javascript": "function solve(nums){let cur=nums[0],best=cur;for(let i=1;i<nums.length;i++){cur=Math.max(nums[i],cur+nums[i]);best=Math.max(best,cur);}return best;}",
        "cpp": "int solve(vector<int>& nums){int cur=nums[0],best=cur;for(int i=1;i<nums.size();i++){cur=max(nums[i],cur+nums[i]);best=max(best,cur);}return best;}",
    },
}
for _problem, _variants in _REFERENCES.items():
    for _language, _code in _variants.items():
        CANONICAL_LLM_CORPUS.setdefault(_problem, []).append(
            {"source": "Algorithm reference", "language": _language, "code": _code}
        )

_RESERVED = set("""
if else switch case default for while break do continue return true false null nil
try catch finally throw throws new this super class interface extends implements
public private protected final static abstract package import export from const
let var function async await typeof instanceof in of void delete yield enum
func range go defer chan select type struct map make append len cap fmt
int int32 int64 float float64 double bool boolean char string byte rune long short
unsigned signed using namespace std include template auto vector unordered_map
unordered_set pair size_t cin cout endl stringstream String Integer List ArrayList
HashMap Map Set Math System Arrays Array Object Number console
""".split())
_TOKEN = re.compile(
    r"""//[^\n]*|/\*[\s\S]*?\*/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`[^`]*`|[a-zA-Z_$][\w$]*|\d+|[^\s]"""
)


def _normalize_identifiers(code):
    identifiers = {}
    tokens = []
    for match in _TOKEN.finditer(code):
        token = match.group()
        if token.startswith(("//", "/*")):
            continue
        if token not in _RESERVED and re.match(r"[a-zA-Z_$]", token):
            token = identifiers.setdefault(token, f"ID_{len(identifiers)}")
        tokens.append(token)
    return " ".join(tokens)


def normalize_code(code: str, language: str = "python") -> str:
    """Normalize code to its canonical structural representation."""
    lang = language.lower()
    if lang in ["python", "python3", "py"]:
        try:
            tree = ast.parse(code)
            normalized_tree = PythonASTNormalizer().visit(tree)
            return ast.unparse(normalized_tree)
        except Exception:
            pass

    if lang in {"javascript", "js", "node", "nodejs", "cpp", "c++", "cxx", "java", "go", "golang"}:
        return _normalize_identifiers(code)

    stripped = re.sub(r"//.*|/\*[\s\S]*?\*/|#.*", "", code)
    # Normalize variable identifiers while keeping keywords
    tokens = re.findall(r"[A-Za-z_]\w+|[0-9]+|[^\s\w]", stripped)
    return " ".join(tokens)


# The editor and standalone backend ship the same templates (checked in tests).
_STARTERS = json.loads(Path(__file__).with_name("starter-code.json").read_text())
_PY_TOKEN = re.compile(r"""\#[^\n]*|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|[A-Za-z_]\w*|\d+|[^\s]""")
_KEYWORDS = _RESERVED | set(keyword.kwlist)


def _tokens(code, language):
    pattern = _PY_TOKEN if language == "python" else _TOKEN
    comments = ("#",) if language == "python" else ("//", "/*")
    return [m for m in pattern.finditer(code) if not m.group().startswith(comments)]


def _comparison_tokens(code, language, starter_lines, gap):
    matches = _tokens(code, language)
    values = [m.group() for m in matches]
    identifiers = {}
    tokens, locations = [], []
    i = 0
    while i < len(values):
        # Match whole starter lines by tokens, including wrapped or reindented lines.
        size = 0
        for line in starter_lines.get(values[i], []):
            end = i + len(line)
            if values[i:end] != line:
                continue
            # A lone brace or return can also be part of an independently written expression.
            if len(line) < 4:
                starts_line = i == 0 or "\n" in code[matches[i-1].end():matches[i].start()]
                ends_line = end == len(values) or "\n" in code[matches[end-1].end():matches[end].start()]
                if not (starts_line and ends_line):
                    continue
            size = len(line)
            break
        if size:
            if not tokens or tokens[-1] is not gap:
                tokens.append(gap)
                locations.append(None)
            i += size
            continue
        value = values[i]
        if value.isidentifier() and value not in _KEYWORDS:
            value = identifiers.setdefault(value, ("identifier", len(identifiers)))
        tokens.append(value)
        locations.append(matches[i].span())
        i += 1
    return tokens, locations


def _excerpt(code, offsets, lines, start, size):
    begin, end = offsets[start][0], offsets[start + size - 1][1]
    start_line = bisect_right(lines, begin)
    end_line = bisect_right(lines, end - 1)
    return {"start_line": start_line, "start_column": begin - lines[start_line - 1] + 1,
            "end_line": end_line, "end_column": end - lines[end_line - 1],
            "text": code[begin:end][:1200], "truncated": end - begin > 1200}


class AntiCheatService:
    def evaluate_submission(self, problem_id, source_code, language, telemetry=None):
        entries = [e for e in CANONICAL_LLM_CORPUS.get(problem_id, []) if e["language"] == language]
        report = {"version": 2, "reference_count": len(entries), "highest_similarity_pct": 0,
                  "matched_source": None, "spans": [], "paste_count": (telemetry or {}).get("paste_count")}
        if not entries:
            return report
        starter = _STARTERS["problems"].get(problem_id, {}).get(language, _STARTERS["generic"].get(language, ""))
        starter_lines = {}
        for line in starter.splitlines():
            values = [m.group() for m in _tokens(line, language)]
            if values:
                starter_lines.setdefault(values[0], []).append(values)
        for variants in starter_lines.values():
            variants.sort(key=len, reverse=True)
        gap = object()
        source, offsets = _comparison_tokens(source_code, language, starter_lines, gap)
        source_size = len(source) - source.count(gap)
        if not source_size:
            return report
        source_lines = [0, *(m.end() for m in re.finditer("\n", source_code))]
        for entry in entries:
            ref = entry["code"]
            ref_gap = object()
            tokens, positions = _comparison_tokens(ref, language, starter_lines, ref_gap)
            blocks = SequenceMatcher(None, source, tokens, autojunk=False).get_matching_blocks()
            spans = [b for b in blocks if b.size >= 8]
            total = source_size + len(tokens) - tokens.count(ref_gap)
            coverage = round(200 * sum(b.size for b in spans) / total, 1)
            if not spans or coverage < 60 or coverage <= report["highest_similarity_pct"]:
                continue
            ref_lines = [0, *(m.end() for m in re.finditer("\n", ref))]
            report.update(highest_similarity_pct=coverage, matched_source=entry["source"],
                          spans=[{"submission": _excerpt(source_code, offsets, source_lines, b.a, b.size),
                                  "reference": _excerpt(ref, positions, ref_lines, b.b, b.size)}
                                 for b in sorted(spans, key=lambda b: -b.size)[:3]])
        return report


anti_cheat_service = AntiCheatService()
