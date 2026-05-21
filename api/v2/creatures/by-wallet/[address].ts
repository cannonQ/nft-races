import type { VercelRequest, VercelResponse } from '@vercel/node';
import { supabase } from '../../../_lib/supabase.js';
import { getActiveSeasons, getLatestErgoBlock, getUtcMidnightToday, computeCreatureResponse, isValidAddress } from '../../../_lib/helpers.js';
import { getCollectionLoaders, getLoaderBySlug } from '../../../_lib/collections/registry.js';
import type { CollectionLoader } from '../../../_lib/collections/types.js';
import { fetchAddressBalanceWithFallback } from '../../../../lib/ergo/server.js';
import { verifyRoninNFTOwnership } from '../../../../lib/ronin/server.js';
import { registerCreature } from '../../../_lib/register-creature.js';
import { getGameConfig } from '../../../_lib/config.js';
import { checkAndCompleteTreatment } from '../../../_lib/execute-treatment.js';

// ---------------------------------------------------------------------------
// Chain-specific creature discovery
// ---------------------------------------------------------------------------

/**
 * Ergo: Explorer-based discovery + auto-registration of unregistered NFTs.
 */
async function discoverErgoCreatures(
  address: string,
  dbCollections: any[],
  seasonByCollectionId: Map<string, any>,
  hasAnySeason: boolean,
): Promise<any[]> {
  // Fetch ALL tokens in wallet from Explorer (single API call)
  const balance = await fetchAddressBalanceWithFallback(address);
  if (!balance) {
    return [];
  }

  // Identify which wallet tokens belong to which collections (via loaders)
  const walletTokens = balance.tokens.filter((t: any) => t.amount > 0);
  const matchedTokens: Array<{
    tokenId: string;
    collectionId: string;
    loader: CollectionLoader;
    dbCollection: any;
  }> = [];

  for (const col of dbCollections) {
    if (col.chain && col.chain !== 'ergo') continue; // skip non-Ergo collections
    const loader = getLoaderBySlug(col.name);
    if (!loader) continue;

    for (const t of walletTokens) {
      if (loader.isToken(t.tokenId)) {
        matchedTokens.push({
          tokenId: t.tokenId,
          collectionId: col.id,
          loader,
          dbCollection: col,
        });
      }
    }
  }

  const onChainTokenIds = matchedTokens.map(m => m.tokenId);

  // If wallet holds no recognized NFTs, clear stale DB entries and return empty
  if (onChainTokenIds.length === 0) {
    await supabase
      .from('creatures')
      .update({ owner_address: null })
      .eq('owner_address', address);
    return [];
  }

  // Fetch DB creatures matching these token IDs
  const { data: dbCreatures } = await supabase
    .from('creatures')
    .select('*')
    .in('token_id', onChainTokenIds);

  const dbByTokenId = new Map<string, any>(
    (dbCreatures ?? []).map((c: any) => [c.token_id, c])
  );

  // Auto-register missing creatures (for any collection with an active season)
  if (hasAnySeason) {
    const missingTokens = matchedTokens.filter(m => !dbByTokenId.has(m.tokenId));

    for (const missing of missingTokens) {
      const season = seasonByCollectionId.get(missing.collectionId);
      if (!season) continue;

      const result = await registerCreature(
        missing.tokenId,
        address,
        missing.collectionId,
        missing.dbCollection.base_stat_template ?? {},
        missing.dbCollection.trait_mapping ?? {},
        missing.loader,
      );
      if (result.success && result.creatureId) {
        const { data: newCreature } = await supabase
          .from('creatures')
          .select('*')
          .eq('id', result.creatureId)
          .single();
        if (newCreature) {
          dbByTokenId.set(missing.tokenId, newCreature);
        }
      }
    }
  }

  // Update ownership for creatures with wrong/null owner_address (re-claim)
  const ownedCreatures: any[] = [];
  for (const tokenId of onChainTokenIds) {
    const creature = dbByTokenId.get(tokenId);
    if (creature) {
      if (creature.owner_address !== address) {
        await supabase
          .from('creatures')
          .update({ owner_address: address })
          .eq('id', creature.id);
        creature.owner_address = address;
      }
      ownedCreatures.push(creature);
    }
  }

  // Clear stale ownership for Ergo creatures this wallet no longer holds
  const ownedTokenIdSet = new Set(onChainTokenIds);
  const { data: formerlyOwned } = await supabase
    .from('creatures')
    .select('id, token_id, collection_id')
    .eq('owner_address', address);

  // Only clear Ergo-collection creatures (don't touch Ronin creatures for an Ergo address)
  const ergoCollectionIds = new Set(dbCollections.filter(c => !c.chain || c.chain === 'ergo').map(c => c.id));
  const staleIds = (formerlyOwned ?? [])
    .filter((c: any) => ergoCollectionIds.has(c.collection_id) && !ownedTokenIdSet.has(c.token_id))
    .map((c: any) => c.id);

  if (staleIds.length > 0) {
    await supabase
      .from('creatures')
      .update({ owner_address: null })
      .in('id', staleIds);
  }

  return ownedCreatures;
}

