-- Expand-only: legacy drafts and published profiles retain NULL snapshots.
ALTER TABLE assistant_drafts ADD COLUMN company_configuration jsonb;
ALTER TABLE assistant_profile_versions ADD COLUMN company_configuration jsonb;

ALTER TABLE assistant_drafts ADD CONSTRAINT assistant_drafts_company_configuration_object
CHECK (company_configuration IS NULL OR
  ((jsonb_typeof(company_configuration) = 'object'
    AND jsonb_typeof(company_configuration->'catalogEntries') = 'array') IS TRUE));
ALTER TABLE assistant_profile_versions ADD CONSTRAINT assistant_profile_company_configuration_object
CHECK (company_configuration IS NULL OR
  ((jsonb_typeof(company_configuration) = 'object'
    AND jsonb_typeof(company_configuration->'catalogEntries') = 'array') IS TRUE));
