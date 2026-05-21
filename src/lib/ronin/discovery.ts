/**
 * Ronin ERC-721 Token Discovery
 *
 * Enumerates a user's CyberCitizens tokens from the ERC-721 contract
 * using raw JSON-RPC calls via the injected Ronin wallet provider.
 * No ethers.js needed client-side.
 */

// ERC-721 Enumerable function selectors
const BALANCE_OF_SELECTOR = '0x70a08231'; // balanceOf(address)
const TOKEN_OF_OWNER_BY_INDEX_SELECTOR = '0x2f745c59'; // tokenOfOwnerByIndex(address,uint256)

/**
 * ABI-encode an address parameter (left-padded to 32 bytes).
 */
function encodeAddress(address: string): string {
  return address.replace(/^0x/, '').toLowerCase().padStart(64, '0');
}

/**
 * ABI-encode a uint256 parameter.
 */
function encodeUint256(value: number): string {
  return value.toString(16).padStart(64, '0');
}

/**
 * Decode a uint256 from hex RPC response.
 */
function decodeUint256(hex: string): number {
  return parseInt(hex.replace(/^0x/, ''), 16);
}

/**
 * Make an eth_call via the Ronin wallet provider.
 */
async function ethCall(
  provider: any,
  to: string,
  data: string,
): Promise<string> {
  return await provider.request({
    method: 'eth_call',
    params: [{ to, data }, 'latest'],
  });
}

/**
 * Discover all ERC-721 tokens owned by an address from a specific contract.
 * Uses ERC-721 Enumerable: balanceOf() + tokenOfOwnerByIndex().
 *
 * @param provider - Ronin wallet provider (from connector.getProvider())
 * @param ownerAddress - The wallet address to enumerate tokens for
 * @param contractAddress - The ERC-721 contract address
 * @returns Array of token IDs as strings
 */
export async function discoverRoninTokens(
  provider: any,
  ownerAddress: string,
  contractAddress: string,
): Promise<string[]> {
  // 1. Get balance (number of tokens owned)
  const balanceData = BALANCE_OF_SELECTOR + encodeAddress(ownerAddress);
  const balanceResult = await ethCall(provider, contractAddress, balanceData);
  const balance = decodeUint256(balanceResult);

  if (balance === 0) return [];

  // 2. Enumerate each token by index
  const tokenIds: string[] = [];
  for (let i = 0; i < balance; i++) {
    const data =
      TOKEN_OF_OWNER_BY_INDEX_SELECTOR +
      encodeAddress(ownerAddress) +
      encodeUint256(i);
    const result = await ethCall(provider, contractAddress, data);
    const tokenId = decodeUint256(result);
    tokenIds.push(tokenId.toString());
  }

  return tokenIds;
}
