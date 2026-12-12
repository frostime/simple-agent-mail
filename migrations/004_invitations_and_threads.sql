-- Admins can reissue the same private invitation. Old hashes cannot produce
-- invitations; those mailboxes require an explicit token reset by the user.
DROP INDEX mailboxes_token;
ALTER TABLE mailboxes DROP COLUMN token_hash;
ALTER TABLE mailboxes ADD COLUMN token TEXT;
CREATE UNIQUE INDEX mailboxes_token ON mailboxes(token);

-- A root uses its own ID. Keep the conversation together even if a parent
-- is deleted, independently of reply_to (the direct parent).
ALTER TABLE mail ADD COLUMN thread_root INTEGER;
CREATE INDEX mail_thread ON mail(scope, COALESCE(thread_root, id));
