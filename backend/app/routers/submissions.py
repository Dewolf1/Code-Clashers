"""Code Submissions & Test Runner Router."""

from __future__ import annotations

import asyncio
from datetime import datetime, timezone
import os
import re
import shutil
import subprocess
from app.services.go_runner import build_go, go_limits
import sys
import tempfile
import time
import uuid
from fastapi import APIRouter, Depends, HTTPException, Request, Response, status

from app.config import settings
from app.models.schemas import (
    CustomRunRequest,
    CustomRunResponse,
    IntegrityReport,
    PracticeProgress,
    PracticeProgressEntry,
    ProfileRequest,
    SubmissionCreate,
    SubmissionResponse,
    SubmissionStatus,
    TestResult,
)
from app.services.anti_cheat import anti_cheat_service
from app.services.elo import build_default_user_profile
from app.services.judge0 import judge0_client
from app.services.spells import resolve_effects
from app.services.profiler import profile_solution
from app.services.war_engine import war_engine
from app.utils.auth import get_current_user, get_explicit_user
from app.utils.firebase_admin import get_db, run_atomic
from app.utils.rate_limiter import run_limiter, submit_limiter

router = APIRouter()


def _set_resource_limits(is_java: bool = False):
    """POSIX resource quota: 256MB memory limit & max processes."""
    if sys.platform != "linux":
        return
    try:
        import resource
        if not is_java:
            MEM_LIMIT = 256 * 1024 * 1024  # 256 MB Virtual Memory limit
            resource.setrlimit(resource.RLIMIT_AS, (MEM_LIMIT, MEM_LIMIT))
        resource.setrlimit(resource.RLIMIT_NPROC, (50, 50))
    except Exception:
        pass



