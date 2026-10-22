ALTER TABLE assistant_drafts ADD COLUMN instructions_text text NOT NULL DEFAULT ''
  CHECK (char_length(instructions_text) <= 2000);
