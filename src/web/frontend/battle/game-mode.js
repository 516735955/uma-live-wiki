import { kinds } from '../identify/rules.js';

export const isIdentify = /\/games\/identify\/?$/.test(globalThis.location?.pathname || '');
export const gameName = isIdentify ? '托雷纳识马挑战' : '托雷纳听音挑战';
export const gameApi = isIdentify ? '/api/battle/identify' : '/api/battle';
export const identifyKinds = kinds;
export const identifyTypes = Object.keys(kinds);
export const identifyLabel = mode => kinds[String(mode).replace(/^identify-/, '')] || '';
