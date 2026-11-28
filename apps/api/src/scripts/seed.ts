import "../load-env.js";
import { closePool, getPool } from "../db.js";
import { isValidGameEntryPath } from "../security.js";

const pool = getPool();

const categories = [
  {
    slug: "action",
    name: { en: "Action", bn: "অ্যাকশন" },
    description: {
      en: "Fighting, shooting and fast survival games.",
      bn: "মারামারি, শুটিং আর দ্রুত বেঁচে থাকার খেলা।",
    },
    icon: "swords",
    order: 1,
  },
  {
    slug: "arcade",
    name: { en: "Arcade", bn: "আর্কেড" },
    description: {
      en: "Quick score-chasing games.",
      bn: "স্কোর বাড়ানোর দ্রুত খেলা।",
    },
    icon: "zap",
    order: 2,
  },
  {
    slug: "racing",
    name: { en: "Racing", bn: "রেসিং" },
    description: {
      en: "Race against traffic or rivals.",
      bn: "যানবাহন বা প্রতিপক্ষের সাথে দৌড়।",
    },
    icon: "gauge",
    order: 3,
  },
  {
    slug: "sports",
    name: { en: "Sports", bn: "খেলাধুলা" },
    description: {
      en: "Cricket, kabaddi, golf and more.",
      bn: "ক্রিকেট, কাবাডি, গলফসহ আরও অনেক খেলা।",
    },
    icon: "trophy",
    order: 4,
  },
  {
    slug: "puzzle",
    name: { en: "Puzzle", bn: "ধাঁধা" },
    description: {
      en: "Think, match and solve.",
      bn: "ভাবুন, মেলান, সমাধান করুন।",
    },
    icon: "puzzle",
    order: 5,
  },
  {
    slug: "casual",
    name: { en: "Casual", bn: "ক্যাজুয়াল" },
    description: {
      en: "Relaxed games for everyone.",
      bn: "সবার জন্য আরামের খেলা।",
    },
    icon: "coffee",
    order: 6,
  },
  {
    slug: "skill",
    name: { en: "Skill", bn: "দক্ষতা" },
    description: {
      en: "Timing and precision challenges.",
      bn: "সময়জ্ঞান আর নিখুঁত নিশানার চ্যালেঞ্জ।",
    },
    icon: "target",
    order: 7,
  },
  {
    slug: "board",
    name: { en: "Board", bn: "বোর্ড গেম" },
    description: {
      en: "Tabletop style games.",
      bn: "টেবিলের খেলা।",
    },
    icon: "grid-2x2",
    order: 8,
  },
] as const;

const tags: Array<{ slug: string; label: { en: string; bn: string } }> = [
  { slug: "action", label: { en: "Action", bn: "অ্যাকশন" } },
  { slug: "aim", label: { en: "Aim", bn: "নিশানা" } },
  { slug: "arcade", label: { en: "Arcade", bn: "আর্কেড" } },
  { slug: "bangladesh", label: { en: "Bangladesh", bn: "বাংলাদেশ" } },
  { slug: "beat-em-up", label: { en: "Beat 'em up", bn: "বিট-এম-আপ" } },
  { slug: "boat", label: { en: "Boat", bn: "নৌকা" } },
  { slug: "boat-race", label: { en: "Boat Race", bn: "নৌকা বাইচ" } },
  { slug: "calm", label: { en: "Calm", bn: "শান্ত" } },
  { slug: "carrom", label: { en: "Carrom", bn: "ক্যারম" } },
  { slug: "catch", label: { en: "Catch", bn: "ধরা" } },
  { slug: "combo", label: { en: "Combo", bn: "কম্বো" } },
  { slug: "cricket", label: { en: "Cricket", bn: "ক্রিকেট" } },
  { slug: "dhaka", label: { en: "Dhaka", bn: "ঢাকা" } },
  { slug: "fighting", label: { en: "Fighting", bn: "লড়াই" } },
  { slug: "fishing", label: { en: "Fishing", bn: "মাছ ধরা" } },
  { slug: "golf", label: { en: "Golf", bn: "গলফ" } },
  { slug: "hilsa", label: { en: "Hilsa", bn: "ইলিশ" } },
  { slug: "kabaddi", label: { en: "Kabaddi", bn: "কাবাডি" } },
  { slug: "kite", label: { en: "Kite", bn: "ঘুড়ি" } },
  { slug: "lathi", label: { en: "Lathi", bn: "লাঠি" } },
  { slug: "levels", label: { en: "Levels", bn: "লেভেল" } },
  { slug: "mango", label: { en: "Mango", bn: "আম" } },
  { slug: "marbles", label: { en: "Marbles", bn: "বলি" } },
  { slug: "match-3", label: { en: "Match-3", bn: "ম্যাচ-৩" } },
  { slug: "memory", label: { en: "Memory", bn: "স্মৃতি" } },
  { slug: "night", label: { en: "Night", bn: "রাত" } },
  { slug: "nitro", label: { en: "Nitro", bn: "নাইট্রো" } },
  { slug: "one-touch", label: { en: "One-Touch", bn: "ওয়ান-টাচ" } },
  { slug: "physics", label: { en: "Physics", bn: "পদার্থবিজ্ঞান" } },
  { slug: "puzzle", label: { en: "Puzzle", bn: "ধাঁধা" } },
  { slug: "racing", label: { en: "Racing", bn: "রেসিং" } },
  { slug: "reaction", label: { en: "Reaction", bn: "প্রতিক্রিয়া" } },
  { slug: "rickshaw", label: { en: "Rickshaw", bn: "রিকশা" } },
  { slug: "river", label: { en: "River", bn: "নদী" } },
  { slug: "runner", label: { en: "Runner", bn: "রানার" } },
  { slug: "shooter", label: { en: "Shooter", bn: "শুটার" } },
  { slug: "space", label: { en: "Space", bn: "মহাকাশ" } },
  { slug: "stacking", label: { en: "Stacking", bn: "স্ট্যাকিং" } },
  { slug: "storm", label: { en: "Storm", bn: "ঝড়" } },
  { slug: "sundarbans", label: { en: "Sundarbans", bn: "সুন্দরবন" } },
  { slug: "survival", label: { en: "Survival", bn: "সারভাইভাল" } },
  { slug: "tapper", label: { en: "Tapper", bn: "ট্যাপার" } },
  { slug: "tea-stall", label: { en: "Tea Stall", bn: "চায়ের দোকান" } },
  { slug: "tiger", label: { en: "Tiger", bn: "বাঘ" } },
  { slug: "timing", label: { en: "Timing", bn: "সময়জ্ঞান" } },
  { slug: "truck-art", label: { en: "Truck Art", bn: "ট্রাক আর্ট" } },
  { slug: "wrestling", label: { en: "Wrestling", bn: "কুস্তি" } },
];

