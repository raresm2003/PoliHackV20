import type {
  ActivityOption,
  FlightOption,
  StayOption,
} from "@vacation/contracts";
import type {
  PriceWindowPoint,
  TravelToolProvider,
  WeatherDay,
} from "../pipeline/intentPlanner.js";

const MS_PER_DAY = 86_400_000;

function eachIsoDate(startIso: string, endIso: string): string[] {
  const [sy, sm, sd] = startIso.split("-").map(Number);
  const [ey, em, ed] = endIso.split("-").map(Number);
  const startMs = Date.UTC(sy!, sm! - 1, sd!);
  const endMs = Date.UTC(ey!, em! - 1, ed!);
  const days: string[] = [];
  for (let ms = startMs; ms <= endMs; ms += MS_PER_DAY) {
    days.push(new Date(ms).toISOString().slice(0, 10));
  }
  return days;
}

function diffNights(checkIn: string, checkOut: string): number {
  const [sy, sm, sd] = checkIn.split("-").map(Number);
  const [ey, em, ed] = checkOut.split("-").map(Number);
  return Math.max(
    1,
    Math.round(
      (Date.UTC(ey!, em! - 1, ed!) - Date.UTC(sy!, sm! - 1, sd!)) / MS_PER_DAY
    )
  );
}

/**
 * Deterministic mock TravelToolProvider used when USE_MOCK_TOOLS=true.
 */
