import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

const ROOT = path.resolve(import.meta.dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const appJs = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
const stylesCss = fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8');

test('index.html has document metadata, viewport, and semantic landmarks', () => {
  assert.match(html, /<!DOCTYPE html>/i);
  assert.match(html, /<html[^>]+lang="en(-[A-Z]{2})?"/i);
  assert.match(html, /<meta[^>]+name="viewport"/i);
  assert.match(html, /<title>[^<]+<\/title>/i);
  assert.match(html, /<main[\s>]/i);
  assert.match(html, /<footer[\s>]/i);
});

test('all local asset paths referenced in index.html exist on disk', () => {
  const matches = [...html.matchAll(/(?:src|href|poster)="(assets\/[^"]+)"/g)];
  assert.ok(matches.length > 0, 'expected local asset references in index.html');
  for (const [, relPath] of matches) {
    const fullPath = path.join(ROOT, relPath);
    assert.ok(fs.existsSync(fullPath), `missing referenced asset: ${relPath}`);
  }
});

test('consultation form elements expected by app.js exist in index.html', () => {
  for (const id of ['consultation-form', 'client-service', 'client-message', 'form-confirmation', 'client-name']) {
    assert.ok(html.includes(`id="${id}"`), `missing element #${id} in index.html`);
  }
});

test('assets/credits.json parses as valid JSON and styles.css is non-empty', () => {
  const creditsRaw = fs.readFileSync(path.join(ROOT, 'assets', 'credits.json'), 'utf8');
  const credits = JSON.parse(creditsRaw);
  assert.ok(credits && typeof credits === 'object');
  assert.ok(stylesCss.trim().length > 100);
  assert.ok(appJs.includes('SERVICES'));
});
