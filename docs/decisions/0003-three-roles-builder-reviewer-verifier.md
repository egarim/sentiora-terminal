# 0003 — Three roles: Builder, Reviewer, Verifier

- **Status:** adopted 2026-11-29. Supersedes nothing; extends `AGENTS.md`.
- **Applies to:** this repository. Proposed for the wider Software Factory / Creatura workflows as a
  follow-up, which is a decision for those repositories, not this one.

## What happened

Between #36 and #85 the builder (an AI agent, working alone) wrote, tested, merged and then described
its own work as "verified". That word was doing two jobs at once:

- **tested** — the author executed the tests and they passed;
- **independently verified** — someone who did not write the change confirmed the acceptance criteria.

Only the first was ever true. Writing "verified" for both is not a small imprecision: it is how a
project ends up with six unreviewed security artifacts and a document that says they are checked.

Two concrete examples from this work, both real:

- The author claimed the node-pty teardown hang was **"not containable from JavaScript"**. It was
  containable — `unref()` on the conout worker (#68). A reviewer would very likely have caught the
  conclusion before it was published.
- A test the author wrote and merged (`TK-06`) was **racy**. It passed on Windows, passed once in CI,
  then failed on both Linux cells. CI found it; the author did not. That is the reviewer/verifier
  role demonstrating its value against the builder's own confidence.

Neither of these is an argument against the builder. They are the ordinary reason no engineer signs
off their own work.

## Decision

Three roles, held by anyone — including different agents — but never conflated:

| role | does | may not |
| --- | --- | --- |
| **Builder** | implements features, fixes defects, writes tests, **commissions** reviews | certify its own work as independently verified |
| **Reviewer** | challenges correctness, architecture and security; reads the code, not the summary | be the author of the change |
| **Verifier** | executes the acceptance criteria independently of the author's test suite and summary | rely on the author's reported results |

**The builder may commission a review without asking the owner.** Commissioning is an ordinary
engineering act: it creates a review request naming the artifact, the commit and the questions. What
the builder may not do is *answer* it on the reviewer's behalf.

**A review result is a record, not a comment.** It lives in `docs/reviews/` and states: artifact,
commit, scope, what was executed, verdict, and **what was not examined**. A review that does not say
what it skipped is not a review; it is an impression.

## How this shows up in the repository

1. **`AGENTS.md`** carries the rule, so it is not re-litigated per pull request.
2. **`docs/release/readiness.md`** gains a *verified by* column. Today every row says **builder**.
   Nothing in this repository is independently verified, and the document now says so instead of
   leaving the reader to assume otherwise.
3. **`docs/reviews/`** holds review records, and `README.md` there is the commissioning template.
4. **Existing claims are re-labelled, not retracted.** Statements that said "verified" are
   re-classified as *builder-verified*. None of them was false when written; all of them meant less
   than the word implied.

## What counts as independent

- **Not independent:** the author, an agent with the same instructions as the author, a re-run of the
  author's own test suite, or CI. CI is a *machine* confirming the author's tests pass — valuable, and
  it caught `TK-06`, but it cannot judge whether the tests test the right thing.
- **Independent:** a person or agent that did not write the change, reading the code and executing
  criteria taken from the issue text rather than from the author's summary.

## Non-goals

- This does not require three people. It requires that a claim never borrows authority it does not
  have.
- This does not block merging. The builder merges builder-verified work under `docs/decisions/0001`;
  what changes is the label, and the standing record that review is owed.
- This does not make the builder's tests worthless. They are the reason there is anything to review.
