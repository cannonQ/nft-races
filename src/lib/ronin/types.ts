/**
 * Ronin Wallet Types for CyberPets Racing
 */

// Re-export SignedMessage — same shape works for both Ergo and Ronin
export type { SignedMessage } from '@/lib/ergo/types';

// ============================================
// Global Type Declarations
// ============================================

declare global {
  interface Window {
    ronin?: {
      provider?: any;
    };
  }
}

export {};
