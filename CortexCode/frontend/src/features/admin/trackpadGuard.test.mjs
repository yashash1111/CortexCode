import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canElementScrollHorizontally,
  shouldPreventHorizontalSwipe,
} from './trackpadGuard.ts';

test('shouldPreventHorizontalSwipe allows vertical scrolling and pinch-zoom', () => {
  assert.equal(
    shouldPreventHorizontalSwipe({ deltaX: 0, deltaY: 40, ctrlOrMeta: false, scrollableAncestor: null }),
    false
  );
  assert.equal(
    shouldPreventHorizontalSwipe({ deltaX: 10, deltaY: 25, ctrlOrMeta: false, scrollableAncestor: null }),
    false
  );
  assert.equal(
    shouldPreventHorizontalSwipe({ deltaX: -30, deltaY: 0, ctrlOrMeta: true, scrollableAncestor: null }),
    false
  );
});

test('shouldPreventHorizontalSwipe blocks horizontal swipe on non-scrollable surfaces', () => {
  assert.equal(
    shouldPreventHorizontalSwipe({ deltaX: -20, deltaY: 2, ctrlOrMeta: false, scrollableAncestor: null }),
    true
  );
  assert.equal(
    shouldPreventHorizontalSwipe({ deltaX: 25, deltaY: 5, ctrlOrMeta: false, scrollableAncestor: null }),
    true
  );
});

test('shouldPreventHorizontalSwipe allows intentional horizontal scroll inside tables until boundary is hit', () => {
  const tableWrapper = {
    scrollWidth: 1200,
    clientWidth: 600,
    scrollLeft: 200,
    parentElement: null,
  };

  // Middle of table: both left and right scroll allowed
  assert.equal(canElementScrollHorizontally(tableWrapper, -15), true);
  assert.equal(canElementScrollHorizontally(tableWrapper, 15), true);
  assert.equal(
    shouldPreventHorizontalSwipe({ deltaX: -15, deltaY: 0, ctrlOrMeta: false, scrollableAncestor: tableWrapper }),
    false
  );
  assert.equal(
    shouldPreventHorizontalSwipe({ deltaX: 15, deltaY: 0, ctrlOrMeta: false, scrollableAncestor: tableWrapper }),
    false
  );

  // At left edge (scrollLeft = 0): swiping left (-deltaX) must be prevented to avoid browser Back
  const atLeftEdge = { ...tableWrapper, scrollLeft: 0 };
  assert.equal(
    shouldPreventHorizontalSwipe({ deltaX: -15, deltaY: 0, ctrlOrMeta: false, scrollableAncestor: atLeftEdge }),
    true
  );
  // Swiping right (+deltaX) from left edge is still allowed
  assert.equal(
    shouldPreventHorizontalSwipe({ deltaX: 15, deltaY: 0, ctrlOrMeta: false, scrollableAncestor: atLeftEdge }),
    false
  );

  // At right edge (scrollLeft = 600): swiping right (+deltaX) must be prevented to avoid browser Forward
  const atRightEdge = { ...tableWrapper, scrollLeft: 600 };
  assert.equal(
    shouldPreventHorizontalSwipe({ deltaX: 15, deltaY: 0, ctrlOrMeta: false, scrollableAncestor: atRightEdge }),
    true
  );
});
