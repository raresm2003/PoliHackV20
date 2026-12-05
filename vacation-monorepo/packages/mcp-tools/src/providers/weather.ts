import { CoordinatesSchema, SelectedDatesSchema, type WeatherSummary } from "@vacation/contracts";
import { withRedisCache } from "../lib/cache.js";
import { fetchJsonWithTimeout, UpstreamApiError } from "../lib/http.js";

const GEOCODING_HOST = "geocoding-api.open-meteo.com";
const FORECAST_HOST = "api.open-meteo.com";
const ARCHIVE_HOST = "archive-api.open-meteo.com";
const MILLISECONDS_PER_DAY = 86_400_000;

export interface GeocodedCity {
  name: string;
  countryCode: string;
  lat: number;
  lon: number;
  timezone: string;
}

export interface WeatherWindowParams {
  /** Either cityName or lat/lon must be given; coordinates skip geocoding. */
  cityName?: string;
  lat?: number;
  lon?: number;
  startDate: string;
  endDate: string;
}

export interface DailyWeather {
  date: string;
  tempMinC: number;
  tempMaxC: number;
  rainChancePct: number;
  conditionLabel: string;
}

export interface WeatherWindow extends WeatherSummary {
  daily: DailyWeather[];
  isSeasonalEstimate: boolean;
}

interface OpenMeteoLocation {
  name: string;
  country_code: string;
  latitude: number;
  longitude: number;
  timezone: string;
}

interface OpenMeteoDaily {
  time: string[];
  temperature_2m_min: (number | null)[];
  temperature_2m_max: (number | null)[];
  precipitation_probability_mean?: (number | null)[];
  precipitation_sum?: (number | null)[];
  weather_code: (number | null)[];
}

const CONDITION_LABELS: Partial<Record<number, string>> = {
  0: "Clear sky", 1: "Mostly clear", 2: "Partly cloudy", 3: "Overcast",
  45: "Fog", 48: "Freezing fog",
  51: "Light drizzle", 53: "Drizzle", 55: "Heavy drizzle", 56: "Freezing drizzle", 57: "Freezing drizzle",
  61: "Light rain", 63: "Rain", 65: "Heavy rain", 66: "Freezing rain", 67: "Freezing rain",
  71: "Light snow", 73: "Snow", 75: "Heavy snow", 77: "Snow grains",
  80: "Light showers", 81: "Rain showers", 82: "Heavy showers", 85: "Snow showers", 86: "Heavy snow showers",
  95: "Thunderstorms", 96: "Thunderstorms with hail", 97: "Heavy thunderstorms", 99: "Thunderstorms with hail",
};

const getCachedCity = withRedisCache<string, GeocodedCity>({
  namespace: "open-meteo:city:v1",
  ttlSeconds: 86_400,
  keyBuilder: (cityName) => cityName.toLowerCase(),
  fn: async (cityName) => {
    const response = await fetchJsonWithTimeout<{ results?: OpenMeteoLocation[] }>(
      `https://${GEOCODING_HOST}/v1/search?name=${encodeURIComponent(cityName)}&count=1&language=en&format=json`,
      { method: "GET" },
    );
    const match = response?.results?.[0];
    if (!match) throw new UpstreamApiError(GEOCODING_HOST, 404, "Open-Meteo found no matching city.");

    const coordinates = CoordinatesSchema.safeParse({ lat: match.latitude, lng: match.longitude });
    if (!coordinates.success || typeof match.name !== "string" || !match.name.trim()
      || typeof match.country_code !== "string" || !/^[A-Za-z]{2}$/.test(match.country_code)
      || typeof match.timezone !== "string" || !match.timezone.trim()) {
      throw new UpstreamApiError(GEOCODING_HOST, 200, "Open-Meteo returned incomplete city data.");
    }

    return {
      name: match.name,
      countryCode: match.country_code.toUpperCase(),
      lat: coordinates.data.lat,
      lon: coordinates.data.lng,
      timezone: match.timezone,
    };
  },
});

export async function geocodeCity(cityName: string): Promise<GeocodedCity> {
  const name = cityName.trim();
  if (!name) throw new RangeError("cityName is required.");
  return (await getCachedCity(name)).data;
}

function localDate(timezone: string): string {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit",
  });
  const [month, day, year] = formatter.format(new Date()).split("/");
  return `${year}-${month}-${day}`;
}

