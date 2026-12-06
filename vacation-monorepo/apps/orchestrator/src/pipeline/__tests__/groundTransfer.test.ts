import { describe, expect, it } from "vitest";
import { groundTransferFor } from "../rerollEngine.js";

describe("groundTransferFor", () => {
  it("flags Alba Iulia, whose nearest airport is Sibiu", () => {
    const transfer = groundTransferFor({
      city: "Alba Iulia",
      country: "Romania",
      iataCode: "SBZ",
      lat: 46.0733,
      lng: 23.5805,
      airportCity: "Sibiu",
      airportLat: 45.7856,
      airportLng: 24.0913,
    });
    expect(transfer).toMatchObject({ airportIata: "SBZ", airportCity: "Sibiu", destinationCity: "Alba Iulia" });
    expect(transfer!.distanceKm).toBeGreaterThan(40);
  });

  it("stays quiet when the airport serves the city itself or has no coordinates", () => {
    const lisbon = { city: "Lisbon", country: "Portugal", iataCode: "LIS", lat: 38.7223, lng: -9.1393 };
    expect(groundTransferFor({ ...lisbon, airportLat: 38.7742, airportLng: -9.1342 })).toBeUndefined();
    expect(groundTransferFor(lisbon)).toBeUndefined();
  });
});
