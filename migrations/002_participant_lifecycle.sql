ALTER TABLE participants ADD COLUMN status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'removed'));

CREATE INDEX participants_status ON participants(status, slug);
