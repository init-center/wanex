import { PublicQueryError } from "./http.js";

interface Location {
  readonly name: string;
  readonly admin?: string;
  readonly country?: string;
  readonly countryCode?: string;
  readonly featureCode?: string;
  readonly lat: number;
  readonly lon: number;
  readonly population: number;
}

const GEOCODING = "https://geocoding-api.open-meteo.com/v1/search";
const FORECAST = "https://api.open-meteo.com/v1/forecast";
function endpoint(base: string, parameters: Record<string, string>) {
  const url = new URL(base);
  url.search = new URLSearchParams(parameters).toString();
  return url;
}

function object(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new PublicQueryError("invalid_response");
  return value as Record<string, unknown>;
}

function validDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(value)) return false;
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function location(raw: unknown): Location {
  const row = object(raw);
  const { name, latitude, longitude, admin1, country, country_code, feature_code, population } = row;
  if (typeof name !== "string" || typeof latitude !== "number" || !Number.isFinite(latitude) ||
      Math.abs(latitude) > 90 || typeof longitude !== "number" || !Number.isFinite(longitude) ||
      Math.abs(longitude) > 180) throw new PublicQueryError("invalid_response");
  return {
    name, lat: latitude, lon: longitude,
    ...(typeof admin1 === "string" ? { admin: admin1 } : {}),
    ...(typeof country === "string" ? { country } : {}),
    ...(typeof country_code === "string" ? { countryCode: country_code } : {}),
    ...(typeof feature_code === "string" ? { featureCode: feature_code } : {}),
    population: typeof population === "number" ? population : 0,
  };
}

