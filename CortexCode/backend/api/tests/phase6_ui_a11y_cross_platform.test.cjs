'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const API_ROOT = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(API_ROOT, '..', '..');

function readRepo(relPath) {
  return fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
}

test('Global CSS: reduced-motion, focus-visible, overscroll-behavior-x, and sticky-safe overflow-x', () => {
  const css = readRepo('frontend/src/app/globals.css');
  assert.equal(css.includes('prefers-reduced-motion: reduce'), true);
  assert.equal(css.includes(':focus-visible'), true);
  assert.equal(css.includes('overscroll-behavior-x: none'), true);
  assert.equal(css.includes('overflow-x: clip'), true);
});

test('UserAvatar: lazy loading, onError fallback, and accessible initials role', () => {
  const avatar = readRepo('frontend/src/components/UserAvatar.tsx');
  assert.equal(avatar.includes('loading="lazy"'), true);
  assert.equal(avatar.includes('onError={() => setFailedUrl(resolved)}'), true);
  assert.equal(avatar.includes('role="img"'), true);
  assert.equal(avatar.includes('aria-label='), true);
  assert.equal(avatar.includes('firstWord.match(/[a-zA-Z0-9]/)'), true);
});

test('Modals & Drawers: body scroll lock, Escape handling, focus restoration, and broken image guards', () => {
  const adminShell = readRepo('frontend/src/features/admin/AdminShell.tsx');
  const supportViewer = readRepo('frontend/src/features/support/SupportAttachmentViewer.tsx');
  const chatViewer = readRepo('frontend/src/features/chat/AttachmentViewer.tsx');
  const bell = readRepo('frontend/src/components/NotificationBell.tsx');

  assert.equal(adminShell.includes("document.body.style.overflow = 'hidden'"), true);
  assert.equal(supportViewer.includes("document.body.style.overflow = 'hidden'"), true);
  assert.equal(supportViewer.includes('previousFocus?.focus?.()'), true);
  assert.equal(chatViewer.includes("document.body.style.overflow = 'hidden'"), true);
  assert.equal(chatViewer.includes('setBrokenImages'), true);
  assert.equal(bell.includes('aria-haspopup="dialog"'), true);
});
