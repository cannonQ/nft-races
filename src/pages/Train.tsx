import { useState, useEffect, useCallback } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { ArrowLeft, AlertCircle, History, Users } from 'lucide-react';
import { MainLayout } from '@/components/layout/MainLayout';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { useCreature, useCreaturesByWallet, useTrain, useTrainBatch, useTrainingLog, useGameConfig, useCollections } from '@/api';
import { useWallet } from '@/context/WalletContext';
import { useCollectionFilter } from '@/hooks/useCollectionFilter';
import { CollectionFilter } from '@/components/ui/CollectionFilter';
import { trainingActivities as defaultActivities } from '@/data/trainingActivities';
import { TrainingActivity, TrainResponse, Activity, StatBlock, StatType, PaymentCurrency, BatchTrainCreatureInput, BatchTrainResponse } from '@/types/game';
import { CreatureTrainHeader } from '@/components/training/CreatureTrainHeader';
import { ActivityCard } from '@/components/training/ActivityCard';
import { TrainingConfirmModal } from '@/components/training/TrainingConfirmModal';
import { TrainingResultModal } from '@/components/training/TrainingResultModal';
import { BatchTrainingView } from '@/components/training/BatchTrainingView';
import { BatchTrainingResultModal } from '@/components/training/BatchTrainingResultModal';
import { BoostBanner } from '@/components/training/BoostBanner';
import { ActionsDisplay } from '@/components/training/ActionsDisplay';
import { RewardBadges } from '@/components/creatures/RewardBadges';
import { PetImage } from '@/components/creatures/PetImage';
import { TrainingLog } from '@/components/creatures/TrainingLog';
import { ErgoPayTxModal } from '@/components/ergopay/ErgoPayTxModal';
import { requestErgoPayTx, type ErgoPayTxRequest } from '@/lib/ergo/ergopay-tx';
import { buildAndSubmitBatchEntryFeeTx, buildAndSubmitBatchTokenFeeTx } from '@/lib/ergo/transactions';

