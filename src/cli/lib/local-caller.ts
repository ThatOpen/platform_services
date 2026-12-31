import type { IncomingMessage } from 'node:http';

/**
 * Whose pages may use the development servers. Listening on this computer only
 * keeps the network out, and not the browser: any site the developer has open
 * can send a request to localhost, and `local-server` would run their component
 * with their token for it. So a page is answered only if it is the platform's
 * or one of this computer's own. A program that is not a browser sends none of
 * these headers and is answered as before.
 */

const hostName = (host: string) =>
  host
    .replace(/:\d+$/, '')
    .replace(/^\[|\]$/g, '')
    .toLowerCase();

const isLocalName = (name: string) =>
  name === 'localhost' ||
  name.endsWith('.localhost') ||
  name === '::1' ||
  /^127\./.test(name);

const isAddress = (name: string) =>
  /^\d+\.\d+\.\d+\.\d+$/.test(name) || name.includes(':');

const originOf = (url: string | undefined): string | null => {
  try {
    return url ? new URL(url).origin : null;
  } catch {
    return null;
  }
};

/** The page a request comes from, or null when no page sent it. */
function pageOf({ headers }: IncomingMessage): string | null {
  const { origin, referer } = headers;
  // A frame without an origin of its own, as the platform's apps are, says
  // `null`; so does any page that wants to. The browser fills in the referer,
  // and a page can leave it out but not write another's.
  if (origin === 'null') return originOf(referer) ?? 'null';
  if (origin) return origin;
  // A script or an image taken from another site carries no origin.
  const site = headers['sec-fetch-site'];
  return site === 'cross-site' || site === 'same-site'
    ? (originOf(referer) ?? 'null')
    : null;
}

function isOurs(page: string, apiUrl: string | undefined): boolean {
  if (page === originOf(apiUrl)) return true;
  try {
    const { protocol, hostname } = new URL(page);
    return (
      isLocalName(hostName(hostname)) ||
      (protocol === 'https:' &&
        (hostname === 'thatopen.com' || hostname.endsWith('.thatopen.com')))
    );
  } catch {
    return false;
  }
}

export const ALLOW_ORIGIN_OPTION = [
  '--allow-origin <origins...>',
  'Other pages that may use the server, such as https://app.example.com. By default, only the platform and this computer',
] as const;

export type AllowedCaller = { allowed: boolean; cors: Record<string, string> };

/**
 * @param apiUrl The platform the developer is signed in to, which may be an
 * install of their own.
 * @param host What `--host` was given.
 * @param allowOrigin What `--allow-origin` was given.
 */
export function checkCaller(
  req: IncomingMessage,
  {
    apiUrl,
    host,
    allowOrigin = [],
  }: { apiUrl?: string; host: string; allowOrigin?: string[] },
): AllowedCaller {
  // A site can point a name of its own at this computer and be taken for a page
  // of it: the name it was asked by is still the site's.
  const name = hostName(req.headers.host ?? '');
  const knownName =
    isLocalName(name) || isAddress(name) || name === host.toLowerCase();
  const page = pageOf(req);
  const mayAsk =
    page === null ||
    isOurs(page, apiUrl) ||
    allowOrigin.some((origin) => originOf(origin) === page);
  if (!knownName || !mayAsk) {
    return { allowed: false, cors: {} };
  }
  return {
    allowed: true,
    cors: req.headers.origin
      ? {
          'Access-Control-Allow-Origin': req.headers.origin,
          'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
          'Access-Control-Allow-Headers': '*',
          'Access-Control-Allow-Private-Network': 'true',
          Vary: 'Origin',
        }
      : {},
  };
}

export const REFUSED_CALLER =
  'This development server answers the That Open Platform and pages of this computer only. Start it with --allow-origin to add another.';
