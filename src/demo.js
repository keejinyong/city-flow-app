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
        alert: 'This is a sample trip saved in your browser. Open your magic link, or unlock your private trip in Settings, to see the real plan.',
        days: [
          {
            label: 'Day 1: Asakusa & Ueno',
            stops: [
              mkStop(
                101,
                true,
                '08:15',
                'Senso-ji Temple',
                'Arrive before 08:45 for quiet Nakamise photos',
                '#1 Must',
                'Culture',
                'Walk through Kaminarimon Gate early before tour buses arrive. Morning incense near main hall.',
                35.7148,
                139.7967,
                '15 min Ginza Line to Ueno'
              ),
              mkStop(
                102,
                false,
                '10:00',
                'Tokyo National Museum',
                'Book Honkan gallery highlights in 90 mins',
                '#1 Must',
                'Museum',
                'Focus on Room 1-10 in Honkan building (samurai armor, ceramics, ukiyo-e) plus garden tea house.',
                35.7188,
                139.7765,
                '18 min Chiyoda Line to Nezu/Omotesando'
              ),
              mkStop(
                103,
                false,
                '13:30',
                'Nezu Museum & Garden',
                'Reserve timed entry online; serene bamboo path',
                '#2 Top',
                'Design',
                'Kengo Kuma architecture and moss garden cafe overlooking koi ponds.',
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
                'Forest walk from Harajuku South Torii',
                '#1 Must',
                'Walk',
                'Crisp morning cedars; check outer iris garden if in season.',
                35.6764,
                139.6993,
                '12 min walk through Cat Street'
              ),
              mkStop(
                202,
                false,
                '10:15',
                'Koffee Mameya Omotesando',
                'Standing espresso tasting flight; compact queue',
                '#2 Top',
                'Coffee',
                'Single-origin pour-over guidance with bean tasting cards.',
                35.6673,
                139.7105,
                '15 min walk or Yamanote Line to Shibuya'
              ),
              mkStop(
                203,
                false,
                '16:30',
                'Shibuya Sky',
                'Pre-book sunset slot 2 weeks out',
                '#1 Must',
                'Views',
                'Bags go into coin lockers before rooftop escalator.',
                35.6585,
                139.7022,
                ''
              ),
            ],
          },
        ],
        skips: [
          {
            name: 'Overpriced novelty animal cafes',
            reason: 'Long queues and rushed 30-minute timers; better spent at neighborhood kissaten.',
          },
          {
            name: 'Peak-hour Shibuya crossing photo decks',
            reason: 'Crowded tourist funnels compared to pre-booked Shibuya Sky or Hikarie 11F.',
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