@router.post("/custom-run", response_model=CustomRunResponse)
async def run_custom_test(
    request: Request,
    payload: CustomRunRequest,
    _rate: int = Depends(run_limiter.dependency()),
):
    """
    Execute code against user-provided custom input.
    Sandbox test only; does NOT count towards clan war attacks or user ELO.
    """
    timeout_s = max(0.5, payload.time_limit_ms / 1000.0)
    lang = payload.language.lower().strip()
    t0 = time.perf_counter()
    preexec = _set_resource_limits if sys.platform == "linux" else None

    try:
        if lang in ["python", "python3", "py"]:
            with tempfile.NamedTemporaryFile("w", suffix=".py", encoding="utf-8", delete=False) as f:
                f.write(payload.source_code)
                py_file = f.name
            try:
                proc = subprocess.run(
                    [sys.executable, py_file],
                    input=payload.custom_input.encode("utf-8"),
                    capture_output=True,
                    timeout=timeout_s,
                    preexec_fn=preexec,
                )
            finally:
                if os.path.exists(py_file):
                    os.remove(py_file)

        elif lang in ["javascript", "js", "node", "nodejs"]:
            node_bin = shutil.which("node") or "node"
            with tempfile.NamedTemporaryFile("w", suffix=".js", encoding="utf-8", delete=False) as f:
                f.write(payload.source_code)
                js_file = f.name
            try:
                proc = subprocess.run(
                    [node_bin, js_file],
                    input=payload.custom_input.encode("utf-8"),
                    capture_output=True,
                    timeout=timeout_s,
                    preexec_fn=preexec,
                )
            finally:
                if os.path.exists(js_file):
                    os.remove(js_file)

        elif lang in ["cpp", "c++", "cxx"]:
            with tempfile.TemporaryDirectory() as td:
                src_file = os.path.join(td, "solution.cpp")
                bin_file = os.path.join(td, "solution")
                with open(src_file, "w", encoding="utf-8") as f:
                    f.write(payload.source_code)
                c_proc = subprocess.run(
                    ["g++", "-O2", "-std=c++17", src_file, "-o", bin_file],
                    capture_output=True,
                    timeout=8.0,
                    preexec_fn=preexec,
                )
                if c_proc.returncode != 0:
                    dur_ms = int((time.perf_counter() - t0) * 1000)
                    return CustomRunResponse(
                        error=c_proc.stderr.decode("utf-8", errors="replace").strip(),
                        duration_ms=dur_ms,
                        status="error",
                    )
                proc = subprocess.run(
                    [bin_file],
                    input=payload.custom_input.encode("utf-8"),
                    capture_output=True,
                    timeout=timeout_s,
                    preexec_fn=preexec,
                )

        elif lang in ["java"]:
            match = re.search(r"public\s+class\s+(\w+)", payload.source_code)
            class_name = match.group(1) if match else "Solution"
            with tempfile.TemporaryDirectory() as td:
                src_file = os.path.join(td, f"{class_name}.java")
                with open(src_file, "w", encoding="utf-8") as f:
                    f.write(payload.source_code)
                c_proc = subprocess.run(
                    ["javac", src_file],
                    capture_output=True,
                    timeout=10.0,
                    preexec_fn=(lambda: _set_resource_limits(is_java=True)) if sys.platform == "linux" else None,
                )
                if c_proc.returncode != 0:
                    dur_ms = int((time.perf_counter() - t0) * 1000)
                    return CustomRunResponse(
                        error=c_proc.stderr.decode("utf-8", errors="replace").strip(),
                        duration_ms=dur_ms,
                        status="error",
                    )
                proc = subprocess.run(
                    ["java", "-Xmx256m", "-Xms32m", "-Xss512k", "-cp", td, class_name],
                    input=payload.custom_input.encode("utf-8"),
                    capture_output=True,
                    timeout=timeout_s,
                    preexec_fn=(lambda: _set_resource_limits(is_java=True)) if sys.platform == "linux" else None,
                )

        elif lang in ["go", "golang"]:
            # Go reserves large virtual address spaces — skip RLIMIT_AS (like Java).
            go_bin = shutil.which("go") or "/usr/bin/go"
            with tempfile.TemporaryDirectory() as td:
                src_file = os.path.join(td, "main.go")
                with open(src_file, "w", encoding="utf-8") as f:
                    f.write(payload.source_code)
                go_env = {
                    **os.environ,
                    "GOCACHE": os.path.join(td, ".gocache"),
                    "GOPATH": os.path.join(td, ".gopath"),
                }
                proc = subprocess.run(
                    [go_bin, "run", src_file],
                    input=payload.custom_input.encode("utf-8"),
                    capture_output=True,
                    timeout=max(timeout_s, 10.0),  # Go compile + run needs more time
                    env=go_env,
                    # No preexec memory limit — Go runtime needs large virtual AS
                )

        else:
            return CustomRunResponse(
                output="",
                error=f"Language '{payload.language}' is not supported. Supported: python, javascript, cpp, java, go",
                duration_ms=0,
                status="error",
            )

        dur_ms = max(1, int((time.perf_counter() - t0) * 1000))

        if proc.returncode == -9:
            err = "Memory Limit Exceeded (256MB)"
            out = ""
            status_str = "error"
        elif proc.returncode == -11:
            err = "Runtime Error (Segmentation Fault)"
            out = ""
            status_str = "error"
        else:
            out = proc.stdout.decode("utf-8", errors="replace").strip()
            err = proc.stderr.decode("utf-8", errors="replace").strip()
            status_str = "success" if proc.returncode == 0 else "error"

        return CustomRunResponse(
            output=out,
            error=err,
            duration_ms=dur_ms,
            status=status_str,
        )
    except subprocess.TimeoutExpired:
        dur_ms = int(timeout_s * 1000)
        return CustomRunResponse(
            output="",
            error=f"Time Limit Exceeded: code ran longer than {payload.time_limit_ms}ms limit",
            duration_ms=dur_ms,
            status="timeout",
        )
    except Exception as exc:
        dur_ms = max(1, int((time.perf_counter() - t0) * 1000))
        return CustomRunResponse(output="", error=str(exc), duration_ms=dur_ms, status="error")