function priorYear(date: string): string {
  const shifted = new Date(`${date}T00:00:00Z`);
  const month = shifted.getUTCMonth();
  shifted.setUTCFullYear(shifted.getUTCFullYear() - 1);
  if (shifted.getUTCMonth() !== month) shifted.setUTCDate(0);
  return shifted.toISOString().slice(0, 10);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

const getCachedWeather = withRedisCache<{
  lat: number;
  lon: number;
  startDate: string;
  endDate: string;
  isSeasonalEstimate: boolean;
}, WeatherWindow>({
  namespace: "open-meteo:weather:v1",
  ttlSeconds: 3600,
  keyBuilder: ({ lat, lon, startDate, endDate, isSeasonalEstimate }) =>
    JSON.stringify([lat, lon, startDate, endDate, isSeasonalEstimate]),
  fn: async ({ lat, lon, startDate, endDate, isSeasonalEstimate }) => {
    const host = isSeasonalEstimate ? ARCHIVE_HOST : FORECAST_HOST;
    const endpoint = isSeasonalEstimate ? "archive" : "forecast";
    const precipitationField = isSeasonalEstimate ? "precipitation_sum" : "precipitation_probability_mean";
    const query = new URLSearchParams({
      latitude: String(lat),
      longitude: String(lon),
      start_date: isSeasonalEstimate ? priorYear(startDate) : startDate,
      end_date: isSeasonalEstimate ? priorYear(endDate) : endDate,
      timezone: "auto",
      daily: `temperature_2m_max,temperature_2m_min,${precipitationField},weather_code`,
    });
    const response = await fetchJsonWithTimeout<{ daily?: OpenMeteoDaily }>(
      `https://${host}/v1/${endpoint}?${query}`,
      { method: "GET" },
    );
    const days = response?.daily;
    if (!Array.isArray(days?.time)) {
      throw new UpstreamApiError(host, 200, "Open-Meteo returned invalid daily weather data.");
    }

    const dayIndex = new Map(days.time.map((date, index) => [date, index]));
    const daily: DailyWeather[] = [];
    const lastDay = Date.parse(endDate);
    for (let timestamp = Date.parse(startDate); timestamp <= lastDay; timestamp += MILLISECONDS_PER_DAY) {
      const date = new Date(timestamp).toISOString().slice(0, 10);
      const index = dayIndex.get(isSeasonalEstimate ? priorYear(date) : date);
      if (index === undefined) continue;

      const tempMinC = days.temperature_2m_min?.[index];
      const tempMaxC = days.temperature_2m_max?.[index];
      const precipitation = days[precipitationField]?.[index];
      const code = days.weather_code?.[index];
      if (!isFiniteNumber(tempMinC) || !isFiniteNumber(tempMaxC) || tempMinC > tempMaxC
        || !isFiniteNumber(precipitation) || precipitation < 0 || (!isSeasonalEstimate && precipitation > 100)) continue;

      daily.push({
        date,
        tempMinC,
        tempMaxC,
        rainChancePct: isSeasonalEstimate ? Number(precipitation >= 0.1) * 100 : precipitation,
        conditionLabel: isFiniteNumber(code) ? CONDITION_LABELS[code] ?? "Unknown" : "Unknown",
      });
    }
    if (!daily.length) throw new UpstreamApiError(host, 200, "Open-Meteo returned no usable weather days.");

    const avgTempC = Math.round(daily.reduce((sum, day) => sum + (day.tempMinC + day.tempMaxC) / 2, 0) / daily.length * 10) / 10;
    const rainChancePct = Math.round(daily.reduce((sum, day) => sum + day.rainChancePct, 0) / daily.length);
    const summary = isSeasonalEstimate
      ? `Last year's weather averaged ${avgTempC}°C, with precipitation on ${rainChancePct}% of sampled days.`
      : `Average temperature of ${avgTempC}°C with a ${rainChancePct}% average chance of precipitation.`;
    return { daily, avgTempC, rainChancePct, summary, isSeasonalEstimate };
  },
});

export async function getWeatherWindow({ cityName, lat: latIn, lon: lonIn, startDate, endDate }: WeatherWindowParams) {
  const start = performance.now();
  SelectedDatesSchema.parse({ start: startDate, end: endDate });
  let location: { lat: number; lon: number; timezone: string };
  if (latIn !== undefined && lonIn !== undefined) {
    const { lat, lng } = CoordinatesSchema.parse({ lat: latIn, lng: lonIn });
    // Without a geocoded timezone, UTC is close enough for the 15-day forecast horizon.
    location = { lat, lon: lng, timezone: "UTC" };
  } else {
    location = await geocodeCity(cityName ?? "");
  }
  const { lat, lon, timezone } = location;
  const forecastEnd = Date.parse(localDate(timezone)) + 15 * MILLISECONDS_PER_DAY;
  const isSeasonalEstimate = Date.parse(endDate) > forecastEnd;
  const result = await getCachedWeather({ lat, lon, startDate, endDate, isSeasonalEstimate });
  return { ...result, isSeasonalEstimate, latencyMs: performance.now() - start };
}
