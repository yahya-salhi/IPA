# 18 — Retention and deletion per the confirmed policy

**What to build:** The rules confirmed in ticket 01 become operating behaviour — whatever they turn out to be. Module data can be deleted early by the authorized role; learner submissions and tutor conversations are deleted on the confirmed schedule; deletion propagates to backups per policy and logs actor, timestamp, affected data and outcome without retaining deleted content unnecessarily. All deletion is scoped so one cohort's or module's deletion cannot touch another's.

**Blocked by:** 01 — Confirm pilot scope and privacy/retention rules; 12 — Approve, publish, unlock, and correct the séance pack; 16 — Learner workspace (gated); 17 — Scoped Socratic tutor (gated).

**Status:** ready-for-agent

- [ ] Retention periods and deletion responsibilities match the institutionally approved policy — not the unconfirmed proposal from earlier specifications.
- [ ] The authorized role can trigger early deletion of a module's data; no assumed legal rule is hard-coded.
- [ ] Learner submissions and tutor conversations are deleted on the confirmed schedule; deletion propagates to backups per the approved policy, with backup expiry defined.
- [ ] Deletion logs actor, timestamp, affected data and outcome without retaining deleted content unnecessarily.
- [ ] Deletion is scoped to the actor's authorized module and cohort and cannot remove another cohort's data.
- [ ] Data-subject access and correction rights operate per the confirmed policy.
