/** Activity display metadata, sourced from src/data/trainingActivities.ts */
export const ACTIVITY_DISPLAY: Record<string, { name: string; icon: string; primaryStat: string }> = {
  sprint_drills:  { name: 'Sprint Drills',  icon: 'Zap',      primaryStat: 'speed' },
  distance_runs:  { name: 'Distance Runs',  icon: 'Route',    primaryStat: 'stamina' },
  agility_course: { name: 'Agility Course', icon: 'Wind',     primaryStat: 'agility' },
  gate_work:      { name: 'Gate Work',      icon: 'Timer',    primaryStat: 'accel' },
  cross_training: { name: 'Cross-Training', icon: 'Dumbbell', primaryStat: 'stamina' },
  mental_prep:    { name: 'Mental Prep',    icon: 'Brain',    primaryStat: 'focus' },
  meditation:     { name: 'Meditation',    icon: 'Leaf',     primaryStat: 'focus' },
};

/** Map race finish position to a human-readable reward label */
export function positionToRewardLabel(position: number): string {
  if (position === 1) return '+1 Action';
  if (position === 2) return '+50% Boost';
  if (position === 3) return '+25% Boost';
  return '+10% Boost';
}

/** Training cost in nanoERG (0.01 ERG) */
export const TRAINING_FEE_NANOERG = 10_000_000;

/** Treasury address receiving fee payments */
export const TREASURY_ADDRESS = process.env.TREASURY_ADDRESS || '';

/** ErgoTree of the treasury address (hex-encoded, used by frontend TX building) */
export const TREASURY_ERGO_TREE = process.env.TREASURY_ERGO_TREE || '';

/** When true, real ERG payments are required for training/race entry */
export const REQUIRE_FEES = process.env.REQUIRE_FEES === 'true';

/** Ronin treasury address receiving RON fee payments */
export const RONIN_TREASURY_ADDRESS =
  process.env.RONIN_TREASURY_ADDRESS || '0x080723FBb6De9CEF0b0060B8Fc5b26172beB689A';

/** Ronin training fee in wei (0.01 RON = 10^16 wei) */
export const RONIN_TRAINING_FEE_WEI = '10000000000000000';

/** Ronin default race entry fee in wei (0.05 RON = 5 * 10^16 wei) */
export const RONIN_RACE_ENTRY_FEE_WEI = '50000000000000000';

/** Rarity class definitions — maps class name to allowed rarity tiers */
export type RarityClass = 'rookie' | 'contender' | 'champion';

export const CLASS_RARITIES: Record<RarityClass, string[]> = {
  rookie: ['common', 'uncommon', 'rare'],
  contender: ['masterwork', 'epic', 'relic'],
  champion: ['legendary', 'mythic', 'cyberium'],
};

/**
 * Get the class rarities mapping from a merged game config.
 * Falls back to the hardcoded CyberPets default if not found in config.
 */
export function getClassRaritiesFromConfig(
  config: Record<string, any> | null | undefined
): Record<RarityClass, string[]> {
  const cr = config?.class_rarities;
  if (cr && cr.rookie && cr.contender && cr.champion) {
    return cr as Record<RarityClass, string[]>;
  }
  return CLASS_RARITIES;
}

export const CLASS_LABELS: Record<RarityClass, string> = {
  rookie: 'Rookie',
  contender: 'Contender',
  champion: 'Champion',
};

/** Default class weight for class-restricted races (1/7 of Open race points) */
export const DEFAULT_CLASS_WEIGHT = 1 / 7;

/** League points awarded per position (Open race at full weight) */
export const LEAGUE_POINTS_BY_POSITION = [7, 5, 3, 1]; // 1st, 2nd, 3rd, 4th+

/** Recovery fatigue reduction per position in class races */
export const RECOVERY_BY_POSITION = [8, 5, 4, 3]; // 1st, 2nd, 3rd, 4th+

/** Recovery reward expiry in blocks (~3 days at ~2 min/block) */
export const RECOVERY_EXPIRY_BLOCKS = 2160;

/** Minimum ERG value for a box containing tokens (protocol requirement) */
export const MIN_TOKEN_BOX_NANOERG = 1_000_000;

/** Convert nanoERG to ERG */
export function nanoErgToErg(nanoErg: number): number {
  return nanoErg / 1_000_000_000;
}
