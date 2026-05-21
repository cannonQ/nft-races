/**
 * CyberCitizens (Ronin) collection loader.
 *
 * Unlike Ergo loaders that load from a static JSON file, this loader works with
 * on-chain ERC-721 metadata fetched at registration time via tokenURI().
 * The parsed metadata is stored in creatures.metadata and used for subsequent reads.
 *
 * Contract: 0xfc5e0d385f97c8068acd7c4a3b2cd1f5bdea45f2
 */

import type { CollectionLoader, TokenEntry, Stats, StatName } from './types.js';

const STAT_KEYS: StatName[] = ['speed', 'stamina', 'accel', 'agility', 'heart', 'focus'];

const CONTRACT_ADDRESS = '0xfc5e0d385f97c8068acd7c4a3b2cd1f5bdea45f2';

// ---------------------------------------------------------------------------
// Rarity class → rarity tier mapping
// ---------------------------------------------------------------------------

const RARITY_CLASS_TO_TIER: Record<string, string> = {
  'street runner': 'common',
  'tech maverick': 'common',
  'code warrior': 'common',
  'neo punk': 'uncommon',
  'data hunter': 'uncommon',
  'cyber assassin': 'uncommon',
  'tech-king': 'rare',
  'quantum hacker': 'rare',
  'exalted virtuosi': 'epic',
  'elite': 'epic',
  'voidwalker': 'legendary',
};

// ---------------------------------------------------------------------------
// Trait parsing
// ---------------------------------------------------------------------------

interface ParsedCyberCitizenTraits {
  rarityClass: string;  // e.g. "Tech Maverick" (from on-chain metadata)
  rarity: string;       // e.g. "common" (derived tier)
  race: string;
  gender: string;
  background: string;
  skinTone: string;
  eyebrows: string;
  eyes: string;
  glasses: string;
  hair: string;
}

/**
 * Parse ERC-721 metadata attributes array into structured traits.
 * Expects: { attributes: [{ trait_type: "Rarity", value: "Tech Maverick" }, ...] }
 */
function parseCyberCitizenTraits(token: TokenEntry): ParsedCyberCitizenTraits | null {
  const attrs: Array<{ trait_type: string; value: string }> = token.attributes;
  if (!attrs || !Array.isArray(attrs)) return null;

  const attrMap = new Map<string, string>();
  for (const a of attrs) {
    if (a.trait_type && a.value != null) {
      attrMap.set(a.trait_type.toLowerCase(), String(a.value));
    }
  }

  const rarityClass = attrMap.get('rarity') || 'Street Runner';
  const rarity = RARITY_CLASS_TO_TIER[rarityClass.toLowerCase()] || 'common';

  return {
    rarityClass,
    rarity,
    race: attrMap.get('race') || '',
    gender: attrMap.get('gender') || '',
    background: attrMap.get('background') || '',
    skinTone: attrMap.get('skin tone') || '',
    eyebrows: attrMap.get('eyebrows') || '',
    eyes: attrMap.get('eyes') || '',
    glasses: attrMap.get('glasses') || '',
    hair: attrMap.get('hair') || '',
  };
}

// ---------------------------------------------------------------------------
// Base stat computation
// ---------------------------------------------------------------------------

