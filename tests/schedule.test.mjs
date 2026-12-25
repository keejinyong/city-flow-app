import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizePayloadSchedule,
  pickDefaultCityAndDay,
  pickDefaultDayIndex,
  groupCitiesForDisplay,
  findSameDayPeerCities,
  findNextChronologicalStep,
  findPrevChronologicalStep,
  parseDateRangeBounds,
} from '../src/schedule.js';

function makeSampleTripPayload() {
  // Synthetic reverse-published multi-city route covering year rollover, split bases, and transition days
  return {
    cities: [
      {
        name: 'Lisbon',
        dateRange: 'Tue 29 Dec 2037 - Tue 5 Jan 2038',
        days: [
          { label: 'Tue 5 Jan (Early Checkout & Train)', stops: [{ time: '07:00-09:00', name: 'Checkout' }] },
          { label: 'Tue 29 Dec (Late Arrival)', stops: [{ time: '22:00-23:00', name: 'Station Arrival' }] },
          { label: 'Fri 1 Jan (New Year Walk)', stops: [{ time: '10:00-12:00', name: 'Riverside Walk' }] },
          { label: 'Wed 30 Dec (Coffee & Museum)', stops: [{ time: '09:00-10:30', name: 'Morning Coffee' }] },
        ],
      },
      {
        name: 'Porto',
        dateRange: 'Tue 5 Jan - Sat 9 Jan 2038',
        days: [
          { label: 'Tue 5 Jan (Porto Arrival)', stops: [{ time: '13:00-15:00', name: 'Check-In' }] },
          { label: 'Sat 9 Jan (Afternoon Departure)', stops: [{ time: '12:45-15:30', name: 'Departure Train' }] },
        ],
      },
      {
        name: 'Osaka',
        dateRange: 'Thu 17 - Fri 18 Dec 2037 (Side Trip Overnight)',
        days: [
          {
            label: 'Thu 17 Dec (Arrive 13:15, Coffee & Dinner)',
            stops: [
              { time: '13:15-13:40', name: 'Arrive & Drop Bags' },
              { time: '13:45-14:45', name: 'Roastery Coffee' },
              { time: '19:30-21:15', name: 'Evening Bistro' },
            ],
          },
          {
            label: 'Fri 18 Dec (06:15 Market & 17:00 Train)',
            stops: [
              { time: '06:15-12:15', name: 'Morning Market Tour' },
              { time: '17:00-20:00', name: 'Train to Kyoto' },
            ],
          },
        ],
      },
      {
        name: 'Hakone',
        dateRange: 'Fri 25 - Tue 29 Dec 2037',
        days: [
          { label: 'Fri 25 Dec (Arrival 17:45)', stops: [{ time: '17:45-19:00', name: 'Town Arrival' }] },
          { label: 'Tue 29 Dec (18:50 Express)', stops: [{ time: '17:00-18:50', name: 'Evening Express' }] },
        ],
      },
      {
        name: 'Takayama',
        dateRange: 'Mon 21 - Fri 25 Dec 2037',
        days: [
          { label: 'Mon 21 Dec (Arrive 13:00)', stops: [{ time: '13:00-14:00', name: 'Old Town Cafe' }] },
          { label: 'Fri 25 Dec (08:00 Coach)', stops: [{ time: '08:00-11:00', name: 'Morning Coach' }] },
        ],
      },
      {
        name: 'Kanazawa',
        dateRange: 'Sat 19 - Mon 21 Dec 2037',
        days: [
          { label: 'Sat 19 Dec (Arrive 13:40)', stops: [{ time: '13:40-14:30', name: 'Station Arrival' }] },
          { label: 'Mon 21 Dec (10:00 Bus)', stops: [{ time: '10:00-13:00', name: 'Bus to Takayama' }] },
        ],
      },
      {
        name: 'Kyoto',
        dateRange: 'Thu 10 - Sat 19 Dec 2037 (Split Base around Trail & Osaka)',
        days: [
          { label: 'Thu 10 Dec (Arrive Kyoto)', stops: [{ time: '15:00-17:00', name: 'Station Check-In' }] },
          { label: 'Sat 12 Dec (Trail Departure)', stops: [{ time: '07:00-09:00', name: 'Trailhead Bus' }] },
          { label: 'Wed 16 Dec (Trail Return)', stops: [{ time: '21:30-22:30', name: 'Late Dinner' }] },
          {
            label: 'Thu 17 Dec (Coffee & 10:00 Train to Osaka)',
            stops: [
              { time: '08:00-09:15', name: 'Morning Coffee' },
              { time: '10:00-13:15', name: 'Train to Osaka' },
            ],
          },
          { label: 'Fri 18 Dec (Return 20:00)', stops: [{ time: '20:00-21:30', name: 'Last Night Dinner' }] },
          { label: 'Sat 19 Dec (08:00 Train to Kanazawa)', stops: [{ time: '08:00-13:40', name: 'Regional Express' }] },
        ],
      },
      {
        name: 'Zurich',
        dateRange: 'Mon 7 - Wed 9 Dec 2037',
        days: [
          { label: 'Mon 7 Dec (Arrival)', stops: [{ time: '15:00-17:00', name: 'Old Town Walk' }] },
          { label: 'Wed 9 Dec (Departure)', stops: [{ time: '19:00-22:00', name: 'Airport Departure' }] },
        ],
      },
    ],
  };
}

