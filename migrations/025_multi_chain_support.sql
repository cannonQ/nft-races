-- Migration 025: Multi-chain support
-- Adds chain identifier and contract address to collections table.
-- Inserts CyberCitizens Ronin collection with base_stat_template and class_rarities.

-- Add chain + contract_address to collections
ALTER TABLE collections
  ADD COLUMN IF NOT EXISTS chain TEXT NOT NULL DEFAULT 'ergo',
  ADD COLUMN IF NOT EXISTS contract_address TEXT;

CREATE INDEX IF NOT EXISTS idx_collections_chain ON collections(chain);

-- Insert CyberCitizens Ronin collection
-- Contract: 0xfc5e0d385f97c8068acd7c4a3b2cd1f5bdea45f2 (ERC721 Sale on Ronin mainnet)
-- Rarity tiers: Common (60), Uncommon (72), Rare (84), Epic (96), Legendary (108)
-- Class races: rookie (3 common classes), contender (3 uncommon + 2 rare), champion (2 epic + 1 legendary)
INSERT INTO collections (name, chain, contract_address, base_stat_template, trait_mapping, game_config_overrides)
VALUES (
  'CyberCitizens',
  'ronin',
  '0xfc5e0d385f97c8068acd7c4a3b2cd1f5bdea45f2',
  '{
    "common":    { "total_base": 60, "bias": { "speed": 1, "stamina": 1, "accel": 1, "agility": 1, "heart": 1, "focus": 1 } },
    "uncommon":  { "total_base": 72, "bias": { "speed": 1, "stamina": 1, "accel": 1, "agility": 1, "heart": 1, "focus": 1 } },
    "rare":      { "total_base": 84, "bias": { "speed": 1, "stamina": 1, "accel": 1, "agility": 1, "heart": 1, "focus": 1 } },
    "epic":      { "total_base": 96, "bias": { "speed": 1, "stamina": 1, "accel": 1, "agility": 1, "heart": 1, "focus": 1 } },
    "legendary": { "total_base": 108, "bias": { "speed": 1, "stamina": 1, "accel": 1, "agility": 1, "heart": 1, "focus": 1 } }
  }'::jsonb,
  '{}'::jsonb,
  '{
    "class_rarities": {
      "rookie":    ["street runner", "tech maverick", "code warrior"],
      "contender": ["neo punk", "data hunter", "cyber assassin", "tech-king", "quantum hacker"],
      "champion":  ["exalted virtuosi", "elite", "voidwalker"]
    }
  }'::jsonb
);
