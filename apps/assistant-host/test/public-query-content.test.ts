import { expect, it } from "vite-plus/test";
import { extractPublicContent } from "../src/public-query/content.js";
import { isPublicQuery, publicQueryTools, PUBLIC_QUERY_IMPLEMENTATIONS, userSuppliedUrl } from "../src/public-query/tools.js";
import { queryWeather } from "../src/public-query/weather.js";
import { publicQueryFixture } from "./support/public-query.js";

it("extracts public HTML and parses entities without executing active content", async () => {
  const result = await extractPublicContent("text/html; charset=utf-8",
    "<title>Weather &amp; life</title><nav>Menu</nav><main><p>Hello &amp; welcome</p><script>unsafe()</script><p hidden>Hidden</p></main>");
  expect(result).toEqual({ title: "Weather & life", mime: "text/html", text: "Hello & welcome", truncated: false });
});

it("validates JSON and bounds output at a Unicode boundary", async () => {
  await expect(extractPublicContent("application/json", "not JSON")).rejects.toThrow("invalid_response");
  const result = await extractPublicContent("text/plain", "汉".repeat(13999) + "🌦️");
  expect(result.text.length).toBe(13999);
  expect(result.truncated).toBe(true);
});

it("allows exactly the supplied public URL without adding outbound query data", () => {
  const source = ["请读 [文章](https://example.com/notes?id=10)。"];
  expect(userSuppliedUrl(source, new URL("https://example.com/notes?id=10"))).toBe(true);
  expect(userSuppliedUrl(source, new URL("https://example.com/notes?id=10&secret=1"))).toBe(false);
});

it("returns the next local date in Celsius without fabricating data", async () => {
  expect(await queryWeather({ city: "深圳", countryCode: "CN", date: "tomorrow" }, publicQueryFixture))
    .toMatchObject({ status: "found", date: "2026-11-20", timezone: "Asia/Shanghai", maxCelsius: 19, precipitationProbability: 20 });
});

it.each([true, false])("accepts only a unique fully named Chinese city (%s)", async unique => {
  const municipality = {
    name: "桂林市", admin1: "广西", country_code: "CN",
    latitude: 25.28, longitude: 110.29, feature_code: "PPLA2",
  };
  const localities = ["安徽", "福建"].map(admin1 => ({
    ...municipality, name: "桂林", admin1, feature_code: "PPL",
  }));
  const requests: string[] = [];
  const result = await queryWeather({ city: "桂林", countryCode: "CN", date: "tomorrow" }, async url => {
    const name = url.searchParams.get("name");
    if (name === null) {
      requests.push(url.hostname);
      expect(url.searchParams.get("latitude")).toBe("25.28");
      return publicQueryFixture(url);
    }
    requests.push(name);
    expect(url.searchParams.get("countryCode")).toBe("CN");
    const results = name === "桂林" ? localities
      : unique ? [municipality] : [municipality, { ...municipality, admin1: "福建" }];
    return { body: JSON.stringify({ results }) };
  });
  expect(requests).toEqual(unique ? ["桂林", "桂林市", "api.open-meteo.com"] : ["桂林", "桂林市"]);
  expect(result).toMatchObject(unique
    ? { status: "found", place: { name: "桂林市", admin: "广西" } }
    : { status: "ambiguous_location", candidates: [{ admin: "安徽" }, { admin: "福建" }] });
});

it.each([
  ["2026-11-20", "weekend", undefined, ["2026-11-21", "2026-11-22"]],
  ["2026-11-21", "weekend", undefined, ["2026-11-21", "2026-11-22"]],
  ["2026-11-22", "weekend", undefined, ["2026-11-22"]],
  ["2026-12-31", "tomorrow", 2, ["2027-01-01", "2027-01-02"]],
] as const)("resolves %s / %s in the forecast calendar with one forecast request", async (start, date, days, expected) => {
  const requests: string[] = [];
  const result = await queryWeather({ city: "深圳", countryCode: "CN", date, days }, async url => {
    requests.push(url.hostname);
    if (!url.searchParams.has("latitude")) return publicQueryFixture(url);
    const time = Array.from({ length: 7 }, (_, i) => new Date(Date.parse(start + "T00:00:00Z") + i * 86400000).toISOString().slice(0, 10));
    return { body: JSON.stringify({ timezone: "Asia/Shanghai", daily: { time, temperature_2m_max: time.map(() => 21) } }) };
  });
  expect(result).toMatchObject({ status: "found", days: expected.map(day => ({ date: day, maxCelsius: 21 })) });
  expect(requests).toEqual(["geocoding-api.open-meteo.com", "api.open-meteo.com"]);
});

it("reports missing days separately from available forecasts", async () => {
  expect(await queryWeather({ city: "深圳", countryCode: "CN", date: "2026-11-22", days: 3 }, publicQueryFixture))
    .toMatchObject({ status: "partial", days: [{ date: "2026-11-22" }], unavailableDates: ["2026-11-23", "2026-11-24"] });
});

it("restores the exact single-day declaration for admitted turns and omits unknown revisions", () => {
  const options = { sourceTexts: async () => [], include: (name: string) => name === "weather_forecast" };
  const weather = (revision: string) => publicQueryTools({ ...options, frozenSnapshot: { tools: [{
    descriptor: { name: "weather_forecast" },
    runtimeBinding: { implementationId: PUBLIC_QUERY_IMPLEMENTATIONS.weather_forecast, implementationRevision: revision },
  }] } }).get("weather_forecast");
  const old = weather("1");
  expect(isPublicQuery(old)).toBe(true);
  expect(old?.inputSchema.properties).not.toHaveProperty("days");
  expect(old?.description).toContain("for one city and day");
  expect(weather("2")?.inputSchema).toEqual(publicQueryTools(options).get("weather_forecast")?.inputSchema);
  expect(weather("3")).toBeUndefined();
});

it.each([{ days: 8 }, { days: 0 }, { days: 1.5 }, { date: "weekend", days: 2 }, { date: "2026-02-31" }])(
  "rejects invalid periods before contacting the weather service", async period => {
    await expect(queryWeather({ city: "深圳", ...period }, async () => { throw new Error("Unexpected network call"); }))
      .rejects.toThrow("invalid_input");
  });
