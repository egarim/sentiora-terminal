# 0007 — Mutation testing is required for security-critical regression tests

- **Status:** adopted 2026-11-29 by the owner. Permanent engineering requirement.
- **Applies to:** security boundaries, ownership and authority, concurrency, resource limits, and
  critical lifecycle guarantees.

## The rule

A regression test must demonstrate that it **detects the absence of the behaviour it claims to
protect**. A test that passes with the behaviour removed is documentation, not a gate.

This is not hypothetical here. Three independent reviews found tests in this repository that could not
fail:

- a concurrency test that stayed green with its lock deleted;
- a cancellation test that stayed green with the guard reverted;
- an audit test that stayed green with the rotation recorded at the wrong moment;
- a resource bound with no test at all.

Every one of those was written by the builder, reviewed as "covered", and green.

## What each mutation must preserve

For every critical mutation, record six things:

| field | meaning |
| --- | --- |
| **original** | the code as shipped (commit or diff hunk) |
| **mutation** | the exact edit applied, minimal and deliberate |
| **expected failure** | which test, and which assertion, should fail |
| **actual failure** | the observed failure output, not a summary of it |
| **restored** | confirmation the original is back (and the suite green again) |
| **verification** | the run that shows mutation → red, restore → green |

The record belongs in the pull request body for the change, and in `docs/reviews/` when a reviewer
performs it independently. It does not belong only in a comment or a chat log.

## Rules

1. **Never merge a mutation.** The defective change is a probe, not a candidate. Branches that carry
   mutations are throwaway and are not pushed as PRs.
2. **One behaviour per mutation.** A mutation that changes three things proves nothing about which one
   the test caught.
3. **The mutation must be the plausible defect**, not a syntax error: delete the lock, move the audit
   before the commit, remove the scope check, widen the bound. If no plausible defect makes the test
   fail, the test is not protecting anything.
4. **Reviewers repeat it.** A reviewer does not accept the builder's mutation table on trust; they
   re-run at least one and look for a gap the builder did not try.

## Why a permanent requirement

Two of the three review rounds in this project found the same class of defect — a green test guarding
nothing — and each time the builder had reported the area as covered. The failure mode is not
carelessness; it is that tests written and validated by the same person share that person's blind
spot. Mutation testing is the cheapest way to make the blind spot visible without a second author.
