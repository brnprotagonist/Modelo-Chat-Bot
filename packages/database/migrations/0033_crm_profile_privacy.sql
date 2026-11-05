-- The existing lifecycle worker may only scrub personal profile values.
CREATE POLICY crm_profile_lifecycle_read ON crm_contact_profiles FOR SELECT
  USING (current_setting('app.worker', true) = 'lifecycle');

CREATE POLICY crm_profile_lifecycle_scrub ON crm_contact_profiles FOR UPDATE
  USING (current_setting('app.worker', true) = 'lifecycle')
  WITH CHECK (
    current_setting('app.worker', true) = 'lifecycle'
    AND tags = '{}'::uuid[]
    AND field_values = '{}'::jsonb
    AND manual_tags = '{}'::uuid[]
    AND manual_fields = '{}'::uuid[]
  );
