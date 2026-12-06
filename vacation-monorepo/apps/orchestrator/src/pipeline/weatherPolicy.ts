import {
  daysUntil,
  isWithinForecastHorizon,
  WEATHER_FORECAST_HORIZON_DAYS,
  type WeatherSummary,
} from "@vacation/contracts";
import type { WeatherDay } from "./intentPlanner.js";

const MS_PER_DAY = 86_400_000;

export { isWithinForecastHorizon, WEATHER_FORECAST_HORIZON_DAYS };

type GetWeather = (params: {
  lat: number;
  lng: number;
  startDate: string;
  endDate: string;
}) => Promise<WeatherDay[]>;

function addDays(isoDate: string, days: number): string {
  return new Date(Date.parse(`${isoDate}T00:00:00Z`) + days * MS_PER_DAY)
    .toISOString()
    .slice(0, 10);
}

function todayIso(now: Date): string {
  return now.toISOString().slice(0, 10);
}

/** Last date a real forecast covers; later days would be seasonal guesses. */
export function forecastRangeEnd(now: Date = new Date()): string {
  return addDays(todayIso(now), WEATHER_FORECAST_HORIZON_DAYS);
}

/** True when every day of the range is inside the forecast horizon. */
export function isRangeForecastable(
  startDate: string,
  endDate: string,
  now: Date = new Date()
): boolean {
  return daysUntil(startDate, now) >= 0 && endDate <= forecastRangeEnd(now);
}

function dayTemp(day: WeatherDay): number | undefined {
  if (typeof day.avgTempC === "number") return day.avgTempC;
  if (typeof day.tempMaxC === "number" && typeof day.tempMinC === "number") {
    return (day.tempMaxC + day.tempMinC) / 2;
  }
  return day.tempMaxC ?? day.tempMinC;
}

export function summarizeWeather(days: WeatherDay[]): WeatherSummary | undefined {
  const temps = days.map(dayTemp).filter((t): t is number => typeof t === "number");
  if (days.length === 0 || temps.length === 0) return undefined;

  const avgTempC =
    Math.round((temps.reduce((sum, t) => sum + t, 0) / temps.length) * 10) / 10;
  const rainChancePct = Math.min(
    100,
    Math.max(
      0,
      Math.round(
        days.reduce((sum, d) => sum + d.rainChancePct, 0) / days.length
      )
    )
  );
  const condition =
    rainChancePct <= 20
      ? "Mostly dry"
      : rainChancePct <= 45
        ? "Some showers possible"
        : "Unsettled, rain likely";

  return {
    avgTempC,
    rainChancePct,
    summary: `Forecast: ${condition.toLowerCase()}, averaging ${avgTempC}°C with a ${rainChancePct}% chance of rain.`,
  };
}

/**
 * Forecast for a trip, or undefined when the trip starts more than
 * WEATHER_FORECAST_HORIZON_DAYS away: further out, forecasts are not
 * reliable enough to show. Days past the horizon are left out of the
 * summary, and a weather outage never fails the trip.
 */
export async function fetchTripWeather(params: {
  getWeather: GetWeather | undefined;
  coordinates: { lat: number; lng: number } | undefined;
  startDate: string;
  endDate: string;
  now?: Date;
}): Promise<WeatherSummary | undefined> {
  const { getWeather, coordinates, startDate, endDate } = params;
  const now = params.now ?? new Date();
  if (!getWeather || !coordinates) return undefined;
  if (!isWithinForecastHorizon(startDate, now)) return undefined;

  const from = startDate < todayIso(now) ? todayIso(now) : startDate;
  const horizonEnd = forecastRangeEnd(now);
  const to = endDate > horizonEnd ? horizonEnd : endDate;
  if (to < from) return undefined;

  try {
    const days = await getWeather({
      lat: coordinates.lat,
      lng: coordinates.lng,
      startDate: from,
      endDate: to,
    });
    return summarizeWeather(days.filter((d) => d.date >= from && d.date <= to));
  } catch (error) {
    console.warn(
      `[orchestrator] weather unavailable for ${startDate}..${endDate}: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
    return undefined;
  }
}
