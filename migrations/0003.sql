DROP INDEX one_pending_offer;
UPDATE books SET condition='Well loved' WHERE condition='Fair';
ALTER TABLE books ADD COLUMN revision TEXT NOT NULL DEFAULT '';
CREATE TABLE photos (
 id TEXT PRIMARY KEY,
 book TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
 label TEXT NOT NULL,
 cover INTEGER NOT NULL CHECK(cover IN (0,1)),
 position INTEGER NOT NULL,
 image BLOB NOT NULL
);
CREATE INDEX listing_photos ON photos(book,position);
CREATE TRIGGER retire_photos AFTER UPDATE OF listed ON books WHEN NEW.listed=0 BEGIN
 DELETE FROM photos WHERE book=NEW.id;
END;
