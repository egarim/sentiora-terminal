# AGENTS.md

What has **already been decided** by the owner, recorded here so it is not re-litigated per pull
request and not re-requested as a permission. A standing permission, not a per-task grant.

Written because these decisions were scattered across issue threads: `readiness.md` was asking for
approvals that had already been given, and the merge policy had to be negotiated in comment 15 of a
17-comment issue about a node-pty crash, where no future reviewer would find it.

## Standing authorizations

1. **Playwright is approved** as a development dependency. Real desktop interaction tests may be
   written and run in CI — #19, the #35 viewer's interaction tests, and #7's desktop acceptance
   criteria all proceed on this.

2. **An independently correct change may be merged over known unrelated intermittent failures**,
   provided mechanical independence is demonstrated, the original failures are preserved, and the
   exact merged commit is verified. One diagnostic retry is permitted for crashes and hangs; a
   successful retry does not erase the original failure. Tests are never weakened and retries are
   never added to manufacture green CI. See `docs/decisions/0001-merge-policy-over-intermittent-failures.md`.

3. **node-pty 1.2-beta may be evaluated on an experimental branch.** `main` stays on the stable
   version until there is sufficient evidence and an explicit production adoption decision. See
   `docs/decisions/0002-node-pty-version-policy.md`.

4. **Issues may be closed** — #1, #2, #3, #34, #24 and future ones — when their original acceptance
   criteria are independently satisfied. Closing does not require per-issue approval. Two cautions
   that belong with this permission: *failure to reproduce a defect is not evidence that it is
   fixed*, and a partial delivery is not a delivery.

5. **The remaining security slices of #4 are authorized** to be designed and implemented, requiring
   threat modelling, least privilege, explicit capabilities, session-scoped authorization,
   revocation, auditing, and independent security review.

6. **Cross-repository work with Telekinesis is approved** for #5. Real interoperability tests are
   required — a adapter that has never run against the other side is not an integration.

7. **Standard development tooling is approved**, including MSVC build tools and Playwright, without
   introducing paid infrastructure.


8. **node-pty 1.2-beta is authorized for experimental adoption** on an isolated branch. `main` stays
   on stable 1.1.0 while comparative experiments run. The experiment must measure native crashes,
   shutdown hangs, resource consumption, session cleanup, concurrent workloads and endurance. If the
   beta does not fix the native crash, alternative backends and process isolation are authorized
   investigations. No further authorization is required for these experiments.
   **Decided: do not adopt 1.2-beta.18** -- the experiment failed on teardown and hung. `main` stays
   on 1.1.0 + patches, #21 stays open, and a replaceable PTY backend seam (no public protocol, SDK or
   desktop change) is authorized. See `docs/decisions/0006-node-pty-1-2-rejected.md`.

9. **The builder may commission separate agents as Independent Reviewer and Independent Verifier.**
   The reviewer need not be human; it must be a separate context that is not the author. Issue #87 is
   assigned to the Independent Reviewer. **A review gate blocks certification and closure; it does
   not block development, experiments or evidence preparation.** See
   `docs/decisions/0005-commissioned-review-roles.md`.
10. **Mutation testing is required for security-critical regression tests** -- security boundaries,
    ownership and authority, concurrency, resource limits, and critical lifecycle guarantees. A test
    must demonstrate it detects the absence of the behaviour it protects: original, mutation,
    expected failure, actual failure, restored, verified. A mutation is never merged. Reviewers repeat
    at least one mutation rather than trusting the builder's table.
    See `docs/decisions/0007-mutation-testing-requirement.md`.

## Roles and what the builder may not do

Work in this repository is described by three roles — **Builder**, **Reviewer**, **Verifier** —
recorded in `docs/decisions/0003-three-roles-builder-reviewer-verifier.md`.

- The **Builder** implements, fixes, writes tests, and **may commission reviews at will** without
  asking the owner. Opening a review request is ordinary engineering.
- The **Builder may never certify its own work as independently verified.** Tests the author ran are
  *builder-verified*; that is a real and useful label, and it is not this one.
- A **review result** is a record in `docs/reviews/` naming the reviewer, the commit, what was
  executed and what was not examined. A comment saying "looks good" is not a review.

The owner has designated the roles: this agent is the **Sentiora Builder**; the **Independent Reviewer**
and **Independent Verifier** are separate agents commissioned for the purpose (#87).
A review gate prevents **certification and closure** — it never prevents development, experiments or the
preparation of review evidence.

Every claim about what works carries its role. `docs/release/readiness.md` has a *verified by*
column for exactly this reason, and every row in it currently reads **builder**.

## Autonomy policy

**Proceed autonomously** on: routine implementation, testing, documentation, development
dependencies, issue creation and closure, pull requests, merging builder-verified work under the role
rules in `docs/decisions/0003`, and standard tooling.

**Experiment autonomously on isolated branches** for: alternative architectures, prerelease
dependencies, native implementations, replacement libraries, and runtime isolation. An experiment
that produced a negative result still belongs on a branch — a result that cannot be inspected cannot
be corrected, which is exactly what happened to the teardown-hang investigation (#21 → #63).

**Request owner approval only for**: irreversible architectural commitments, significant expenditure,
licensing changes, destructive operations, production security exceptions, and reductions in
established quality requirements.

## Where the detail lives

| topic | record |
| --- | --- |
| merging over known intermittent failures | `docs/decisions/0001-merge-policy-over-intermittent-failures.md` |
| node-pty version policy and the upgrade checklist | `docs/decisions/0002-node-pty-version-policy.md`, measurements on #21 |
| builder / reviewer / verifier, and who may certify what | `docs/decisions/0003-three-roles-builder-reviewer-verifier.md`, `docs/reviews/README.md` |
| node-pty 1.2-beta: rejected, and the backend seam that follows | `docs/decisions/0006-node-pty-1-2-rejected.md`, `docs/validation/node-pty-1.2-experiment.md` |
| mutation testing as a permanent requirement | `docs/decisions/0007-mutation-testing-requirement.md` |
| node-pty 1.2-beta experiment and its measurements | `docs/decisions/0004-node-pty-1-2-experiment.md` |
| commissioned review roles, and gate vs. blocker | `docs/decisions/0005-commissioned-review-roles.md` |
| what "stable" means, and which gates CI enforces | `docs/release/readiness.md` |
| protocol shape, capabilities and what they never grant | `docs/streaming-and-recording.md`, `docs/security/trust-boundaries.md` |
| desktop architecture and its limitations | `docs/desktop/living-terminal.md` |

Decision records are append-only: a changed decision gets a new numbered record that supersedes the
old one, rather than an edit that hides what was previously believed.
