/**
 * The 21+ age gate. Visitors confirm their age once; the answer is kept in a
 * cookie on that device. This is a self-declared gate, as expected of tobacco
 * and vape sites. It isn't ID verification: staff check photo ID at pickup,
 * and shipped orders would need a third-party age-verification service.
 */

export const MINIMUM_AGE = 21;
export const AGE_COOKIE = "age_ok";
export const AGE_COOKIE_VALUE = "21";
/** Ask again after 30 days. */
export const AGE_COOKIE_SECONDS = 30 * 24 * 60 * 60;
export const RESTRICTED_PATH = "/age-restricted";

export function isAgeConfirmed(cookieValue: string | undefined): boolean {
  return cookieValue === AGE_COOKIE_VALUE;
}

export function ageCookie(request: Request): string {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `${AGE_COOKIE}=${AGE_COOKIE_VALUE}; Path=/; Max-Age=${AGE_COOKIE_SECONDS}; HttpOnly; SameSite=Lax${secure}`;
}

/**
 * Where to send the visitor after they confirm: the page they were on (taken
 * from the form, else the Referer), as long as it's a path on this site.
 */
export function returnPath(request: Request, requested: unknown): string {
  const origin = new URL(request.url).origin;
  const candidates = [typeof requested === "string" ? requested : null, request.headers.get("referer")];
  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      const url = new URL(candidate, origin);
      if (url.origin === origin && !url.pathname.startsWith(RESTRICTED_PATH) && !url.pathname.startsWith("/api/")) {
        return `${url.pathname}${url.search}${url.hash}`;
      }
    } catch {
      // Not a URL; try the next one.
    }
  }
  return "/";
}

/** Today's date in Austin, as [year, month, day]. */
function todayInAustin(now: Date): [number, number, number] {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", year: "numeric", month: "numeric", day: "numeric" }).formatToParts(now);
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  return [get("year"), get("month"), get("day")];
}

/**
 * Age in whole years from a date of birth, or null if the date isn't real
 * (e.g. February 30) or is in the future.
 */
export function ageFromBirthDate(year: number, month: number, day: number, now = new Date()): number | null {
  if (![year, month, day].every(Number.isInteger) || year < 1900 || month < 1 || month > 12 || day < 1) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  const [ty, tm, td] = todayInAustin(now);
  let age = ty - year;
  if (tm < month || (tm === month && td < day)) age--;
  return age < 0 ? null : age;
}
