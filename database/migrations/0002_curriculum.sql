-- 0002_curriculum.sql
-- Source documents, curriculum baseline and the review state (ticket 04).
-- Numbered, append-only (code-standards §7/§9). The runner wraps this in a transaction.

CREATE TABLE source_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_id uuid NOT NULL REFERENCES subjects (id) ON DELETE CASCADE,
  category text NOT NULL CHECK (category IN ('pdm', 'guide_pedagogique', 'guide_evaluation')),
  title text NOT NULL,
  original_filename text NOT NULL,
  mime_type text NOT NULL,
  size_bytes integer NOT NULL CHECK (size_bytes > 0),
  sha256 text NOT NULL CHECK (length(sha256) = 64),
  visibility text NOT NULL DEFAULT 'formateur' CHECK (visibility IN ('formateur', 'apprenant')),
  uploaded_by uuid NOT NULL REFERENCES users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX source_documents_subject_idx ON source_documents (subject_id);

CREATE TABLE source_document_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id uuid NOT NULL REFERENCES source_documents (id) ON DELETE CASCADE,
  version_number integer NOT NULL CHECK (version_number > 0),
  storage_key text NOT NULL,
  parser_version text,
  extraction_status text NOT NULL DEFAULT 'pending'
    CHECK (extraction_status IN ('pending', 'extracted', 'flagged', 'failed')),
  extracted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (document_id, version_number)
);

CREATE TABLE curriculum_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_id uuid NOT NULL REFERENCES subjects (id) ON DELETE CASCADE,
  version_number integer NOT NULL CHECK (version_number > 0),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved', 'superseded')),
  source_set_hash text NOT NULL DEFAULT '',
  approved_by uuid REFERENCES users (id),
  approved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (subject_id, version_number)
);
CREATE INDEX curriculum_versions_subject_idx ON curriculum_versions (subject_id);

CREATE TABLE modules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  curriculum_version_id uuid NOT NULL REFERENCES curriculum_versions (id) ON DELETE CASCADE,
  code text NOT NULL,
  title text NOT NULL,
  planned_hours double precision NOT NULL CHECK (planned_hours >= 0),
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX modules_version_idx ON modules (curriculum_version_id);

CREATE TABLE sequences (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  module_id uuid NOT NULL REFERENCES modules (id) ON DELETE CASCADE,
  code text NOT NULL,
  title text NOT NULL,
  planned_hours double precision NOT NULL CHECK (planned_hours >= 0),
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sequences_module_idx ON sequences (module_id);

CREATE TABLE seances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sequence_id uuid NOT NULL REFERENCES sequences (id) ON DELETE CASCADE,
  title text NOT NULL,
  planned_minutes integer NOT NULL CHECK (planned_minutes >= 0),
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX seances_sequence_idx ON seances (sequence_id);

CREATE TABLE competencies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  curriculum_version_id uuid NOT NULL REFERENCES curriculum_versions (id) ON DELETE CASCADE,
  subject_id uuid NOT NULL REFERENCES subjects (id) ON DELETE CASCADE,
  code text NOT NULL,
  description text NOT NULL,
  origin text NOT NULL DEFAULT 'official' CHECK (origin IN ('official', 'instructor_defined')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX competencies_version_idx ON competencies (curriculum_version_id);

CREATE TABLE evaluation_criteria (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  curriculum_version_id uuid NOT NULL REFERENCES curriculum_versions (id) ON DELETE CASCADE,
  code text NOT NULL,
  description text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX evaluation_criteria_version_idx ON evaluation_criteria (curriculum_version_id);

CREATE TABLE curriculum_source_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  curriculum_version_id uuid NOT NULL REFERENCES curriculum_versions (id) ON DELETE CASCADE,
  field_path text NOT NULL,
  document_version_id uuid NOT NULL REFERENCES source_document_versions (id),
  location text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX curriculum_source_links_field_idx
  ON curriculum_source_links (curriculum_version_id, field_path);

CREATE TABLE curriculum_issues (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  curriculum_version_id uuid NOT NULL REFERENCES curriculum_versions (id) ON DELETE CASCADE,
  code text NOT NULL,
  severity text NOT NULL CHECK (severity IN ('blocking', 'warning')),
  field_path text NOT NULL,
  message text NOT NULL,
  source_references jsonb NOT NULL DEFAULT '[]'::jsonb,
  competing_references jsonb NOT NULL DEFAULT '[]'::jsonb,
  conflict_values jsonb NOT NULL DEFAULT '[]'::jsonb,
  resolution jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX curriculum_issues_version_idx ON curriculum_issues (curriculum_version_id);
