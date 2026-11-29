# 0005 — Commissioned review roles, and the difference between a gate and a blocker

- **Status:** adopted 2026-11-29 by the owner. Extends `docs/decisions/0003`.
- **Supersedes:** nothing. Clarifies what `0003` left implicit.

## Roles are designated, not implied

| role | held by |
| --- | --- |
| Sentiora **Builder** | the implementation agent |
| Sentiora **Independent Reviewer** | a **separate agent, in a separate context** — assigned issue #87 |
| Sentiora **Independent Verifier** | a **separate agent, in a separate context** |

An independent reviewer does not have to be human. What it must be is *not the author*: a separate
context with its own instructions, reading the code rather than the builder's summary.

The builder **commissions** these roles and does not perform them. If the environment cannot launch a
separate agent, the builder prepares self-contained handoff prompts and says clearly that the review
has not happened.

## Review scope (expanded)

The commissioned review covers:

1. the six security artifacts and their implementations (token store, socket transport, takeover
   capability, takeover UI/bridge, recording boundary marker, the two threat models);
2. `TK-06` and its synchronization mechanism;
3. #16 — concurrency and resource-exhaustion stress testing;
4. #19 — desktop interaction testing;
5. #4's security acceptance criteria;
6. the native-crash containment experiments (`0004`);
7. the Windows shutdown containment fix (#68).

Every review record names the **exact commit**, the **examined scope**, **findings**, **evidence**, and
**what was not examined** (`docs/reviews/README.md`).

## A review gate is not an execution blocker

This is the rule this record exists for.

**A review gate prevents certification and closure.** It does **not** prevent:

- unrelated development;
- experiments, including the node-pty branch under `0004`;
- preparation of review evidence;
- merging builder-verified work under `0001`, provided the label stays honest.

Treating "not yet reviewed" as "cannot proceed" is a category error, and it was the builder's error
before this record: an open review was reported as a blocked objective. That is now the wrong
conclusion by definition.

## Related

- #5 (Telekinesis) and #7 (desktop) remain **active**. They are approved work, not deferred work.
- The Creatura orchestration proposal (Creatura #119) stays a separate architectural proposal so it
  cannot delay this repository.
