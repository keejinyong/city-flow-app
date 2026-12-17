/* Built-in Tokyo sample itinerary for Demo mode. */
import { DEMO_KEY } from './store.js';
import { buildGoogleMapsUrl, buildAppleMapsUrl } from './format.js';

export function makeDemoPayload() {
  const city = 'Tokyo (Sample)';
  const mkStop = (row, done, time, name, tip, tier, tag, notes, lat, lng, transit) => ({
    row,
    done,
    time,
    name,
    mapsUrl: buildGoogleMapsUrl(name, 'Tokyo'),
    appleMapsUrl: buildAppleMapsUrl(name, 'Tokyo', lat, lng),
    quickTip: tip,
    tier,
    tag,
    fullNotes: notes,
    lat,
    lng,
    transitNext: transit,
  });

  return {
    ok: true,
    isDemo: true,
    scriptVersion: 'demo',
    sheetUrl: '',
    updatedAt: new Date().toISOString(),
    cities: [
      {
        name: city,
        dateRange: 'Sample 2-day route',
        alert: 'Sample trip stored in this browser. Open your private trip link or paste it in Settings to load your real plan.',
        days: [
          {
            label: 'Day 1: Asakusa & Ueno',
            stops: [
              mkStop(
                101,
                true,
                '08:15',
                'Senso-ji Temple',
                'Arrive before 08:45 while Nakamise Street is still quiet',
                '#1 Must',
                'Culture',
                'Enter through Kaminarimon Gate early before tour groups show up. Stop by the incense burner in front of the main hall.',
                35.7148,
                139.7967,
                '15 min Ginza Line to Ueno'
              ),
              mkStop(
                102,
                false,
                '10:00',
                'Tokyo National Museum',
                'Stick to Honkan Rooms 1-10 for a tight 90-minute visit',
                '#1 Must',
                'Museum',
                'Focus on Honkan Rooms 1-10 (samurai armor, ceramics, woodblock prints), then walk through the back garden.',
                35.7188,
                139.7765,
                '18 min Chiyoda Line to Omotesando'
              ),
              mkStop(
                103,
                false,
                '13:30',
                'Nezu Museum & Garden',
                'Book timed entry online; quiet bamboo entrance and garden cafe',
                '#2 Top',
                'Design',
                'Kengo Kuma building and a leafy garden cafe overlooking the koi ponds.',
                35.6622,
                139.7171,
                '8 min walk toward Omotesando'
              ),
            ],
          },
          {
            label: 'Day 2: Meiji & Shibuya',
            stops: [
              mkStop(
                201,
                false,
                '08:30',
                'Meiji Jingu Shrine',
                'Walk in through the Harajuku South Torii gate',
                '#1 Must',
                'Walk',
                'Cool shaded cedar path right off Harajuku; worth ducking into the inner iris garden if it is in bloom.',
                35.6764,
                139.6993,
                '12 min walk through Cat Street'
              ),
              mkStop(
                202,
                false,
                '10:15',
                'Koffee Mameya Omotesando',
                'Standing coffee tasting bar; short line mid-morning',
                '#2 Top',
                'Coffee',
                'Baristas talk you through single-origin pour-overs and hand over tasting cards for each bean.',
                35.6673,
                139.7105,
                '15 min walk or Yamanote Line to Shibuya'
              ),
              mkStop(
                203,
                false,
                '16:30',
                'Shibuya Sky',
                'Book the sunset entry two weeks ahead',
                '#1 Must',
                'Views',
                'Everything loose goes into coin lockers before you head up the open-air escalator.',
                35.6585,
                139.7022,
                ''
              ),
            ],
          },
        ],
        skips: [
          {
            name: 'Novelty animal cafes',
            reason: 'Long waits, strict 30-minute timers, and pricey cover charges. Much nicer to sit in a neighborhood kissaten.',
          },
          {
            name: 'Walk-in Shibuya crossing photo decks',
            reason: 'Packed at sunset. Stick to pre-booked Shibuya Sky or the free view from Hikarie 11F.',
          },
        ],
      },
    ],
  };
}

export function saveDemoPayload(payload) {
  localStorage.setItem(DEMO_KEY, JSON.stringify(payload));
}

export function loadDemoPayload() {
  try {
    const raw = localStorage.getItem(DEMO_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.cities) && parsed.cities.length) {
        return parsed;
      }
    }
  } catch (_err) {
    // Fallback to fresh demo
  }
  const fresh = makeDemoPayload();
  saveDemoPayload(fresh);
  return fresh;
}
