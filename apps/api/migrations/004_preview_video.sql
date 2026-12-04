-- Additive migration for standalone gameplay preview video path on games.
ALTER TABLE games
  ADD COLUMN IF NOT EXISTS preview_video_path text;