export default function Train() {
  const { creatureId } = useParams();
  const navigate = useNavigate();
  const { address, walletType, chain, buildAndSubmitEntryFee, buildAndSubmitTokenFee, buildAndSubmitRoninFee } = useWallet();
  const [selectedActivity, setSelectedActivity] = useState<TrainingActivity | null>(null);
  const [showConfirm, setShowConfirm] = useState(false);
  const [showResult, setShowResult] = useState(false);
  const [trainResult, setTrainResult] = useState<TrainResponse | null>(null);
  const [trainError, setTrainError] = useState<string | null>(null);
  const [isTraining, setIsTraining] = useState(false);
  // Snapshot creature state before training so result modal shows correct old→new
  const [preTrainStats, setPreTrainStats] = useState<{ trained: StatBlock; base: StatBlock } | null>(null);
  const [preTrainBoost, setPreTrainBoost] = useState(0);
  const [currentBlockHeight, setCurrentBlockHeight] = useState<number | null>(null);
  // TX tracking for result modal
  const [lastTxId, setLastTxId] = useState<string | null>(null);
  const [lastPaymentCurrency, setLastPaymentCurrency] = useState<PaymentCurrency | undefined>(undefined);
  // ErgoPay payment state
  const [ergoPayTx, setErgoPayTx] = useState<ErgoPayTxRequest | null>(null);
  const [showErgoPayModal, setShowErgoPayModal] = useState(false);
  // Pending boost IDs for ErgoPay flow (needed after payment confirms)
  const [pendingBoostIds, setPendingBoostIds] = useState<string[]>([]);
  // Batch training state
  const [batchMode, setBatchMode] = useState(false);
  const [batchSubmitting, setBatchSubmitting] = useState(false);
  const [batchError, setBatchError] = useState<string | null>(null);
  const [batchResult, setBatchResult] = useState<BatchTrainResponse | null>(null);
  const [showBatchResult, setShowBatchResult] = useState(false);
  const [batchTxId, setBatchTxId] = useState<string | null>(null);
  const [batchPaymentCurrency, setBatchPaymentCurrency] = useState<PaymentCurrency | undefined>(undefined);
  const [batchFeeTokenName, setBatchFeeTokenName] = useState<string | undefined>(undefined);
  const [batchFeeTokenAmount, setBatchFeeTokenAmount] = useState<number | undefined>(undefined);
  const [batchFeeErg, setBatchFeeErg] = useState<number | undefined>(undefined);
  // ErgoPay batch state (separate from single-train ergopay)
  const [batchErgoPayTx, setBatchErgoPayTx] = useState<ErgoPayTxRequest | null>(null);
  const [showBatchErgoPayModal, setShowBatchErgoPayModal] = useState(false);

  const { data: creature, loading: creatureLoading, refetch: refetchCreature } = useCreature(creatureId || null);
  const { data: userCreatures, loading: creaturesLoading, refetch: refetchCreatures } = useCreaturesByWallet(address, chain);
  const { data: collections } = useCollections();
  const { active: activeCollections, toggle: toggleCollection, matches: matchesCollection } = useCollectionFilter();
  const { data: trainingLogs, loading: logsLoading, refetch: refetchLogs } = useTrainingLog(creatureId || null);
  const { data: gameConfig } = useGameConfig(creature?.collectionId);
  // For batch mode, use first collection's config (batch enforces same collection on backend)
  const { data: batchGameConfig } = useGameConfig(
    batchMode && userCreatures && userCreatures.length > 0 ? userCreatures[0].collectionId : undefined,
  );
  const train = useTrain();
  const trainBatch = useTrainBatch();

  // Merge real gain values from game_config into activity definitions.
  // Falls back to hardcoded defaults if config hasn't loaded yet.
  const trainingActivities: TrainingActivity[] = defaultActivities.map((activity) => {
    const serverDef = gameConfig?.activities?.[activity.id];
    if (!serverDef) return activity;
    return {
      ...activity,
      primaryStat: (serverDef.primary as StatType) ?? activity.primaryStat,
      secondaryStat: (serverDef.secondary as StatType) ?? activity.secondaryStat,
      primaryGain: serverDef.primary_gain ?? activity.primaryGain,
      secondaryGain: serverDef.secondary_gain ?? activity.secondaryGain,
      fatigueCost: serverDef.fatigue_cost ?? activity.fatigueCost,
      sharpnessDelta: serverDef.sharpness_delta ?? activity.sharpnessDelta,
    };
  });

  // Fetch current Ergo block height once for boost expiry display
  useEffect(() => {
    fetch('https://api.ergoplatform.com/api/v1/blocks?limit=1')
      .then(r => r.json())
      .then(data => {
        const height = data?.items?.[0]?.height;
        if (height) setCurrentBlockHeight(height);
      })
      .catch(() => {});
  }, []);

  const handleErgoPaySuccess = useCallback((result: any, txId: string) => {
    setShowErgoPayModal(false);
    setLastPaymentCurrency(ergoPayTx?.tokenAmount != null ? 'token' : 'erg');
    setErgoPayTx(null);
    setLastTxId(txId || null);
    setTrainResult(result);
    setShowResult(true);
  }, [ergoPayTx]);

  const handleErgoPayExpired = useCallback(() => {
    setShowErgoPayModal(false);
    setErgoPayTx(null);
    setTrainError('Payment expired. Please try again.');
  }, []);

  // --- Batch training handlers ---

  const handleBatchErgoPaySuccess = useCallback((result: any, txId: string) => {
    setShowBatchErgoPayModal(false);
    setBatchPaymentCurrency(batchErgoPayTx?.tokenAmount != null ? 'token' : 'erg');
    setBatchErgoPayTx(null);
    setBatchTxId(txId || null);
    setBatchResult(result);
    setShowBatchResult(true);
  }, [batchErgoPayTx]);

  const handleBatchErgoPayExpired = useCallback(() => {
    setShowBatchErgoPayModal(false);
    setBatchErgoPayTx(null);
    setBatchError('Payment expired. Please try again.');
  }, []);

  const batchRequireFees = batchGameConfig?.requireFees ?? false;
  const batchTreasuryErgoTree = batchGameConfig?.treasuryErgoTree ?? '';
  const batchTrainingFeeNanoerg = batchGameConfig?.trainingFeeNanoerg ?? 10_000_000;
  const batchFeeToken = batchGameConfig?.feeToken ?? null;
  const batchTrainingFeeToken = batchFeeToken?.training_fee ?? null;

  const handleBatchSubmit = useCallback(async (
    batchCreatures: BatchTrainCreatureInput[],
    paymentCurrency?: PaymentCurrency,
  ) => {
    if (!address || batchCreatures.length === 0) return;
    setBatchError(null);
    setBatchSubmitting(true);

    // Track fee info for result modal
    const count = batchCreatures.length;

    try {
      if (!batchRequireFees) {
        // Alpha mode: no fees
        setBatchTxId(null);
        setBatchPaymentCurrency(undefined);
        setBatchFeeTokenName(undefined);
        setBatchFeeTokenAmount(undefined);
        setBatchFeeErg(undefined);
        const result = await (trainBatch.mutate as any)(batchCreatures, address);
        setBatchResult(result);
        setShowBatchResult(true);
      } else if (walletType === 'nautilus') {
        let txId: string;

        if (paymentCurrency === 'token' && batchFeeToken && batchTrainingFeeToken) {
          // Token payment via Babel box
          const entries = batchCreatures.map((c) => ({
            feeTokenId: batchFeeToken.token_id,
            feeTokenAmount: BigInt(batchTrainingFeeToken) * BigInt(10 ** batchFeeToken.decimals),
            metadata: {
              actionType: 'train',
              tokenId: (userCreatures || []).find((uc) => uc.id === c.creatureId)?.tokenId ?? '',
              context: c.activity,
            },
          }));
          txId = await buildAndSubmitBatchTokenFeeTx(entries, batchTreasuryErgoTree);
          setBatchFeeTokenName(batchFeeToken.name);
          setBatchFeeTokenAmount(batchTrainingFeeToken * count);
          setBatchFeeErg(undefined);
        } else {
          // ERG payment
          const entries = batchCreatures.map((c) => ({
            entryFeeNanoErgs: batchTrainingFeeNanoerg,
            metadata: {
              actionType: 'train',
              tokenId: (userCreatures || []).find((uc) => uc.id === c.creatureId)?.tokenId ?? '',
              context: c.activity,
            },
          }));
          txId = await buildAndSubmitBatchEntryFeeTx(entries, batchTreasuryErgoTree);
          setBatchFeeErg((batchTrainingFeeNanoerg * count) / 1_000_000_000);
          setBatchFeeTokenName(undefined);
          setBatchFeeTokenAmount(undefined);
        }

        setBatchTxId(txId);
        setBatchPaymentCurrency(paymentCurrency);
        const result = await (trainBatch.mutate as any)(batchCreatures, address, txId, paymentCurrency);
        setBatchResult(result);
        setShowBatchResult(true);
      } else if (walletType === 'ronin') {
        // RON payment via Ronin Wallet
        const roninTreasury = batchGameConfig?.roninTreasuryAddress ?? '0x080723FBb6De9CEF0b0060B8Fc5b26172beB689A';
        const roninFeeWei = batchGameConfig?.roninTrainingFeeWei ?? '10000000000000000';
        const totalWei = (BigInt(roninFeeWei) * BigInt(count)).toString();

        // Build memo with CC#s
        const ccNums = batchCreatures.map((c) => {
          const cr = (userCreatures || []).find((uc) => uc.id === c.creatureId);
          return cr ? `#${cr.tokenId}` : null;
        }).filter(Boolean).join(', ');
        const memo = `CyberPets Racing: Batch Training - CC ${ccNums}`;

        const txId = await buildAndSubmitRoninFee(totalWei, roninTreasury, memo);

        setBatchTxId(txId);
        setBatchPaymentCurrency('ron');
        setBatchFeeTokenName(undefined);
        setBatchFeeTokenAmount(undefined);
        setBatchFeeErg(undefined);
        const result = await (trainBatch.mutate as any)(batchCreatures, address, txId, 'ron');
        setBatchResult(result);
        setShowBatchResult(true);
      } else if (walletType === 'ergopay') {
        // ErgoPay: request payment, modal takes over
        const txReq = await requestErgoPayTx({
          actionType: 'training_fee',
          walletAddress: address,
          creatures: batchCreatures,
          paymentCurrency,
        });
        setBatchErgoPayTx(txReq);
        setShowBatchErgoPayModal(true);
        setBatchSubmitting(false);
        return; // Modal handles the rest
      }
    } catch (err) {
      console.error('[Train] Batch training error:', err);
      const msg = err instanceof Error
        ? err.message
        : typeof err === 'string' ? err
        : (err && typeof err === 'object' && 'info' in err) ? String((err as any).info)
        : 'Batch training failed';
      setBatchError(msg);
    } finally {
      setBatchSubmitting(false);
    }
  }, [address, walletType, batchRequireFees, batchTreasuryErgoTree, batchTrainingFeeNanoerg, batchFeeToken, batchTrainingFeeToken, trainBatch, userCreatures, batchGameConfig, buildAndSubmitRoninFee]);

  const handleBatchResultClose = useCallback(() => {
    setShowBatchResult(false);
    setBatchResult(null);
    setBatchTxId(null);
    setBatchPaymentCurrency(undefined);
    setBatchFeeTokenName(undefined);
    setBatchFeeTokenAmount(undefined);
    setBatchFeeErg(undefined);
    // Refresh creature list to show updated stats
    if (refetchCreatures) refetchCreatures();
  }, [refetchCreatures]);

  // Filter creatures by active collection for both single + batch views
  const filteredCreatures = (userCreatures || []).filter((c) => matchesCollection(c.collectionId));

  // If no creature selected, show selection view (or batch mode)
  if (!creatureId) {
    return (
      <MainLayout>
        <div className={batchMode ? 'max-w-6xl mx-auto' : 'max-w-4xl mx-auto'}>
          {/* Header with batch toggle */}
          <div className="flex items-center justify-between mb-2">
            <h1 className="font-display text-2xl md:text-3xl font-bold text-foreground">
              Training Center
            </h1>
            {!batchMode && userCreatures && userCreatures.length > 1 && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setBatchMode(true)}
                className="hidden md:inline-flex border-primary/30 text-primary hover:bg-primary/10"
              >
                <Users className="w-4 h-4 mr-2" />
                Batch Train
              </Button>
            )}
          </div>
          {!batchMode && (
            <p className="text-muted-foreground mb-6">
              Select a creature to begin training
            </p>
          )}

          <CollectionFilter
            collections={collections || []}
            active={activeCollections}
            onToggle={toggleCollection}
            className="mb-4"
          />

          {batchMode ? (
            <>
              <BatchTrainingView
                creatures={filteredCreatures}
                gameConfig={batchGameConfig}
                requireFees={batchRequireFees}
                feeToken={batchFeeToken}
                trainingFeeNanoerg={batchTrainingFeeNanoerg}
                chain={chain}
                onSubmit={handleBatchSubmit}
                submitting={batchSubmitting}
                error={batchError}
                onCancel={() => {
                  setBatchMode(false);
                  setBatchError(null);
                }}
              />

              <BatchTrainingResultModal
                open={showBatchResult}
                onOpenChange={(open) => {
                  if (!open) handleBatchResultClose();
                }}
                result={batchResult}
                creatures={filteredCreatures}
                txId={batchTxId}
                feeTokenName={batchFeeTokenName}
                feeTokenAmount={batchFeeTokenAmount}
                feeErg={batchFeeErg}
              />

              {batchErgoPayTx && (
                <ErgoPayTxModal
                  open={showBatchErgoPayModal}
                  onOpenChange={setShowBatchErgoPayModal}
                  ergoPayUrl={batchErgoPayTx.ergoPayUrl}
                  requestId={batchErgoPayTx.requestId}
                  amount={batchErgoPayTx.amount}
                  description="Batch training fee payment"
                  onSuccess={handleBatchErgoPaySuccess}
                  onExpired={handleBatchErgoPayExpired}
                  tokenAmount={batchErgoPayTx.tokenAmount}
                  tokenName={batchErgoPayTx.tokenName}
                />
              )}
            </>
          ) : creaturesLoading ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {[1, 2].map((i) => (
                <Skeleton key={i} className="h-32 rounded-xl" />
              ))}
            </div>
          ) : !userCreatures || userCreatures.length === 0 ? (
            <div className="cyber-card rounded-xl p-8 text-center">
              <AlertCircle className="w-12 h-12 text-muted-foreground mx-auto mb-4" />
              <p className="text-muted-foreground">
                You don't have any creatures yet. Register an NFT to start training.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {filteredCreatures.map((c) => {
                const isOnCooldown = c.cooldownEndsAt && new Date(c.cooldownEndsAt) > new Date();
                const hasRewards = c.bonusActions > 0 || c.boosts.length > 0;
                return (
                  <button
                    key={c.id}
                    onClick={() => navigate(`/train/${c.id}`)}
                    className={`cyber-card rounded-xl p-4 text-left transition-all duration-200
                      hover:border-primary/50 hover:scale-[1.02]
                      ${hasRewards ? 'ring-1 ring-primary/30' : ''}`}
                  >
                    <div className="flex items-center gap-3">
                      <PetImage
                        src={c.imageUrl}
                        fallbackSrc={c.fallbackImageUrl}
                        alt={c.name}
                        className="w-12 h-12 rounded-lg shrink-0"
                      />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between">
                          <h3 className="font-display text-lg font-semibold text-foreground">
                            {c.name}
                          </h3>
                          {isOnCooldown && (
                            <span className="text-xs text-muted-foreground font-mono">
                              On cooldown
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-muted-foreground capitalize">{c.rarity}</p>
                        <RewardBadges
                          bonusActions={c.bonusActions}
                          boosts={c.boosts}
                          compact
                        />
                      </div>
                    </div>
                    <div className="mt-2 flex gap-4 text-xs">
                      <span className="text-muted-foreground">
                        Fatigue: <span className={c.fatigue > 60 ? 'text-destructive' : 'text-foreground'}>{c.fatigue}%</span>
                      </span>
                      <span className="text-muted-foreground">
                        Sharpness: <span className="text-primary">{c.sharpness}%</span>
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </MainLayout>
    );
  }

  if (creatureLoading) {
    return (
      <MainLayout>
        <div className="max-w-6xl mx-auto space-y-6">
          <Skeleton className="h-8 w-32" />
          <Skeleton className="h-40 rounded-xl" />
          <Skeleton className="h-64 rounded-xl" />
        </div>
      </MainLayout>
    );
  }

  if (!creature) {
    return (
      <MainLayout>
        <div className="max-w-4xl mx-auto text-center">
          <p className="text-muted-foreground">Creature not found</p>
          <Button asChild variant="outline" className="mt-4">
            <Link to="/train">Back to Training</Link>
          </Button>
        </div>
      </MainLayout>
    );
  }

  const isOnCooldown = creature.cooldownEndsAt && new Date(creature.cooldownEndsAt) > new Date();

  const handleSelectActivity = (activity: TrainingActivity) => {
    setSelectedActivity(activity);
    setShowConfirm(true);
  };

  const requireFees = gameConfig?.requireFees ?? false;
  const treasuryErgoTree = gameConfig?.treasuryErgoTree ?? '';
  const trainingFeeNanoerg = gameConfig?.trainingFeeNanoerg ?? 10_000_000;
  const feeToken = gameConfig?.feeToken ?? null;
  const trainingFeeToken = feeToken?.training_fee ?? null;

  const snapshotPreTrainState = (selectedBoostIds: string[]) => {
    if (!creature) return;
    setPreTrainStats({ trained: { ...creature.trainedStats }, base: { ...creature.baseStats } });
    const selectedBoostTotal = creature.boosts
      .filter(b => selectedBoostIds.includes(b.id))
      .reduce((sum, b) => sum + b.multiplier, 0);
    setPreTrainBoost(selectedBoostTotal);
  };

  const handleConfirmTraining = async (selectedBoostIds: string[], paymentCurrency?: PaymentCurrency) => {
    if (!selectedActivity || !creatureId || !address || !creature) return;
    // Keep confirm modal open — it shows "Signing..." while Nautilus is up.
    setTrainError(null);
    setIsTraining(true);

    snapshotPreTrainState(selectedBoostIds);

    try {
      if (!requireFees) {
        // Alpha mode: no fees
        setLastTxId(null);
        setLastPaymentCurrency(undefined);
        const result = await train.mutate(
          creatureId,
          selectedActivity.id as Activity,
          address,
          selectedBoostIds.length > 0 ? selectedBoostIds : undefined,
        );
        setTrainResult(result);
        setShowConfirm(false);
        setShowResult(true);
      } else if (walletType === 'nautilus') {
        let txId: string;
        const metadata = {
          actionType: 'train',
          tokenId: creature.tokenId,
          context: selectedActivity.id,
        };

        if (paymentCurrency === 'token' && feeToken && trainingFeeToken) {
          // Token payment via Babel box
          txId = await buildAndSubmitTokenFee(
            { tokenId: feeToken.token_id, amount: BigInt(trainingFeeToken) * BigInt(10 ** feeToken.decimals) },
            treasuryErgoTree,
            metadata,
          );
        } else {
          // ERG payment
          txId = await buildAndSubmitEntryFee(trainingFeeNanoerg, treasuryErgoTree, metadata);
        }

        setLastTxId(txId);
        setLastPaymentCurrency(paymentCurrency);
        const result = await train.mutate(
          creatureId,
          selectedActivity.id as Activity,
          address,
          selectedBoostIds.length > 0 ? selectedBoostIds : undefined,
          txId,
          paymentCurrency,
        );
        setTrainResult(result);
        setShowConfirm(false);
        setShowResult(true);
      } else if (walletType === 'ronin') {
        // RON payment via Ronin Wallet
        const roninTreasury = gameConfig?.roninTreasuryAddress ?? '0x080723FBb6De9CEF0b0060B8Fc5b26172beB689A';
        const roninFeeWei = gameConfig?.roninTrainingFeeWei ?? '10000000000000000';
        const memo = `CyberPets Racing: Training - CC #${creature.tokenId} - ${selectedActivity.label}`;
        const txId = await buildAndSubmitRoninFee(roninFeeWei, roninTreasury, memo);

        setLastTxId(txId);
        setLastPaymentCurrency('ron');
        const result = await train.mutate(
          creatureId,
          selectedActivity.id as Activity,
          address,
          selectedBoostIds.length > 0 ? selectedBoostIds : undefined,
          txId,
          'ron',
        );
        setTrainResult(result);
        setShowConfirm(false);
        setShowResult(true);
      } else if (walletType === 'ergopay') {
        // ErgoPay: close confirm modal, ErgoPay modal takes over
        setShowConfirm(false);
        setPendingBoostIds(selectedBoostIds);
        const txReq = await requestErgoPayTx({
          actionType: 'training_fee',
          walletAddress: address,
          creatureId,
          activity: selectedActivity.id,
          boostRewardIds: selectedBoostIds.length > 0 ? selectedBoostIds : undefined,
          paymentCurrency,
        });
        setErgoPayTx(txReq);
        setShowErgoPayModal(true);
        setIsTraining(false);
        return; // Don't set isTraining=false in finally — modal handles flow
      }
    } catch (err) {
      console.error('[Train] Training error:', err);
      const msg = err instanceof Error
        ? err.message
        : typeof err === 'string' ? err
        : (err && typeof err === 'object' && 'info' in err) ? String((err as any).info)
        : 'Training failed';
      setTrainError(msg);
      setShowConfirm(false);
    } finally {
      setIsTraining(false);
    }
  };

  const handleResultClose = () => {
    setShowResult(false);
    setSelectedActivity(null);
    setTrainResult(null);
    setLastTxId(null);
    setLastPaymentCurrency(undefined);
    refetchCreature();
    refetchLogs();
  };

  return (
    <MainLayout>
      <div className="max-w-6xl mx-auto space-y-6">
        <Button
          variant="ghost"
          size="sm"
          onClick={() => navigate(-1)}
          className="text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="w-4 h-4 mr-2" />
          Back
        </Button>

        <CreatureTrainHeader creature={creature} />
        <ActionsDisplay
          actionsRemaining={creature.actionsRemaining}
          maxActionsToday={creature.maxActionsToday}
          bonusActions={creature.bonusActions}
        />
        <BoostBanner boosts={creature.boosts} currentBlockHeight={currentBlockHeight} />

        <Sheet>
          <SheetTrigger asChild>
            <Button variant="outline" size="sm" className="border-muted-foreground/30">
              <History className="w-4 h-4 mr-2" />
              Training Log
            </Button>
          </SheetTrigger>
          <SheetContent className="cyber-card border-l-primary/20 overflow-y-auto">
            <SheetHeader>
              <SheetTitle className="font-display text-lg text-foreground">
                Training History
              </SheetTitle>
            </SheetHeader>
            <div className="mt-4">
              {logsLoading ? (
                <div className="space-y-3">
                  {[1, 2, 3].map((i) => (
                    <Skeleton key={i} className="h-16 w-full rounded-lg" />
                  ))}
                </div>
              ) : (
                <TrainingLog logs={(trainingLogs || []).slice(0, 20)} />
              )}
            </div>
          </SheetContent>
        </Sheet>

        {isOnCooldown && (
          <div className="cyber-card rounded-lg p-4 border-destructive/30 bg-destructive/5">
            <div className="flex items-center gap-3">
              <AlertCircle className="w-5 h-5 text-destructive" />
              <p className="text-sm text-destructive">
                This creature is on cooldown and cannot train right now.
              </p>
            </div>
          </div>
        )}

        {trainError && (
          <div className="cyber-card rounded-lg p-4 border-destructive/30 bg-destructive/5">
            <div className="flex items-center gap-3">
              <AlertCircle className="w-5 h-5 text-destructive shrink-0" />
              <div className="text-sm">
                <p className="text-destructive">{trainError}</p>
                {trainError.toLowerCase().includes('cooldown') && (
                  <Link to="/faq" className="text-muted-foreground hover:text-primary transition-colors underline underline-offset-2">
                    Learn more about cooldowns and training in the FAQ
                  </Link>
                )}
              </div>
            </div>
          </div>
        )}

        <div>
          <h2 className="font-display text-xl font-semibold text-foreground mb-4">
            Choose Training Activity
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {trainingActivities.map((activity, index) => (
              <div
                key={activity.id}
                className="animate-slide-up"
                style={{ animationDelay: `${index * 50}ms` }}
              >
                <ActivityCard
                  activity={activity}
                  disabled={isOnCooldown || creature.actionsRemaining === 0 || isTraining}
                  onSelect={handleSelectActivity}
                  hasBoostsAvailable={creature.boosts.length > 0}
                />
              </div>
            ))}
          </div>
        </div>

        <TrainingConfirmModal
          open={showConfirm}
          onOpenChange={setShowConfirm}
          creature={creature}
          activity={selectedActivity}
          currentBlockHeight={currentBlockHeight}
          onConfirm={handleConfirmTraining}
          requireFees={requireFees}
          walletType={walletType}
          submitting={isTraining}
          feeToken={feeToken}
          trainingFeeNanoerg={trainingFeeNanoerg}
          trainingFeeToken={trainingFeeToken ?? undefined}
          roninTrainingFeeWei={gameConfig?.roninTrainingFeeWei}
        />

        <TrainingResultModal
          open={showResult}
          onOpenChange={handleResultClose}
          creature={creature}
          activity={selectedActivity}
          boostMultiplier={preTrainBoost}
          preTrainStats={preTrainStats}
          trainResult={trainResult}
          txId={lastTxId}
          feeErg={requireFees && lastPaymentCurrency !== 'token' && lastPaymentCurrency !== 'ron' ? trainingFeeNanoerg / 1_000_000_000 : undefined}
          feeTokenName={lastPaymentCurrency === 'token' && feeToken ? feeToken.name : lastPaymentCurrency === 'ron' ? 'RON' : undefined}
          feeTokenAmount={lastPaymentCurrency === 'token' && trainingFeeToken ? trainingFeeToken : lastPaymentCurrency === 'ron' ? 0.01 : undefined}
        />

        {ergoPayTx && (
          <ErgoPayTxModal
            open={showErgoPayModal}
            onOpenChange={setShowErgoPayModal}
            ergoPayUrl={ergoPayTx.ergoPayUrl}
            requestId={ergoPayTx.requestId}
            amount={ergoPayTx.amount}
            description="Training fee payment"
            onSuccess={handleErgoPaySuccess}
            onExpired={handleErgoPayExpired}
            tokenAmount={ergoPayTx.tokenAmount}
            tokenName={ergoPayTx.tokenName}
          />
        )}
      </div>
    </MainLayout>
  );
}
