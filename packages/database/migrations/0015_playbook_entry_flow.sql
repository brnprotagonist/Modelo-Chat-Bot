ALTER TABLE playbook_versions
  ADD COLUMN entry_flow jsonb
  CHECK (entry_flow IS NULL OR jsonb_typeof(entry_flow) = 'object');

ALTER TABLE conversations
  ADD COLUMN entry_flow_sent_at timestamptz;

ALTER TABLE messages
  ADD COLUMN interactive_reply_id text,
  ADD COLUMN interactive_reply_title text,
  ADD CONSTRAINT messages_interactive_reply_pair CHECK (
    (interactive_reply_id IS NULL AND interactive_reply_title IS NULL)
    OR
    (interactive_reply_id IS NOT NULL AND interactive_reply_title IS NOT NULL)
  );
