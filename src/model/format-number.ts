// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Numbers as texts, without `-0.0`. No DOM. */

/** With `decimals` decimals, halves rounded away from zero. */
export function formatFixed(value: number, decimals: number): string {
  // 0.425 is stored as a little less, and would become 0.42
  const text = (value + Math.sign(value) * 1e-9).toFixed(decimals);
  return Number(text) === 0 ? (0).toFixed(decimals) : text;
}

/** Up to two decimals, without useless zeros after the first `minDecimals`. */
export function formatShort(value: number, minDecimals: number = 0): string {
  let text = formatFixed(value, 2);
  for (let decimals = 2; decimals > minDecimals && /[.]\d*0$|[.]$/.test(text); decimals--) {
    text = text.slice(0, -1);
  }
  return text.replace(/[.]$/, '');
}
