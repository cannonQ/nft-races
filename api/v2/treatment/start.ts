import type { VercelRequest, VercelResponse } from '@vercel/node';
import { executeTreatmentStart } from '../../_lib/execute-treatment.js';
import { ActionError } from '../../_lib/execute-action.js';
import { REQUIRE_FEES, RONIN_TREASURY_ADDRESS } from '../../_lib/constants.js';
import { isValidUUID, isValidAddress } from '../../_lib/helpers.js';
import { isTxIdUsed, verifyRoninTxOnChain } from '../../_lib/verify-tx.js';
import { checkRateLimit, getClientIp } from '../../_lib/rate-limit.js';
import { getGameConfig } from '../../_lib/config.js';
import { supabase } from '../../_lib/supabase.js';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed. Use POST.' });
  }

  const rl = checkRateLimit(`${getClientIp(req)}:treatment`, 10, 60_000);
  if (rl.limited) {
    return res.status(429).json({ error: 'Too many requests', retryAfter: rl.retryAfter });
  }

  const { creatureId, treatmentType, walletAddress, txId, paymentCurrency } = req.body ?? {};

  if (!creatureId || !treatmentType || !walletAddress) {
    return res.status(400).json({ error: 'creatureId, treatmentType, and walletAddress are required' });
  }

  if (!isValidUUID(creatureId) || typeof treatmentType !== 'string') {
    return res.status(400).json({ error: 'Invalid parameter format' });
  }

  // Determine chain from creature's collection
  let chain: 'ergo' | 'ronin' = 'ergo';
  let collectionId: string | null = null;
  {
    const { data: creature } = await supabase
      .from('creatures')
      .select('collection_id, collections!inner(chain)')
      .eq('id', creatureId)
      .single();
    collectionId = creature?.collection_id ?? null;
    chain = (creature?.collections as any)?.chain === 'ronin' ? 'ronin' : 'ergo';
  }

  if (!isValidAddress(walletAddress, chain)) {
    return res.status(400).json({ error: 'Invalid wallet address format' });
  }

  // Look up collection for fee token config + ronin fees
  let feeToken: any = null;
  let mergedConfig: Record<string, any> | null = null;
  if (REQUIRE_FEES && collectionId) {
    mergedConfig = await getGameConfig(collectionId);
    feeToken = mergedConfig?.fee_token ?? null;
  }

  // Fee gate
  if (REQUIRE_FEES && !txId) {
    const treatmentFeeToken = feeToken?.treatment_fees?.[treatmentType] ?? null;
    return res.status(402).json({
      error: 'Payment required',
      feeToken: feeToken && treatmentFeeToken ? {
        tokenId: feeToken.token_id,
        name: feeToken.name,
        amount: treatmentFeeToken,
        decimals: feeToken.decimals,
      } : null,
      message: 'Treatment requires a fee. Submit a txId with your request.',
    });
  }

  // TX dedup + verification
  if (REQUIRE_FEES && txId) {
    if (await isTxIdUsed(txId)) {
      return res.status(409).json({ error: 'This transaction has already been used' });
    }

    if (paymentCurrency === 'ron') {
      const roninTreatmentFees = mergedConfig?.ronin_fees?.treatment_fees ?? {};
      const expectedWei = roninTreatmentFees[treatmentType];
      if (!expectedWei) {
        return res.status(400).json({ error: 'RON treatment fee not configured for this treatment type' });
      }
      const v = await verifyRoninTxOnChain(txId, RONIN_TREASURY_ADDRESS, expectedWei);
      if (!v.valid) {
        return res.status(400).json({ error: v.reason });
      }
    }
  }

  try {
    // Resolve RON fee amount for ledger entry
    const roninTreatmentFeeWei = mergedConfig?.ronin_fees?.treatment_fees?.[treatmentType] ?? null;

    const result = await executeTreatmentStart({
      creatureId,
      treatmentType,
      walletAddress,
      txId,
      paymentCurrency: paymentCurrency === 'token' ? 'token' : paymentCurrency === 'ron' ? 'ron' : 'erg',
      feeTokenId: paymentCurrency === 'token' && feeToken ? feeToken.token_id : paymentCurrency === 'ron' ? 'RON' : undefined,
      feeTokenAmount: paymentCurrency === 'token' ? feeToken?.treatment_fees?.[treatmentType] : paymentCurrency === 'ron' && roninTreatmentFeeWei ? Number(roninTreatmentFeeWei) : undefined,
      chain,
    });
    return res.status(200).json(result);
  } catch (err) {
    if (err instanceof ActionError) {
      return res.status(err.status).json({ error: err.message });
    }
    console.error('POST /api/v2/treatment/start error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}