const collections = [
  {
    slug: "made-in-bangladesh",
    title: { en: "Made in Bangladesh", bn: "বাংলাদেশের খেলা" },
    description: {
      en: "Original games inspired by Bangladesh culture and streets.",
      bn: "বাংলাদেশের সংস্কৃতি ও জীবনযাত্রায় অনুপ্রাণিত নিজস্ব খেলা।",
    },
    type: "rule",
    ruleTagSlug: "bangladesh",
    order: 1,
    manualGames: [] as string[],
  },
  {
    slug: "quick-play",
    title: { en: "Quick Play", bn: "চটজলদি খেলা" },
    description: {
      en: "Instant one-touch games you can play anywhere.",
      bn: "যেকোনো সময় এক ট্যাপে খেলার মতো চটজলদি খেলা।",
    },
    type: "rule",
    ruleTagSlug: "one-touch",
    order: 2,
    manualGames: [] as string[],
  },
  {
    slug: "intense",
    title: { en: "Intense Action", bn: "তুমুল অ্যাকশন" },
    description: {
      en: "Fast-paced battles, chases, and high-speed action.",
      bn: "দ্রুতগতির লড়াই, ধাওয়া ও তুমুল অ্যাকশন খেলা।",
    },
    type: "manual",
    ruleTagSlug: null,
    order: 3,
    manualGames: ["star-blaster", "boli-khela-brawl", "lathi-khela", "bengal-tiger-run", "truck-art-rush"],
  },
  {
    slug: "chill",
    title: { en: "Chill Out", bn: "আরাম করে খেলুন" },
    description: {
      en: "Relaxed, thoughtful games to unwind with.",
      bn: "স্বস্তিতে ও ধীরস্থিরভাবে খেলার মতো মজার খেলা।",
    },
    type: "manual",
    ruleTagSlug: null,
    order: 4,
    manualGames: ["firefly-trail", "nouka-drift", "chand-putt", "boli-blast", "chai-chaos"],
  },
  {
    slug: "space-zone",
    title: { en: "Space Zone", bn: "মহাকাশ জোন" },
    description: {
      en: "Cosmic adventures across orbits and stars.",
      bn: "কক্ষপথ ও নক্ষত্রের মাঝে মহাকাশ অভিযান।",
    },
    type: "rule",
    ruleTagSlug: "space",
    order: 5,
    manualGames: [] as string[],
  },
] as const;

