# 13 — Cohorts, learners, and session deliveries with attendance

**What to build:** The delivery backbone (Journey C, steps 1–2). The Formateur creates a cohort, ties it to the subject and an approved curriculum version, enrols learners, and creates a Session Delivery from a reusable Session Template for a particular cohort and date — recording actual duration, attendance, deviations, notes and equipment used. Cohort-specific data is never stored on the template. The UI may expose one cohort initially, but the schema supports several without mixing evidence.

**Blocked by:** 04 — Import, review, and approve the official curriculum.

**Status:** ready-for-agent

- [ ] Cohorts, learners and enrolments can be created; each cohort-subject assignment references a curriculum version of the same subject.
- [ ] A Session Delivery is created from a Session Template version for a cohort and date; one template can be delivered to multiple cohorts with fully independent records.
- [ ] Deliveries record actual duration, per-learner attendance, deviations, notes and equipment used.
- [ ] Attendance is stored as context only — never treated as proof of mastery.
- [ ] Active enrolment uniqueness is enforced per cohort and learner; evidence never mixes across cohorts.
- [ ] All delivery operations are authorized; learner records are visible only within authorized cohorts.
