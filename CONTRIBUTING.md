# Contributing to Clash of Codes

Welcome! We appreciate bug reports, feature improvements, and pull requests from the community.

---

## 1. Finding an Available Issue

Browse [open unassigned issues](https://github.com/Dewolf1/Code-Clashers/issues?q=is%3Aopen+is%3Aissue+no%3Aassignee) to find something ready to pick up. Issues labeled `good first issue` or `bug` are great starting points.

Before writing code, please check the issue comments to confirm no one else is already working on it.

---

## 2. Claiming & Releasing Issues (`/assign` & `/unassign`)

Our repository includes an automated issue-assignment bot powered by GitHub Actions:

- **Self-assign an open unassigned issue:**
  Comment `/assign` on its own line:
  ```text
  /assign
  ```
- **2-Open-Issue Limit:**
  External contributors may hold at most **2 concurrent open assigned issues** at any time so issues remain active and accessible to other contributors. If you already have 2 open assigned issues, finish a PR or unassign one before claiming another.
- **Release an issue:**
  If you can no longer complete an issue, comment `/unassign` on its own line so someone else can take it:
  ```text
  /unassign
  ```
- **Maintainer Assignment Rules:**
  Only repository maintainers (`OWNER`, `MEMBER`, `COLLABORATOR`) can assign or unassign other contributors (`/assign @username`, `/unassign @username`) or override existing assignees. Maintainers are exempt from the 2-issue limit.

> [!NOTE]
> The bot only parses standalone `/assign` or `/unassign` command lines outside code blocks and quotes — mentioning `/assign` inside normal discussion sentences will not trigger assignment.

---

## 3. Running Tests & Builds Locally

Always verify the backend suite and the frontend tests, typecheck, and production build locally before opening a pull request.

### Backend Tests

```bash
cd backend
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
cd ..

MOCK_MEMORY_ONLY=true FASTAPI_DEBUG=true FIREBASE_PROJECT_ID="" PYTHONPATH=backend backend/.venv/bin/python3 -m unittest discover backend/tests -v
```

*(Note: Installing Go on your PATH ensures `TestGoSandbox` executes instead of skipping.)*

### Frontend Checks & Production Build

```bash
cd frontend
npm ci
npm test
npm run typecheck
npm run build
```

---

CI also runs `npm run lint` in `frontend/` on every pull request, but it is advisory only (`continue-on-error`) and does not block merging. Running it locally is still welcome.

---

## 4. Pull Request Guidelines & CI Checks

1. Fork the repository and create a focused branch from `main` (e.g. `fix/elo-floor` or `feat/sqlite-fallback`).
2. Keep changes scoped to the issue and add or update tests in `backend/tests/` for backend logic changes.
3. Reference the issue in your PR description (e.g. `Closes #10`) so GitHub closes it automatically on merge.

### Automated CI Policy

Every PR targeting `main` triggers `.github/workflows/ci.yml`:

| Job | Check | Policy | Notes |
|---|---|---|---|
| **`backend-tests`** | Python `3.13`, Go `1.23`, Node `20`, `bash -n`, all **48 `unittest` tests** | **Blocking** | Fails if any test fails or if any test is silently skipped |
| **`frontend-build`** | Next.js production build (`npm test`, `npm run typecheck`, `npm run build`) | **Blocking** | Must compile cleanly with zero build errors |
| **`frontend-build`** | ESLint (`npm run lint`) | **Advisory** | Logged in job summary (`continue-on-error: true`) while baseline React hook warnings are tracked separately |
