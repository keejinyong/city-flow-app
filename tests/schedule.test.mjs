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

function makeRealTripPayload() {
  // Exact reverse-publish order from live CITY FLOW sheet
  return {
    cities: [
      {
        name: 'Buenos Aires',
        dateRange: 'Tue 29 Dec 2026 - Tue 5 Jan 2027',
        days: [
          { label: 'Tue 5 Jan (Early Checkout & Flight)', stops: [{ time: '07:00-09:00', name: 'Checkout' }] },
          { label: 'Tue 29 Dec (Late AEP Arrival)', stops: [{ time: '22:00-23:00', name: 'AEP Arrival' }] },
          { label: 'Fri 1 Jan (New Year Day)', stops: [{ time: '10:00-12:00', name: 'Puerto Madero' }] },
          { label: 'Wed 30 Dec (Coffee & MALBA)', stops: [{ time: '09:00-10:30', name: 'Coffee' }] },
        ],
      },
      {
        name: 'Santiago',
        dateRange: 'Tue 5 Jan - Sat 9 Jan 2027',
        days: [
          { label: 'Tue 5 Jan (SCL Arrival)', stops: [{ time: '13:00-15:00', name: 'SCL Arrival' }] },
          { label: 'Sat 9 Jan (Flight to Calama)', stops: [{ time: '12:45-15:39', name: 'SCL -> Calama' }] },
        ],
      },
      {
        name: 'Punta Arenas',
        dateRange: 'Thu 17 - Fri 18 Dec 2026 (Magellan Strait & Penguin Overnight)',
        days: [
          {
            label: 'Thu 17 Dec (Arrive 13:15, Coffee Lab & Damiana Elena)',
            stops: [
              { time: '13:15-13:40', name: 'Arrive Bus-Sur & Drop Bags' },
              { time: '13:45-14:45', name: 'Wake Up Coffee Lab' },
              { time: '19:30-21:15', name: 'Restaurant Damiana Elena' },
            ],
          },
          {
            label: 'Fri 18 Dec (06:15 Penguins & 17:00 Bus)',
            stops: [
              { time: '06:15-12:15', name: 'Penguin Boat Tour' },
              { time: '17:00-20:00', name: 'Bus to Puerto Natales' },
            ],
          },
        ],
      },
      {
        name: 'Ushuaia',
        dateRange: 'Fri 25 - Tue 29 Dec 2026',
        days: [
          { label: 'Fri 25 Dec (Arrival 17:45)', stops: [{ time: '17:45-19:00', name: 'USH Arrival' }] },
          { label: 'Tue 29 Dec (18:50 Flight)', stops: [{ time: '17:00-18:50', name: 'Express Train' }] },
        ],
      },
      {
        name: 'El Chaltén',
        dateRange: 'Mon 21 - Fri 25 Dec 2026',
        days: [
          { label: 'Mon 21 Dec (Arrive 13:00)', stops: [{ time: '13:00-14:00', name: 'PAISA Coffee' }] },
          { label: 'Fri 25 Dec (08:00 Bus)', stops: [{ time: '08:00-11:00', name: 'Bus to FTE' }] },
        ],
      },
      {
        name: 'El Calafate',
        dateRange: 'Sat 19 - Mon 21 Dec 2026',
        days: [
          { label: 'Sat 19 Dec (Arrive 13:40)', stops: [{ time: '13:40-14:30', name: 'Arrive Calafate' }] },
          { label: 'Mon 21 Dec (10:00 Bus)', stops: [{ time: '10:00-13:00', name: 'Bus to El Chalten' }] },
        ],
      },
      {
        name: 'Puerto Natales',
        dateRange: 'Thu 10 - Sat 19 Dec 2026 (Split Base around W Trek & Punta Arenas)',
        days: [
          { label: 'Thu 10 Dec (Arrive PNT)', stops: [{ time: '15:00-17:00', name: 'Holaste' }] },
          { label: 'Sat 12 Dec (W Trek Departure)', stops: [{ time: '07:00-09:00', name: 'Bus to Park' }] },
          { label: 'Wed 16 Dec (W Trek Return)', stops: [{ time: '21:30-22:30', name: 'Late Dinner' }] },
          {
            label: 'Thu 17 Dec (Coffee & 10:00 Bus to Punta Arenas)',
            stops: [
              { time: '08:00-09:15', name: 'Morning Coffee' },
              { time: '10:00-13:15', name: 'Bus to Punta Arenas' },
            ],
          },
          { label: 'Fri 18 Dec (Return 20:00)', stops: [{ time: '20:00-21:30', name: 'Last Night Dinner' }] },
          { label: 'Sat 19 Dec (08:00 Bus to El Calafate)', stops: [{ time: '08:00-13:40', name: 'Cross-Border Bus' }] },
        ],
      },
      {
        name: 'New York',
        dateRange: 'Mon 7 - Wed 9 Dec 2026',
        days: [
          { label: 'Mon 7 Dec (Arrival)', stops: [{ time: '15:00-17:00', name: 'Carroll Gardens' }] },
          { label: 'Wed 9 Dec (JFK T4)', stops: [{ time: '19:00-22:00', name: 'JFK Departure' }] },
        ],
      },
    ],
  };
}