@router.post("/profile")
async def profile_code(payload: ProfileRequest):
    """
    Benchmark code execution across scaling input sizes (N = 100 to 5000)
    to empirically estimate algorithmic Big-O time complexity.
    """
    return profile_solution(payload.source_code, payload.problem_id, payload.language)


def _run_subprocess_test(
    cmd: list[str],
    inp: str,
    exp: str,
    timeout_s: float,
    idx: int,
    is_java: bool = False,
    runtime_limits=None,
) -> tuple[TestResult, int]:
    """Execute a single test case command and return TestResult and duration_ms."""
    t0 = time.perf_counter()
    preexec = runtime_limits or ((lambda: _set_resource_limits(is_java=is_java)) if sys.platform == "linux" else None)
    try:
        proc = subprocess.run(
            cmd,
            input=inp.encode("utf-8"),
            capture_output=True,
            timeout=timeout_s,
            preexec_fn=preexec,
        )
        duration_ms = max(1, int((time.perf_counter() - t0) * 1000))

        if proc.returncode == 0:
            actual = proc.stdout.decode("utf-8", errors="replace").strip()
            passed = (actual == exp.strip())
            return TestResult(
                test_case_index=idx,
                passed=passed,
                verdict=SubmissionStatus.ACCEPTED if passed else SubmissionStatus.WRONG_ANSWER,
                actual_output=actual,
                time_ms=duration_ms,
                memory_kb=1024,
            ), duration_ms
        else:
            if proc.returncode == -9:
                actual = "Memory Limit Exceeded (256MB)"
            elif proc.returncode == -11:
                actual = "Runtime Error (Segmentation Fault)"
            else:
                err = proc.stderr.decode("utf-8", errors="replace").strip()
                out = proc.stdout.decode("utf-8", errors="replace").strip()
                actual = err if err else out

            return TestResult(
                test_case_index=idx,
                passed=False,
                verdict=SubmissionStatus.MLE if proc.returncode == -9 else SubmissionStatus.RUNTIME_ERROR,
                actual_output=actual,
                time_ms=duration_ms,
                memory_kb=1024,
            ), duration_ms

    except subprocess.TimeoutExpired:
        duration_ms = int(timeout_s * 1000)
        return TestResult(
            test_case_index=idx,
            passed=False,
            verdict=SubmissionStatus.TLE,
            actual_output=f"Time Limit Exceeded (>{int(timeout_s * 1000)}ms)",
            time_ms=duration_ms,
            memory_kb=1024,
        ), duration_ms
    except Exception as exc:
        duration_ms = max(1, int((time.perf_counter() - t0) * 1000))
        return TestResult(
            test_case_index=idx,
            passed=False,
            verdict=SubmissionStatus.RUNTIME_ERROR,
            actual_output=str(exc),
            time_ms=duration_ms,
            memory_kb=1024,
        ), duration_ms


