// SPDX-License-Identifier: GPL-3.0-only
import { create } from 'zustand';

interface MyStationReportsState {
  open: boolean;
  /** The report the drawer scrolls to, for a notice of its result; null opens at the top. */
  suggestionUuid: string | null;
}

export const useMyStationReports = create<MyStationReportsState>(() => ({
  open: false,
  suggestionUuid: null,
}));

export function openMyStationReports(
  suggestionUuid: string | null = null,
): void {
  useMyStationReports.setState({ open: true, suggestionUuid }, true);
}

export function closeMyStationReports(): void {
  useMyStationReports.setState({ open: false, suggestionUuid: null }, true);
}
