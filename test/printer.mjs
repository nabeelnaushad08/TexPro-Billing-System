// A pretend thermal printer. It reads the bytes one command at a time, as a real one does, and stops at anything it does not know.
export function decode(b, across) {
  const copies = []; let rows = [], cuts = 0, feeds = 0, i = 0;
  while (i < b.length) {
    if (b[i] === 0x1b && b[i + 1] === 0x40) i += 2;
    else if (b[i] === 0x1b && b[i + 1] === 0x61) i += 3;
    else if (b[i] === 0x1b && b[i + 1] === 0x64) { feeds++; copies.push(rows.flat()); rows = []; i += 3; }
    else if (b[i] === 0x1d && b[i + 1] === 0x56 && b[i + 2] === 66) { cuts++; i += 4; }
    else if (b[i] === 0x1d && b[i + 1] === 0x76 && b[i + 2] === 0x30 && b[i + 3] === 0) {
      const w = b[i + 4] + b[i + 5] * 256, h = b[i + 6] + b[i + 7] * 256; i += 8;
      if (!w || w > across || !h || i + w * h > b.length) throw new Error(`Picture of ${w} by ${h} does not fit`);
      for (let y = 0; y < h; y++, i += w) rows.push([...b.subarray(i, i + w), ...new Array(across - w).fill(0)]);
    } else throw new Error(`Unknown command ${b[i]} ${b[i + 1]} at ${i}`);
  }
  return { copies, cuts, feeds, left: rows.length };
}
