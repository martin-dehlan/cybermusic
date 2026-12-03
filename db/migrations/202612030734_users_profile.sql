-- Profile fields (M1.4). `avatar` is one of the instrument names (public/instruments/<name>-md.jpg),
-- so users never upload a picture; NULL shows the initial. `bio` is plain text, at most 280 chars.
ALTER TABLE users ADD COLUMN bio TEXT;
ALTER TABLE users ADD COLUMN avatar TEXT;
