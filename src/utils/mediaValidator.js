'use strict';

const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const dns = require('node:dns').promises;

const ALLOWED_EXTENSIONS = new Map([
  // Images
  ['.jpg', 'image'],
  ['.jpeg', 'image'],
  ['.png', 'image'],
  ['.gif', 'image'],
  ['.webp', 'image'],
  // Videos
  ['.mp4', 'video'],
  ['.mov', 'video'],
  ['.avi', 'video'],
  ['.mkv', 'video'],
  ['.webm', 'video'],
  // Audio
  ['.mp3', 'audio'],
  ['.ogg', 'audio'],
  ['.wav', 'audio'],
  ['.m4a', 'audio'],
  // PDFs & Documents
  ['.pdf', 'document'],
  ['.doc', 'document'],
  ['.docx', 'document'],
  ['.xls', 'document'],
  ['.xlsx', 'document'],
  ['.ppt', 'document'],
  ['.pptx', 'document'],
  ['.txt', 'document'],
  ['.csv', 'document'],
  ['.zip', 'document'],
]);

const DEFAULT_MAX_BYTES = 16 * 1024 * 1024; // 16 MB

class MediaValidationError extends Error {
  /**
   * @param {string} message
   * @param {number} [statusCode]
   */
  constructor(message, statusCode = 400) {
    super(message);
    this.name = 'MediaValidationError';
    this.statusCode = statusCode;
  }
}

/**
 * Resolve and validate a local file path against an allowed base directory.
 * Prevents path traversal, symlink escapes, non-regular files, and unsupported extensions.
 * @param {string} inputPath
 * @param {{ allowedDir?: string, maxBytes?: number }} [options]
 * @returns {{ safePath: string, filename: string, ext: string, size: number, mediaCategory: string }}
 */
function validateLocalMediaPath(inputPath, options = {}) {
  if (typeof inputPath !== 'string' || !inputPath.trim()) {
    throw new MediaValidationError('filePath must be a non-empty string');
  }

  if (inputPath.includes('\0')) {
    throw new MediaValidationError('filePath contains invalid null byte');
  }

  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const configuredBase = options.allowedDir || path.resolve(process.cwd(), 'media');

  let realBase;
  try {
    realBase = fs.realpathSync(configuredBase);
  } catch {
    throw new MediaValidationError('Allowed media directory does not exist on disk', 500);
  }

  const trimmed = inputPath.trim();
  const candidate = path.isAbsolute(trimmed)
    ? path.resolve(trimmed)
    : path.resolve(realBase, trimmed);

  // Quick lexical containment check before touching disk
  const lexicalRel = path.relative(realBase, candidate);
  if (!lexicalRel || lexicalRel.startsWith('..') || path.isAbsolute(lexicalRel)) {
    throw new MediaValidationError('Access denied: filePath must reside inside the allowed media directory', 403);
  }

  let realTarget;
  try {
    realTarget = fs.realpathSync(candidate);
  } catch {
    throw new MediaValidationError('Media file not found', 404);
  }

  // Re-verify containment after resolving symlinks
  const realRel = path.relative(realBase, realTarget);
  if (!realRel || realRel.startsWith('..') || path.isAbsolute(realRel)) {
    throw new MediaValidationError('Access denied: symlink resolves outside the allowed media directory', 403);
  }

  const stats = fs.statSync(realTarget);
  if (!stats.isFile()) {
    throw new MediaValidationError('Target path is not a regular file');
  }

  if (stats.size === 0) {
    throw new MediaValidationError('Media file cannot be empty');
  }

  if (stats.size > maxBytes) {
    throw new MediaValidationError(`Media file exceeds maximum allowed size of ${maxBytes} bytes`);
  }

  const ext = path.extname(realTarget).toLowerCase();
  const mediaCategory = ALLOWED_EXTENSIONS.get(ext);
  if (!mediaCategory) {
    throw new MediaValidationError(`Unsupported media file extension "${ext || '(none)'}"`);
  }

  return {
    safePath: realTarget,
    filename: path.basename(realTarget),
    ext,
    size: stats.size,
    mediaCategory,
  };
}

/**
 * Determine whether an IPv4 or IPv6 address belongs to a private, loopback, or reserved range.
 * @param {string} ip
 * @returns {boolean}
 */
