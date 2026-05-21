# Ronin Wallet Integration — Addendum

**Date:** March 6, 2026
**Status:** Implementation in progress
**Base document:** `ronin-wallet-integration-plan.md`

---

## Implementation Status

### ✅ Completed

- **Ronin Wallet detection + connection prompt** — tanto-connect triggers the Ronin Wallet extension popup with correct dApp metadata ("CyberPets Racing", localhost:3000). Permissions requested: view balance/activity + request approval for transactions.
- **WalletContext expanded** — `walletType: 'ronin'` added, connection flow triggers from wallet selection dialog.
- **`@sky-mavis/tanto-connect` installed** — client-side dependency in place.

### 🔲 Remaining (this session or next)

- Post-connect state: capture address, set `connected = true`, persist to localStorage
- Balance display (RON balance via provider or RPC)
- Disconnect flow
- Auto-reconnect on page reload
- `signMessage` via EIP-712 (see revised signing section below)
- Server-side signature verification (`lib/ronin/server.ts`)
- Server-side NFT ownership via ERC-721 RPC (`ownerOf`)
- Database migration (`025_multi_chain_support.sql`)
- API endpoint chain awareness
- CyberCitizens Ronin collection loader (test with 5 NFTs)

---

## Revised Decisions (post-Gold Standard review)

### 1. EIP-712 Typed Data Signing (replaces `personal_sign`)

The Ronin Gold Standard checklist explicitly recommends EIP-712 for signed messages. This replaces the `personal_sign` approach from the original plan.

**Race entry signing domain + type:**

```typescript
const DOMAIN = {
  name: 'CyberPets Racing',
  version: '1',
  chainId: 2020, // Ronin mainnet
  // verifyingContract: optional — omit until we have a Ronin contract
};

const RACE_ENTRY_TYPES = {
  RaceEntry: [
    { name: 'raceId', type: 'string' },
    { name: 'nftTokenId', type: 'string' },
    { name: 'timestamp', type: 'uint256' },
  ],
};
```

**Client-side signing:**

```typescript
export async function signRaceEntryRonin(
  connector: RoninConnector,
  address: string,
  raceId: string,
  nftTokenId: string
): Promise<{ message: RaceEntryMessage; signature: string }> {
  const provider = await connector.getProvider();
  const timestamp = Math.floor(Date.now() / 1000);

  const message = { raceId, nftTokenId, timestamp };

  const signature = await provider.request({
    method: 'eth_signTypedData_v4',
    params: [address, JSON.stringify({
      types: { EIP712Domain: [...], RaceEntry: RACE_ENTRY_TYPES.RaceEntry },
      primaryType: 'RaceEntry',
      domain: DOMAIN,
      message,
    })],
  });

  return { message, signature };
}
```

**Server-side verification:**

```typescript
import { ethers } from 'ethers';

export function verifyRoninRaceEntry(
  address: string,
  message: { raceId: string; nftTokenId: string; timestamp: number },
  signature: string
): { isValid: boolean; recoveredAddress: string } {
  const recovered = ethers.verifyTypedData(DOMAIN, RACE_ENTRY_TYPES, message, signature);
  return {
    isValid: recovered.toLowerCase() === address.toLowerCase(),
    recoveredAddress: recovered,
  };
}
```

The user sees a structured prompt in Ronin Wallet showing `raceId`, `nftTokenId`, and `timestamp` as distinct labeled fields — much better UX than an opaque string.

### 2. `CollectionLoader` Interface — Add `chain` Property

```typescript
export interface CollectionLoader {
  readonly slug: string;
  readonly chain: ChainType;  // NEW — 'ergo' | 'ronin'
  // ... existing methods unchanged
}
```

Update existing loaders:

```typescript
// cyberpets.ts
readonly chain = 'ergo' as const;

// aneta-angels.ts
readonly chain = 'ergo' as const;

// cybercitizens-ronin.ts (new)
readonly chain = 'ronin' as const;
```

Update `findLoaderForToken` in registry to accept chain:

```typescript
export function findLoaderForToken(
  tokenId: string,
  chain: ChainType = 'ergo'
): CollectionLoader | undefined {
  return loaders.find(l => l.chain === chain && l.isToken(tokenId));
}
```

This prevents Ronin uint256 token IDs (e.g., `"42"`) from colliding with Ergo 64-char hex IDs.

### 3. Token ID Collision Guard

Ergo: 64-character hex strings (`a9af56f8cae018dc69c36eeb3a89f7a17d...`)
Ronin: uint256 integers as strings (`"1"`, `"42"`, `"8081"`)