const builtInGames = [
  {
    slug: "meteor-dash",
    title: { en: "Meteor Dash", bn: "উল্কা দৌড়" },
    short: { en: "Dodge the falling stars and beat your best.", bn: "পড়ন্ত উল্কা এড়িয়ে নিজের রেকর্ড ভাঙুন।" },
    description: { en: "A quick arcade survival game made for Shrabon Playworks.", bn: "Shrabon Playworks-এর জন্য তৈরি একটি ছোট আর্কেড সারভাইভাল গেম।" },
    instructions: { en: "Move with ← → or A/D. On touch screens, drag left or right.", bn: "← → অথবা A/D দিয়ে নড়ুন। টাচস্ক্রিনে বাম বা ডানে টেনে নিন।" },
    tags: ["arcade", "survival"],
    categorySlug: "arcade",
    entry: "/games/meteor-dash/index.html",
  },
  {
    slug: "orbit-memory",
    title: { en: "Orbit Memory", bn: "কক্ষপথ স্মৃতি" },
    short: { en: "Find the matching pairs among the planets.", bn: "গ্রহগুলোর মধ্যে মিল থাকা জোড়া খুঁজুন।" },
    description: { en: "A calm, original memory puzzle. Match every pair in as few turns as you can.", bn: "একটি শান্ত, নিজস্ব স্মৃতির ধাঁধা। যত কম চালে সম্ভব সব জোড়া মেলান।" },
    instructions: { en: "Select two cards to reveal them. Match all pairs to finish.", bn: "দুটি কার্ড বেছে দেখুন। সব জোড়া মেলালেই খেলা শেষ।" },
    tags: ["puzzle", "memory"],
    categorySlug: "puzzle",
    entry: "/games/orbit-memory/index.html",
  },
];

try {
  for (const category of categories) {
    await pool.query(
      `INSERT INTO categories (slug, name, description, icon, sort_order, is_active)
       VALUES ($1, $2::jsonb, $3::jsonb, $4, $5, true)
       ON CONFLICT (slug) DO UPDATE
       SET name = EXCLUDED.name,
           description = EXCLUDED.description,
           icon = EXCLUDED.icon,
           sort_order = EXCLUDED.sort_order`,
      [
        category.slug,
        JSON.stringify(category.name),
        JSON.stringify(category.description),
        category.icon,
        category.order,
      ],
    );
  }

  for (const tag of tags) {
    await pool.query(
      `INSERT INTO tags (slug, label)
       VALUES ($1, $2::jsonb)
       ON CONFLICT (slug) DO UPDATE
       SET label = EXCLUDED.label`,
      [tag.slug, JSON.stringify(tag.label)],
    );
  }

  for (const collection of collections) {
    const colResult = await pool.query<{ id: string }>(
      `INSERT INTO collections (slug, title, description, type, rule_tag_slug, sort_order, is_active)
       VALUES ($1, $2::jsonb, $3::jsonb, $4, $5, $6, true)
       ON CONFLICT (slug) DO UPDATE
       SET title = EXCLUDED.title,
           description = EXCLUDED.description,
           type = EXCLUDED.type,
           rule_tag_slug = EXCLUDED.rule_tag_slug,
           sort_order = EXCLUDED.sort_order
       RETURNING id`,
      [
        collection.slug,
        JSON.stringify(collection.title),
        JSON.stringify(collection.description),
        collection.type,
        collection.ruleTagSlug,
        collection.order,
      ],
    );
    const collectionId = colResult.rows[0]?.id;
    if (collectionId && collection.type === "manual" && collection.manualGames.length > 0) {
      for (const [index, gameSlug] of collection.manualGames.entries()) {
        await pool.query(
          `INSERT INTO collection_games (collection_id, game_id, position)
           SELECT $1, g.id, $3
           FROM games g
           WHERE g.slug = $2
           ON CONFLICT (collection_id, game_id) DO UPDATE
           SET position = EXCLUDED.position`,
          [collectionId, gameSlug, index + 1],
        );
      }
    }
  }

  for (const game of builtInGames) {
    if (!isValidGameEntryPath(game.entry)) throw new Error(`Invalid built-in entry for ${game.slug}`);
    const category = await pool.query<{ id: string }>(
      "SELECT id FROM categories WHERE slug = $1",
      [game.categorySlug],
    );
    const categoryId = category.rows[0]?.id;
    if (!categoryId) throw new Error(`Missing category for ${game.slug}`);
    await pool.query(
      `INSERT INTO games
        (slug, title, short_description, description, instructions, tags, category_id, entry_path, status)
       VALUES ($1, $2::jsonb, $3::jsonb, $4::jsonb, $5::jsonb, $6::jsonb, $7, $8, 'draft')
       ON CONFLICT (slug) DO NOTHING`,
      [
        game.slug,
        JSON.stringify(game.title),
        JSON.stringify(game.short),
        JSON.stringify(game.description),
        JSON.stringify(game.instructions),
        JSON.stringify(game.tags),
        categoryId,
        game.entry,
      ],
    );

    await pool.query(
      `INSERT INTO game_tags (game_id, tag_id)
       SELECT g.id, t.id
       FROM games g
       JOIN tags t ON t.slug = ANY($2::text[])
       WHERE g.slug = $1
       ON CONFLICT (game_id, tag_id) DO NOTHING`,
      [game.slug, game.tags],
    );
  }
  console.log("Seeded 8 categories, 47 tags, 5 collections, and preserved built-in draft games.");
} finally {
  await closePool();
}
