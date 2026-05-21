/**
 * Ronin Server-Side Verification — Signature, NFT Ownership, Metadata
 *
 * Uses ethers.js for EIP-191 verification and ERC-721 RPC calls.
 * Only imported in Vercel serverless functions — never in client bundle.
 */

import { ethers } from 'ethers';
import type { RoninNFTOwnershipResult, RoninSignatureResult, RoninNFTMetadata } from './types.js';

// ============================================
// Constants
// ============================================

const RONIN_RPC = 'https://api.roninchain.com/rpc';
const RONIN_CHAIN_ID = 2020;

const ERC721_ABI = [
  'function ownerOf(uint256 tokenId) view returns (address)',
  'function balanceOf(address owner) view returns (uint256)',
  'function tokenURI(uint256 tokenId) view returns (string)',
];

// Reuse provider across invocations (warm serverless instance)
let _provider: ethers.JsonRpcProvider | null = null;

function getProvider(): ethers.JsonRpcProvider {
  if (!_provider) {
    _provider = new ethers.JsonRpcProvider(RONIN_RPC, ethers.Network.from(RONIN_CHAIN_ID), {
      staticNetwork: true,
    });
  }
  return _provider;
}

// ============================================
// Signature Verification (EIP-191 personal_sign)
// ============================================

/**
 * Verify a personal_sign signature.
 * Recovers the signer address and compares to the claimed address.
 */
export function verifyRoninSignature(
  address: string,
  message: string,
  signature: string
): RoninSignatureResult {
  try {
    const recoveredAddress = ethers.verifyMessage(message, signature);
    return {
      isValid: recoveredAddress.toLowerCase() === address.toLowerCase(),
      recoveredAddress: recoveredAddress.toLowerCase(),
    };
  } catch (error) {
    return {
      isValid: false,
      recoveredAddress: '',
    };
  }
}

// ============================================
// NFT Ownership Verification (ERC-721)
// ============================================

/**
 * Verify NFT ownership via ERC-721 ownerOf() RPC call.
 */
export async function verifyRoninNFTOwnership(
  ownerAddress: string,
  contractAddress: string,
  tokenId: string
): Promise<RoninNFTOwnershipResult> {
  const provider = getProvider();
  const contract = new ethers.Contract(contractAddress, ERC721_ABI, provider);

  try {
    const owner: string = await contract.ownerOf(tokenId);
    return {
      ownsToken: owner.toLowerCase() === ownerAddress.toLowerCase(),
    };
  } catch (error) {
    return {
      ownsToken: false,
      error: error instanceof Error ? error.message : 'ownerOf RPC call failed',
    };
  }
}

// ============================================
// Token Metadata (ERC-721 tokenURI)
// ============================================

/**
 * Fetch NFT metadata via ERC-721 tokenURI() RPC call.
 * Handles both HTTP and IPFS URIs (converts ipfs:// to gateway URL).
 */
export async function fetchTokenMetadata(
  contractAddress: string,
  tokenId: string
): Promise<RoninNFTMetadata | null> {
  const provider = getProvider();
  const contract = new ethers.Contract(contractAddress, ERC721_ABI, provider);

  try {
    let uri: string = await contract.tokenURI(tokenId);

    // Convert IPFS URIs to HTTP gateway
    if (uri.startsWith('ipfs://')) {
      uri = uri.replace('ipfs://', 'https://ipfs.io/ipfs/');
    }

    const response = await fetch(uri);
    if (!response.ok) {
      console.error(`fetchTokenMetadata: HTTP ${response.status} for ${uri}`);
      return null;
    }

    const metadata = await response.json() as RoninNFTMetadata;
    return metadata;
  } catch (error) {
    console.error('fetchTokenMetadata error:', error);
    return null;
  }
}

// ============================================
// Address Validation
// ============================================

/**
 * Validate a Ronin address (0x-prefixed, 42 chars, valid checksum).
 */
export function isValidRoninAddress(address: string): boolean {
  return ethers.isAddress(address);
}
