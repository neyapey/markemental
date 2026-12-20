# AGENTS.md

Working agreement for **markemental** (incremental modular markdown renderer, TypeScript, published to npm). It applies to humans and to AI agents alike.

Tags used below: **[agent]** items apply only to AI agents (humans skip them). **[person]** items are actions only a person can take; an agent must hand them over via ACTION NEEDED (§0.1) instead of doing them. Untagged items apply to everyone.

- **`SPEC.md` is the source of truth** for contracts, parsing rules, naming, layout, conformance and what is deliberately absent. Read it before changing code. This file never restates it; it only says *which sections to read* and *what process to follow*. If this file and SPEC disagree, SPEC wins and this file must be fixed.
- Every workflow section (§1 to §10, §12, §13) is a checklist with **Before**, **During** and **After** steps. Work top to bottom and skip nothing. If an item cannot be satisfied, stop and tell the person you are working with. §0 (ground rules), §11 (versions, changelog, tags) and §14 (quick reference) are rules and reference, not workflows.

---

## 0. Ground rules

### How agents are used in this project
- [ ] **[agent]** Agents are **interactive assistants**, always working with a person watching. No unattended, scheduled, background or bot-driven runs against this repo.
- [ ] **[agent]** Agents never merge, approve, release, or act on behalf of a maintainer. Maintainers review and decide by hand.
- [ ] **[agent]** An agent may **draft** text (commit messages, PR descriptions, review notes) and **prepare** local changes, but a person is the one who publishes anything to GitHub or npm.

### Push and publish are manual (2FA, no CI/CD publishing)
- [ ] **[agent]** The agent **never** runs `git push` (any form), `npm publish`, `npm login`, `npm deprecate`, `npm dist-tag`, or any `gh` command that writes to GitHub (`gh pr create/merge/review/comment/edit/close`, `gh issue create/comment/close`, `gh release create`, non-GET `gh api`).
- [ ] **[agent]** Read-only `gh` commands and local checkouts are allowed: `gh pr view`, `gh pr diff`, `gh pr checks`, `gh issue view`, `gh pr checkout` (which only creates a local branch).
- [ ] **[agent]** Whenever a push or publish is needed, the agent **stops and notifies** using the block in §0.1. It does not continue as if the step had happened.
- [ ] Never commit secrets, `.env*`, npm tokens or OTP codes. `dist/` and `node_modules/` are gitignored; never commit them.
- [ ] Versions, changelog and tags follow §11. Only the maintainer-requested release commit (§12) changes `version`.
- [ ] No new dependency of any kind (runtime or dev) without maintainer approval (§6). The package has **zero runtime dependencies**; adding one is exceptional.
- [ ] Toolchain needs Node 22+; the published package must keep running on Node 18+ (`engines`).
- [ ] Keep scratch, benchmark and temporary files in the project's gitignored `temp/` folder, not `/tmp` or other system temp locations. Never commit `temp/`.

### 0.1 Notification format ([agent] to [person])

When a push, tag push or publish is required, end the message with this block, filled in, and wait:

```text
ACTION NEEDED (manual, needs your 2FA)
What:    <push branch | push main | push tag | npm publish>
Why:     <one line>
State:   <branch, HEAD short sha, working tree clean: yes/no, npm run check: green/red>
Run:
  <exact command(s)>
After:   <what to verify, e.g. CI green, npm view markemental version>
```

Triggers for the block: commits are ready to share, a release is prepared, a PR branch needs updating, a tag was created.

### Remotes
- [ ] `<base>` in the commands below means the remote that points at the main repository (`neyapey/markemental`):
  - **Maintainers** (direct access): `<base>` = `origin`.
  - **Contributors** (fork): `origin` = your fork, and you add `<base>` as `upstream` once: `git remote add upstream https://github.com/neyapey/markemental.git`. Branch from `upstream/main`, push your branch to `origin`, and open the PR from your fork.
- [ ] Run `git remote -v` before the first fetch to confirm which is which.