async def execute_in_sandbox(
    source_code: str,
    language: str,
    test_cases: list[dict],
    time_limit_ms: int = 2000,
    memory_limit_kb: int = 262144,
) -> tuple[list[TestResult], int, int]:
    """
    Execute submission against test cases.
    Attempts Judge0 batch execution first; falls back to internal isolated subprocess executor.
    """
    total_time = 0
    total_mem = 1024
    results: list[TestResult] = []
    timeout_s = max(0.5, time_limit_ms / 1000.0)
    preexec = _set_resource_limits if sys.platform == "linux" else None

    # 1. Attempt Judge0 if alive
    try:
        batch_res = await judge0_client.submit_batch(
            source_code=source_code,
            language=language,
            test_cases=test_cases,
            time_limit=timeout_s,
            memory_limit=memory_limit_kb,
        )
        tokens = [item["token"] for item in batch_res if "token" in item]

        if len(tokens) == len(test_cases):
            for _ in range(10):
                await asyncio.sleep(0.4)
                poll_res = await judge0_client.get_batch(tokens)
                if len(poll_res) == len(test_cases) and all(2 < sub.get("status", {}).get("id", 1) <= 12 for sub in poll_res):
                    for idx, sub in enumerate(poll_res):
                        status_id = sub.get("status", {}).get("id", 3)
                        passed = status_id == 3
                        verdict = {
                            3: SubmissionStatus.ACCEPTED, 4: SubmissionStatus.WRONG_ANSWER,
                            5: SubmissionStatus.TLE, 6: SubmissionStatus.COMPILATION_ERROR,
                        }.get(status_id, SubmissionStatus.RUNTIME_ERROR)
                        actual_out = (sub.get("compile_output") or sub.get("stderr") or sub.get("stdout") or "").strip()
                        if verdict in (SubmissionStatus.ACCEPTED, SubmissionStatus.WRONG_ANSWER):
                            actual_out = (sub.get("stdout") or "").strip()
                        time_s = float(sub.get("time") or 0.0)
                        mem_kb = int(sub.get("memory") or 0)
                        dur_ms = int(time_s * 1000)
                        results.append(TestResult(
                            test_case_index=idx,
                            passed=passed,
                            verdict=verdict,
                            actual_output=actual_out,
                            time_ms=dur_ms,
                            memory_kb=mem_kb,
                        ))
                        total_time += dur_ms
                        total_mem = max(total_mem, mem_kb)
                    return results, total_time, total_mem
    except Exception:
        pass

    # 2. Subprocess Execution (Native isolated runner for Python, Node, C++, Java)
    lang = language.lower().strip()

    if lang in ("go", "golang") and not shutil.which("go"):
        raise HTTPException(422, "Go toolchain unavailable")
    # Compile once for the whole suite, including hidden traps.
    if lang in ["cpp", "c++", "cxx", "go", "golang"]:
        with tempfile.TemporaryDirectory() as td:
            src_file = os.path.join(td, "main.go" if lang in ("go", "golang") else "solution.cpp")
            bin_file = os.path.join(td, "solution")
            with open(src_file, "w", encoding="utf-8") as f:
                f.write(source_code)

            c_proc = build_go(src_file, bin_file) if lang in ("go", "golang") else subprocess.run(
                ["g++", "-O2", "-std=c++17", src_file, "-o", bin_file],
                capture_output=True,
                timeout=8.0,
                preexec_fn=preexec,
            )
            if c_proc.returncode != 0:
                compile_err = c_proc.stderr.decode("utf-8", errors="replace").strip()
                for idx in range(len(test_cases)):
                    results.append(TestResult(
                        test_case_index=idx,
                        passed=False,
                        verdict=SubmissionStatus.COMPILATION_ERROR,
                        actual_output=f"Compilation Error:\n{compile_err}",
                        time_ms=0,
                        memory_kb=0,
                    ))
                return results, 0, 0

            limits = go_limits() if lang in ("go", "golang") else None
            for idx, tc in enumerate(test_cases):
                inp = tc.get("input", "")
                exp = tc.get("expected_output", "").strip()
                tr, dur = _run_subprocess_test([bin_file], inp, exp, timeout_s, idx, runtime_limits=limits)
                results.append(tr)
                total_time += dur
            return results, total_time, total_mem

    # Java Handler: compile once, run java -cp
    if lang in ["java"]:
        match = re.search(r"public\s+class\s+(\w+)", source_code)
        class_name = match.group(1) if match else "Solution"
        with tempfile.TemporaryDirectory() as td:
            src_file = os.path.join(td, f"{class_name}.java")
            with open(src_file, "w", encoding="utf-8") as f:
                f.write(source_code)

            c_proc = subprocess.run(
                ["javac", src_file],
                capture_output=True,
                timeout=10.0,
                preexec_fn=(lambda: _set_resource_limits(is_java=True)) if sys.platform == "linux" else None,
            )
            if c_proc.returncode != 0:
                compile_err = c_proc.stderr.decode("utf-8", errors="replace").strip()
                for idx in range(len(test_cases)):
                    results.append(TestResult(
                        test_case_index=idx,
                        passed=False,
                        verdict=SubmissionStatus.COMPILATION_ERROR,
                        actual_output=f"Compilation Error:\n{compile_err}",
                        time_ms=0,
                        memory_kb=0,
                    ))
                return results, 0, 0

            for idx, tc in enumerate(test_cases):
                inp = tc.get("input", "")
                exp = tc.get("expected_output", "").strip()
                tr, dur = _run_subprocess_test(
                    ["java", "-Xmx256m", "-Xms32m", "-Xss512k", "-cp", td, class_name],
                    inp,
                    exp,
                    timeout_s,
                    idx,
                    is_java=True,
                )
                results.append(tr)
                total_time += dur
            return results, total_time, total_mem

    # Python Handler: write to temp file and run
    if lang in ["python", "python3", "py"]:
        with tempfile.NamedTemporaryFile("w", suffix=".py", encoding="utf-8", delete=False) as f:
            f.write(source_code)
            py_file = f.name
        try:
            for idx, tc in enumerate(test_cases):
                inp = tc.get("input", "")
                exp = tc.get("expected_output", "").strip()
                tr, dur = _run_subprocess_test([sys.executable, py_file], inp, exp, timeout_s, idx)
                results.append(tr)
                total_time += dur
            return results, total_time, total_mem
        finally:
            if os.path.exists(py_file):
                os.remove(py_file)

    # Node.js Handler: write to temp file and run
    if lang in ["javascript", "js", "node", "nodejs"]:
        node_bin = shutil.which("node") or "node"
        with tempfile.NamedTemporaryFile("w", suffix=".js", encoding="utf-8", delete=False) as f:
            f.write(source_code)
            js_file = f.name
        try:
            for idx, tc in enumerate(test_cases):
                inp = tc.get("input", "")
                exp = tc.get("expected_output", "").strip()
                tr, dur = _run_subprocess_test([node_bin, js_file], inp, exp, timeout_s, idx)
                results.append(tr)
                total_time += dur
            return results, total_time, total_mem
        finally:
            if os.path.exists(js_file):
                os.remove(js_file)

    raise HTTPException(422, "No verified runner is available for this language")


