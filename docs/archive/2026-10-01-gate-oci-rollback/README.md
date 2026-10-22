# Gate OCI rollback: historical snapshot of PR #242

This directory archives the historical Gate OCI deployment and Windows rollback
artifacts from commit 174dff0, PR #242 (01/10/2026). Its files are byte-for-byte
copies of that PR, retaining the original layout below this archive directory.

**Do not install, deploy, activate or run this archive.** The user chose the current
Windows Gate, not the retired OCI setup. The PR's CURRENT-STATE.md edit was not
copied because the current authoritative docs/CURRENT-STATE.md contains later
decisions, including Neon Free readiness and current operational blockers.

The original branch and PR remain on GitHub; the archive is only for technical
provenance, including the command guard regex fix, regression tests and runbooks.
There was no local Gate configuration change, cloud rollout, merge to main, or
production database operation during preservation.

Original PR: https://github.com/brnprotagonist/Modelo-Chat-Bot/pull/242
Original head: 174dff0e685e9f3992f59e538874e4cc15a14b4d
