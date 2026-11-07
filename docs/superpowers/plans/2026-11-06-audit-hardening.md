# Audit hardening implementation plan

Date: 2026-11-06. Base: 36389b0, existing editorial worktree; branch fix/audit-hardening-20261106.

Goal: reproduce and correct confirmed safety defects while completing the audit; preserve commercial behavior and the published UI.
Architecture: retain the existing React/Fastify/PostgreSQL modular monolith. Exercise real API routes against an isolated PostgreSQL 18 with fake auth and external adapters. No new product modules, provider changes or model changes.
Spec: AGENTS.md, CONTEXT.md, docs/product/PILOT-METRICS.md, original audit and subsequent owner authorization to finish and correct necessary defects.

## Constraints

- Main assistant owns implementation; auxiliary reviewers advise only.
- No unrelated edits; preserve coexistence preview and existing releases.
- No shared merge, production migration, deployment or real outbound messages without the corresponding explicit authorization required by docs/WORKFLOW.md.
- Save code, tests, audit, market evidence and backlog in focused commits and a GitHub pull request.
- Never publish credentials, personal contact data or private backup contents.

## Review focus

1. Concurrent attempts to attach one identity to two companies must not break its existing access.
2. Privacy deletion must scrub durable AI/CRM payloads and immediately deny raw-media reads even if object deletion fails.
3. Guardrails must reject unsupported prices, deadlines, warranties and payment confirmations without rejecting approved catalog answers.
4. Runtime must validate least privilege; workers and support must retain their authorized behavior with a restricted database role.
5. Existing invites, published assistant versions, human takeover, retry idempotency and mobile navigation must remain valid.

## Tasks

- [x] T1: Baseline. Create resource-limited disposable PostgreSQL, run the complete existing tests and evaluators without production credentials. Record passed, failed and skipped separately.
- [x] T2: Team identity. Add failing API regression for adding another company's identity; preserve the already-atomic unique index and return409 instead of500; verify original access. Initial duplicate-membership hypothesis refuted by migration0013.
- [x] T3: Privacy. Seed real durable job/CRM payloads and stored media; prove deletion removes sensitive derived payloads and immediately denies media retrieval; cover normal retention and cross-tenant preservation.
- [x] T4: Commercial output. Extend context-based validator with supported sensitive claims and negative regressions. Preserve approved catalog/quote behavior, fallback, style limits and deterministic rendering. Run all commercial evaluators.
- [x] T5: Runtime security. Add an observable least-privilege release check, isolated restricted-role regressions and clear migration/runtime credential separation instructions. Check response headers and browser/session compatibility.
- [x] T6: Narrow reliability corrections. Patch vulnerable dependencies where compatible; correct false connection labels, avoid unnecessary CRM polling and restore URL/history navigation only where behavior is already defined.
- [x] T7: Audit closure. Trace remaining modules and functions, distinguish candidate/published/unverified, complete competitor feedback research, write A/B/C plans, opportunities and low-return/obsolete candidates with acceptance and costs. Do not delete working features from market comparison alone.
- T8: Full validation, independent review, focused commits, push/PR and CI follow-through. Clean only task-owned disposable resources. Return product/market decisions with links; state any remaining external homologation limitations precisely.

## Verified checkpoint — 2026-11-07

- Code commitf21e16f, PR300: https://github.com/brnprotagonist/Modelo-Chat-Bot/pull/300.
- Baseline365/365. Reviewed candidate400/400, no skipped tests. Additional restricted-runtime suite7/7 includes cross-tenant retention batch1.
- Initial full-reviewed failed after the disposable PostgreSQL background writer was killed at512MiB. Repeated at1GiB passed; production resources unchanged.
- Typecheck,linter,preflight,build and14appearanceE2Es passed. Private local .superpowers artifacts affect a whole-directory formatter scan; tracked source formatting passes and six E2E CRLF normalizations produce noGitdiff.
- Independent standards/spec reviews closed with no remaining demonstrated blocker; qualified limitations in docs/audits/evidence/independent-review.md.
- T8 final state is recorded in PR300 required checks and the closure comment, avoiding a stale duplicate of mutable CI state. At this checkpoint final CI and cleanup were pending.