### Quality gate
- [ ] `npm run check` (typecheck + build + test) is the gate. CI runs the same steps on Node 22 for every push and PR. CI never publishes.

### Where to read (SPEC map)

| Area | Files | Read in SPEC.md |
|---|---|---|
| Architecture, lifetime (overview; each contract has its own row) | factories, `src/api/*` as a whole | §1, §2 |
| Targets | `src/targets/*` | §3, §8 |
| Renderers | `src/renderers/*` | §4, §6, §7 |
| Streams | `src/streams/*`, `src/api/stream.ts` | §5 |
| Utilities, public surface, naming, layout | `src/index.ts`, `src/utils.ts` (shared runtime), `src/targets/utils.ts` (target helpers) | §9, §11 |
| Errors | all | §10 |
| Tests, conformance | `tests/*` | §12 |
| Rejected / open ideas | n/a | §13 |

---

## 1. Starting any task

### Before
- [ ] `git status` clean, or you know exactly why not. `git fetch <base>`; `main` equals `<base>/main`, or the topic branch you continue already contains the current `<base>/main` (otherwise update it per §8).
- [ ] `node -v` is 22+. `npm ci` if `node_modules` is missing or the lockfile changed.
- [ ] `npm run check` on the untouched tree gives a green baseline. If red, report it and stop.
- [ ] Restate the goal in one sentence. Identify the governing SPEC sections from the map above and read them.
- [ ] Confirm the idea is not on the SPEC §13 rejected list. If it is, ask first.
- [ ] Create a topic branch (§8).

### During
- [ ] Small, single-purpose changes; each commit leaves `npm run check` green.
- [ ] When behavior is ambiguous, re-read SPEC instead of guessing, and ask if SPEC is silent.

### After
- [ ] `npm run check` green. `git diff` reviewed line by line: no debug output, unapproved `.only`/`.skip`, commented-out code, or unrelated formatting.
- [ ] Summarize: what changed, SPEC sections involved, and how it was verified.
- [ ] **[agent]** If a push or publish is needed, end with the **ACTION NEEDED** block (§0.1).

---

## 2. Changing code: API, targets, renderers, streams

One checklist; the SPEC sections differ per area (see map).

### Before
- [ ] Read the governing sections (map above) in full.
- [ ] Decide whether the change is breaking (see §11 for the version impact).
- [ ] If it changes a contract, rule or guarantee, **SPEC.md changes first** (or in the same commit series) and needs maintainer sign-off before implementing.
- [ ] For a bug: write the failing test first (§3).

### During
- [ ] Follow SPEC §11 for exports, naming and layout; nothing internal leaks through `src/index.ts`.
- [ ] Preserve every invariant the governing sections state (contracts, error table, chunking-invariance, holdback, failure semantics). When unsure which apply, SPEC §12 lists the conformance bar.
- [ ] TSDoc: public TSDoc stays tooltip-complete and must not name SPEC.md (SPEC §0); internal TSDoc may cite `SPEC.md §n`.
- [ ] New errors go into the SPEC §10 catalog.

### After
- [ ] Tests meet §3. SPEC and README match the final behavior (§4, §5).
- [ ] If a known gap (SPEC §7.7) was closed or opened, update §7.7 and the README "MVP limitations" in the same PR. **Do not tick roadmap boxes on a branch**; ticking happens in the release commit (§12).
- [ ] `npm run check` green.

---

## 3. Testing

SPEC §12 defines conformance (fixtures, dual-target pattern, chunking-invariance, holdback, wedge rule). This section adds process only.

### Before
- [ ] Pick the right suite in `tests/`; reuse `tests/helpers.ts` fixtures.
- [ ] For a bug, reproduce it with a failing test before touching `src/`.

### During
- [ ] Tests are deterministic: controllable scheduler, no real timers or `requestAnimationFrame`.
- [ ] No `.only`, `.skip`, `.todo` committed without maintainer approval and a comment saying why.
- [ ] Never weaken or delete a test to make a change pass. If a test is wrong, say why in the commit body.

