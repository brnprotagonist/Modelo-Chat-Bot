CREATE POLICY conversations_lifecycle_update ON conversations
  FOR UPDATE
  USING (current_setting('app.worker', true) = 'lifecycle')
  WITH CHECK (current_setting('app.worker', true) = 'lifecycle');

CREATE POLICY human_message_attempts_lifecycle_read ON human_message_attempts
  FOR SELECT
  USING (current_setting('app.worker', true) = 'lifecycle');
