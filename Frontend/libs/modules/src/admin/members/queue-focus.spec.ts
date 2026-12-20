// SPDX-License-Identifier: GPL-3.0-only
import { describe, expect, it } from 'vitest';

import {
  absenceConfirmed,
  listIsShown,
  needsRecheck,
  showsNotInQueue,
  widensFilterOnFirstSight,
} from './queue-focus';

const base = { focusRequest: 'r1', listed: false, seenListed: false };

describe('widensFilterOnFirstSight', () => {
  const first = {
    focusRequest: 'r1',
    seenFor: null,
    kindOfFocused: 'member',
    filter: 'all',
  };

  it('does not reset when it arrives unblocked, nor when the reviewer filters afterwards', () => {
    expect(widensFilterOnFirstSight(first)).toBe(false);
    // The first sight is recorded; now they pick another kind.
    expect(
      widensFilterOnFirstSight({ ...first, seenFor: 'r1', filter: 'new_team' }),
    ).toBe(false);
  });

  it('resets once when it arrives blocked by the filter', () => {
    const blocked = { ...first, filter: 'new_team' };

    expect(widensFilterOnFirstSight(blocked)).toBe(true);
    expect(widensFilterOnFirstSight({ ...blocked, seenFor: 'r1' })).toBe(false);
  });

  it('resets again for another application', () => {
    expect(
      widensFilterOnFirstSight({
        ...first,
        focusRequest: 'r2',
        seenFor: 'r1',
        filter: 'new_team',
      }),
    ).toBe(true);
  });

  it('does nothing while the application is not listed or none is named', () => {
    expect(
      widensFilterOnFirstSight({ ...first, kindOfFocused: null, filter: 'x' }),
    ).toBe(false);
    expect(
      widensFilterOnFirstSight({ ...first, focusRequest: null, filter: 'x' }),
    ).toBe(false);
  });
});

describe('needsRecheck', () => {
  it('reads again when the named application is not in the list', () => {
    expect(needsRecheck({ ...base, recheckStarted: false })).toBe(true);
  });

  it('reads at most once per application', () => {
    expect(needsRecheck({ ...base, recheckStarted: true })).toBe(false);
  });

  it('does not read when there is nothing to look for, or it is already listed or was seen', () => {
    expect(
      needsRecheck({ ...base, focusRequest: null, recheckStarted: false }),
    ).toBe(false);
    expect(needsRecheck({ ...base, listed: true, recheckStarted: false })).toBe(
      false,
    );
    expect(
      needsRecheck({ ...base, seenListed: true, recheckStarted: false }),
    ).toBe(false);
  });
});

describe('showsNotInQueue', () => {
  it('waits for a fresh read to confirm (not while reading, not after a failed read)', () => {
    expect(showsNotInQueue({ ...base, confirmedAbsent: false })).toBe(false);
  });

  it('shows once the fresh list still lacks the application', () => {
    expect(showsNotInQueue({ ...base, confirmedAbsent: true })).toBe(true);
  });

  it('stays quiet for an application the reviewer saw and then decided', () => {
    expect(
      showsNotInQueue({ ...base, seenListed: true, confirmedAbsent: true }),
    ).toBe(false);
  });

  it('stays quiet when it is listed or none is named', () => {
    expect(
      showsNotInQueue({ ...base, listed: true, confirmedAbsent: true }),
    ).toBe(false);
    expect(
      showsNotInQueue({ ...base, focusRequest: null, confirmedAbsent: true }),
    ).toBe(false);
  });
});

describe('listIsShown', () => {
  it('is false while the first read is pending or after a failed read, even with a cached list', () => {
    expect(listIsShown({ isPending: true, isError: false })).toBe(false);
    expect(listIsShown({ isPending: false, isError: true })).toBe(false);
  });

  it('is true once a read has succeeded', () => {
    expect(listIsShown({ isPending: false, isError: false })).toBe(true);
  });
});

describe('absenceConfirmed', () => {
  it('is settled by a successful extra read that lacked the application', () => {
    expect(absenceConfirmed({ outcome: 'absent', listShown: true })).toBe(true);
  });

  it('is not settled before any extra read has ended', () => {
    expect(absenceConfirmed({ outcome: null, listShown: true })).toBe(false);
  });

  it('is not settled while the failed read is still what is on screen', () => {
    expect(absenceConfirmed({ outcome: 'failed', listShown: false })).toBe(
      false,
    );
  });

  it('is settled by the next successful read after a failed one', () => {
    expect(absenceConfirmed({ outcome: 'failed', listShown: true })).toBe(true);
  });
});
