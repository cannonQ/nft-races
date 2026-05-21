/**
 * Chain-aware block explorer TX URL.
 * Auto-detects Ronin (0x-prefixed) vs Ergo TX IDs.
 */

const ERGO_EXPLORER_TX = 'https://ergexplorer.com/transactions#';
const RONIN_EXPLORER_TX = 'https://app.roninchain.com/tx/';

export function getExplorerTxUrl(txId: string): string {
  if (txId.startsWith('0x')) {
    return `${RONIN_EXPLORER_TX}${txId}`;
  }
  return `${ERGO_EXPLORER_TX}${txId}`;
}
