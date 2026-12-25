/** Parse an HTTP Cookie header into key/value pairs without mutating object prototypes. */
export function parseCookieHeader(header: string | undefined): Record<string, string> {
    const cookies: Record<string, string> = Object.create(null);
    if (!header) return cookies;

    for (const part of header.split(";")) {
        const separator = part.indexOf("=");
        if (separator <= 0) continue;

        const key = part.slice(0, separator).trim();
        if (!key) continue;

        const rawValue = part.slice(separator + 1).trim();
        try {
            cookies[key] = decodeURIComponent(rawValue);
        } catch {
            cookies[key] = rawValue;
        }
    }

    return cookies;
}
