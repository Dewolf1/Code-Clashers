#!/usr/bin/env bash
# ═══════════════════════════════════════════════════════════════════
# Clash of Codes — Comprehensive Test Suite Runner
# Executes backend service tests, router integration tests, and
# frontend tests, typecheck, and production build verification.
# ═══════════════════════════════════════════════════════════════════

set -e

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKEND_DIR="$ROOT_DIR/backend"
FRONTEND_DIR="$ROOT_DIR/frontend"

echo "=================================================================="
echo "⚔️  CLASH OF CODES — FULL SYSTEM TEST SUITE"
echo "=================================================================="

# ── 1. Backend Service & Router Tests ──────────────────────────────
echo ""
echo "▶ Running Backend Tests (Services & FastAPI TestClient Routers)..."
export PYTHONPATH="$BACKEND_DIR"

if [ -f "$BACKEND_DIR/.venv/bin/python3" ]; then
    PYTHON_BIN="$BACKEND_DIR/.venv/bin/python3"
else
    PYTHON_BIN="python3"
fi

if ! TEST_OUTPUT=$(MOCK_MEMORY_ONLY=true "$PYTHON_BIN" -m unittest discover "$BACKEND_DIR/tests" -v 2>&1); then
    printf '%s\n' "$TEST_OUTPUT"
    exit 1
fi
printf '%s\n' "$TEST_OUTPUT"
TEST_COUNT=$(printf '%s\n' "$TEST_OUTPUT" | sed -nE 's/^Ran ([0-9]+) tests?.*/\1/p' | tail -n 1)
TEST_COUNT=${TEST_COUNT:-unknown}

echo ""
echo "✅ All $TEST_COUNT backend unit & integration tests PASSED!"

# ── 2. Frontend Tests & Typecheck ────────────────────────────────
echo ""
echo "▶ Running Frontend Tests & Typecheck..."

cd "$FRONTEND_DIR"

if ! npm test 2>&1; then
    printf '%s\n' "❌ Frontend tests FAILED"
    exit 1
fi
echo "✅ Frontend tests PASSED"

if ! npm run typecheck 2>&1; then
    printf '%s\n' "❌ Frontend typecheck FAILED"
    exit 1
fi
echo "✅ Frontend typecheck PASSED"

# ── 3. Frontend Turbopack Build Verification ───────────────────────
echo ""
echo "▶ Running Frontend Build & Typecheck (Next.js 16 + Turbopack)..."
npm run build

echo ""
echo "✅ Frontend production build PASSED with 0 errors!"

echo ""
echo "=================================================================="
echo "🎉 ALL TESTS PASSED: $TEST_COUNT BACKEND TESTS & FRONTEND BUILD VERIFIED!"
echo "=================================================================="

