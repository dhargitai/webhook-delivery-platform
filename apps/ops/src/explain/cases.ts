import type { AttemptQuery } from '@wdp/core';

/** Real values from one tenant's log, so every filter matches real rows. */
export interface LogSample {
  tenantId: string;
  endpointId: string;
  eventId: string;
  /** An attempt a page or so down, as `GET /v1/attempts` would continue from. */
  cursor: { ts: Date; id: string };
}

export interface ExplainCase {
  name: string;
  query: AttemptQuery;
}

// `GET /v1/attempts`'s default page.
const PAGE = 50;

// The filters `GET /v1/attempts` takes, in the order the names list them.
const FILTERS = ['endpoint', 'status', 'event'] as const;
type Filter = (typeof FILTERS)[number];

// Every subset, the empty one first, then by size, each in FILTERS' order.
const COMBINATIONS: Filter[][] = [
  [],
  ['endpoint'],
  ['status'],
  ['event'],
  ['endpoint', 'status'],
  ['endpoint', 'event'],
  ['status', 'event'],
  ['endpoint', 'status', 'event'],
];

/**
 * The attempt log's queries as the API sends them: every combination of its
 * filters, each for a first page and for one after a cursor. Only the query
 * is built here; `attemptLogQuery` turns it into the Mongo find the API runs.
 */
export function explainCases(sample: LogSample): ExplainCase[] {
  return COMBINATIONS.flatMap((filters) => {
    const query: AttemptQuery = { tenantId: sample.tenantId, limit: PAGE };
    if (filters.includes('endpoint')) query.endpointId = sample.endpointId;
    // The rarer status in a healthy log, so the filter narrows the scan.
    if (filters.includes('status')) query.status = 'failure';
    if (filters.includes('event')) query.eventId = sample.eventId;
    const name = filters.length === 0 ? 'tenant only' : filters.join(' + ');
    return [
      { name, query },
      {
        name: `${name}, after a cursor`,
        query: { ...query, after: sample.cursor },
      },
    ];
  });
}
