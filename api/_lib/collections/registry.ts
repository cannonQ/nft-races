/**
 * Collection loader registry.
 *
 * Maps collection names (matching DB `collections.name`) to their loader instances.
 * Adding a new collection = import its loader here + add to the array.
 */

import type { CollectionLoader } from './types.js';
import { CyberPetsLoader } from './cyberpets.js';
import { AnetaAngelsLoader } from './aneta-angels.js';
import { CyberCitizensRoninLoader } from './cybercitizens-ronin.js';

// ---------------------------------------------------------------------------
// Registry — instantiate loaders once at module scope
// ---------------------------------------------------------------------------

const loaders: CollectionLoader[] = [
  new CyberPetsLoader(),
  new AnetaAngelsLoader(),
  new CyberCitizensRoninLoader(),
];

const loadersBySlug = new Map<string, CollectionLoader>(
  loaders.map(l => [l.slug, l]),
);

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/** Get all registered collection loaders. */
export function getCollectionLoaders(): CollectionLoader[] {
  return loaders;
}

/** Get a loader by collection name/slug (must match DB `collections.name`). */
export function getLoaderBySlug(slug: string): CollectionLoader | undefined {
  return loadersBySlug.get(slug);
}

/**
 * Find the loader that recognizes a given token_id.
 * Chain parameter prevents collisions between Ergo hex IDs and Ronin uint256 IDs.
 */
export function findLoaderForToken(
  tokenId: string,
  chain: 'ergo' | 'ronin' = 'ergo',
): CollectionLoader | undefined {
  return loaders.find(l => l.chain === chain && l.isToken(tokenId));
}

// Re-export types for convenience
export type { CollectionLoader, TokenEntry, Stats, StatName } from './types.js';
export { STAT_KEYS } from './types.js';
