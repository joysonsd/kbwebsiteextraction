import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

const BLOCKED_HOSTS = new Set(["localhost", "localhost.localdomain"]);

/**
 * Accept only a public http(s) URL. Private and local targets are rejected
 * before the crawler process starts.
 */
export async function assertPublicWebsite(raw: string): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new Error("Enter a full website link, starting with http:// or https://.");
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("Enter a full website link, starting with http:// or https://.");
  }
  if (url.username || url.password) {
    throw new Error("Links that include a username or password are not allowed.");
  }
  if (raw.trim().length > 2048) {
    throw new Error("That link is too long.");
  }

  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (
    BLOCKED_HOSTS.has(host) ||
    host.endsWith(".local") ||
    host.endsWith(".localhost") ||
    host.endsWith(".internal")
  ) {
    throw new Error("That link points at a local address. Use a public website.");
  }

  const addresses = isIP(host) ? [host] : await resolveHost(host);
  if (addresses.length === 0 || addresses.some(isBlockedAddress)) {
    throw new Error("That link points at a private network. Use a public website.");
  }

  return url;
}

async function resolveHost(host: string): Promise<string[]> {
  try {
    const records = await lookup(host, { all: true, verbatim: true });
    return records.map((record) => record.address);
  } catch {
    throw new Error("That website name could not be found.");
  }
}

function isBlockedAddress(address: string): boolean {
  const normalized = address.toLowerCase();
  if (
    normalized === "::1" ||
    normalized === "::" ||
    normalized.startsWith("fe80:") ||
    normalized.startsWith("fc") ||
    normalized.startsWith("fd")
  ) {
    return true;
  }

  const mapped = normalized.startsWith("::ffff:") ? normalized.slice(7) : normalized;
  if (!isIP(mapped) || mapped.includes(":")) {
    return normalized !== address ? isBlockedAddress(mapped) : false;
  }

  const parts = mapped.split(".").map((part) => Number(part));
  if (parts.length !== 4 || parts.some((part) => Number.isNaN(part))) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a >= 224) return true;
  return false;
}

export function clampPages(value: unknown): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return 30;
  return Math.max(1, Math.min(50, Math.trunc(parsed)));
}

export function clampDepth(value: unknown): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return 2;
  return Math.max(0, Math.min(3, Math.trunc(parsed)));
}