test('normalizePayloadSchedule sorts cities and cross-year days chronologically', () => {
  const payload = makeSampleTripPayload();
  normalizePayloadSchedule(payload, false, new Date(2037, 11, 17, 14, 0));

  assert.deepEqual(
    payload.cities.map((c) => c.name),
    [
      'Zurich',
      'Kyoto',
      'Osaka',
      'Kanazawa',
      'Takayama',
      'Hakone',
      'Lisbon',
      'Porto',
    ]
  );

  // Lisbon days wrap Dec 2037 -> Jan 2038 cleanly
  const lisbon = payload.cities.find((c) => c.name === 'Lisbon');
  assert.deepEqual(
    lisbon.days.map((d) => d.label.split(' (')[0]),
    ['Tue 29 Dec', 'Wed 30 Dec', 'Fri 1 Jan', 'Tue 5 Jan']
  );
});

test('pickDefaultCityAndDay resolves split transition day by current time of day', () => {
  const payload = makeSampleTripPayload();
  normalizePayloadSchedule(payload, false, new Date(2037, 11, 17, 14, 0));

  // Thu 17 Dec at 08:30 -> active stop in Kyoto
  const morning = pickDefaultCityAndDay(payload.cities, new Date(2037, 11, 17, 8, 30));
  assert.equal(payload.cities[morning.cityIdx].name, 'Kyoto');
  assert.equal(morning.isToday, true);
  assert.match(payload.cities[morning.cityIdx].days[morning.dayIdx].label, /^Thu 17 Dec/);

  // Thu 17 Dec at 14:00 -> active stop in Osaka
  const afternoon = pickDefaultCityAndDay(payload.cities, new Date(2037, 11, 17, 14, 0));
  assert.equal(payload.cities[afternoon.cityIdx].name, 'Osaka');
  assert.equal(afternoon.isToday, true);
  assert.match(payload.cities[afternoon.cityIdx].days[afternoon.dayIdx].label, /^Thu 17 Dec/);

  // Thu 17 Dec at 22:30 (after all stops ended) -> stays in Osaka (latest stop tonight)
  const lateNight = pickDefaultCityAndDay(payload.cities, new Date(2037, 11, 17, 22, 30));
  assert.equal(payload.cities[lateNight.cityIdx].name, 'Osaka');

  // Fri 18 Dec at 20:15 (after 17:00 train, 20:00 dinner in Kyoto next) -> Kyoto
  const friEvening = pickDefaultCityAndDay(payload.cities, new Date(2037, 11, 18, 20, 15));
  assert.equal(payload.cities[friEvening.cityIdx].name, 'Kyoto');
});

test('pickDefaultCityAndDay lands on next upcoming day during gap / multi-day trail days', () => {
  const payload = makeSampleTripPayload();
  const trekDay = new Date(2037, 11, 14, 10, 0); // Mon 14 Dec: gap day inside Kyoto span
  normalizePayloadSchedule(payload, false, trekDay);

  const pick = pickDefaultCityAndDay(payload.cities, trekDay);
  assert.equal(payload.cities[pick.cityIdx].name, 'Kyoto');
  assert.equal(pick.hasCurrentTarget, true);
  assert.match(payload.cities[pick.cityIdx].days[pick.dayIdx].label, /^Wed 16 Dec/);

  // pickDefaultDayIndex also lands on Wed 16 Dec instead of past Thu 10 Dec
  assert.match(payload.cities[pick.cityIdx].days[pickDefaultDayIndex(payload.cities[pick.cityIdx], trekDay)].label, /^Wed 16 Dec/);
});

test('groupCitiesForDisplay puts current and upcoming first and past cities below', () => {
  const payload = makeSampleTripPayload();
  const now = new Date(2037, 11, 17, 14, 0); // Thu 17 Dec 14:00 (in Osaka)
  normalizePayloadSchedule(payload, false, now);

  const grouped = groupCitiesForDisplay(payload.cities, now);
  assert.deepEqual(
    grouped.currentAndUpcoming.map((x) => x.city.name),
    ['Osaka', 'Kyoto', 'Kanazawa', 'Takayama', 'Hakone', 'Lisbon', 'Porto']
  );
  assert.deepEqual(
    grouped.past.map((x) => x.city.name),
    ['Zurich']
  );
  assert.equal(grouped.currentAndUpcoming[0].isPrimary, true);
  assert.equal(grouped.currentAndUpcoming[0].status, 'today');
  assert.equal(grouped.currentAndUpcoming[2].daysUntilStart, 2);
});

