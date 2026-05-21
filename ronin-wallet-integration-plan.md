# Ronin Wallet Integration Plan — nft-races

## Summary

Add Ronin Wallet connection to CyberPets Racing with the same capabilities as Nautilus: detect wallet, connect, get address, sign messages, query NFT ownership. Test with 5 CyberCitizens on Ronin. No pet NFTs on Ronin yet, so this phase is wallet infrastructure only — creature registration comes when Ronin pet collections launch.

---

## Research Findings

### Official SDK: `@sky-mavis/tanto-connect`

The `@roninnetwork/walletgo` package is **deprecated** (npm notice confirms this). Sky Mavis's current recommended approach is `@sky-mavis/tanto-connect`, which provides:

- **Injected provider detection** via EIP-6963 (`window.ronin` object)
- **`requestRoninWalletConnector()`** — returns a connector with `connect()`, `getAccounts()`, `getProvider()`, `switchChain()`
- **`ConnectorError` / `ConnectorErrorType.PROVIDER_NOT_FOUND`** for handling missing extension
- **`personal_sign`** via the provider for EIP-191 message signing (same as MetaMask)
- Works with both Ronin Wallet browser extension and in-app mobile browser

### NFT Ownership Verification

Skynet REST API is **being sunset** (Q1 2025 deadline, migrating to Moralis/Alchemy). For ownership verification, two options:

1. **Direct ERC-721 RPC calls** — `ownerOf(tokenId)` and `balanceOf(address)` via public Ronin RPC (`https://api.roninchain.com/rpc`). Zero external dependency, works forever.
2. **Moralis API** — richer metadata but adds a dependency and API key.

**Recommendation: Direct RPC calls via ethers.js/viem.** We already have the contract addresses, and `ownerOf` is all we need to verify ownership. No API key, no rate limits, no sunset risk.

### Message Signing: EIP-191 `personal_sign`

Ronin Wallet supports `personal_sign` (confirmed in Mavis Docs SIWE tutorial). The flow:

```
const provider = await connector.getProvider();
const sig = await provider.request({
  method: 'personal_sign',
  params: [message, account],
});
```

