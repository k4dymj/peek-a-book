ALTER TABLE books ADD COLUMN language TEXT NOT NULL DEFAULT 'English' CHECK(language IN ('English','Sinhala','Tamil'));
UPDATE books SET language='Sinhala' WHERE id IN ('fern3','moon2');
UPDATE books SET language='Tamil' WHERE id='kite2';
CREATE UNIQUE INDEX one_pending_offer ON swaps(proposer) WHERE status='pending';
CREATE INDEX member_shelf ON books(owner,listed);
CREATE INDEX due_swaps ON swaps(status,expires);