test('normalizePayloadSchedule sorts cities and cross-year days chronologically', () => {
  const payload = makeRealTripPayload();
  normalizePayloadSchedule(payload, false, new Date(2026, 11, 17, 14, 0));

  assert.deepEqual(
    payload.cities.map((c) => c.name),
    [
      'New York',
      'Puerto Natales',
      'Punta Arenas',
      'El Calafate',
      'El Chaltén',
      'Ushuaia',
      'Buenos Aires',
      'Santiago',
    ]
  );

  // Buenos Aires days wrap Dec 2026 -> Jan 2027 cleanly
  const ba = payload.cities.find((c) => c.name === 'Buenos Aires');
  assert.deepEqual(
    ba.days.map((d) => d.label.split(' (')[0]),
    ['Tue 29 Dec', 'Wed 30 Dec', 'Fri 1 Jan', 'Tue 5 Jan']
  );
});

test('pickDefaultCityAndDay resolves split transition day by current time of day', () => {
  const payload = makeRealTripPayload();
  normalizePayloadSchedule(payload, false, new Date(2026, 11, 17, 14, 0));

  // Thu 17 Dec at 08:30 -> active stop in Puerto Natales
  const morning = pickDefaultCityAndDay(payload.cities, new Date(2026, 11, 17, 8, 30));
  assert.equal(payload.cities[morning.cityIdx].name, 'Puerto Natales');
  assert.equal(morning.isToday, true);
  assert.match(payload.cities[morning.cityIdx].days[morning.dayIdx].label, /^Thu 17 Dec/);

  // Thu 17 Dec at 14:00 -> active stop in Punta Arenas
  const afternoon = pickDefaultCityAndDay(payload.cities, new Date(2026, 11, 17, 14, 0));
  assert.equal(payload.cities[afternoon.cityIdx].name, 'Punta Arenas');
  assert.equal(afternoon.isToday, true);
  assert.match(payload.cities[afternoon.cityIdx].days[afternoon.dayIdx].label, /^Thu 17 Dec/);

  // Thu 17 Dec at 22:30 (after all stops ended) -> stays in Punta Arenas (latest stop tonight)
  const lateNight = pickDefaultCityAndDay(payload.cities, new Date(2026, 11, 17, 22, 30));
  assert.equal(payload.cities[lateNight.cityIdx].name, 'Punta Arenas');

  // Fri 18 Dec at 19:30 (after 17:00 bus, 20:00 dinner in Puerto Natales next) -> Puerto Natales
  const friEvening = pickDefaultCityAndDay(payload.cities, new Date(2026, 11, 18, 20, 15));
  assert.equal(payload.cities[friEvening.cityIdx].name, 'Puerto Natales');
});

test('pickDefaultCityAndDay lands on next upcoming day during gap / W Trek days', () => {
  const payload = makeRealTripPayload();
  const trekDay = new Date(2026, 11, 14, 10, 0); // Mon 14 Dec: during W Trek inside Puerto Natales span
  normalizePayloadSchedule(payload, false, trekDay);

  const pick = pickDefaultCityAndDay(payload.cities, trekDay);
  assert.equal(payload.cities[pick.cityIdx].name, 'Puerto Natales');
  assert.equal(pick.hasCurrentTarget, true);
  assert.match(payload.cities[pick.cityIdx].days[pick.dayIdx].label, /^Wed 16 Dec/);

  // pickDefaultDayIndex also lands on Wed 16 Dec instead of past Thu 10 Dec
  assert.match(payload.cities[pick.cityIdx].days[pickDefaultDayIndex(payload.cities[pick.cityIdx], trekDay)].label, /^Wed 16 Dec/);
});

test('groupCitiesForDisplay puts current and upcoming first and past cities below', () => {
  const payload = makeRealTripPayload();
  const now = new Date(2026, 11, 17, 14, 0); // Thu 17 Dec 14:00 (in Punta Arenas)
  normalizePayloadSchedule(payload, false, now);

  const grouped = groupCitiesForDisplay(payload.cities, now);
  assert.deepEqual(
    grouped.currentAndUpcoming.map((x) => x.city.name),
    ['Punta Arenas', 'Puerto Natales', 'El Calafate', 'El Chaltén', 'Ushuaia', 'Buenos Aires', 'Santiago']
  );
  assert.deepEqual(
    grouped.past.map((x) => x.city.name),
    ['New York']
  );
  assert.equal(grouped.currentAndUpcoming[0].isPrimary, true);
  assert.equal(grouped.currentAndUpcoming[0].status, 'today');
  assert.equal(grouped.currentAndUpcoming[2].daysUntilStart, 2);
});

