/** How many capsules there are, and what the lists for the GPU hold. */
export interface CapsuleCounts {
  live: number;
  drawn: number;
  /** The GPU goes through this many places, some of them empty. */
  count: number;
  capacity: number;
}

/** The counts for the readout. It never hides that some are not drawn. */
export function capsuleText({
  live,
  drawn,
  count,
  capacity,
}: CapsuleCounts): string {
  return [
    `${live} capsules${drawn < live ? `, ${shown(live, drawn)}` : ''}`,
    `${count} of ${capacity} places used`,
  ].join('\n');
}

function shown(live: number, drawn: number): string {
  if (drawn === 0) return 'showing none';
  // Rounded up, so that it never says 1 in 1.
  return `showing 1 in ${Math.ceil((live / drawn) * 10) / 10}`;
}
