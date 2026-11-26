import { PublicQueryError } from "../../src/public-query/http.js";

export async function publicQueryFixture(url: URL) {
  if (url.hostname === "example.com") return {
    url: url.href, type: "text/html", status: 200,
    body: "<title>Fixture document</title><main><p>Verified public article.</p></main>",
  };
  if (url.hostname === "geocoding-api.open-meteo.com") {
    const city = url.searchParams.get("name");
    if (city === "桂林") throw new PublicQueryError("timeout");
    if (city !== "深圳" || url.searchParams.get("countryCode") !== "CN")
      throw new Error("Unexpected geocoding query");
    return {
      url: url.href, type: "application/json", status: 200,
      body: JSON.stringify({ results: [{ name: "深圳", country_code: "CN", latitude: 22.54, longitude: 114.06, population: 17560000 }] }),
    };
  }
  if (url.hostname === "api.open-meteo.com") {
    return {
      url: url.href, type: "application/json", status: 200,
      body: JSON.stringify({
        timezone: "Asia/Shanghai",
        daily: {
          time: ["2026-11-19", "2026-11-20", "2026-11-21", "2026-11-22"],
          temperature_2m_min: [12, 13, 14, 15], temperature_2m_max: [18, 19, 20, 21],
          precipitation_probability_max: [10, 20, 30, 40], weather_code: [0, 1, 2, 3],
        },
      }),
    };
  }
  throw new Error("Unexpected fixture URL");
}
