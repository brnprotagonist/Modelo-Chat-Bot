-- Handoff resume: the lifecycle sweep reads open Pendências to keep a
-- conversation silent while any actionable Pendência is still open. Pending
-- writes stay restricted to the sales and notifications workers.
CREATE POLICY actionable_pendencies_lifecycle_read ON actionable_pendencies
  FOR SELECT
  USING (current_setting('app.worker', true) = 'lifecycle');

CREATE INDEX conversations_handoff_resume_idx
  ON conversations (control_updated_at)
  WHERE control_state = 'HUMAN_ACTIVE';
