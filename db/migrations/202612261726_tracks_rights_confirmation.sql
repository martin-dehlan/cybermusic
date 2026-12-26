-- Rights confirmation at upload (M6.2, #41): when the uploader of the track's current audio
-- confirmed they hold the rights, and which wording they saw (LICENCE_VERSION in
-- src/lib/licence.ts). Both are set together with ipfs_url. NULL on empty tracks and on audio
-- uploaded before this existed (docs/legal/licence-model.md, open question 7).
ALTER TABLE tracks ADD COLUMN rights_confirmed_at INTEGER;
ALTER TABLE tracks ADD COLUMN rights_version TEXT;
