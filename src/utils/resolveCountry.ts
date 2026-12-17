import { COUNTRIES } from "./countries";

/**
 * Server-side country resolution for /api/pray (the client can no longer choose a country).
 *
 * Source: Vercel's `x-vercel-ip-country` header (ISO 3166-1 alpha-2), which Vercel sets
 * at the edge from the client IP.
 *   - 'IL' or 'PS'      → "Israel", real_country 'IL'
 *   - any other ISO-2   → the exact English name used by the project's country list
 *                         (src/utils/countries.ts) — the same names the live map, its
 *                         centroids and the country pills use, so the map lights up.
 *   - missing / 'XX' / unknown code:
 *       production      → country null (counts in the global total, lights no country)
 *       non-production  → developer fallback 'IL' → "Israel"
 */

const NAME_BY_ISO2 = new Map(COUNTRIES.map((c) => [c.code.toUpperCase(), c.name]));

export const DEV_FALLBACK_ISO2 = "IL";

export interface ResolvedCountry {
  /** Country name as used by the map / pills, or null if unknown */
  country: string | null;
  /** ISO-2 code stored in `real_country` ('' if unknown) */
  realCountry: string;
}

export function resolveCountryFromIso2(
  headerValue: string | null | undefined,
  isProduction: boolean
): ResolvedCountry {
  let iso = (headerValue || "").trim().toUpperCase();
  if (!iso && !isProduction) iso = DEV_FALLBACK_ISO2;

  if (iso === "IL" || iso === "PS") return { country: "Israel", realCountry: "IL" };
  if (!/^[A-Z]{2}$/.test(iso) || iso === "XX") return { country: null, realCountry: "" };

  return { country: NAME_BY_ISO2.get(iso) ?? null, realCountry: iso };
}