function isPrivateOrReservedIp(ip) {
  if (!ip) return true;
  const cleanIp = ip.startsWith('[') && ip.endsWith(']') ? ip.slice(1, -1) : ip;

  // Handle IPv4-mapped IPv6 addresses like ::ffff:127.0.0.1
  const v4Mapped = cleanIp.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  if (v4Mapped) {
    return isPrivateOrReservedIp(v4Mapped[1]);
  }

  if (net.isIPv4(cleanIp)) {
    const parts = cleanIp.split('.').map((octet) => Number.parseInt(octet, 10));
    const [a, b] = parts;
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 169 && b === 254) return true; // link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a >= 224) return true; // multicast & reserved
    return false;
  }

  if (net.isIPv6(cleanIp)) {
    const lower = cleanIp.toLowerCase();
    if (lower === '::' || lower === '::1') return true;
    if (lower.startsWith('fe80:') || lower.startsWith('fc') || lower.startsWith('fd')) return true;
    if (lower.startsWith('ff')) return true; // multicast
    return false;
  }

  return true;
}

/**
 * Validate that a remote media URL is well-formed HTTP/HTTPS and does not target local/private hosts.
 * @param {string} inputUrl
 * @param {{ allowPrivateHosts?: boolean }} [options]
 * @returns {{ safeUrl: string, hostname: string, protocol: string }}
 */
function validateMediaUrl(inputUrl, options = {}) {
  if (typeof inputUrl !== 'string' || !inputUrl.trim()) {
    throw new MediaValidationError('url must be a non-empty string');
  }

  let parsed;
  try {
    parsed = new URL(inputUrl.trim());
  } catch {
    throw new MediaValidationError('Invalid media URL');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new MediaValidationError('Media URL must use http:// or https:// protocol');
  }

  if (parsed.username || parsed.password) {
    throw new MediaValidationError('Media URL must not include embedded credentials');
  }

  const hostname = parsed.hostname.toLowerCase();
  if (!options.allowPrivateHosts) {
    if (
      hostname === 'localhost' ||
      hostname.endsWith('.localhost') ||
      hostname.endsWith('.local') ||
      hostname.endsWith('.internal')
    ) {
      throw new MediaValidationError('Media URL cannot target localhost or internal hostnames', 403);
    }

    const strippedHost = hostname.startsWith('[') && hostname.endsWith(']')
      ? hostname.slice(1, -1)
      : hostname;
    if (net.isIP(strippedHost) && isPrivateOrReservedIp(strippedHost)) {
      throw new MediaValidationError('Media URL cannot target private or loopback IP addresses', 403);
    }
  }

  return {
    safeUrl: parsed.toString(),
    hostname,
    protocol: parsed.protocol,
  };
}

/**
 * Validate that exactly one of filePath or url is supplied.
 * @param {{ filePath?: unknown, url?: unknown }} params
 * @returns {'local' | 'url'}
 */
function validateMediaSource({ filePath, url }) {
  const hasFilePath = typeof filePath === 'string' && filePath.trim() !== '';
  const hasUrl = typeof url === 'string' && url.trim() !== '';

  if (hasFilePath === hasUrl) {
    throw new MediaValidationError('Provide exactly one of filePath or url', 400);
  }

  return hasFilePath ? 'local' : 'url';
}

/**
 * Resolve DNS for a validated media URL and verify it does not resolve to a private/reserved IP.
 * @param {string} inputUrl
 * @param {{ allowPrivateHosts?: boolean, lookupFn?: typeof dns.lookup }} [options]
 * @returns {Promise<{ safeUrl: string, hostname: string, protocol: string }>}
 */
async function assertSafeResolvedMediaUrl(inputUrl, options = {}) {
  const validated = validateMediaUrl(inputUrl, options);
  if (options.allowPrivateHosts) {
    return validated;
  }

  const strippedHost = validated.hostname.startsWith('[') && validated.hostname.endsWith(']')
    ? validated.hostname.slice(1, -1)
    : validated.hostname;
  if (net.isIP(strippedHost)) {
    return validated;
  }

  const lookupFn = options.lookupFn || dns.lookup;
  let records;
  try {
    records = await lookupFn(strippedHost, { all: true });
  } catch {
    throw new MediaValidationError('Unable to resolve media URL hostname', 400);
  }

  if (!Array.isArray(records) || records.length === 0) {
    throw new MediaValidationError('Unable to resolve media URL hostname', 400);
  }

  for (const record of records) {
    if (isPrivateOrReservedIp(record.address)) {
      throw new MediaValidationError('Media URL resolves to a restricted private or loopback IP address', 403);
    }
  }

  return validated;
}

module.exports = {
  ALLOWED_EXTENSIONS,
  DEFAULT_MAX_BYTES,
  MediaValidationError,
  validateLocalMediaPath,
  isPrivateOrReservedIp,
  validateMediaUrl,
  assertSafeResolvedMediaUrl,
  validateMediaSource,
};
