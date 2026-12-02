-- Delete = unpin (M3.4): when an upload was first used by a song or track. Only attached
-- uploads are released as soon as their last reference goes; unattached ones (just
-- uploaded, about to be attached) are left to the sweep once they are older than the
-- signed-URL lifetime plus grace, so a fresh upload of the same bytes is never unpinned.
ALTER TABLE uploads ADD COLUMN attached_at INTEGER;
