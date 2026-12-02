import type { SupabaseClient } from '@supabase/supabase-js';

import { languageName } from '@/features/profile/options';
import type { HelperAgePref, HelperGenderPref, Training } from '@/features/profile/types';

import type { DemoVolunteerCandidate, HelpTypeId, SkillCode } from './types';

export interface Coordinates {
  latitude: number;
  longitude: number;
}

export type BrowserLocationErrorCode = 'unsupported' | 'permissionDenied' | 'unavailable' | 'timeout';

export class BrowserLocationError extends Error {
  constructor(readonly code: BrowserLocationErrorCode) {
    super(code);
    this.name = 'BrowserLocationError';
  }
}

/** Gets the device's current position in the deployed web app (HTTPS required by browsers). */
export function getBrowserLocation(timeout = 6_000): Promise<Coordinates> {
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    return Promise.reject(new BrowserLocationError('unsupported'));
  }

  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => resolve({ latitude: coords.latitude, longitude: coords.longitude }),
      error => {
        const code: BrowserLocationErrorCode =
          error.code === error.PERMISSION_DENIED ? 'permissionDenied'
            : error.code === error.TIMEOUT ? 'timeout'
              : 'unavailable';
        reject(new BrowserLocationError(code));
      },
      { enableHighAccuracy: false, maximumAge: 30_000, timeout },
    );
  });
}

export interface DemoVolunteerSearch {
  coordinates: Coordinates;
  helpTypes: HelpTypeId[];
  language: string;
  genderPreference: HelperGenderPref;
  agePreference: HelperAgePref;
}

const TRAINING_CODES = new Set<Training>(['wheelchair', 'asl', 'first_aid', 'sighted_guide', 'mental_health']);
const VISIBLE_SKILLS = new Set<SkillCode>(['wheelchair', 'asl', 'first_aid', 'sighted_guide', 'mental_health']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function stringList(value: unknown): string[] {
  return Array.isArray(value) && value.every(item => typeof item === 'string') ? value : [];
}

function parseCandidate(value: unknown): DemoVolunteerCandidate {
  if (!isRecord(value)) throw new Error('Invalid volunteer search response');

  const id = value.volunteer_id;
  const firstName = value.first_name;
  const rawDistance = value.distance_meters;
  const distanceMeters = typeof rawDistance === 'number' ? rawDistance : Number(rawDistance);
  const languages = stringList(value.languages);
  const trainings = stringList(value.trainings).filter((training): training is Training => TRAINING_CODES.has(training as Training));

  if (
    typeof id !== 'string' || !id ||
    typeof firstName !== 'string' || !firstName ||
    !Number.isFinite(distanceMeters) || distanceMeters < 0 ||
    languages.length === 0
  ) {
    throw new Error('Invalid volunteer search response');
  }

  return {
    id,
    name: firstName,
    firstName,
    possessive: 'their',
    languages,
    rating: null,
    distanceMeters,
    trainings,
    tags: [
      ...trainings
        .filter((training): training is SkillCode => VISIBLE_SKILLS.has(training as SkillCode))
        .map(skill => ({ label: skill, skill, tone: 'success' as const })),
      ...languages.map(code => ({ label: languageName(code), tone: 'warning' as const })),
    ],
  };
}

/** Reads only the privacy-safe candidate fields exposed by the demo matching RPC. */
export async function findDemoVolunteers(client: SupabaseClient, input: DemoVolunteerSearch): Promise<DemoVolunteerCandidate[]> {
  const { data, error } = await client.rpc('find_demo_volunteers', {
    p_latitude: input.coordinates.latitude,
    p_longitude: input.coordinates.longitude,
    p_help_types: input.helpTypes,
    p_language: input.language,
    p_gender_preference: input.genderPreference,
    p_age_preference: input.agePreference,
  });
  if (error) throw error;
  if (!Array.isArray(data)) throw new Error('Invalid volunteer search response');
  return data.slice(0, 10).map(parseCandidate);
}

/** The middle of each venue, for a device that can't say where it is. */
const VENUE_COORDINATES: Record<string, Coordinates> = {
  sofi: { latitude: 33.9535, longitude: -118.3392 },
  'crypto-arena': { latitude: 34.043, longitude: -118.2673 },
  'intuit-dome': { latitude: 33.9451, longitude: -118.3431 },
  'ucla-village': { latitude: 34.0712, longitude: -118.4515 },
  'ucla-campus': { latitude: 34.0703, longitude: -118.4468 },
};

/**
 * Demo volunteers near this device or, when it can't say where it is (location off, denied or too
 * slow), near the venue the visitor picked. If that finds nobody either, the location error is thrown.
 */
export async function findNearbyDemoVolunteers(
  client: SupabaseClient,
  { venueId, ...search }: Omit<DemoVolunteerSearch, 'coordinates'> & { venueId: string },
  locate: () => Promise<Coordinates> = getBrowserLocation,
): Promise<DemoVolunteerCandidate[]> {
  let coordinates: Coordinates;
  try {
    coordinates = await locate();
  } catch (error) {
    const venue = VENUE_COORDINATES[venueId];
    if (!(error instanceof BrowserLocationError) || !venue) throw error;
    const found = await findDemoVolunteers(client, { ...search, coordinates: venue });
    if (found.length === 0) throw error;
    return found;
  }
  return findDemoVolunteers(client, { ...search, coordinates });
}
