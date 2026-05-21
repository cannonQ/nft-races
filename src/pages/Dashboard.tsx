import { useMemo, useState, useEffect, useCallback, useRef } from 'react';
import { Search, Loader2 } from 'lucide-react';
import { useCreaturesByWallet, useCollections } from '@/api';
import { useWallet } from '@/context/WalletContext';
import { useCollectionFilter } from '@/hooks/useCollectionFilter';
import { CreatureCard } from '@/components/creatures/CreatureCard';
import { InvestmentSummary } from '@/components/dashboard/InvestmentSummary';
import { SeasonEarnings } from '@/components/dashboard/SeasonEarnings';
import { CollectionFilter } from '@/components/ui/CollectionFilter';
import { MainLayout } from '@/components/layout/MainLayout';
import { Skeleton } from '@/components/ui/skeleton';
import { discoverRoninTokens } from '@/lib/ronin/discovery';
import { API_BASE } from '@/api/config';

export default function Dashboard() {
  const { address, chain, getRoninProvider } = useWallet();
  const { data: creatures, loading, refetch: refetchCreatures } = useCreaturesByWallet(address, chain);
  const { data: collections } = useCollections();
  const { active: activeCollections, toggle: toggleCollection, matches: matchesCollection } = useCollectionFilter();
  // Ronin auto-discovery state
  const [discovering, setDiscovering] = useState(false);
  const discoveryAttemptedRef = useRef(false);

  // Auto-discover Ronin creatures when wallet is connected
  const discoverAndRegister = useCallback(async () => {
    if (
      chain !== 'ronin' ||
      !address ||
      !collections ||
      loading ||
      !creatures ||
      discoveryAttemptedRef.current
    ) return;

    discoveryAttemptedRef.current = true;

    // Find Ronin collections with contract addresses
    const roninCollections = collections.filter(c => c.chain === 'ronin' && c.contractAddress);
    if (roninCollections.length === 0) return;

    try {
      const provider = await getRoninProvider();
      let registered = 0;

      for (const col of roninCollections) {
        const onChainTokenIds = await discoverRoninTokens(provider, address, col.contractAddress!);
        // Find tokens not yet in our creature list
        const existingTokenIds = new Set(
          creatures.filter(c => c.collectionId === col.id).map(c => c.tokenId)
        );
        const missing = onChainTokenIds.filter(id => !existingTokenIds.has(id));

        if (missing.length === 0) continue;

        setDiscovering(true);

        for (const tokenId of missing) {
          try {
            // Direct fetch instead of useRegisterCreature hook to avoid error state side-effects
            const resp = await fetch(`${API_BASE}/creatures/register`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ tokenId, walletAddress: address, chain: 'ronin' }),
            });
            if (resp.ok) registered++;
            // 409 = already registered, other errors — silently skip
          } catch {
            // Network error — skip
          }
        }
      }

      if (registered > 0) {
        refetchCreatures();
      }
    } catch {
      // Discovery failed (provider unavailable, RPC error) — silent fail
    } finally {
      setDiscovering(false);
    }
  }, [chain, address, collections, loading, creatures, getRoninProvider, refetchCreatures]);

  useEffect(() => {
    discoverAndRegister();
  }, [discoverAndRegister]);

  // Reset discovery flag when wallet changes
  useEffect(() => {
    discoveryAttemptedRef.current = false;
  }, [address, chain]);

  const filteredCreatures = useMemo(
    () => (creatures || []).filter(c => matchesCollection(c.collectionId)),
    [creatures, matchesCollection]
  );

  const isLoading = loading || discovering;

  return (
    <MainLayout>
      <div className="max-w-7xl mx-auto">
        {/* Page Header */}
        <div className="flex items-center justify-between mb-6">
          <div>
            <h1 className="font-display text-2xl md:text-3xl font-bold text-foreground">
              Your Creatures
            </h1>
            <p className="text-muted-foreground text-sm mt-1">
              {discovering ? (
                <span className="flex items-center gap-1.5">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Discovering CyberCitizens...
                </span>
              ) : (
                <>{creatures?.length || 0} creature{(creatures?.length || 0) !== 1 ? 's' : ''} registered</>
              )}
            </p>
          </div>
        </div>

        <CollectionFilter
          collections={collections || []}
          active={activeCollections}
          onToggle={toggleCollection}
          className="mb-4"
        />

        <InvestmentSummary />
        <SeasonEarnings />

        {isLoading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {[1, 2, 3, 4].map((i) => (
              <Skeleton key={i} className="h-80 rounded-xl" />
            ))}
          </div>
        ) : !creatures || creatures.length === 0 ? (
          <div className="cyber-card rounded-xl p-12 flex flex-col items-center justify-center text-center">
            <div className="w-20 h-20 rounded-full bg-primary/10 flex items-center justify-center mb-6">
              <Search className="w-10 h-10 text-primary" />
            </div>
            <h2 className="font-display text-xl font-semibold text-foreground mb-2">
              No NFTs Found
            </h2>
            <p className="text-muted-foreground max-w-md">
              Supported NFTs in your wallet are detected automatically.
              Make sure your wallet contains NFTs from a supported collection.
            </p>
          </div>
        ) : filteredCreatures.length === 0 ? (
          <div className="cyber-card rounded-xl p-8 text-center">
            <p className="text-muted-foreground">
              No creatures match the selected filter. Try selecting a different collection.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {filteredCreatures.map((creature, index) => (
              <CreatureCard
                key={creature.id}
                creature={creature}
                className="animate-slide-up"
                style={{ animationDelay: `${index * 50}ms` } as React.CSSProperties}
              />
            ))}
          </div>
        )}
      </div>
    </MainLayout>
  );
}