### After
- [ ] The new test fails without the change and passes with it.
- [ ] `npm test` twice if timing or ordering was involved (flake check), then `npm run check`.

---

## 4. Spec management (`SPEC.md`)

### Before
- [ ] Decide whether the change alters a contract, rule, guarantee, or an absent/open item. If yes, SPEC changes with it.

### During
- [ ] Follow SPEC §0 conventions (RFC 2119 keywords, define once and cite by section, no duplicated normative text).
- [ ] Keep section numbers stable. If renumbering is unavoidable, grep `src/`, `tests/`, `README.md` and `AGENTS.md` for `§` references and fix all.
- [ ] Rejected ideas go to §13 with rationale; undecided ones under Open.

### After
- [ ] `grep -rn "SPEC.md" src README.md`: public TSDoc does not name it; internal citations point to sections that exist.
- [ ] README agrees with SPEC. Spec and code land in the same PR.

---

## 5. Documentation (README, TSDoc)

### Before
- [ ] Audience: README = users, TSDoc = function reference, SPEC = contributors (SPEC §0).

### During
- [ ] README samples are valid against the current API (copy-paste check). Limitations stay truthful. **Roadmap boxes are ticked only in the release commit (§12)**, so the README published to npm shows its own items as shipped. Branches and PRs do not tick them, unless the maintainer explicitly directs it for a specific change.
- [ ] Only the `files` whitelist in `package.json` (plus the always-included `package.json` itself) ships to npm, so README must stand alone and must not assume readers have SPEC.md.

### After
- [ ] Links and badges resolve. `npm run check` green (TSDoc affects `.d.ts`).

---

## 6. Dependencies and tooling

### Before
- [ ] Ask the maintainer before adding **any** dependency, runtime or dev; justify why it cannot be avoided. Check Node 22 support (and Node 18 if it would reach the bundle). A runtime dependency is exceptional because the package ships with none.

### During
- [ ] Approved dev dependency: `npm install -D <pkg>`. Approved runtime dependency: `npm install <pkg>`, then also: replace the "zero runtime dependencies" statement in AGENTS.md §0, document it in the README if users must know (install notes, peer/optional status), decide in `tsdown.config.ts` whether it is bundled or external, check `engines` still holds, and re-run the tarball check (§12). Commit `package-lock.json` with `package.json`; never hand-edit the lockfile.
- [ ] Keep `tsdown.config.ts` output names aligned with the `package.json` `exports` map.

### After
- [ ] `npm ci && npm run check` from clean succeeds. Commit as `chore(deps): …` or `build: …`.

---

## 7. Commits (git etiquette)

### Before committing
- [ ] `git status`, `git diff`, `git diff --staged` reviewed; stage explicit paths or `git add -p`, not `git add -A`.
- [ ] `npm run check` green. No secrets, build output or editor files staged.

### During: commit messages
- [ ] **Conventional Commits**: `type(scope): imperative summary`, matching history (`chore: bump version to 0.6.0`).
  - Types: `feat`, `fix`, `docs`, `test`, `refactor`, `perf`, `build`, `chore`, `ci`.
  - Scopes (optional): `api`, `target`, `renderer`, `stream`, `parser`, `gfm`, `commonmark`, `spec`, `deps`.
- [ ] Summary ≤ 72 characters, imperative, no trailing period. Body explains **why** and cites the SPEC section when a contract changes.
- [ ] Breaking change: `!` after type/scope and a `BREAKING CHANGE:` line in the body.
- [ ] One logical change per commit; do not mix refactor, feature and formatting.

### During: history rules
- [ ] Never rewrite pushed history on `main`. Never `--no-verify`. Never amend or reset commits you did not make in this session without asking.
- [ ] Tidying **local, unpushed** commits (amend, rebase, squash) is fine.