test('findSameDayPeerCities and findNextChronologicalStep bridge transition days cleanly', () => {
  const payload = makeSampleTripPayload();
  const now = new Date(2037, 11, 17, 14, 0);
  normalizePayloadSchedule(payload, false, now);

  const osakaIdx = payload.cities.findIndex((c) => c.name === 'Osaka');
  const kyotoIdx = payload.cities.findIndex((c) => c.name === 'Kyoto');

  // On Osaka Thu 17 Dec, Kyoto is earlier the same day
  const peersFromOsaka = findSameDayPeerCities(payload.cities, osakaIdx, 0, now);
  assert.equal(peersFromOsaka.length, 1);
  assert.equal(peersFromOsaka[0].city.name, 'Kyoto');
  assert.equal(peersFromOsaka[0].relation, 'earlier');

  // After Osaka's last day (Fri 18 Dec), next chronological step continues to Kyoto Fri 18 Dec evening
  const nextAfterOsaka = findNextChronologicalStep(payload.cities, osakaIdx, 1, now);
  assert.equal(nextAfterOsaka.kind, 'city');
  assert.equal(nextAfterOsaka.city.name, 'Kyoto');
  assert.match(nextAfterOsaka.day.label, /^Fri 18 Dec/);

  // After Kyoto's last day (Sat 19 Dec), next chronological step continues to Kanazawa Sat 19 Dec
  const nextAfterKyoto = findNextChronologicalStep(payload.cities, kyotoIdx, payload.cities[kyotoIdx].days.length - 1, now);
  assert.equal(nextAfterKyoto.kind, 'city');
  assert.equal(nextAfterKyoto.city.name, 'Kanazawa');
  assert.match(nextAfterKyoto.day.label, /^Sat 19 Dec/);
});

test('undated Demo cities keep original order and default to index 0', () => {
  const demo = {
    cities: [
      { name: 'Tokyo (Sample)', dateRange: 'Sample 2-day route', days: [{ label: 'Day 1: Asakusa', stops: [] }] },
    ],
  };
  normalizePayloadSchedule(demo, false, new Date(2037, 11, 17));
  const pick = pickDefaultCityAndDay(demo.cities, new Date(2037, 11, 17));
  assert.equal(pick.cityIdx, 0);
  assert.equal(pick.dayIdx, 0);
  assert.equal(pick.hasCurrentTarget, false);
  const grouped = groupCitiesForDisplay(demo.cities, new Date(2037, 11, 17));
  assert.equal(grouped.currentAndUpcoming.length, 1);
  assert.equal(grouped.past.length, 0);
});

test('parseDateRangeBounds handles cross-year and short dateRange formats', () => {
  const b1 = parseDateRangeBounds('Tue 29 Dec 2037 - Tue 5 Jan 2038', new Date(2037, 11, 17));
  assert.ok(b1 && b1.endKey - b1.startKey === 7);

  const b2 = parseDateRangeBounds('12–13 Dec 2037', new Date(2037, 11, 17));
  assert.ok(b2 && b2.endKey - b2.startKey === 1);

  const b3 = parseDateRangeBounds('Sample 2-day route', new Date(2037, 11, 17));
  assert.equal(b3, null);
});

test('findPrevChronologicalStep steps back across days and transition cities cleanly', () => {
  const payload = makeSampleTripPayload();
  const now = new Date(2037, 11, 17, 14, 0);
  normalizePayloadSchedule(payload, false, now);

  const osakaIdx = payload.cities.findIndex((c) => c.name === 'Osaka');
  const kanazawaIdx = payload.cities.findIndex((c) => c.name === 'Kanazawa');
  const firstIdx = 0;

  // Within a city, steps to the previous day
  const prevInOsaka = findPrevChronologicalStep(payload.cities, osakaIdx, 1, now);
  assert.equal(prevInOsaka.kind, 'day');
  assert.equal(prevInOsaka.cityIdx, osakaIdx);
  assert.equal(prevInOsaka.dayIdx, 0);

  // On Osaka Day 1 (Thu 17 Dec), steps back to same-day earlier handover city Kyoto
  const prevBeforeOsaka = findPrevChronologicalStep(payload.cities, osakaIdx, 0, now);
  assert.equal(prevBeforeOsaka.kind, 'city');
  assert.equal(prevBeforeOsaka.city.name, 'Kyoto');
  assert.match(prevBeforeOsaka.day.label, /^Thu 17 Dec/);

  // On Kanazawa Day 1 (Sat 19 Dec), steps back to Kyoto Sat 19 Dec
  const prevBeforeKanazawa = findPrevChronologicalStep(payload.cities, kanazawaIdx, 0, now);
  assert.equal(prevBeforeKanazawa.kind, 'city');
  assert.equal(prevBeforeKanazawa.city.name, 'Kyoto');

  // At the very first day of the trip, returns null
  const beforeStart = findPrevChronologicalStep(payload.cities, firstIdx, 0, now);
  assert.equal(beforeStart, null);
});
