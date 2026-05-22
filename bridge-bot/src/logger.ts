import { LOG_LEVEL } from './config';
import type { Logger } from './types';

const LEVELS = { debug: 0, info: 1, warn: 2, error: 3 } as const;
const currentLevel = LEVELS[LOG_LEVEL] ?? LEVELS.info;

function ts(): string {
  return new Date().toISOString();
}

function fmt(level: string, msg: string, data?: Record<string, unknown>): string {
  const base = `[${ts()}] [${level.toUpperCase().padEnd(5)}] ${msg}`;
  if (data && Object.keys(data).length > 0) {
    // Serialize BigInt values
    const safe = JSON.stringify(data, (_k, v) =>
      typeof v === 'bigint' ? v.toString() : v
    );
    return `${base}  ${safe}`;
  }
  return base;
}

export const logger: Logger = {
  debug(msg, data?) {
    if (currentLevel <= LEVELS.debug) console.log(fmt('debug', msg, data));
  },
  info(msg, data?) {
    if (currentLevel <= LEVELS.info) console.log(fmt('info', msg, data));
  },
  warn(msg, data?) {
    if (currentLevel <= LEVELS.warn) console.warn(fmt('warn', msg, data));
  },
  error(msg, data?) {
    if (currentLevel <= LEVELS.error) console.error(fmt('error', msg, data));
  },
};