Server-side verification uses `ethers.verifyMessage(message, signature)` — recovers the signer address and compares to the claimed address. No WASM needed (unlike Ergo's ergo-lib-wasm).

### Key Differences: Ergo vs Ronin

| Aspect | Ergo (Nautilus) | Ronin |
|--------|----------------|-------|
| Address format | Base58, starts with `9` (~51 chars) | 0x-prefixed hex, 42 chars |
| Injected object | `window.ergoConnector.nautilus` | `window.ronin` (EIP-6963) |
| Signing | `ergo.sign_data(address, bytes)` | `personal_sign` (EIP-191) |
| Sig verification | ergo-lib-wasm-nodejs | `ethers.verifyMessage()` |
| NFT ownership | Explorer API balance query | ERC-721 `ownerOf()` RPC call |
| Chain ID | N/A (single chain) | 2020 (mainnet), 2021 (testnet) |
| Connect SDK | Custom EIP-12 | `@sky-mavis/tanto-connect` |

---

## Architecture Decisions

### Multi-chain address model

The `owner_address` column in `creatures` currently stores Ergo addresses. Since Ronin uses a completely different format, we need a **chain discriminator**. Two approaches:

**Option A — `chain` column on relevant tables.** Add `chain TEXT DEFAULT 'ergo'` to `creatures`, `wallet_profiles`, `credit_ledger`. Queries add `AND chain = $chain`. Clean, explicit.

**Option B — Namespace the address.** Store as `ergo:9fE3...` or `ronin:0x1234...`. Avoids schema changes but complicates every query and breaks existing data.

**Decision: Option A.** Cleaner, SQL-friendly, backward-compatible (default to `'ergo'`).

### WalletContext refactor

Current `WalletType = 'nautilus' | 'ergopay' | null`. Expand to include Ronin:

```typescript
export type WalletType = 'nautilus' | 'ergopay' | 'ronin' | null;
export type ChainType = 'ergo' | 'ronin';
```

The `WalletContext` gains a `chain` field derived from `walletType`:
- `nautilus` / `ergopay` → `chain = 'ergo'`
- `ronin` → `chain = 'ronin'`

Capability flags adjust accordingly:
- `canSign`: true for `nautilus` and `ronin`, false for `ergopay`
- `canSubmitTx`: true for `nautilus` and `ronin`, false for `ergopay`

### Collection loader for Ronin

The existing `CollectionLoader` interface is chain-agnostic by design (it just maps tokenIds to traits/stats). A Ronin collection loader needs:

- `chain: 'ronin'` property
- Contract address (e.g., CyberCitizens on Ronin)
- `isToken()` checks the on-chain NFT registry (or a local JSON manifest, same as Ergo collections)
- NFT metadata fetched from ERC-721 `tokenURI()` or a pre-built JSON file

---

## Implementation Phases

### Phase 1: Client-Side Ronin Wallet Connection

**New files:**

| File | Purpose |
|------|---------|
| `src/lib/ronin/client.ts` | Detection, connection, address, balance, signing |
| `src/lib/ronin/types.ts` | Ronin-specific TypeScript types |
| `src/lib/ronin/index.ts` | Re-exports |

**`src/lib/ronin/client.ts`** — mirrors `src/lib/ergo/client.ts` structure:

```typescript
import {
  requestRoninWalletConnector,
  ConnectorError,
  ConnectorErrorType,
} from '@sky-mavis/tanto-connect';

// Detection
export function isRoninInstalled(): boolean {
  return typeof window !== 'undefined' && typeof window.ronin !== 'undefined';
}

// Connection — returns connector + account address
export async function connectRonin() {
  const connector = await requestRoninWalletConnector();
  const result = await connector.connect();
  return { connector, account: result.account, chainId: result.chainId };
}

// Get address
export async function getRoninAddress(connector): Promise<string> {
  const accounts = await connector.getAccounts();
  return accounts[0];
}

// Get RON balance
export async function getRoninBalance(address: string): Promise<string> {
  // Use public RPC or connector provider
}

// Sign message (EIP-191 personal_sign)
export async function signMessageRonin(
  connector,
  address: string,
  message: string
): Promise<{ message: string; signature: string }> {
  const provider = await connector.getProvider();
  const signature = await provider.request({
    method: 'personal_sign',
    params: [message, address],
  });
  return { message, signature };
}
```

**`src/lib/ronin/types.ts`:**

```typescript
export interface RoninConnector {
  connect: () => Promise<{ account: string; chainId: number }>;
  getAccounts: () => Promise<string[]>;
  getProvider: () => Promise<any>;
  switchChain: (chainId: number) => Promise<void>;
}

// Extend Window for type safety
declare global {
  interface Window {
    ronin?: {
      provider?: any;
    };
  }
}
```

**Dependency:** `npm install @sky-mavis/tanto-connect`

### Phase 2: WalletContext Multi-Chain Expansion

**Modified files:**

| File | Changes |
|------|---------|
| `src/context/WalletContext.tsx` | Add `chain`, `walletType: 'ronin'`, `connectRoninWallet()` |
| `src/components/layout/WalletConnect.tsx` | Add Ronin option to wallet selection dialog |
| `src/lib/ergo/types.ts` | Add `ronin` to Window type declarations |

**WalletContext additions:**

```typescript
export type WalletType = 'nautilus' | 'ergopay' | 'ronin' | null;
export type ChainType = 'ergo' | 'ronin';

interface WalletContextType {
  // ... existing fields ...
  chain: ChainType | null;         // NEW
  connectRoninWallet: () => Promise<void>;  // NEW
  isRoninInstalled: boolean;       // NEW
}
```

**`connectRoninWallet` implementation:**

```typescript
const connectRoninWallet = useCallback(async () => {
  setLoading(true);
  setError(null);
  setShowWalletSelect(false);

  try {
    const { connector, account } = await connectRonin();
    // Store connector ref for signing later
    roninConnectorRef.current = connector;

    setAddress(account);
    setBalance(null); // Fetch async or leave null initially
    setConnected(true);
    setWalletType('ronin');
    saveWallet({ type: 'ronin', address: account });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Failed to connect';
    setError(msg);
    throw err;
  } finally {
    setLoading(false);
  }
}, []);
```

**Persistence:** Same localStorage pattern, `{ type: 'ronin', address: '0x...' }`. On reload, re-request the connector and verify the stored address matches.

**WalletConnect.tsx** — add Ronin to the `WalletSelection` component:

```tsx
{/* Ronin Wallet option */}
<button
  onClick={isRoninInstalled ? onSelectRonin : () => window.open('https://wallet.roninchain.com', '_blank')}
  className="flex items-center gap-4 p-4 rounded-lg border ..."
>
  <div className="flex-shrink-0 w-10 h-10 rounded-lg bg-indigo-500/10 flex items-center justify-center">
    {/* Ronin icon or generic chain icon */}
    <Monitor className="w-5 h-5 text-indigo-400" />
  </div>
  <div>
    <div className="font-medium text-sm">Ronin Wallet</div>
    <div className="text-xs text-muted-foreground">
      {isRoninInstalled ? 'Browser extension' : 'Install Ronin Wallet'}
    </div>
  </div>
</button>
```

### Phase 3: Server-Side Ronin Verification

**New files:**

| File | Purpose |
|------|---------|
| `lib/ronin/server.ts` | Sig verification, NFT ownership, address validation |
| `lib/ronin/types.ts` | Server-side Ronin types |

**`lib/ronin/server.ts`:**

```typescript
import { ethers } from 'ethers';

const RONIN_RPC = 'https://api.roninchain.com/rpc';
const RONIN_CHAIN_ID = 2020;

// ERC-721 ABI fragment for ownership checks
const ERC721_ABI = [
  'function ownerOf(uint256 tokenId) view returns (address)',
  'function balanceOf(address owner) view returns (uint256)',
  'function tokenURI(uint256 tokenId) view returns (string)',
];

// Verify EIP-191 personal_sign signature
export function verifyRoninSignature(
  address: string,
  message: string,
  signature: string
): { isValid: boolean; recoveredAddress: string } {
  const recoveredAddress = ethers.verifyMessage(message, signature);
  return {
    isValid: recoveredAddress.toLowerCase() === address.toLowerCase(),
    recoveredAddress,
  };
}

// Verify NFT ownership via ERC-721 ownerOf
export async function verifyRoninNFTOwnership(
  ownerAddress: string,
  contractAddress: string,
  tokenId: string
): Promise<{ ownsToken: boolean; error?: string }> {
  const provider = new ethers.JsonRpcProvider(RONIN_RPC);
  const contract = new ethers.Contract(contractAddress, ERC721_ABI, provider);

  try {
    const owner = await contract.ownerOf(tokenId);
    return {
      ownsToken: owner.toLowerCase() === ownerAddress.toLowerCase(),
    };
  } catch (error) {
    return {
      ownsToken: false,
      error: error instanceof Error ? error.message : 'RPC call failed',
    };
  }
}

// Validate Ronin address format
export function isValidRoninAddress(address: string): boolean {
  return ethers.isAddress(address);
}
```

**Dependency:** `npm install ethers` (already likely needed; if not, add it)

### Phase 4: Database Schema Changes

**New migration: `025_multi_chain_support.sql`**

```sql
-- Add chain column to creatures
ALTER TABLE creatures
  ADD COLUMN chain TEXT NOT NULL DEFAULT 'ergo';

-- Add chain column to wallet_profiles
ALTER TABLE wallet_profiles
  ADD COLUMN chain TEXT NOT NULL DEFAULT 'ergo';

-- Add chain column to credit_ledger
ALTER TABLE credit_ledger
  ADD COLUMN chain TEXT NOT NULL DEFAULT 'ergo';

-- Add chain + contract_address to collections
ALTER TABLE collections
  ADD COLUMN chain TEXT NOT NULL DEFAULT 'ergo',
  ADD COLUMN contract_address TEXT;  -- EVM contract address (null for Ergo)

-- Update unique constraints to include chain
-- creatures: (token_id, collection_id) is already unique — chain is implicit via collection
-- wallet_profiles: currently keyed by address alone
ALTER TABLE wallet_profiles
  DROP CONSTRAINT IF EXISTS wallet_profiles_pkey;
ALTER TABLE wallet_profiles
  ADD PRIMARY KEY (address, chain);

-- Index for common query pattern
CREATE INDEX IF NOT EXISTS idx_creatures_chain ON creatures(chain);
CREATE INDEX IF NOT EXISTS idx_credit_ledger_chain ON credit_ledger(chain);
```

**Update the `creature_full_stats` view** to include the chain column.

### Phase 5: API Endpoint Updates

**Files to modify:**

| File | Change |
|------|--------|
| `api/v2/creatures/register.ts` | Accept `chain` param, route to Ergo or Ronin verification |
| `api/v2/creatures/by-wallet/[address].ts` | Accept `chain` query param |
| `api/v2/races/[id]/enter.ts` | Ronin signature verification path |
| `api/_lib/helpers.ts` | Chain-aware queries |

**Register endpoint changes:**

```typescript
const { tokenId, walletAddress, chain = 'ergo' } = req.body ?? {};

if (chain === 'ronin') {
  // Use Ronin ERC-721 ownership check
  const ownership = await verifyRoninNFTOwnership(
    walletAddress, collection.contract_address, tokenId
  );
  if (!ownership.ownsToken) {
    return res.status(400).json({ error: 'Wallet does not own this NFT on Ronin' });
  }
} else {
  // Existing Ergo Explorer check
  const ownership = await verifyNFTOwnership(walletAddress, tokenId);
  // ...
}
```

**By-wallet endpoint:** Add `?chain=ergo|ronin` query parameter, default `'ergo'`.

### Phase 6: CyberCitizens Collection Loader (Test Phase)

**New file: `api/_lib/collections/cybercitizens-ronin.ts`**

This is the test collection using your 5 CyberCitizens on Ronin. Needs:

1. The CyberCitizens **contract address** on Ronin (grab from Ronin Market listing)
2. A local JSON file mapping tokenId → name/traits (or fetch from `tokenURI` on-chain)
3. Implements `CollectionLoader` interface

```typescript
export class CyberCitizensRoninLoader implements CollectionLoader {
  readonly slug = 'cybercitizens-ronin';
  readonly chain = 'ronin' as const;

  private contractAddress = '0x...'; // CyberCitizens contract on Ronin
  private tokens: Map<string, TokenEntry>;

  constructor() {
    // Load from JSON or build from on-chain data
    this.tokens = new Map();
  }

  isToken(tokenId: string): boolean {
    return this.tokens.has(tokenId);
  }

  // ... implement remaining CollectionLoader methods
}
```

**Register in `api/_lib/collections/registry.ts`:**

```typescript
import { CyberCitizensRoninLoader } from './cybercitizens-ronin.js';

const loaders: CollectionLoader[] = [
  new CyberPetsLoader(),
  new AnetaAngelsLoader(),
  new CyberCitizensRoninLoader(),  // NEW
];
```

**Add collection row to DB:**

```sql
INSERT INTO collections (name, chain, contract_address, base_stat_template, trait_mapping)
VALUES ('cybercitizens-ronin', 'ronin', '0x...', '{}', '{}');
```

---

## Testing Plan

### Phase 1-2 Testing (Client)
- Detect Ronin Wallet extension installed / not installed
- Connect → get address → verify it matches your known Ronin address
- Sign a test message → verify signature string returned
- Disconnect → verify state clears
- Page reload → verify auto-reconnect from localStorage
- Switch between Nautilus and Ronin connections

### Phase 3-4 Testing (Server)
- `verifyRoninSignature()` with a known address/message/sig triple
- `verifyRoninNFTOwnership()` against your 5 CyberCitizens
- `isValidRoninAddress()` with valid and invalid inputs
- Migration runs clean on Supabase
- Existing Ergo creatures unaffected (default chain = 'ergo')

### Phase 5-6 Testing (Integration)
- Register one of your CyberCitizens via the UI
- Verify it appears in your wallet's creature list
- Verify the creature has correct name/metadata
- Train the creature, enter a race (using existing game mechanics)

---

## Dependency Summary

| Package | Purpose | Install |
|---------|---------|---------|
| `@sky-mavis/tanto-connect` | Ronin Wallet connection (client) | `npm install @sky-mavis/tanto-connect` |
| `ethers` | Sig verification + ERC-721 RPC (server) | `npm install ethers` |

No new Supabase features required. No new env vars required (Ronin public RPC is open).

---

## Open Questions

1. **CyberCitizens contract address on Ronin** — need to grab from Ronin Market or Cyberverse team. The marketplace URL is `marketplace.roninchain.com/collections/cybercitizens`.

2. **Token ID format** — Ergo uses 64-char hex token IDs. Ronin ERC-721 uses uint256 token IDs. The `creatures.token_id` column needs to handle both. Currently TEXT, so no schema change needed, but queries/loaders need to be aware.

3. **CyberCitizens metadata on Ronin** — do they expose `tokenURI()` returning JSON with traits? Or do we need a static JSON manifest like the Ergo CyberPets? For testing with 5 NFTs, a static JSON is fine.

4. **Ronin race entry fees** — future consideration. Entry fees are currently in ERG/CYPX. Ronin races would need RON or a Ronin token. Not blocking for wallet connection phase.

5. **Dual-wallet scenario** — can a player connect both Ergo and Ronin simultaneously? Current architecture assumes one wallet at a time. For Phase 1, keep it single-wallet. Future: allow linking both wallets to one player profile.

---

## File Inventory

### New Files
```
src/lib/ronin/client.ts          # Wallet detection, connection, signing
src/lib/ronin/types.ts           # Client-side Ronin types
src/lib/ronin/index.ts           # Re-exports
lib/ronin/server.ts              # Server-side sig verification + NFT ownership
lib/ronin/types.ts               # Server-side Ronin types
api/_lib/collections/cybercitizens-ronin.ts  # Test collection loader
data/ronin/cybercitizens/        # Static metadata JSON (if needed)
migrations/025_multi_chain_support.sql
```

### Modified Files
```
src/context/WalletContext.tsx     # Add ronin wallet type + chain + connect method
src/components/layout/WalletConnect.tsx  # Add Ronin to wallet selection dialog
src/lib/ergo/types.ts            # Extend Window declarations
api/_lib/collections/registry.ts # Register Ronin collection loader
api/v2/creatures/register.ts     # Chain-aware registration
api/v2/creatures/by-wallet/[address].ts  # Chain query param
api/_lib/helpers.ts              # Chain-aware DB queries
package.json                     # New dependencies
```