### After
- [ ] **[agent]** If the commits should be shared, emit the **ACTION NEEDED** block (§0.1) with the push command. Do not push.
- [ ] **[person]** Push the branch yourself: `git push origin <branch>`.

---

## 8. Branch management

### Model
- `main` is the only long-lived branch and must always pass `npm run check`. Releases are tags on `main`.
- Maintainers work on topic branches too; direct commits to `main` only for the release bump commit or when the maintainer explicitly says so.
- Contributors work from a **fork** (or a branch if granted access) and never push to `main`.

### Before
- [ ] `git fetch <base>`; branch from an up-to-date `<base>/main`: `git switch -c <type>/<short-kebab-topic> <base>/main`.
- [ ] Name by Conventional Commit type: `feat/…`, `fix/…`, `perf/…`, `docs/…`, `refactor/…`, `test/…`, `build/…`, `ci/…`, `chore/…`. One topic per branch.

### During
- [ ] Keep branches short-lived; split work that grows beyond one reviewable concern.
- [ ] Stay current with `git fetch`, then:
  - **Never pushed:** rebase onto `<base>/main` (`git rebase <base>/main`).
  - **Already pushed or under review (default):** merge `<base>/main` into the branch (`git merge <base>/main`). Do not rebase. History tidiness rarely matters here because PRs are squash-merged by default (§10).
- [ ] Rebasing and force-pushing an already pushed branch is an **exception**, used only when the person or a maintainer explicitly asks for it (for example to drop an accidentally committed file). It uses `--force-with-lease`, is run by the person (never the agent), applies to a PR branch you own, and never to `main`.
- [ ] Resolve conflicts by understanding both sides; re-run `npm run check` afterwards.

### After
- [ ] Once merged: `git switch main && git fetch <base> && git merge --ff-only <base>/main`, then delete the topic branch locally (`git branch -d …`) and remotely (the person runs `git push origin --delete …` or uses the GitHub button).
- [ ] Never leave stale branches; prune with `git fetch --prune`.

---

## 9. Opening a pull request

Agents may help draft and prepare. The **person** pushes the branch and opens the PR. Maintainers follow this checklist for their own PRs too.

### Before
- [ ] An issue or maintainer discussion exists for anything non-trivial (new feature, API change, SPEC change). Small fixes and docs corrections may go straight to a PR.
- [ ] Branch contains the current `<base>/main` (§8), single-purpose, and rebased/cleaned if local.
- [ ] `npm ci && npm run check` green on your branch.
- [ ] Tests added/updated (§3); SPEC and README updated if behavior changed (§4, §5).
- [ ] `CHANGELOG.md` entry under `[Unreleased]` for any user-visible change (§11). Do **not** bump `version` or create tags.
- [ ] Self-review the full diff as if you were the reviewer (§10 reviewer checklist).

### During
- [ ] PR title is a valid Conventional Commit line (it becomes the squash commit message).
- [ ] PR description contains: **What** and **Why**; linked issue (`Fixes #N`); affected SPEC sections; how it was tested; breaking changes (if any); anything you are unsure about.
- [ ] Keep the PR small and focused. Unrelated cleanups belong in a separate PR.
- [ ] Mark as **draft** while incomplete.
- [ ] If AI assistance was used, say so in the description; you remain responsible for every line.
- [ ] **[agent]** Emit **ACTION NEEDED** (§0.1) for the branch push; do not open the PR.
- [ ] **[person]** Push the branch to `origin` and open the PR on GitHub from your fork (or branch).

### After
- [ ] CI is green on the PR; fix failures with new commits (not by disabling checks).
- [ ] Respond to every review comment: fix it, or explain why not. Do not resolve a thread the reviewer opened; let them.
- [ ] Make review fixes as additional commits (per §8).
- [ ] **[agent]** Emit **ACTION NEEDED** (§0.1) for the push; do not push or request re-review.
- [ ] **[person]** Push the new commits and ask for re-review on GitHub.
- [ ] Do not merge your own PR if you are a contributor. After merge, clean up per §8.