export async function queryWeather(input: Record<string, unknown>, read: (url: URL) => Promise<{ body: string }>) {
  const city = typeof input.city === "string" ? input.city.trim().normalize("NFC") : "";
  const countryCode = typeof input.countryCode === "string" ? input.countryCode.toUpperCase() : "";
  const date = input.date === undefined ? "today" : input.date;
  const days = input.days === undefined ? 1 : input.days;
  if (!/^[\p{L}\p{M}][\p{L}\p{M} .’'-]{1,79}$/u.test(city) ||
      (countryCode && !/^[A-Z]{2}$/u.test(countryCode)) ||
      (typeof days !== "number" || !Number.isInteger(days) || days < 1 || days > 7) ||
      (date === "weekend" && input.days !== undefined) ||
      (date !== "today" && date !== "tomorrow" && date !== "weekend" && (typeof date !== "string" || !validDate(date))))
    throw new PublicQueryError("invalid_input");
  async function geocode(name: string): Promise<Location[]> {
    const { body } = await read(endpoint(GEOCODING, {
      name, count: "8", language: /\p{Script=Han}/u.test(city) ? "zh" : "en",
      ...(countryCode ? { countryCode } : {}),
    }));
    const rows = object(parseJson(body)).results;
    if (rows === undefined) return [];
    if (!Array.isArray(rows) || rows.length > 8) throw new PublicQueryError("invalid_response");
    return rows.map(location);
  }
  const locations = await geocode(city);
  const exact = locations.filter(row =>
    row.name.toLocaleLowerCase() === city.toLocaleLowerCase() ||
    row.name.replace(/市$/u, "") === city.replace(/市$/u, ""),
  );
  const ordered = [...(exact.length ? exact : locations)].sort((a, b) => b.population - a.population);
  const [first, second] = ordered;
  const ambiguous = first !== undefined && second !== undefined &&
    (second.countryCode !== first.countryCode || first.population <= 2 * second.population);
  let selected = ambiguous ? undefined : first;
  if (!selected && /^\p{Script=Han}+$/u.test(city) && !city.endsWith("市") && (!countryCode || countryCode === "CN")) {
    const cityName = city + "市";
    const municipalities = (await geocode(cityName)).filter(row =>
      row.name === cityName && row.countryCode === "CN" &&
      (row.featureCode === "PPLC" || row.featureCode === "PPLA" || row.featureCode === "PPLA2"),
    );
    if (municipalities.length === 1) selected = municipalities[0];
  }
  if (!selected && ambiguous) {
    return { kind: "public_query.weather", status: "ambiguous_location", candidates: ordered.slice(0, 4).map(({ name, admin, country, countryCode }) => ({ name, admin: admin ?? null, country: country ?? null, countryCode: countryCode ?? null })) } as const;
  }
  if (!selected) throw new PublicQueryError("not_found");
  const { name, lat, lon, admin, country } = selected;
  const url = endpoint(FORECAST, {
    latitude: String(lat), longitude: String(lon), timezone: "auto",
    daily: "weather_code,temperature_2m_min,temperature_2m_max,precipitation_probability_max",
    forecast_days: "7", temperature_unit: "celsius",
    ...(date === "today" ? {
      current: "temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m",
      wind_speed_unit: "kmh",
    } : {}),
  });
  const response = await read(url);
  const data = object(parseJson(response.body));
  const daily = object(data.daily);
  if (!Array.isArray(daily.time) || typeof data.timezone !== "string" || !data.timezone)
    throw new PublicQueryError("invalid_response");
  const today = daily.time[0];
  if (typeof today !== "string" || !validDate(today) || daily.time.length > 7)
    throw new PublicQueryError("invalid_response");
  const calendar = new Date(today + "T00:00:00Z");
  let length = days;
  if (date === "weekend") {
    // On Sunday only the remaining day of this weekend is in the forecast.
    const weekday = calendar.getUTCDay();
    length = weekday === 0 ? 1 : 2;
    if (weekday > 0) calendar.setUTCDate(calendar.getUTCDate() + 6 - weekday);
  } else if (date === "tomorrow") {
    calendar.setUTCDate(calendar.getUTCDate() + 1);
  } else if (date !== "today") {
    calendar.setTime(Date.parse(date + "T00:00:00Z"));
  }
  const forecasts = [];
  const unavailableDates: string[] = [];
  for (let offset = 0; offset < length; offset++) {
    const day = calendar.toISOString().slice(0, 10);
    const index = daily.time.indexOf(day);
    const forecast = index < 0 ? undefined : dailyForecast(daily, index, day);
    if (forecast) forecasts.push(forecast);
    else unavailableDates.push(day);
    calendar.setUTCDate(calendar.getUTCDate() + 1);
  }
  const firstDay = forecasts[0];
  if (!firstDay) throw new PublicQueryError(daily.time.includes(unavailableDates[0]) ? "invalid_response" : "not_found");
  const conditions = date === "today" ? optionalConditions(data.current, today) : undefined;
  return {
    kind: "public_query.weather", status: unavailableDates.length ? "partial" : "found",
    place: { name, admin: admin ?? null, country: country ?? null, latitude: lat, longitude: lon },
    timezone: data.timezone,
    ...(date === "weekend" || days > 1 ? { days: forecasts, unavailableDates } : firstDay),
    ...(conditions === undefined ? {} : { current: conditions }),
    source: url.href, retrievedAt: new Date().toISOString(),
  } as const;
}

function dailyForecast(daily: Record<string, unknown>, index: number, date: string) {
  function datum(key: string): number | null {
    const values = daily[key];
    const value = Array.isArray(values) ? values[index] : undefined;
    return typeof value === "number" && Number.isFinite(value) ? value : null;
  }
  const minCelsius = datum("temperature_2m_min");
  const maxCelsius = datum("temperature_2m_max");
  const rawProbability = datum("precipitation_probability_max");
  const precipitationProbability = rawProbability !== null && rawProbability >= 0 && rawProbability <= 100 ? rawProbability : null;
  const weatherCode = datum("weather_code");
  if ([minCelsius, maxCelsius, precipitationProbability, weatherCode].every(value => value === null))
    return undefined;
  return { date, minCelsius, maxCelsius, precipitationProbability, weatherCode };
}

function optionalConditions(value: unknown, day: string) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const entry = value as Record<string, unknown>;
  if (typeof entry.time !== "string" || !entry.time.startsWith(day + "T")) return undefined;
  const number = (key: string): number | null => {
    const datum = entry[key];
    return typeof datum === "number" && Number.isFinite(datum) ? datum : null;
  };
  return {
    localTime: entry.time, temperatureCelsius: number("temperature_2m"),
    apparentTemperatureCelsius: number("apparent_temperature"),
    relativeHumidity: number("relative_humidity_2m"),
    windSpeedKmh: number("wind_speed_10m"), weatherCode: number("weather_code"),
  };
}

function parseJson(text: string): unknown {
  try { return JSON.parse(text); } catch { throw new PublicQueryError("invalid_response"); }
}
