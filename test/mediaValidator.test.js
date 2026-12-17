'use strict';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  validateLocalMediaPath,
  validateMediaUrl,
  assertSafeResolvedMediaUrl,
  MediaValidationError,
} = require('../src/utils/mediaValidator');

describe('mediaValidator', () => {
  let tempRoot;
  let allowedDir;
  let outsideFile;
  let validPng;
  let emptyFile;
  let unsupportedFile;
  let escapeSymlink;

  before(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wisp-media-test-'));
    allowedDir = path.join(tempRoot, 'media');
    fs.mkdirSync(allowedDir, { recursive: true });

    outsideFile = path.join(tempRoot, 'secret.txt');
    fs.writeFileSync(outsideFile, 'sensitive');

    validPng = path.join(allowedDir, 'alert.png');
    fs.writeFileSync(validPng, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]));

    emptyFile = path.join(allowedDir, 'empty.pdf');
    fs.writeFileSync(emptyFile, '');

    unsupportedFile = path.join(allowedDir, 'script.sh');
    fs.writeFileSync(unsupportedFile, '#!/bin/sh\necho hi');

    escapeSymlink = path.join(allowedDir, 'escape.png');
    fs.symlinkSync(outsideFile, escapeSymlink);
  });

  after(() => {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  it('validates legitimate relative and absolute paths inside allowedDir', () => {
    const rel = validateLocalMediaPath('alert.png', { allowedDir });
    assert.equal(rel.filename, 'alert.png');
    assert.equal(rel.mediaCategory, 'image');
    assert.equal(rel.size, 6);

    const abs = validateLocalMediaPath(validPng, { allowedDir });
    assert.equal(abs.safePath, fs.realpathSync(validPng));
  });

  it('blocks directory traversal and symlink escape attempts', () => {
    assert.throws(
      () => validateLocalMediaPath('../secret.txt', { allowedDir }),
      (err) => err instanceof MediaValidationError && err.statusCode === 403
    );

    assert.throws(
      () => validateLocalMediaPath(outsideFile, { allowedDir }),
      (err) => err instanceof MediaValidationError && err.statusCode === 403
    );

    assert.throws(
      () => validateLocalMediaPath('escape.png', { allowedDir }),
      (err) => err instanceof MediaValidationError && err.statusCode === 403
    );
  });

  it('rejects empty, oversized, missing, and unsupported files', () => {
    assert.throws(
      () => validateLocalMediaPath('missing.png', { allowedDir }),
      (err) => err instanceof MediaValidationError && err.statusCode === 404
    );

    assert.throws(
      () => validateLocalMediaPath('empty.pdf', { allowedDir }),
      /cannot be empty/
    );

    assert.throws(
      () => validateLocalMediaPath('script.sh', { allowedDir }),
      /Unsupported media file extension/
    );

    assert.throws(
      () => validateLocalMediaPath('alert.png', { allowedDir, maxBytes: 2 }),
      /exceeds maximum allowed size/
    );
  });

  it('validates public media URLs and blocks private/SSRF targets', async () => {
    const ok = validateMediaUrl('https://example.com/images/drone.jpg');
    assert.equal(ok.protocol, 'https:');
    assert.equal(ok.hostname, 'example.com');

    assert.throws(() => validateMediaUrl('file:///etc/passwd'), /http:\/\/ or https:\/\//);
    assert.throws(() => validateMediaUrl('http://user:pass@example.com/a.png'), /embedded credentials/);
    assert.throws(() => validateMediaUrl('http://localhost:3000/a.png'), /localhost/);
    assert.throws(() => validateMediaUrl('http://127.0.0.1/a.png'), /private or loopback/);
    assert.throws(() => validateMediaUrl('http://169.254.169.254/latest/meta-data'), /private or loopback/);
    assert.throws(() => validateMediaUrl('http://192.168.1.10/a.png'), /private or loopback/);
    assert.throws(() => validateMediaUrl('http://[::1]/a.png'), /private or loopback/);

    await assert.rejects(
      () =>
        assertSafeResolvedMediaUrl('https://rebind.example.com/a.png', {
          lookupFn: async () => [{ address: '10.0.0.5', family: 4 }],
        }),
      (err) => err instanceof MediaValidationError && err.statusCode === 403
    );

    const safeResolved = await assertSafeResolvedMediaUrl('https://cdn.example.com/a.png', {
      lookupFn: async () => [{ address: '93.184.216.34', family: 4 }],
    });
    assert.equal(safeResolved.hostname, 'cdn.example.com');
  });
});