---

## 10. Reviewing and merging a pull request (maintainers)

Review is done **by a maintainer, by hand**. An agent may be asked to help (summarize a diff, run the checks locally, point out SPEC conflicts) but never approves, requests changes, comments on GitHub or merges on its own.

### Before
- [ ] Read the linked issue and PR description; confirm scope is a single concern and the change is wanted.
- [ ] Fetch the branch locally (`gh pr checkout <n>` also works for fork PRs); `npm ci && npm run check`. Do not trust CI alone for risky changes.
- [ ] Read the governing SPEC sections for the touched area (map in §0).

### During
- [ ] **Contracts and spec**: invariants from the governing SPEC sections hold; no SPEC §13 rejected item reintroduced; SPEC updated when behavior changed; SPEC §11 layout, naming and exports respected.
- [ ] **Tests**: assert behavior per SPEC §12, deterministic, fail without the change; no unapproved `.only`/`.skip`; nothing weakened.
- [ ] **Docs**: README and TSDoc match behavior; public TSDoc does not cite SPEC.md.
- [ ] **Changelog and version**: user-visible change has an `[Unreleased]` entry in user-facing wording; breaking items marked **BREAKING:**; the PR does not touch `version` or create tags.
- [ ] **Hygiene**: no new dependency (runtime or dev) without maintainer approval, no secrets, no unrelated churn, no build output; Conventional Commit PR title.
- [ ] **Compatibility**: nothing newer than Node 18 in `src/`; breaking changes are marked (`!` in the PR title, **BREAKING:** in the changelog entry) so the release bump is chosen correctly at release time (§11). The PR itself does not bump.
- [ ] Give concrete, line-referenced feedback; mark blocking issues versus suggestions.

### After
- [ ] Merge only when: CI green, review comments resolved, branch contains the current `<base>/main`, SPEC/README consistent.
- [ ] A maintainer with no second reviewer available may merge their own PR after completing the whole of this checklist as a self-review (including the full diff read).
- [ ] Default merge method is **squash** with the PR title as the commit message (clean linear `main`, one Conventional Commit per change). Use a merge commit or rebase-merge only when the PR's individual commits are deliberately meaningful.
- [ ] Delete the PR branch after merge. Pull `main` locally with `--ff-only`.
- [ ] Decide whether the merge warrants a release (§12); never auto-release.

---

## 11. Versions, changelog and tags

One rule set for everything a release is made of. §12 is the step-by-step release flow that uses it.

### Version bumps
- [ ] The version in `package.json` is changed **only** in a release commit prepared for a release the maintainer asked for (§12). Feature, fix and docs PRs **never** touch `version`, and contributors never bump.
- [ ] Use SemVer, pre-1.0 rules (README warns that APIs may change):

  | Change since last release | Bump |
  |---|---|
  | Breaking API or behavior change | **minor** (`0.6.0` to `0.7.0`) |
  | Backwards-compatible feature (any new export, option, or observable behavior) | **minor** |
  | Bug fix, perf, internal-only (no new public surface) | **patch** (`0.6.0` to `0.6.1`) |
  | Promote to stable | **major** (`1.0.0`), maintainer decision only |

- [ ] When changes of several kinds accumulated, the **highest** one decides the bump.
- [ ] Commits marked `!` or with a `BREAKING CHANGE:` body always force at least a minor bump.
- [ ] Bump with `npm version <patch|minor|major> --no-git-tag-version` so `package.json` and `package-lock.json` change together and no tag or commit is created implicitly. Never hand-edit the version.
- [ ] Pre-releases use `X.Y.Z-beta.N` (or `-rc.N`) and are published under a non-default dist-tag: `npm publish --tag next`. `latest` must only ever point at a stable release. Ask the maintainer before cutting a pre-release.

