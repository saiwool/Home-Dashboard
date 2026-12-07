// Product links on shopping items.
// Pure functions: no browser or database calls. The shopping page uses these
// to store a short http(s) address and to hide the long pasted URL.

const AMAZON_SUFFIX = /(?:^|\.)amazon\.(com|ca|co\.uk|de|fr|it|es|nl|se|pl|com\.au|com\.mx|com\.br|co\.jp|in|sg|ae|sa|com\.tr|eg|com\.be|cn)$/i
const ASIN_PATH = /\/(?:dp|gp\/product|gp\/aw\/d|exec\/obidos\/asin|product)\/([A-Z0-9]{10})(?=[/?#]|$)/i
const URL_IN_TEXT = /https?:\/\/[^\s<>"'`]+/gi
const MAX_URL_LENGTH = 2048

const TRACKING_EXACT = new Set([
  'tag', 'linkcode', 'ascsubtag', 'creative', 'creativeasin', 'camp', 'psc',
  'qid', 'sr', 'spia', 'sprefix', 'crid', 'dib', 'dib_tag', 'content-id',
  'ie', 'th', 'coliid', 'colid', 'smid', 'ref', 'ref_',
])

function isTrackingParam(key) {
  const name = String(key || '').toLowerCase()
  if (TRACKING_EXACT.has(name)) return true
  return name.startsWith('pf_rd_') || name.startsWith('pd_rd_') || name.startsWith('ref_')
}

export function isAmazonHost(hostname) {
  return AMAZON_SUFFIX.test(String(hostname || '').toLowerCase())
}

function amazonSuffix(hostname) {
  const match = String(hostname || '').toLowerCase().match(AMAZON_SUFFIX)
  return match ? match[1].toLowerCase() : null
}

function decodePiece(value) {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

function asinInText(value) {
  const match = String(value || '').match(ASIN_PATH)
  return match ? match[1].toUpperCase() : null
}

function extractAsin(parsed) {
  const fromPath = asinInText(parsed.pathname)
  if (fromPath) return fromPath
  const queryAsin = parsed.searchParams.get('asin')
  if (queryAsin && /^[A-Z0-9]{10}$/i.test(queryAsin)) return queryAsin.toUpperCase()
  for (const value of parsed.searchParams.values()) {
    const found = asinInText(decodePiece(value))
    if (found) return found
  }
  return null
}

function canonicalAmazonUrl(parsed) {
  const suffix = amazonSuffix(parsed.hostname)
  if (!suffix) return null
  const asin = extractAsin(parsed)
  if (asin) return `https://www.amazon.${suffix}/dp/${asin}`

  const kept = []
  for (const [key, value] of parsed.searchParams) {
    if (!isTrackingParam(key)) kept.push([key, value])
  }
  const path = parsed.pathname || '/'
  const query = kept.length ? `?${new URLSearchParams(kept).toString()}` : ''
  return `https://www.amazon.${suffix}${path}${query}`
}

function trimUrlTail(raw) {
  return String(raw || '').replace(/[)\].,;!?]+$/g, '')
}

function withHttpScheme(value) {
  const trimmed = String(value || '').trim()
  if (!trimmed || /^[a-z][a-z0-9+.-]*:/i.test(trimmed)) return trimmed
  if (/^(?:www\.)?[a-z0-9.-]+\.[a-z]{2,}(?:[/?#]|$)/i.test(trimmed)) return `https://${trimmed}`
  return trimmed
}

// Empty input is null. Anything that is not http(s), or that is too long to
// store, is null so the form can ask for a real link.
export function normalizeProductUrl(value) {
  const trimmed = withHttpScheme(value)
  if (!trimmed) return null
  if (/\s/.test(trimmed) || trimmed.length > MAX_URL_LENGTH) return null

  let parsed
  try {
    parsed = new URL(trimmed)
  } catch {
    return null
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
  if (parsed.username || parsed.password) return null
  if (!parsed.hostname || !parsed.hostname.includes('.')) return null

  const normalized = isAmazonHost(parsed.hostname)
    ? canonicalAmazonUrl(parsed)
    : trimmed
  if (!normalized || normalized.length > MAX_URL_LENGTH) return null
  if (!/^https?:\/\/\S+$/i.test(normalized)) return null
  return normalized
}

export function productUrlError(value) {
  const trimmed = String(value || '').trim()
  if (!trimmed) return ''
  if (normalizeProductUrl(trimmed)) return ''
  return 'Use a full link that starts with http:// or https://.'
}

export function productLinkDomain(url) {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '')
  } catch {
    return ''
  }
}

function isAmazonish(domain) {
  const host = String(domain || '').toLowerCase().replace(/^www\./, '')
  return isAmazonHost(host) || host === 'a.co' || host === 'amzn.to' || host.endsWith('.amzn.to')
}

export function nameForLinkOnly(url) {
  const domain = productLinkDomain(url)
  if (!domain) return 'Web item'
  if (isAmazonish(domain)) return 'Amazon item'
  const brand = domain.split('.')[0]
  if (!brand) return 'Web item'
  return `${brand.charAt(0).toUpperCase()}${brand.slice(1)} item`
}

// Pull http(s) addresses out of one grocery line. The first valid link is kept.
// Every pasted address is removed so aisle detection sees only the item words.
export function stripProductUrls(line) {
  let url = null
  const text = String(line || '').replace(URL_IN_TEXT, (raw) => {
    const normalized = normalizeProductUrl(trimUrlTail(raw))
    if (normalized && !url) url = normalized
    return ' '
  })
  return { text, url }
}

// The link field wins when both the name and the field contain an address.
export function splitItemLink(name, urlField) {
  const typedError = productUrlError(urlField)
  const typed = typedError ? null : normalizeProductUrl(urlField)
  const { text, url: fromName } = stripProductUrls(name)
  const url = typed || fromName || null
  let cleaned = text.replace(/\s+/g, ' ').trim()
  if (!cleaned && url) cleaned = nameForLinkOnly(url)
  return { name: cleaned, url }
}