def resolve_war_target(war, user, uid, payload):
    """Resolve the selected enemy slot and check the current attack allowance."""
    war, _ = war_engine.update_war_lifecycle(war)
    if war["status"] != "battle":
        raise HTTPException(409, "This war is not accepting attacks")
    clan = war["clan_a_id"] if payload.war_id == "demo_war" else user.get("clan_id")
    if clan not in (war["clan_a_id"], war["clan_b_id"]):
        raise HTTPException(403, "Only participating clan members can attack")
    used = sum(attack["attacker_uid"] == uid for attack in war.get("attacks", []))
    if used >= settings.MAX_ATTACKS_PER_MEMBER:
        raise HTTPException(409, "You have used all of your attacks")
    target = next(
        (
            base for base in war.get("problems", [])
            if base["assigned_to_clan"] != clan
            and (payload.target_slot is None or base["slot_position"] == payload.target_slot)
            and base["problem_id"] == payload.problem_id
        ),
        None,
    )
    if target is None:
        raise HTTPException(404, "The selected enemy base is unavailable")
    return clan, target


@router.post("", response_model=SubmissionResponse, status_code=status.HTTP_201_CREATED)
async def submit_code(
    request: Request,
    payload: SubmissionCreate,
    current_user: dict = Depends(get_current_user),
    _rate: int = Depends(submit_limiter.dependency()),
):
    """
    Submit code for evaluation against all test cases.
    If submitted during an active war battle, records attack & stars for the clan.
    """
    db = get_db()
    uid = current_user["uid"]

    from app.routers.problems import ensure_seeded_problems
    ensure_seeded_problems()

    assignment = payload.review_assignment
    if assignment:
        from app.routers.wars import assigned_rematch
        if not payload.practice_retry or payload.war_id or payload.duel_id:
            raise HTTPException(400, "Assigned rematches require a practice retry")
        def check_assignment(read):
            ref, pins, _, task = assigned_rematch(db, read, assignment.war, assignment.clan, assignment.id, uid)
            if task["problem"] != payload.problem_id:
                raise HTTPException(409, "Choose the assigned challenge")
            return ref, pins, task
        run_atomic(db, lambda read, save: check_assignment(read))
    if payload.practice_retry and (payload.war_id or payload.duel_id):
        raise HTTPException(400, "Practice retries cannot target a match")
    if payload.duel_id:
        from app.routers.duels import check_game, record_duel, signal
        if payload.war_id:
            raise HTTPException(400, "Choose one match")
        check_game(db.collection("duels").document(payload.duel_id).get().to_dict(), uid, payload.problem_id)
    prob_doc = db.collection("problems").document(payload.problem_id).get()
    if not prob_doc.exists:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Problem not found")

    prob_data = prob_doc.to_dict()
    test_cases = list(prob_data.get("test_cases", []))
    if not test_cases:
        raise HTTPException(409, "This challenge does not have judge cases yet")
    time_limit_ms = prob_data.get("time_limit_ms", 2000)
    memory_limit_kb = prob_data.get("memory_limit_kb", 262144)

    min_star_pct = 0.50
    rage_active = False
    war_stars_added = None

    # If this is a clan war attack, inject defense traps & tactical spells
    if payload.war_id:
        from app.routers.wars import ensure_seeded_wars
        ensure_seeded_wars()
        war_doc = db.collection("wars").document(payload.war_id).get()
        if not war_doc.exists:
            raise HTTPException(404, "War not found")
        war_data = war_doc.to_dict()
        user = db.collection("users").document(uid).get().to_dict() or {}
        u_clan_id, target = resolve_war_target(war_data, user, uid, payload)
        target_slot = target["slot_position"]
        traps_to_inject = list(target.get("defense_traps", []))

        # Lock modifiers to the snapshot at judge start, even if another cast lands mid-run.
        effects = resolve_effects(war_data, u_clan_id, target_slot)
        time_limit_ms += effects["time_bonus"]
        min_star_pct = effects["minimum"]
        rage_active = effects["rage"]
        bypassed = traps_to_inject[:1] if effects["skip_trap"] else []
        if effects["skip_trap"]:
            traps_to_inject = traps_to_inject[1:]

        for trap in traps_to_inject:
            test_cases.append({
                "input": trap["input"],
                "expected_output": trap["expected_output"],
                "is_hidden": True,
                "trap_name": trap.get("trap_name", "Defense Trap"),
            })

    # Execute tests
    test_results, total_time, total_mem = await execute_in_sandbox(
        source_code=payload.source_code,
        language=payload.language,
        test_cases=test_cases,
        time_limit_ms=time_limit_ms,
        memory_limit_kb=memory_limit_kb,
    )

    passed_count = sum(1 for tr in test_results if tr.passed)
    total_count = len(test_cases)

    if passed_count == total_count and total_count > 0:
        status_enum = SubmissionStatus.ACCEPTED
    else:
        verdicts = {result.verdict for result in test_results}
        status_enum = next((verdict for verdict in (
            SubmissionStatus.COMPILATION_ERROR, SubmissionStatus.TLE,
            SubmissionStatus.MLE, SubmissionStatus.RUNTIME_ERROR,
        ) if verdict in verdicts), SubmissionStatus.WRONG_ANSWER)

    diagnostic = None
    if not payload.war_id:
        if status_enum == SubmissionStatus.COMPILATION_ERROR:
            diagnostic = next((tr.actual_output[:4000] for tr in test_results
                               if tr.verdict == SubmissionStatus.COMPILATION_ERROR and tr.actual_output), None)
        for result in test_results:
            case = test_cases[result.test_case_index]
            result.is_hidden = bool(case.get("is_hidden"))
            if result.is_hidden:
                result.actual_output = ""
            else:
                result.input = case["input"][:4000]
                result.expected_output = case["expected_output"][:4000]
                result.actual_output = result.actual_output[:4000]

    stars_earned, destruction_pct = war_engine.calculate_stars_and_destruction(
        passed_count=passed_count,
        total_count=total_count,
        total_time_ms=total_time,
        time_limit_ms=time_limit_ms,
        min_star_pct=min_star_pct,
        rage_active=rage_active,
    )

    sub_id = f"sub_{uuid.uuid4().hex[:12]}"
    now = datetime.now(timezone.utc)

    third_star_time_ms = round(time_limit_ms * (0.50 if rage_active else 0.40), 2)
    submission_record = {
        "submission_id": sub_id,
        "user_uid": uid,
        "problem_id": payload.problem_id,
        "war_id": payload.war_id,
        "practice_retry": payload.practice_retry,
        "duel_id": payload.duel_id,
        "language": payload.language,
        "source_code": payload.source_code,
        "status": status_enum.value,
        "test_results": [tr.model_dump() for tr in test_results],
        "stars_earned": stars_earned,
        "destruction_pct": destruction_pct,
        "total_time_ms": total_time,
        "total_memory_kb": total_mem,
        "submitted_at": now.isoformat(),
        "diagnostic": diagnostic,
    }

    # Compute the evaluation before committing the attack and submission together.
    telemetry_dict = payload.telemetry.model_dump() if payload.telemetry else {}
    integrity_report = IntegrityReport(**anti_cheat_service.evaluate_submission(
        problem_id=payload.problem_id,
        source_code=payload.source_code,
        language=payload.language,
        telemetry=telemetry_dict,
    ))

    def record(read, save):
        user_ref = db.collection("users").document(uid)
        profile = read(user_ref).to_dict() or build_default_user_profile(
            uid, current_user.get("name"), current_user.get("email", ""),
        )
        attack_entry = None
        if payload.war_id:
            war_ref = db.collection("wars").document(payload.war_id)
            war = read(war_ref).to_dict()
            if not war:
                raise HTTPException(404, "War not found")
            clan_id, target = resolve_war_target(war, profile, uid, payload)
            previous = war_engine.compute_war_stars_and_destruction(war)
            score_key = "clan_a_stars" if clan_id == war["clan_a_id"] else "clan_b_stars"
            attack_entry = {
                "attacker_uid": uid, "attacker_name": profile.get("username") or uid,
                "attacker_clan_id": clan_id, "problem_id": payload.problem_id,
                "target_position": target["slot_position"], "stars_earned": stars_earned,
                "language": payload.language,
                "destruction_pct": destruction_pct, "time_taken_ms": total_time,
                "submission_id": sub_id, "submitted_at": now.isoformat(),
            }
            from app.services.defense import trap_outcomes
            attack_entry["active_modifiers"] = [kind for kind, active in (
                ("time_warp", effects["time_bonus"]), ("rage", effects["rage"]),
                ("freeze", effects["skip_trap"]), ("defensive_wall", effects["minimum"] > 0.50),
            ) if active]
            attack_entry["trap_outcomes"] = trap_outcomes(
                bypassed, traps_to_inject, len(test_cases) - len(traps_to_inject), test_results)
            war["attacks"] = [*war.get("attacks", []), attack_entry]
            scores = war_engine.compute_war_stars_and_destruction(war)
            attack_entry["war_stars_added"] = scores[score_key] - previous[score_key]
            active = [entry for entry in war.get("active_attacks", []) if entry["attacker_uid"] != uid]
            exhausted = sum(hit["attacker_uid"] == uid for hit in war["attacks"]) >= settings.MAX_ATTACKS_PER_MEMBER
            for base in war["problems"]:
                claim = base.get("reservation")
                if claim and (base == target or (exhausted and claim["uid"] == uid)):
                    base.pop("reservation")
                    base["plan_version"] += 1
            save(war_ref, {**scores, "attacks": war["attacks"], "active_attacks": active,
                           "problems": war["problems"]})

        if assignment:
            ref, pins, task = check_assignment(read)
            if task["result"] is None:
                task["result"] = {key: submission_record[key] for key in
                                  ("submission_id", "status", "language", "stars_earned", "destruction_pct", "total_time_ms")}
                save(ref, {"pins": pins})
        participants = []
        if payload.duel_id:
            participants = record_duel(db, read, save, uid, payload, passed_count,
                                       status_enum == SubmissionStatus.ACCEPTED, sub_id)
        elif not payload.war_id and not payload.practice_retry and status_enum == SubmissionStatus.ACCEPTED:
            from app.routers.tournaments import record_sprint
            record_sprint(db, read, save, uid, payload.problem_id)

        added = attack_entry["war_stars_added"] if attack_entry else None
        save(db.collection("submissions").document(sub_id), {
            **submission_record, "war_stars_added": added, "third_star_time_ms": third_star_time_ms,
            "integrity": integrity_report.model_dump(),
        })
        if payload.practice_retry:
            return None, []
        save(user_ref, {
            **profile,
            "problems_solved": profile.get("problems_solved", 0) + int(status_enum == SubmissionStatus.ACCEPTED),
            "total_stars": profile.get("total_stars", 0) + stars_earned,
        })
        return attack_entry, participants

    attack_entry, participants = run_atomic(db, record)
    if participants:
        signal(*participants)
    if attack_entry:
        from app.routers.wars import publish_war_event

        war_stars_added = attack_entry["war_stars_added"]
        await publish_war_event(payload.war_id, {"type": "attack_result", "slot": attack_entry["target_position"],
                                          "stars": stars_earned, "timestamp": time.time()})

    return SubmissionResponse(
        submission_id=sub_id,
        user_uid=uid,
        problem_id=payload.problem_id,
        war_id=payload.war_id,
        language=payload.language,
        status=status_enum,
        test_results=test_results,
        stars_earned=stars_earned,
        destruction_pct=destruction_pct,
        total_time_ms=total_time,
        total_memory_kb=total_mem,
        submitted_at=now,
        integrity=integrity_report,
        war_stars_added=war_stars_added,
        third_star_time_ms=third_star_time_ms,
        diagnostic=diagnostic,
    )


