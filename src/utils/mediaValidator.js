'use strict';

const fs = require('node:fs');
const path = require('node:path');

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

module.exports = {
  ALLOWED_EXTENSIONS,
  DEFAULT_MAX_BYTES,
  MediaValidationError,
  validateLocalMediaPath,
};