The `creatures.token_id` column is TEXT so both fit, but the `register.ts` endpoint **must** require `chain` in the request body and pass it to `findLoaderForToken`. Without this, a Ronin token ID `"2224"` could theoretically match an Ergo loader.

### 4. Ethers.js — Server Only

`ethers` is only needed in `lib/ronin/server.ts` (Vercel serverless functions). Never import from `src/` — tanto-connect's provider handles all client-side EVM interactions. This keeps the client bundle clean.

### 5. CSP Headers

Add to `vercel.json` headers to allow Ronin RPC and tanto-connect resources:

```json
{
  "headers": [
    {
      "source": "/(.*)",
      "headers": [
        {
          "key": "Content-Security-Policy",
          "value": "default-src 'self'; connect-src 'self' https://api.roninchain.com https://api.ergoplatform.com https://*.supabase.co; script-src 'self' 'unsafe-inline';"
        }
      ]
    }
  ]
}
```

Refine once we identify all required origins in testing.

### 6. RNS Display Names

Once wallet connection is stable, resolve Ronin Name Service `.ron` names for connected addresses. Tanto Widget SDK provides `useRnsName` hook, but since we're using tanto-connect (not the widget), use viem or a direct RNS contract call:

```typescript
// Lightweight approach — RNS reverse resolution
const RNS_REVERSE_REGISTRAR = '0x...'; // Ronin Name Service contract
```

Display in the same dropdown slot where Ergo display names currently appear. Low priority — add after core flow works.

---

## Cross-Chain Architecture Notes

### Watcher Bot Connection

The Ronin wallet address captured during connection is the same address the Watcher Bot will use in the cross-chain flow:

1. Ronin player connects wallet → address `0xABC...` stored in `creatures.owner_address` with `chain = 'ronin'`
2. Watcher Bot monitors race entries on the web app
3. Watcher Bot submits Ergo race entry TX with the Ronin address encoded in registers (the P2PK address from R4 in the race entry box)
4. When race resolves and payouts are computed, the Watcher Bot sends RON/CYPX payouts to `0xABC...` on Ronin

This means the wallet connection we're building now directly feeds the Ergo smart contract's cross-chain payout path.

### Future: Wallet Linking

Phase 1 = single wallet at a time. Future enhancement:

```sql
CREATE TABLE wallet_links (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ergo_address TEXT,
  ronin_address TEXT,
  linked_at TIMESTAMPTZ DEFAULT now(),
  UNIQUE(ergo_address),
  UNIQUE(ronin_address)
);
```

A player with CyberPets on Ergo and CyberCitizens on Ronin can link both wallets to one identity. Leaderboard aggregates across chains. Display name from `wallet_profiles` is the unifying element.

### Future: Ronin Waypoint

Gold Standard recommends Ronin Waypoint for onboarding. This is Sky Mavis's keyless wallet (social login → wallet). Would let casual Cyberverse players play without installing the Ronin extension. Add after the extension flow is solid.

---

## Updated File Inventory

### New Files (from original plan — unchanged)
```
src/lib/ronin/client.ts
src/lib/ronin/types.ts
src/lib/ronin/index.ts
lib/ronin/server.ts
lib/ronin/types.ts
api/_lib/collections/cybercitizens-ronin.ts
data/ronin/cybercitizens/
migrations/025_multi_chain_support.sql
```

### Modified Files (updated list)
```
src/context/WalletContext.tsx          # ✅ In progress
src/components/layout/WalletConnect.tsx # ✅ In progress
src/lib/ergo/types.ts                  # Window declarations
api/_lib/collections/registry.ts       # chain filter + Ronin loader
api/_lib/collections/types.ts          # chain property on CollectionLoader
api/v2/creatures/register.ts           # chain-aware registration
api/v2/creatures/by-wallet/[address].ts # chain query param
api/_lib/helpers.ts                    # chain-aware DB queries
package.json                           # tanto-connect ✅, ethers (server)
vercel.json                            # CSP headers
```

---

## Open Items Carried Forward

1. **CyberCitizens contract address on Ronin** — pull from `marketplace.roninchain.com/collections/cybercitizens` or ask Cyberverse team.
2. **CyberCitizens metadata** — does `tokenURI()` return traits? Or need static JSON?
3. **Ronin race entry fees** — RON or Ronin CYPX? Deferred to post-wallet phase.
4. **Saigon testnet** — Gold Standard "nice to have." Consider for automated testing.
