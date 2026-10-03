ALTER TABLE notification_attempts
  DROP CONSTRAINT notification_attempts_status_check;

ALTER TABLE notification_attempts
  ADD CONSTRAINT notification_attempts_status_check
  CHECK (status IN ('SENDING', 'SENT', 'FAILED', 'UNCERTAIN'));