test('findSameDayPeerCities and findNextChronologicalStep bridge transition days cleanly', () => {
  const payload = makeRealTripPayload();
  const now = new Date(2026, 11, 17, 14, 0);
  normalizePayloadSchedule(payload, false, now);

  const paIdx = payload.cities.findIndex((c) => c.name === 'Punta Arenas');
  const pnIdx = payload.cities.findIndex((c) => c.name === 'Puerto Natales');

  // On Punta Arenas Thu 17 Dec, Puerto Natales is earlier the same day
  const peersFromPA = findSameDayPeerCities(payload.cities, paIdx, 0, now);
  assert.equal(peersFromPA.length, 1);
  assert.equal(peersFromPA[0].city.name, 'Puerto Natales');
  assert.equal(peersFromPA[0].relation, 'earlier');

  // After Punta Arenas's last day (Fri 18 Dec), next chronological step continues to Puerto Natales Fri 18 Dec evening
  const nextAfterPA = findNextChronologicalStep(payload.cities, paIdx, 1, now);
  assert.equal(nextAfterPA.kind, 'city');
  assert.equal(nextAfterPA.city.name, 'Puerto Natales');
  assert.match(nextAfterPA.day.label, /^Fri 18 Dec/);

  // After Puerto Natales's last day (Sat 19 Dec), next chronological step continues to El Calafate Sat 19 Dec
  const nextAfterPN = findNextChronologicalStep(payload.cities, pnIdx, payload.cities[pnIdx].days.length - 1, now);
  assert.equal(nextAfterPN.kind, 'city');
  assert.equal(nextAfterPN.city.name, 'El Calafate');
  assert.match(nextAfterPN.day.label, /^Sat 19 Dec/);
});

test('undated Demo cities keep original order and default to index 0', () => {
  const demo = {
    cities: [
      { name: 'Tokyo (Sample)', dateRange: 'Sample 2-day route', days: [{ label: 'Day 1: Asakusa', stops: [] }] },
    ],
  };
  normalizePayloadSchedule(demo, false, new Date(2026, 11, 17));
  const pick = pickDefaultCityAndDay(demo.cities, new Date(2026, 11, 17));
  assert.equal(pick.cityIdx, 0);
  assert.equal(pick.dayIdx, 0);
  assert.equal(pick.hasCurrentTarget, false);
  const grouped = groupCitiesForDisplay(demo.cities, new Date(2026, 11, 17));
  assert.equal(grouped.currentAndUpcoming.length, 1);
  assert.equal(grouped.past.length, 0);
});

test('parseDateRangeBounds handles cross-year and short dateRange formats', () => {
  const b1 = parseDateRangeBounds('Tue 29 Dec 2026 - Tue 5 Jan 2027', new Date(2026, 11, 17));
  assert.ok(b1 && b1.endKey - b1.startKey === 7);

  const b2 = parseDateRangeBounds('12–13 Dec 2026', new Date(2026, 11, 17));
  assert.ok(b2 && b2.endKey - b2.startKey === 1);

  const b3 = parseDateRangeBounds('Sample 2-day route', new Date(2026, 11, 17));
  assert.equal(b3, null);
});

test('findPrevChronologicalStep steps back across days and transition cities cleanly', () => {
  const payload = makeRealTripPayload();
  const now = new Date(2026, 11, 17, 14, 0);
  normalizePayloadSchedule(payload, false, now);

  const paIdx = payload.cities.findIndex((c) => c.name === 'Punta Arenas');
  const ecIdx = payload.cities.findIndex((c) => c.name === 'El Calafate');
  const firstIdx = 0;

  // Within a city, steps to the previous day
  const prevInPA = findPrevChronologicalStep(payload.cities, paIdx, 1, now);
  assert.equal(prevInPA.kind, 'day');
  assert.equal(prevInPA.cityIdx, paIdx);
  assert.equal(prevInPA.dayIdx, 0);

  // On Punta Arenas Day 1 (Thu 17 Dec), steps back to same-day earlier handover city Puerto Natales
  const prevBeforePA = findPrevChronologicalStep(payload.cities, paIdx, 0, now);
  assert.equal(prevBeforePA.kind, 'city');
  assert.equal(prevBeforePA.city.name, 'Puerto Natales');
  assert.match(prevBeforePA.day.label, /^Thu 17 Dec/);

  // On El Calafate Day 1 (Sat 19 Dec), steps back to Puerto Natales Sat 19 Dec
  const prevBeforeEC = findPrevChronologicalStep(payload.cities, ecIdx, 0, now);
  assert.equal(prevBeforeEC.kind, 'city');
  assert.equal(prevBeforeEC.city.name, 'Puerto Natales');

  // At the very first day of the trip, returns null
  const beforeStart = findPrevChronologicalStep(payload.cities, firstIdx, 0, now);
  assert.equal(beforeStart, null);
});
