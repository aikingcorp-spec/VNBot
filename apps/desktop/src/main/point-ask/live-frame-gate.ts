/*!
 * ChangeGate adapted from Freefall src/freefall/capture/gate.py (67d3757).
 * Copyright (c) 2026 Freefall contributors
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */

// Each short Live watch starts fresh, so unchanged windows need no periodic resend.
export function createLiveFrameGate() {
  let last: Uint8Array | undefined;
  return (gray: Uint8Array) => {
    if (gray.length !== 96 * 60) return false;
    if (last) {
      let difference = 0;
      for (let i = 0; i < gray.length; i++) difference += Math.abs(gray[i]! - last[i]!);
      if (difference < gray.length * 1.5) return false;
    }
    last = gray.slice();
    return true;
  };
}
