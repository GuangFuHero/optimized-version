// SPDX-License-Identifier: GPL-3.0-only
/**
 * When the review queue, opened for one application by a notice, may say that application is no
 * longer waiting. The list can be 30 seconds stale and miss a request that just arrived, so
 * "not in the list" alone proves nothing: the list is read once more first. And an application the
 * reviewer saw in the list and then left (by deciding it) already has its own toast.
 */

export interface FocusState {
  /** The application the notice names, or null when the queue was opened plainly. */
  focusRequest: string | null;
  /** It is in the list now. */
  listed: boolean;
  /** It was in the list at some point while this queue was mounted. */
  seenListed: boolean;
}

/**
 * Whether the kind filter goes back to 全部: when the named application first shows in the list
 * (`seenFor` is not yet it) and the filter hides it. After that first sight it never does, so a
 * filter the reviewer picks later is not undone; a different application is a new first sight.
 */
export function widensFilterOnFirstSight(state: {
  focusRequest: string | null;
  /** The application whose first sight was already handled. */
  seenFor: string | null;
  /** The listed application's kind, or null when it is not in the list. */
  kindOfFocused: string | null;
  filter: string;
}): boolean {
  return (
    state.focusRequest !== null &&
    state.seenFor !== state.focusRequest &&
    state.kindOfFocused !== null &&
    state.filter !== 'all' &&
    state.filter !== state.kindOfFocused
  );
}

/** Whether the list should be read again to look for the application: once per application. */
export function needsRecheck(
  state: FocusState & { recheckStarted: boolean },
): boolean {
  return (
    state.focusRequest !== null &&
    !state.listed &&
    !state.seenListed &&
    !state.recheckStarted
  );
}

/**
 * Whether to show 「這筆申請已經處理」: only after a fresh read that succeeded and still lacked
 * the application (`confirmedAbsent`), and never for one the reviewer saw leave the list.
 */
export function showsNotInQueue(
  state: FocusState & { confirmedAbsent: boolean },
): boolean {
  return (
    state.focusRequest !== null &&
    !state.listed &&
    !state.seenListed &&
    state.confirmedAbsent
  );
}

/**
 * Whether the queue draws its list at all. While the first read is pending, or after a failed read
 * (which leaves the old cache behind but shows only an error), nothing in the list is on screen, so
 * nothing counts as seen, scrolled to or missing.
 */
export function listIsShown(state: {
  isPending: boolean;
  isError: boolean;
}): boolean {
  return !state.isPending && !state.isError;
}

/** How the one extra read for the named application ended. */
export type RecheckOutcome = 'absent' | 'failed';

/**
 * Whether a read has shown the named application to be gone, for `showsNotInQueue`. A read that
 * succeeded without it settles it. A read that failed settles nothing, but the next read that
 * succeeds (`listShown` again) and still lacks it does; the list is not read again in between, so
 * a server that keeps failing is asked once.
 */
export function absenceConfirmed(state: {
  outcome: RecheckOutcome | null;
  listShown: boolean;
}): boolean {
  return (
    state.outcome === 'absent' ||
    (state.outcome === 'failed' && state.listShown)
  );
}
