/**
 * The site's Worker: every request comes here before the static assets in dist/.
 *
 * - http and the bare domain go to https://www.timosmit.dev, permanently.
 * - A first visit to an English page from the Netherlands goes to the same page in Dutch (see `dutchRedirect`).
 * - The asset server's own redirects (the trailing slash) become 301s.
 * - Every response, redirects and 404s included, carries the security headers.
 */

const CANONICAL_HOST = 'www.timosmit.dev'
const APEX_HOST = 'timosmit.dev'

const SECURITY_HEADERS: Record<string, string> = {
  'Strict-Transport-Security': 'max-age=63072000; includeSubDomains; preload',
  'Content-Security-Policy': "base-uri 'self'; object-src 'none'; frame-ancestors 'self'; form-action 'self'; upgrade-insecure-requests",
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'SAMEORIGIN',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Permissions-Policy':
    'accelerometer=(), browsing-topics=(), camera=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), payment=(), usb=()'
}

const LANG_COOKIE = 'ts-lang'
const BOT = /bot|crawl|spider|slurp|preview|facebookexternalhit|embedly|lighthouse|pagespeed|headless/i
const FILE_EXTENSION = /\.[a-z0-9]+$/i

function isLocalHost(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]'
}

function withSecurityHeaders(response: Response): Response {
  const headers = new Headers(response.headers)
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    headers.set(name, value)
  }
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
}

function redirect(location: string, status: 301 | 302, extra: Record<string, string> = {}): Response {
  return withSecurityHeaders(new Response(null, { status, headers: { Location: location, ...extra } }))
}

/** https on www, or null when the request is already there (or runs on this computer). */
function canonicalUrl(url: URL): URL | null {
  if (isLocalHost(url.hostname)) return null
  const next = new URL(url)
  if (next.protocol === 'http:') next.protocol = 'https:'
  if (next.hostname === APEX_HOST) next.hostname = CANONICAL_HOST
  return next.href === url.href ? null : next
}

/**
 * Dutch by default for visitors in the Netherlands. A first visit to an English page (no language chosen yet)
 * from the Netherlands goes to the same page in Dutch; everyone else gets English, the default. Choosing a
 * language in the switch sets the `ts-lang` cookie, which always wins. Dutch URLs are never redirected (a Dutch
 * link shared abroad stays Dutch), and crawlers are never redirected, so the English pages stay indexable
 * (hreflang links connect both languages).
 */
function dutchRedirect(request: Request, url: URL): Response | null {
  if (request.method !== 'GET' && request.method !== 'HEAD') return null
  const path = url.pathname
  if (path === '/nl' || path.startsWith('/nl/')) return null
  if (FILE_EXTENSION.test(path)) return null
  if (!(request.headers.get('accept') ?? '').includes('text/html')) return null
  if (BOT.test(request.headers.get('user-agent') ?? '')) return null
  if (new RegExp(`(?:^|;\\s*)${LANG_COOKIE}=`).test(request.headers.get('cookie') ?? '')) return null
  if ((request.cf as { country?: string } | undefined)?.country !== 'NL') return null

  const target = new URL(`/nl${path === '/' ? '/' : path}${url.search}`, url)
  return redirect(target.href, 302, { 'Cache-Control': 'private, no-store', Vary: 'Cookie' })
}

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url)

    const canonical = canonicalUrl(url)
    if (canonical) return redirect(canonical.href, 301)

    const dutch = dutchRedirect(request, url)
    if (dutch) return dutch

    const asset = await env.ASSETS.fetch(request)
    if (asset.status === 307 || asset.status === 308) {
      const location = asset.headers.get('Location')
      if (location) return redirect(new URL(location, url).href, 301)
    }
    return withSecurityHeaders(asset)
  }
} satisfies ExportedHandler<Env>
