/**
 * Ronin RON Fee Transaction Building
 *
 * Simple native RON transfer via the injected Ronin wallet provider.
 * No ethers.js needed — uses raw JSON-RPC eth_sendTransaction.
 */

/**
 * Build and submit a RON fee payment to the treasury.
 *
 * @param provider - Ronin wallet provider (from connector.getProvider())
 * @param fromAddress - The sender's wallet address
 * @param treasuryAddress - The treasury address to receive the fee
 * @param feeWei - Fee amount in wei (hex string, e.g. "0x2386f26fc10000" for 0.01 RON)
 * @param memo - Optional UTF-8 memo string included as TX input data (visible on explorer)
 * @returns Transaction hash
 */
export async function buildAndSubmitRoninFeeTx(
  provider: any,
  fromAddress: string,
  treasuryAddress: string,
  feeWei: string,
  memo?: string,
): Promise<string> {
  // Convert to hex — feeWei may be decimal string (from config) or already hex
  const value = feeWei.startsWith('0x') ? feeWei : '0x' + BigInt(feeWei).toString(16);

  const txParams: Record<string, string> = {
    from: fromAddress,
    to: treasuryAddress,
    value,
  };

  // Encode memo as hex UTF-8 bytes in the data field (shows as Input Data on explorer)
  if (memo) {
    txParams.data = '0x' + Array.from(new TextEncoder().encode(memo))
      .map(b => b.toString(16).padStart(2, '0')).join('');
  }

  const txHash: string = await provider.request({
    method: 'eth_sendTransaction',
    params: [txParams],
  });

  if (!txHash || typeof txHash !== 'string') {
    throw new Error('RON transaction failed — no transaction hash returned');
  }

  return txHash;
}

/**
 * Convert a decimal RON amount string to hex wei.
 * E.g. "0.01" → "0x2386f26fc10000"
 */
export function ronToHexWei(ronAmount: string): string {
  // Parse as float then convert to wei (1 RON = 10^18 wei)
  const parts = ronAmount.split('.');
  const whole = parts[0] || '0';
  const frac = (parts[1] || '').padEnd(18, '0').slice(0, 18);
  const wei = BigInt(whole) * BigInt(10 ** 18) + BigInt(frac);
  return '0x' + wei.toString(16);
}
