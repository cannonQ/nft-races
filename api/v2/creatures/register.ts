import type { VercelRequest, VercelResponse } from '@vercel/node';
import { supabase } from '../../_lib/supabase.js';
import { getActiveSeason, getOrCreateCreatureStats, computeCreatureResponse, isValidAddress } from '../../_lib/helpers.js';
import { findLoaderForToken } from '../../_lib/collections/registry.js';
import { verifyNFTOwnership } from '../../../lib/ergo/server.js';
import { verifyRoninNFTOwnership, fetchTokenMetadata } from '../../../lib/ronin/server.js';
import { registerCreature } from '../../_lib/register-creature.js';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed. Use POST.' });
  }

  const { tokenId, walletAddress, chain = 'ergo' } = req.body ?? {};

  if (!tokenId || !walletAddress) {
    return res.status(400).json({ error: 'tokenId and walletAddress are required' });
  }

  if (chain !== 'ergo' && chain !== 'ronin') {
    return res.status(400).json({ error: 'chain must be "ergo" or "ronin"' });
  }

  if (!isValidAddress(walletAddress, chain)) {
    return res.status(400).json({ error: `Invalid ${chain} wallet address` });
  }

  try {
    // 1. Find which collection this token belongs to (via loader registry, chain-scoped)
    const loader = findLoaderForToken(tokenId, chain);
    if (!loader) {
      return res.status(400).json({ error: 'Token is not recognized as a valid NFT in any supported collection' });
    }

    // 2. Fetch collection config from DB (match by loader slug = collections.name)
    const { data: collection, error: collErr } = await supabase
      .from('collections')
      .select('id, base_stat_template, trait_mapping, contract_address')
      .eq('name', loader.slug)
      .single();

    if (collErr || !collection) {
      return res.status(500).json({ error: `Failed to load collection config for ${loader.slug}` });
    }

    // 3. Verify on-chain ownership (chain-specific)
    if (chain === 'ronin') {
      if (!collection.contract_address) {
        return res.status(500).json({ error: 'Collection missing contract address' });
      }
      const ownership = await verifyRoninNFTOwnership(walletAddress, collection.contract_address, tokenId);
      if (!ownership.ownsToken) {
        return res.status(400).json({
          error: ownership.error || 'Wallet does not currently own this NFT on Ronin',
        });
      }
    } else {
      const ownership = await verifyNFTOwnership(walletAddress, tokenId);
      if (!ownership.ownsToken) {
        return res.status(400).json({ error: 'Wallet does not currently own this NFT on-chain' });
      }
    }

    // 4. Check not already registered
    const { data: existing } = await supabase
      .from('creatures')
      .select('id')
      .eq('token_id', tokenId)
      .eq('collection_id', collection.id)
      .limit(1);

    if (existing && existing.length > 0) {
      return res.status(409).json({ error: 'This NFT is already registered' });
    }

    // 5. Get active season for this collection
    const season = await getActiveSeason(collection.id);
    if (!season) {
      return res.status(400).json({ error: 'No active season for this collection — cannot register outside a season' });
    }

    // 6. For Ronin: fetch on-chain metadata via tokenURI() to build a full token entry
    let tokenOverride;
    if (chain === 'ronin' && collection.contract_address) {
      const onChainMeta = await fetchTokenMetadata(collection.contract_address, tokenId);
      if (onChainMeta) {
        tokenOverride = {
          token_id: tokenId,
          name: onChainMeta.name || `CyberCitizen #${tokenId}`,
          attributes: onChainMeta.attributes || [],
          image: onChainMeta.image || null,
        };
      }
    }

    // 7. Register via shared helper
    const result = await registerCreature(
      tokenId,
      walletAddress,
      collection.id,
      collection.base_stat_template || {},
      collection.trait_mapping || {},
      loader,
      tokenOverride,
    );

    if (!result.success) {
      return res.status(500).json({ error: result.error || 'Failed to register creature' });
    }

    // 8. Build full CreatureWithStats response
    const { data: creatureRow } = await supabase
      .from('creatures')
      .select('*')
      .eq('id', result.creatureId)
      .single();

    // Lazy init: getOrCreateCreatureStats creates stats + prestige on first access
    const statsRow = await getOrCreateCreatureStats(result.creatureId!, season.id);

    const { data: prestigeRow } = await supabase
      .from('prestige')
      .select('*')
      .eq('creature_id', result.creatureId)
      .single();

    const creature = computeCreatureResponse(creatureRow, statsRow, prestigeRow, 0, [], null, loader);

    return res.status(201).json({ success: true, creature });
  } catch (err) {
    console.error('POST /api/v2/creatures/register error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}