/**
 * Ronin: DB-only lookup + per-creature on-chain ownership verification.
 * No auto-registration — Ronin creatures must be explicitly registered via POST /creatures/register.
 */
async function discoverRoninCreatures(
  address: string,
  dbCollections: any[],
  _seasonByCollectionId: Map<string, any>,
): Promise<any[]> {
  // Get Ronin collection IDs
  const roninCollections = dbCollections.filter(c => c.chain === 'ronin');
  if (roninCollections.length === 0) return [];

  const roninCollectionIds = roninCollections.map(c => c.id);
  const contractByCollectionId = new Map<string, string>(
    roninCollections.filter(c => c.contract_address).map(c => [c.id, c.contract_address])
  );

  // Fetch all creatures owned by this address in Ronin collections
  const { data: dbCreatures } = await supabase
    .from('creatures')
    .select('*')
    .eq('owner_address', address)
    .in('collection_id', roninCollectionIds);

  if (!dbCreatures || dbCreatures.length === 0) return [];

  // Verify on-chain ownership for each creature via ownerOf() RPC
  // Sequential to avoid rate-limiting from the public Ronin RPC
  const ownedCreatures: any[] = [];
  const staleIds: string[] = [];

  for (const creature of dbCreatures) {
    const contractAddress = contractByCollectionId.get(creature.collection_id);
    if (!contractAddress) {
      ownedCreatures.push(creature);
      continue;
    }

    try {
      const ownership = await verifyRoninNFTOwnership(address, contractAddress, creature.token_id);
      if (ownership.error) {
        console.warn(`[by-wallet] Ronin ownerOf RPC error for ${creature.token_id}: ${ownership.error}`);
        ownedCreatures.push(creature);
      } else if (ownership.ownsToken) {
        ownedCreatures.push(creature);
      } else {
        staleIds.push(creature.id);
      }
    } catch (err) {
      console.warn(`[by-wallet] Ronin ownerOf check failed for ${creature.token_id}:`, err);
      ownedCreatures.push(creature);
    }
  }

  // Clear stale ownership for creatures no longer held
  if (staleIds.length > 0) {
    await supabase
      .from('creatures')
      .update({ owner_address: null })
      .in('id', staleIds);
  }

  return ownedCreatures;
}

