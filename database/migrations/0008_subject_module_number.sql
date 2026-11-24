-- 0008_subject_module_number.sql
-- Adds optional official module_number on subjects so a subject representing a
-- single module (e.g. Module 17) can scope multi-document curriculum extraction
-- strictly to that module without pulling unrelated modules or issues.

ALTER TABLE subjects
  ADD COLUMN module_number text;
