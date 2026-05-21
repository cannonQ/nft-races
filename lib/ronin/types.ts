/**
 * Ronin Server-Side Types
 */

export interface RoninNFTOwnershipResult {
  ownsToken: boolean;
  error?: string;
}

export interface RoninSignatureResult {
  isValid: boolean;
  recoveredAddress: string;
}

/** Parsed ERC-721 metadata from tokenURI */
export interface RoninNFTMetadata {
  name: string;
  description?: string;
  image: string;
  attributes: Array<{
    trait_type: string;
    value: string | number;
  }>;
  [key: string]: any;
}
