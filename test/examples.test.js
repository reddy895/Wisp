'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

describe('Integration examples syntax', () => {
  it('validates JavaScript example files with node --check', () => {
    for (const rel of [
      'examples/javascript/send_message.js',
      'examples/javascript/webhook_receiver.js',
    ]) {
      execFileSync(process.execPath, ['--check', path.join(ROOT, rel)]);
    }
    assert.ok(true);
  });

  it('validates Python example files when python3 is available', () => {
    let hasPython = true;
    try {
      execFileSync('python3', ['--version'], { stdio: 'ignore' });
    } catch {
      hasPython = false;
    }

    if (!hasPython) {
      return;
    }

    const files = [
      path.join(ROOT, 'examples/python/send_alert.py'),
      path.join(ROOT, 'examples/python/webhook_receiver.py'),
    ];
    execFileSync('python3', [
      '-B',
      '-c',
      'import os, py_compile, sys, tempfile; [py_compile.compile(p, cfile=os.path.join(tempfile.gettempdir(), os.path.basename(p) + "c"), doraise=True) for p in sys.argv[1:]]',
      ...files,
    ]);
    assert.ok(true);
  });
});