// ---------------------------------------------------------------------------
// Handler
// ---------------------------------------------------------------------------

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed. Use GET.' });
  }

  const address = req.query.address as string;
  const chain = (req.query.chain as string) || 'ergo';

  if (!address) {
    return res.status(400).json({ error: 'Wallet address is required' });
  }

  if (chain !== 'ergo' && chain !== 'ronin') {
    return res.status(400).json({ error: 'chain must be "ergo" or "ronin"' });
  }

  if (!isValidAddress(address, chain)) {
    return res.status(400).json({ error: `Invalid ${chain} wallet address` });
  }

  try {
    // 1. Fetch active seasons (one per collection) and all collections from DB
    const [seasons, { data: dbCollections }] = await Promise.all([
      getActiveSeasons(),
      supabase.from('collections').select('id, name, base_stat_template, trait_mapping, chain, contract_address'),
    ]);

    // Build lookup: collectionId → season
    const seasonByCollectionId = new Map<string, any>();
    for (const s of seasons) {
      seasonByCollectionId.set(s.collection_id, s);
    }

    const hasAnySeason = seasons.length > 0;

    // --- Chain-specific creature discovery ---
    let ownedCreatures: any[];

    if (chain === 'ronin') {
      // Ronin: DB-only lookup — no Explorer equivalent.
      // Creatures must be explicitly registered via POST /creatures/register.
      ownedCreatures = await discoverRoninCreatures(address, dbCollections ?? [], seasonByCollectionId);
    } else {
      // Ergo: Explorer-based discovery + auto-registration
      ownedCreatures = await discoverErgoCreatures(address, dbCollections ?? [], seasonByCollectionId, hasAnySeason);
    }

    if (ownedCreatures.length === 0) {
      return res.status(200).json([]);
    }

    // 9. Get current block height for boost expiry filtering (Ergo-specific)
    let currentBlockHeight = 0;
    if (hasAnySeason && chain === 'ergo') {
      const { height } = await getLatestErgoBlock();
      currentBlockHeight = height;
    }

    // 10. Batch fetch creature_stats, prestige, training logs, boost rewards, leaderboard
    //     across ALL active seasons (each creature uses its collection's season)
    const creatureIds = ownedCreatures.map((c: any) => c.id);
    const allSeasonIds = seasons.map((s: any) => s.id);

    // Cooldown window: fetch regular actions from the last 7 hours (covers 6hr cooldown)
    const cooldownWindowStart = new Date(Date.now() - 7 * 60 * 60 * 1000).toISOString();

    const [statsResult, prestigeResult, logsResult, cooldownLogsResult, boostsResult, leaderboardResult, recoveriesResult] = await Promise.all([
      allSeasonIds.length > 0
        ? supabase
            .from('creature_stats')
            .select('*')
            .in('season_id', allSeasonIds)
            .in('creature_id', creatureIds)
        : { data: [] },
      supabase
        .from('prestige')
        .select('*')
        .in('creature_id', creatureIds),
      // Daily action count: today's logs only
      allSeasonIds.length > 0
        ? supabase
            .from('training_log')
            .select('creature_id, created_at')
            .in('creature_id', creatureIds)
            .in('season_id', allSeasonIds)
            .eq('bonus_action', false)
            .gte('created_at', getUtcMidnightToday())
        : { data: [] },
      // Cooldown calculation: last 7 hours (covers 6hr cooldown window across UTC midnight)
      allSeasonIds.length > 0
        ? supabase
            .from('training_log')
            .select('creature_id, created_at')
            .in('creature_id', creatureIds)
            .in('season_id', allSeasonIds)
            .eq('bonus_action', false)
            .gte('created_at', cooldownWindowStart)
        : { data: [] },
      allSeasonIds.length > 0
        ? supabase
            .from('boost_rewards')
            .select('*')
            .in('creature_id', creatureIds)
            .in('season_id', allSeasonIds)
            .is('spent_at', null)
            .gt('expires_at_height', currentBlockHeight)
        : { data: [] },
      allSeasonIds.length > 0
        ? supabase
            .from('season_leaderboard')
            .select('*')
            .in('season_id', allSeasonIds)
            .in('creature_id', creatureIds)
        : { data: [] },
      allSeasonIds.length > 0
        ? supabase
            .from('recovery_rewards')
            .select('*')
            .in('creature_id', creatureIds)
            .in('season_id', allSeasonIds)
            .is('consumed_at', null)
            .gt('expires_at_height', currentBlockHeight)
        : { data: [] },
    ]);

    const statsMap = new Map<string, any>();
    for (const s of (statsResult.data ?? [])) {
      statsMap.set(s.creature_id, s);
    }

    const prestigeMap = new Map<string, any>();
    for (const p of (prestigeResult.data ?? [])) {
      prestigeMap.set(p.creature_id, p);
    }

    // Daily action count from today's logs
    const actionCountMap = new Map<string, number>();
    for (const log of (logsResult.data ?? [])) {
      const current = actionCountMap.get(log.creature_id) ?? 0;
      actionCountMap.set(log.creature_id, current + 1);
    }

    // Most recent regular action from cooldown window (for cooldown calculation)
    const lastRegularActionMap = new Map<string, string>();
    for (const log of (cooldownLogsResult.data ?? [])) {
      const prev = lastRegularActionMap.get(log.creature_id);
      if (!prev || log.created_at > prev) {
        lastRegularActionMap.set(log.creature_id, log.created_at);
      }
    }

    const boostsMap = new Map<string, any[]>();
    for (const b of (boostsResult.data ?? [])) {
      const arr = boostsMap.get(b.creature_id) ?? [];
      arr.push(b);
      boostsMap.set(b.creature_id, arr);
    }

    const recoveriesMap = new Map<string, any[]>();
    for (const r of (recoveriesResult.data ?? [])) {
      const arr = recoveriesMap.get(r.creature_id) ?? [];
      arr.push(r);
      recoveriesMap.set(r.creature_id, arr);
    }

    const leaderboardMap = new Map<string, any>();
    for (const lb of (leaderboardResult.data ?? [])) {
      leaderboardMap.set(lb.creature_id, lb);
    }

    // Build loader lookup by collection name for image/name resolution
    const loadersByCollectionId = new Map<string, CollectionLoader>();
    for (const col of (dbCollections ?? [])) {
      const loader = getLoaderBySlug(col.name);
      if (loader) loadersByCollectionId.set(col.id, loader);
    }

    // Pre-fetch game configs per collection (for scaled condition decay)
    const gameConfigByCollectionId = new Map<string, Record<string, any>>();
    const uniqueCollectionIds = [...new Set(ownedCreatures.map((c: any) => c.collection_id))];
    await Promise.all(uniqueCollectionIds.map(async (colId: string) => {
      const cfg = await getGameConfig(colId);
      if (cfg) gameConfigByCollectionId.set(colId, cfg);
    }));

    // 11. Lazy treatment completion for creatures with expired treatments
    const treatmentCompletions = ownedCreatures
      .filter((c: any) => {
        const s = statsMap.get(c.id);
        return s?.treatment_type && s.treatment_ends_at && new Date(s.treatment_ends_at) <= new Date();
      })
      .map(async (c: any) => {
        const s = statsMap.get(c.id)!;
        const cfg = gameConfigByCollectionId.get(c.collection_id);
        const completed = await checkAndCompleteTreatment(c.id, s.season_id, cfg);
        if (completed) {
          const { data: refreshed } = await supabase
            .from('creature_stats')
            .select('*')
            .eq('creature_id', c.id)
            .eq('season_id', s.season_id)
            .single();
          if (refreshed) statsMap.set(c.id, refreshed);
        }
      });
    if (treatmentCompletions.length > 0) {
      await Promise.all(treatmentCompletions);
    }

    // 12. Assemble responses
    const result = ownedCreatures.map((creature: any) => {
      const stats = statsMap.get(creature.id) ?? null;
      const prestige = prestigeMap.get(creature.id) ?? null;
      const actionsToday = actionCountMap.get(creature.id) ?? 0;
      const boosts = boostsMap.get(creature.id) ?? [];
      const leaderboard = leaderboardMap.get(creature.id) ?? null;
      const lastRegularAction = lastRegularActionMap.get(creature.id) ?? null;
      const loader = loadersByCollectionId.get(creature.collection_id);
      const gameConfig = gameConfigByCollectionId.get(creature.collection_id);
      const recoveries = recoveriesMap.get(creature.id) ?? [];
      return computeCreatureResponse(creature, stats, prestige, actionsToday, boosts, leaderboard, loader, lastRegularAction, gameConfig, recoveries);
    });

    return res.status(200).json(result);
  } catch (err) {
    console.error('GET /api/v2/creatures/by-wallet error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}
