-- Additive Phase P1 migration: categories metadata, normalized tags, collections,
-- extended game metadata, and single_html support in game_assets.

ALTER TABLE categories
  ADD COLUMN IF NOT EXISTS description jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS icon text NOT NULL DEFAULT 'gamepad-2';

CREATE TABLE IF NOT EXISTS tags (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'),
  label jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS game_tags (
  game_id uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  tag_id uuid NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (game_id, tag_id)
);
CREATE INDEX IF NOT EXISTS game_tags_tag_idx ON game_tags (tag_id, game_id);

CREATE TABLE IF NOT EXISTS collections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'),
  title jsonb NOT NULL,
  description jsonb NOT NULL DEFAULT '{}'::jsonb,
  type text NOT NULL CHECK (type IN ('manual', 'rule')),
  rule_tag_slug text,
  sort_order integer NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (
    (type = 'manual' AND rule_tag_slug IS NULL) OR
    (type = 'rule' AND rule_tag_slug IS NOT NULL)
  )
);
CREATE INDEX IF NOT EXISTS collections_active_order_idx
  ON collections (is_active, sort_order, slug);

CREATE TABLE IF NOT EXISTS collection_games (
  collection_id uuid NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  game_id uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  position integer NOT NULL DEFAULT 0,
  PRIMARY KEY (collection_id, game_id)
);
CREATE INDEX IF NOT EXISTS collection_games_order_idx
  ON collection_games (collection_id, position);

ALTER TABLE games
  ADD COLUMN IF NOT EXISTS package_type text NOT NULL DEFAULT 'zip_bundle'
    CHECK (package_type IN ('single_html', 'zip_bundle')),
  ADD COLUMN IF NOT EXISTS aspect_ratio text NOT NULL DEFAULT '16:9',
  ADD COLUMN IF NOT EXISTS orientation text NOT NULL DEFAULT 'landscape'
    CHECK (orientation IN ('portrait', 'landscape', 'any')),
  ADD COLUMN IF NOT EXISTS inputs jsonb NOT NULL DEFAULT '["keyboard","mouse","touch"]'::jsonb,
  ADD COLUMN IF NOT EXISTS languages jsonb NOT NULL DEFAULT '["en","bn"]'::jsonb,
  ADD COLUMN IF NOT EXISTS difficulty text
    CHECK (difficulty IN ('easy', 'medium', 'hard')),
  ADD COLUMN IF NOT EXISTS avg_session_minutes integer
    CHECK (avg_session_minutes IS NULL OR avg_session_minutes > 0),
  ADD COLUMN IF NOT EXISTS featured boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS featured_order integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS thumbnail_path text;

CREATE INDEX IF NOT EXISTS games_featured_idx
  ON games (featured, featured_order, published_at DESC)
  WHERE status = 'published';
CREATE INDEX IF NOT EXISTS games_status_category_published_idx
  ON games (status, category_id, published_at DESC);

ALTER TABLE game_assets
  ADD COLUMN IF NOT EXISTS package_type text NOT NULL DEFAULT 'zip_bundle'
    CHECK (package_type IN ('single_html', 'zip_bundle')),
  ADD COLUMN IF NOT EXISTS validation_report jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE game_assets
  DROP CONSTRAINT IF EXISTS game_assets_file_count_check;
ALTER TABLE game_assets
  ADD CONSTRAINT game_assets_file_count_check CHECK (file_count BETWEEN 1 AND 500);

-- Backfill normalized tags from existing games.tags jsonb array without altering games.
INSERT INTO tags (slug, label)
SELECT DISTINCT
  tag_slug,
  jsonb_build_object('en', tag_slug, 'bn', tag_slug)
FROM games,
LATERAL jsonb_array_elements_text(games.tags) AS tag_slug
WHERE tag_slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'
ON CONFLICT (slug) DO NOTHING;

INSERT INTO game_tags (game_id, tag_id)
SELECT g.id, t.id
FROM games g
CROSS JOIN LATERAL jsonb_array_elements_text(g.tags) AS tag_slug
JOIN tags t ON t.slug = tag_slug
ON CONFLICT (game_id, tag_id) DO NOTHING;