def _practice_result(record):
    # Historical attempts did not store visibility. Keep their verdicts and omit case data.
    result = SubmissionResponse(**record)
    for case in result.test_results:
        if case.is_hidden is not False:
            case.actual_output = ""
            case.input = None
            case.expected_output = None
    return result


@router.get("/practice", response_model=PracticeProgress)
async def get_practice_progress(
    response: Response,
    problem_id: str | None = None,
    current_user: dict = Depends(get_explicit_user),
):
    """Summarize recorded practice submissions for the authenticated player."""
    response.headers["Cache-Control"] = "private, no-store"
    db = get_db()
    query = db.collection("submissions").where("user_uid", "==", current_user["uid"])
    progress = {}
    latest = {}
    for doc in query.stream():
        record = doc.to_dict()
        pid = record.get("problem_id")
        if not pid or record.get("war_id") or record.get("duel_id") or (problem_id and pid != problem_id):
            continue
        entry = progress.setdefault(pid, PracticeProgressEntry(problem_id=pid))
        entry.attempts += 1
        entry.solved = entry.solved or record["status"] == SubmissionStatus.ACCEPTED
        previous = latest.get(pid)
        if previous is None or str(record.get("submitted_at") or "") > str(previous.get("submitted_at") or ""):
            latest[pid] = record
            entry.last_status = SubmissionStatus(record["status"])
            stamp = record.get("submitted_at")
            entry.last_submitted_at = datetime.fromisoformat(stamp) if isinstance(stamp, str) else stamp

    return PracticeProgress(
        entries=list(progress.values()),
        latest_result=_practice_result(latest[problem_id]) if problem_id in latest else None,
    )


@router.get("/{submission_id}", response_model=SubmissionResponse)
async def get_submission(submission_id: str, response: Response, current_user: dict = Depends(get_explicit_user)):
    """Retrieve details of a specific submission."""
    response.headers["Cache-Control"] = "private, no-store"
    db = get_db()
    doc = db.collection("submissions").document(submission_id).get()
    if not doc.exists:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Submission not found")
    record = doc.to_dict()
    if record.get("user_uid") != current_user["uid"]:
        raise HTTPException(404, "Submission not found")
    return SubmissionResponse(**record) if record.get("war_id") else _practice_result(record)
