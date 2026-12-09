-- Once every member has done all they can in a stage, the club moves on at
-- this time (unix seconds) unless someone backs out first. 0 holds the club
-- (after the owner resets to nominations) until someone backs out.
ALTER TABLE clubs ADD COLUMN advance_at INTEGER;
