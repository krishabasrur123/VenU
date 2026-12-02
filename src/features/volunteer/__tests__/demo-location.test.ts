import { describe, expect, it, jest } from '@jest/globals';
import type { SupabaseClient } from '@supabase/supabase-js';

import { VENUES } from '@/features/venue/mock';

import { BrowserLocationError, findNearbyDemoVolunteers, type BrowserLocationErrorCode, type Coordinates } from '../demo-location';

jest.mock('@react-native-async-storage/async-storage', () => jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'));

const row = { volunteer_id: 'v1', first_name: 'Alex', languages: ['en'], trainings: [], distance_meters: 80 };
const search = { venueId: 'ucla-campus', helpTypes: ['directions' as const], language: 'en', genderPreference: 'none' as const, agePreference: 'any' as const };

function client(rows: unknown[]) {
  const asked: Record<string, unknown>[] = [];
  const rpc = async (_name: string, args: Record<string, unknown>) => {
    asked.push(args);
    return { data: rows, error: null };
  };
  return { asked, supabase: { rpc } as unknown as SupabaseClient };
}

const fails = (code: BrowserLocationErrorCode) => () => Promise.reject<Coordinates>(new BrowserLocationError(code));

describe('findNearbyDemoVolunteers', () => {
  it("searches around the device's own location", async () => {
    const { asked, supabase } = client([row]);
    await expect(findNearbyDemoVolunteers(supabase, search, async () => ({ latitude: 34.05, longitude: -118.4 }))).resolves.toHaveLength(1);
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({ p_latitude: 34.05, p_longitude: -118.4 });
  });

  it.each(['timeout', 'unavailable', 'permissionDenied', 'unsupported'] as const)('falls back to the picked venue: %s', async code => {
    const { asked, supabase } = client([row]);
    await expect(findNearbyDemoVolunteers(supabase, search, fails(code))).resolves.toHaveLength(1);
    expect(asked[0]).toMatchObject({ p_latitude: 34.0703, p_longitude: -118.4468 });
  });

  it.each(VENUES.map(v => v.id))('knows where %s is', async venueId => {
    const { asked, supabase } = client([row]);
    await findNearbyDemoVolunteers(supabase, { ...search, venueId }, fails('timeout'));
    expect(asked).toHaveLength(1);
  });

  it('keeps the location error when nobody is near the venue, or the venue is unknown', async () => {
    await expect(findNearbyDemoVolunteers(client([]).supabase, search, fails('timeout'))).rejects.toMatchObject({ code: 'timeout' });
    await expect(findNearbyDemoVolunteers(client([row]).supabase, { ...search, venueId: 'nope' }, fails('timeout'))).rejects.toMatchObject({ code: 'timeout' });
  });

  it('says nobody is near when the device knows where it is', async () => {
    const { asked, supabase } = client([]);
    await expect(findNearbyDemoVolunteers(supabase, search, async () => ({ latitude: 1, longitude: 1 }))).resolves.toEqual([]);
    expect(asked).toHaveLength(1);
  });
});