### Changelog (`CHANGELOG.md`)
- [ ] Format: [Keep a Changelog](https://keepachangelog.com), newest first, with an `## [Unreleased]` section at the top. Sections per release: `Added`, `Changed`, `Deprecated`, `Removed`, `Fixed`, `Security`. Mark breaking items with **BREAKING:** at the start of the line.
- [ ] Written for **users of the package**: describe behavior and API, not internal refactors. Do not paste commit subjects.
- [ ] **Contributors add the entry in their PR**, under `[Unreleased]`, for every user-visible change (feature, fix, behavior change, removal, deprecation, closed or opened known gap). Docs-only, test-only, CI-only and pure-internal changes need no entry. Reviewers block a user-visible PR that lacks one (§10).
- [ ] At release time the maintainer's release commit renames `[Unreleased]` to `## [X.Y.Z] - YYYY-MM-DD`, adds a fresh empty `[Unreleased]` above it, and updates the compare links at the bottom of the file (`[Unreleased]: …/compare/vX.Y.Z...HEAD`, `[X.Y.Z]: …/compare/vPREV...vX.Y.Z`).
- [ ] The changelog date is the release date, in ISO format.
- [ ] `CHANGELOG.md` is not in the package `files` whitelist, so it does not ship to npm. Link to it from the README and the GitHub Release instead. Whether to ship it is a maintainer decision; do not change `files` on your own.
- [ ] If `CHANGELOG.md` does not exist yet, create it with the `[Unreleased]` section and one baseline entry for the current version. Do not invent history or tag old commits; ask the maintainer how far back to reconstruct.

### Release tags
- [ ] Format `vX.Y.Z` (pre-releases `vX.Y.Z-beta.N`), always matching `package.json` exactly.
- [ ] **Annotated** tags only: `git tag -a vX.Y.Z -m "vX.Y.Z"`. No lightweight tags.
- [ ] The tag points at the **release commit on `main`** (the one that bumps the version, finalizes the changelog and ticks the roadmap), and only after that commit passed `npm run check`.
- [ ] Created locally by the agent or maintainer; **pushed by the maintainer** (`git push origin vX.Y.Z`), raised via ACTION NEEDED (§0.1).
- [ ] Never move, delete or re-create a tag after it has been pushed or published. A mistake is fixed by a new patch release.
- [ ] Verify before tagging: `node -p "require('./package.json').version"` equals the tag without the `v`, and the working tree is clean.
- [ ] Do not tag older commits retroactively unless the maintainer asks (then tag the original bump commit, for example `f82b465` for 0.6.0).
- [ ] Each tag has a matching GitHub Release (created by the maintainer) whose notes are the changelog section for that version.

---

## 12. Releasing and publishing to npm

The package is **pre-1.0**. Releases are manual end to end: the agent prepares and verifies, then raises **ACTION NEEDED**; the maintainer pushes and publishes with their 2FA OTP. Versioning, changelog and tag rules are in §11.

### When to publish
Publish only when **all** are true:
- [ ] The maintainer explicitly asks for a release (never on the agent's initiative).
- [ ] `[Unreleased]` in `CHANGELOG.md` has at least one entry. Docs-only, test-only and CI-only changes alone do not justify a release (unless the npm README needs correcting).
- [ ] `main` contains the work, is pushed, and CI is green.
- [ ] The release is coherent: no half-finished feature, no skipped tests, nothing broken in the public API.

### Before
- [ ] `git switch main && git pull --ff-only`; clean tree; local `main` equals `origin/main`.
- [ ] `npm ci` from scratch, then `npm run check` green.
- [ ] README samples and limitations truthful; SPEC consistent with the code. (Roadmap is ticked in the release commit, see During.)
- [ ] Review `[Unreleased]` against `git log <last-tag-or-last-release-commit>..HEAD`: nothing user-visible is missing, nothing internal is listed.
- [ ] Version chosen per §11 and **confirmed with the maintainer**.
- [ ] Maintainer is logged in to npm (`npm whoami`) and has their OTP device ready. The agent never logs in.

### During (agent-prepared)
- [ ] Bump with `npm version … --no-git-tag-version` (§11).
- [ ] Finalize `CHANGELOG.md`: rename `[Unreleased]`, add the empty one, fix compare links (§11).
- [ ] Tick the roadmap boxes in `README.md` for the items this release ships. This is the only README change allowed in the release commit.
- [ ] One release commit containing **only** `package.json`, `package-lock.json`, `CHANGELOG.md` and, when roadmap boxes were ticked, `README.md`: `chore: bump version to X.Y.Z` (matches existing history). Any other file in the diff does not belong in it. Rerun `npm run check`.
- [ ] Verify the tarball without publishing: `npm run build && npm pack --dry-run`. Every listed file must fall under the `files` whitelist in `package.json`, plus the always-included `package.json` itself. No names or counts are written here — read the whitelist at release time, so this check cannot go stale when build outputs change. In particular: no `src/`, `tests/`, configs, `SPEC.md`, `AGENTS.md`, `CHANGELOG.md`, or `.github/`.
- [ ] Smoke-test both formats from `dist/`: `node -e "import('./dist/index.js').then(m=>console.log(Object.keys(m)))"` and `node -e "console.log(Object.keys(require('./dist/index.cjs')))"`. Exports match the intended public surface.
- [ ] Create the local annotated tag (§11).
- [ ] **[agent]** Stop and raise ACTION NEEDED (§0.1).
- [ ] **[person]** (maintainer, `origin` = main repo) run:
  ```sh
  git push origin main
  git push origin vX.Y.Z
  npm publish --otp=<code>            # add --tag next for pre-releases
  ```
  (`prepublishOnly` rebuilds automatically; `publishConfig.access` is already `public`.) Order matters: push `main` and the tag first so the published version always has a matching public commit and tag.

### After (maintainer-confirmed)
- [ ] `npm view markemental version` shows `X.Y.Z` (for pre-releases, `npm view markemental dist-tags` shows `next`, and `latest` is unchanged); the npm page renders the right README.
- [ ] Install `markemental@X.Y.Z` in a scratch directory (outside the repo) and import it in ESM and CJS.
- [ ] CI is green on the pushed `main` commit and tag.
- [ ] Maintainer creates the GitHub Release from the tag, pasting the changelog section for that version.
- [ ] A broken release is **never unpublished** and its tag is never moved: fix forward with a patch release (new changelog entry under `Fixed`) and, if needed, `npm deprecate markemental@X.Y.Z "<reason>"` (maintainer action, 2FA).

---

## 13. Handling a bug report or failing CI

### Before
- [ ] Reproduce locally with the exact input and chunking; note the Node version.
- [ ] Check whether it is a documented limitation (README limitations, SPEC §7.7). If so it is a feature request; tell the maintainer.

### During
- [ ] Failing test first, then the fix (§3). For CI-only failures, check Node version (CI uses 22) and a clean `npm ci` before changing code.

### After
- [ ] `npm run check` green. Commit `fix(scope): …` with `Fixes #N` if there is an issue.
- [ ] Add a `Fixed` entry under `[Unreleased]` (§11) and tell the maintainer whether a patch release is warranted; do not release.

---

## 14. Quick reference

| I want to | Run |
|---|---|
| Install exactly | `npm ci` |
| Full gate (what CI runs) | `npm run check` |
| Typecheck / build / test | `npm run typecheck` / `npm run build` / `npm test` |
| Watch build / watch tests | `npm run dev` / `npm run test:watch` |
| Preview the npm tarball | `npm run build && npm pack --dry-run` |
| Bump version (no tag, release only) | `npm version <patch\|minor\|major> --no-git-tag-version` |
| Tag a release (local) | `git tag -a vX.Y.Z -m "vX.Y.Z"` |
| Check version matches tag | `node -p "require('./package.json').version"` |

**Reminder:** agents prepare, verify and commit locally. People push, open PRs, review, merge and publish, by hand.
