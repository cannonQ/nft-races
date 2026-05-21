/**
 * Ronin Wallet Client — Connection, Detection, and Signing
 *
 * Mirrors src/lib/ergo/client.ts structure.
 * Uses @sky-mavis/tanto-connect SDK for Ronin Wallet browser extension.
 */

import {
  requestRoninWalletConnector,
  ConnectorError,
  ConnectorErrorType,
  type RoninWalletConnector,
} from '@sky-mavis/tanto-connect';
import type { SignedMessage } from '@/lib/ergo/types';

// ============================================
// Wallet Detection
// ============================================

export function isRoninInstalled(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.ronin !== 'undefined' &&
    typeof window.ronin.provider !== 'undefined'
  );
}

// ============================================
// Wallet Connection
// ============================================

/**
 * Request a Ronin Wallet connector and connect.
 * Returns the connector instance (keep a ref for signing/disconnect)
 * and the connected account address.
 */
export async function connectRonin(): Promise<{
  connector: RoninWalletConnector;
  account: string;
  chainId: number;
}> {
  let connector: RoninWalletConnector;

  try {
    connector = await requestRoninWalletConnector();
  } catch (err) {
    if (err instanceof ConnectorError && err.name === ConnectorErrorType.PROVIDER_NOT_FOUND) {
      throw new Error('Ronin Wallet is not installed.');
    }
    throw err;
  }

  const result = await connector.connect();
  return {
    connector,
    account: result.account,
    chainId: result.chainId,
  };
}

/**
 * Attempt to auto-reconnect a previously authorized Ronin Wallet.
 * Returns null if the wallet is not authorized or not installed.
 */
export async function autoConnectRonin(): Promise<{
  connector: RoninWalletConnector;
  account: string;
  chainId: number;
} | null> {
  try {
    const connector = await requestRoninWalletConnector();
    const shouldReconnect = await connector.shouldAutoReconnect();
    if (!shouldReconnect) return null;

    const result = await connector.autoConnect();
    if (!result) return null;

    return {
      connector,
      account: result.account,
      chainId: result.chainId,
    };
  } catch {
    return null;
  }
}

export async function disconnectRonin(connector: RoninWalletConnector): Promise<void> {
  try {
    await connector.disconnect();
  } catch {
    // Ignore disconnect errors (same pattern as Nautilus)
  }
}

// ============================================
// Address
// ============================================

export async function getRoninAccounts(connector: RoninWalletConnector): Promise<readonly string[]> {
  return await connector.getAccounts();
}

// ============================================
// Message Signing (EIP-191 personal_sign)
// ============================================

/**
 * Sign an arbitrary message for authentication.
 * Uses personal_sign (EIP-191) via the Ronin Wallet provider.
 * Returns the same SignedMessage shape as Ergo signing.
 */
export async function signMessageRonin(
  connector: RoninWalletConnector,
  address: string,
  message: string
): Promise<SignedMessage> {
  const provider = await connector.getProvider();

  const signature: string = await provider.request({
    method: 'personal_sign',
    params: [message, address],
  });

  return {
    message,
    signatureHex: signature,
  };
}

// ============================================
// Re-export types for convenience
// ============================================

export type { RoninWalletConnector };
