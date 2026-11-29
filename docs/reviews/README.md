# Reviews and independent verification

This directory holds **review records**: the evidence that someone other than the author examined an
artifact. The rule behind it is `docs/decisions/0003-three-roles-builder-reviewer-verifier.md`.

## Commissioning a review

Anyone — including the builder — may open a review request. It is an ordinary engineering act, not a
permission request. A request names:

1. **Artifact** — the file(s) or PR, and the exact **commit**.
2. **Scope** — what to examine, and explicitly what not to.
3. **Questions** — the things the author is least sure about. A request that says "please review" is a
   request to be told it looks fine.
4. **Acceptance criteria** — copied from the issue text, not paraphrased by the author.

Open it as an issue labelled `review-requested`, or as a comment on the PR if the PR is still open.

## Recording a result

Create `docs/reviews/<yyyy-mm-dd>-<subject>.md`:

```markdown
# Review — <subject>

- **Reviewer:** <name>  (must not be an author of the change)
- **Commit:** <sha>
- **Date:** <yyyy-mm-dd>
- **Role:** Reviewer (correctness/architecture/security) | Verifier (independent execution)

## Scope
What was examined. What was deliberately not.

## What I executed
Commands, and their results. For a Verifier: the criteria taken from the issue, not from the author's
summary.

## Findings
Each finding: severity, what is wrong, how it was demonstrated.

## Verdict
pass | pass-with-follow-ups | fail

## Not examined
The part that makes this a review rather than an impression.
```

## What is currently outstanding

The builder has shipped six security artifacts and a large amount of behaviour with **no independent
review**. `docs/release/readiness.md` marks every row **builder**-verified for that reason. The
commissioned requests are tracked as issues labelled `review-requested`.

## A note on self-review

The builder may review its own *design* — writing the threat model, arguing with itself, finding the
stale-owner defect in #79 — and that is useful. It may not record that as an independent review, and a
`docs/reviews/` record whose reviewer is the author is treated as a draft, not evidence.
