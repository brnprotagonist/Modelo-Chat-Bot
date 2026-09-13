ALTER TABLE conversation_jobs
  ADD COLUMN sent_reply_parts integer NOT NULL DEFAULT 0
  CHECK (sent_reply_parts >= 0 AND sent_reply_parts <= 3);

UPDATE conversation_jobs
SET decision = (decision - 'reply') || jsonb_build_object('reply_parts', jsonb_build_array(decision ->> 'reply'))
WHERE decision ? 'reply'
  AND NOT (decision ? 'reply_parts');