function computeCyberCitizenBaseStats(
  rarity: string,
  baseStatTemplate: Record<string, any>,
  _traitMapping: Record<string, any>,
): Stats {
  // Look up tier from base_stat_template (keyed by rarity tier, e.g. "common")
  const tier = baseStatTemplate[rarity] || baseStatTemplate['common'] || {};
  const totalBase: number = tier.total_base ?? 60;
  const bias: Partial<Stats> = tier.bias ?? {};

  const stats: Stats = { speed: 0, stamina: 0, accel: 0, agility: 0, heart: 0, focus: 0 };
  let allocated = 0;

  // Apply bias values
  for (const key of STAT_KEYS) {
    stats[key] = bias[key] ?? 0;
    allocated += stats[key];
  }

  // Distribute remaining budget evenly
  if (allocated < totalBase) {
    const remaining = totalBase - allocated;
    const perStat = remaining / STAT_KEYS.length;
    for (const key of STAT_KEYS) {
      stats[key] += perStat;
    }
  }

  // Scale down if over budget
  let currentTotal = STAT_KEYS.reduce((s, k) => s + stats[k], 0);
  if (currentTotal > totalBase) {
    const scale = totalBase / currentTotal;
    for (const key of STAT_KEYS) {
      stats[key] = stats[key] * scale;
    }
  }

  // Clamp and round
  for (const key of STAT_KEYS) {
    stats[key] = Math.round(Math.min(80, Math.max(0, stats[key])) * 100) / 100;
  }

  return stats;
}

// ---------------------------------------------------------------------------
// CollectionLoader implementation
// ---------------------------------------------------------------------------

export class CyberCitizensRoninLoader implements CollectionLoader {
  readonly slug = 'CyberCitizens';
  readonly chain = 'ronin' as const;

  /**
   * Accept any valid uint256 token ID string.
   * Unlike Ergo loaders that check against a static file, Ronin token IDs are
   * scoped by contract address — ownership is verified separately via ownerOf().
   */
  isToken(tokenId: string): boolean {
    return /^\d+$/.test(tokenId) && tokenId.length <= 78;
  }

  /**
   * Return a minimal token entry. For CyberCitizens, full metadata is fetched
   * from tokenURI() at registration time and stored in creatures.metadata.
   * This method creates a placeholder entry for the registration pipeline.
   */
  getToken(tokenId: string): TokenEntry | undefined {
    if (!this.isToken(tokenId)) return undefined;
    return {
      token_id: tokenId,
      name: `CyberCitizen #${tokenId}`,
    };
  }

  parseTraits(token: TokenEntry): ParsedCyberCitizenTraits | null {
    return parseCyberCitizenTraits(token);
  }

  computeBaseStats(
    traits: Record<string, any>,
    baseStatTemplate: Record<string, any>,
    traitMapping: Record<string, any>,
  ): Stats {
    return computeCyberCitizenBaseStats(
      traits.rarity,
      baseStatTemplate,
      traitMapping,
    );
  }

  buildMetadata(token: TokenEntry, traits: Record<string, any>): Record<string, any> {
    return {
      tokenId: token.token_id,
      rarityClass: traits.rarityClass,
      race: traits.race,
      gender: traits.gender,
      background: traits.background,
      skinTone: traits.skinTone,
      eyebrows: traits.eyebrows,
      eyes: traits.eyes,
      glasses: traits.glasses,
      hair: traits.hair,
      image: token.image || null,
      name: token.name,
    };
  }

  getImageUrl(metadata: Record<string, any>): string | undefined {
    // Image from on-chain tokenURI metadata (stored at registration)
    if (metadata?.image) {
      let url = metadata.image;
      if (url.startsWith('ipfs://')) {
        url = url.replace('ipfs://', 'https://ipfs.io/ipfs/');
      }
      return url;
    }
    return undefined;
  }

  getFallbackImageUrl(metadata: Record<string, any>): string | undefined {
    // Ronin marketplace as fallback
    if (metadata?.tokenId) {
      return `https://marketplace.roninchain.com/collections/${CONTRACT_ADDRESS}/tokens/${metadata.tokenId}`;
    }
    return undefined;
  }

  getDisplayName(metadata: Record<string, any>, fallbackName: string): string {
    if (metadata?.name) return metadata.name;
    if (metadata?.tokenId) return `CyberCitizen #${metadata.tokenId}`;
    return fallbackName;
  }

  getRarity(traits: Record<string, any>): string {
    // Return the specific rarity class (e.g. "Tech Maverick"), not the tier
    return traits.rarityClass || traits.rarity || 'Street Runner';
  }
}
