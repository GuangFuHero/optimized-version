// SPDX-License-Identifier: GPL-3.0-only
/** `value`, or a failure that says it was missing. */
export function found<T>(value: T | null | undefined): T {
  if (value == null) throw new Error('expected a value');
  return value;
}
