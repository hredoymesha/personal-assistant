import type { Settings } from './types';

export const DEFAULT_EMERGENCY_NUMBER = '999';

export const EMERGENCY_PRESETS = [
  { number: '999', places: 'Bangladesh, United Kingdom' },
  { number: '112', places: 'India, European Union' },
  { number: '911', places: 'United States, Canada' },
  { number: '000', places: 'Australia' },
] as const;

export function isValidEmergencyNumber(v: unknown): v is string {
  return typeof v === 'string' && /^\+?\d{2,15}$/.test(v);
}

export function emergencyNumber(settings: Settings): string {
  return isValidEmergencyNumber(settings.emergencyNumber) ? settings.emergencyNumber : DEFAULT_EMERGENCY_NUMBER;
}