export function createMockTravelTools(): TravelToolProvider {
  return {
    async getPriceWindow({ startDate, endDate, currency = "EUR" }) {
      const days = eachIsoDate(startDate, endDate);
      return days.map((date, idx): PriceWindowPoint => {
        const wave = ((idx * 37) % 140) + 150;
        return { date, price: wave, currency };
      });
    },

    async getWeather({ startDate, endDate }) {
      const days = eachIsoDate(startDate, endDate);
      return days.map((date, idx): WeatherDay => ({
        date,
        avgTempC: 20 + (idx % 5),
        rainChancePct: idx % 4 === 0 ? 18 : 8,
      }));
    },

    async searchFlights({
      originIata,
      destinationIata,
      departureDate,
      returnDate,
      currency = "EUR",
    }): Promise<FlightOption[]> {
      const tag = departureDate.replaceAll("-", "");
      return [
        {
          id: `flt_mock_direct_${tag}`,
          provider: "mock",
          airlineName: "Iberia Express",
          airlineCode: "IB",
          originIata,
          destinationIata,
          departureDate,
          returnDate,
          outboundDepartureTime: `${departureDate}T11:20:00+02:00`,
          outboundArrivalTime: `${departureDate}T13:55:00+01:00`,
          returnDepartureTime: `${returnDate}T15:10:00+01:00`,
          returnArrivalTime: `${returnDate}T21:15:00+02:00`,
          stops: 0,
          durationMinutes: 215,
          totalPrice: 360,
          currency,
        },
        {
          id: `flt_mock_value_${tag}`,
          provider: "mock",
          airlineName: "EuroWings Connect",
          airlineCode: "EW",
          originIata,
          destinationIata,
          departureDate,
          returnDate,
          outboundDepartureTime: `${departureDate}T06:45:00+02:00`,
          outboundArrivalTime: `${departureDate}T11:55:00+01:00`,
          returnDepartureTime: `${returnDate}T13:00:00+01:00`,
          returnArrivalTime: `${returnDate}T21:30:00+02:00`,
          stops: 1,
          durationMinutes: 310,
          totalPrice: 245,
          currency,
        },
        {
          id: `flt_mock_comfort_${tag}`,
          provider: "mock",
          airlineName: "Lufthansa CityLine",
          airlineCode: "LH",
          originIata,
          destinationIata,
          departureDate,
          returnDate,
          outboundDepartureTime: `${departureDate}T09:15:00+02:00`,
          outboundArrivalTime: `${departureDate}T11:40:00+01:00`,
          returnDepartureTime: `${returnDate}T18:20:00+01:00`,
          returnArrivalTime: `${returnDate}T23:50:00+02:00`,
          stops: 0,
          durationMinutes: 205,
          totalPrice: 490,
          currency,
        },
      ];
    },

    async searchStays({
      destination,
      checkIn,
      checkOut,
      currency = "EUR",
      notes,
    }): Promise<StayOption[]> {
      const nights = diffNights(checkIn, checkOut);
      const tag = checkIn.replaceAll("-", "");
      const wantsQuietKitchen = Boolean(
        notes && /quiet|kitchen|kitchenette|apartment/i.test(notes)
      );

      if (wantsQuietKitchen) {
        return [
          {
            id: `stay_mock_quiet_garden_${tag}`,
            provider: "mock",
            name: `${destination} Quiet Garden Apartment`,
            neighborhood: "Estrela",
            rating: 9.2,
            reviewCount: 410,
            checkIn,
            checkOut,
            nightlyPrice: 145,
            totalPrice: 145 * nights,
            currency,
            amenities: ["Full kitchen", "Quiet street", "Free Wi-Fi"],
            cancellationPolicy: "Free cancellation up to 48h before check-in",
          },
          {
            id: `stay_mock_quiet_studio_${tag}`,
            provider: "mock",
            name: `${destination} Courtyard Kitchen Studio`,
            neighborhood: "Campo de Ourique",
            rating: 8.7,
            reviewCount: 225,
            checkIn,
            checkOut,
            nightlyPrice: 110,
            totalPrice: 110 * nights,
            currency,
            amenities: ["Kitchenette", "Quiet courtyard", "Free Wi-Fi"],
            cancellationPolicy: "Free cancellation up to 48h before check-in",
          },
          {
            id: `stay_mock_quiet_residence_${tag}`,
            provider: "mock",
            name: `${destination} Soundproof Residence Suites`,
            neighborhood: "Lapa",
            rating: 9.5,
            reviewCount: 680,
            checkIn,
            checkOut,
            nightlyPrice: 195,
            totalPrice: 195 * nights,
            currency,
            amenities: ["Full kitchen", "Soundproof rooms", "Terrace"],
            cancellationPolicy: "Free cancellation up to 7 days before check-in",
          },
          {
            id: `stay_mock_quiet_townhouse_${tag}`,
            provider: "mock",
            name: `${destination} Peaceful Townhouse Flat`,
            neighborhood: "Príncipe Real",
            rating: 9.0,
            reviewCount: 340,
            checkIn,
            checkOut,
            nightlyPrice: 165,
            totalPrice: 165 * nights,
            currency,
            amenities: ["Kitchen", "Garden view", "Free Wi-Fi"],
            cancellationPolicy: "Free cancellation up to 72h before check-in",
          },
        ];
      }

      return [
        {
          id: `stay_mock_boutique_${tag}`,
          provider: "mock",
          name: `${destination} Central Boutique Hotel`,
          neighborhood: "Historic Center",
          rating: 9.1,
          reviewCount: 1120,
          checkIn,
          checkOut,
          nightlyPrice: 155,
          totalPrice: 155 * nights,
          currency,
          amenities: ["Free Wi-Fi", "Air conditioning", "Rooftop terrace"],
          cancellationPolicy: "Free cancellation up to 72h before check-in",
        },
        {
          id: `stay_mock_value_${tag}`,
          provider: "mock",
          name: `${destination} Old Town Guesthouse`,
          neighborhood: "Old Quarter",
          rating: 8.5,
          reviewCount: 540,
          checkIn,
          checkOut,
          nightlyPrice: 115,
          totalPrice: 115 * nights,
          currency,
          amenities: ["Free Wi-Fi", "Shared lounge"],
          cancellationPolicy: "Free cancellation up to 48h before check-in",
        },
        {
          id: `stay_mock_comfort_${tag}`,
          provider: "mock",
          name: `${destination} Grand Harbor & Spa`,
          neighborhood: "Waterfront",
          rating: 9.5,
          reviewCount: 1850,
          checkIn,
          checkOut,
          nightlyPrice: 215,
          totalPrice: 215 * nights,
          currency,
          amenities: ["Breakfast included", "Spa", "Pool", "Free Wi-Fi"],
          cancellationPolicy: "Free cancellation up to 7 days before check-in",
        },
        {
          id: `stay_mock_wildcard_${tag}`,
          provider: "mock",
          name: `${destination} Coastal Eco-Lodge`,
          neighborhood: "Marina District",
          rating: 8.9,
          reviewCount: 390,
          checkIn,
          checkOut,
          nightlyPrice: 170,
          totalPrice: 170 * nights,
          currency,
          amenities: ["Bike rental", "Garden", "Breakfast included"],
          cancellationPolicy: "Free cancellation up to 5 days before check-in",
        },
      ];
    },

    async searchActivities({
      destination,
      lat,
      lng,
      currency = "EUR",
    }): Promise<ActivityOption[]> {
      return [
        {
          id: "act_mock_food_walk",
          provider: "mock",
          name: `${destination} Local Food & Market Walk`,
          category: "food",
          neighborhood: "Old Quarter",
          durationHours: 3,
          estimatedPrice: 85,
          currency,
          weatherFriendly: "both",
          description: `Guided local food tasting tour in ${destination}.`,
          coordinates: { lat, lng },
        },
        {
          id: "act_mock_coastal_cruise",
          provider: "mock",
          name: `${destination} Sunset Harbor Cruise`,
          category: "coast",
          neighborhood: "Waterfront",
          durationHours: 2.5,
          estimatedPrice: 75,
          currency,
          weatherFriendly: "outdoor",
          description: `Scenic sunset cruise along ${destination}'s coast.`,
          coordinates: { lat, lng },
        },
        {
          id: "act_mock_viewpoints",
          provider: "mock",
          name: `${destination} Hilltop Viewpoints Walk`,
          category: "sightseeing",
          neighborhood: "Historic Center",
          durationHours: 3,
          estimatedPrice: 25,
          currency,
          weatherFriendly: "outdoor",
          description: "Self-guided panoramic walk and market stop.",
          coordinates: { lat, lng },
        },
        {
          id: "act_mock_wine_tasting",
          provider: "mock",
          name: `${destination} Private Wine & Cheese Tasting`,
          category: "food-and-drink",
          neighborhood: "Arts District",
          durationHours: 2.5,
          estimatedPrice: 220,
          currency,
          weatherFriendly: "indoor",
          description: "Sommelier-led regional tasting.",
          coordinates: { lat, lng },
        },
        {
          id: "act_mock_workshop",
          provider: "mock",
          name: `${destination} Ceramic Tile Workshop`,
          category: "workshop",
          neighborhood: "Old Quarter",
          durationHours: 2,
          estimatedPrice: 95,
          currency,
          weatherFriendly: "indoor",
          description: "Hands-on indoor artisan tile-painting class.",
          coordinates: { lat, lng },
        },
      ];
    },
  };
}
