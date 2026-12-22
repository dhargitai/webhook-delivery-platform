export interface SimEndpoint {
  id: string;
  /** The event types it subscribes to. */
  eventTypes: readonly string[];
  /** How long it takes to answer: a median in ms, and how uneven it is. */
  latency: { median: number; spread: number };
}

export interface SimTenant {
  id: string;
  /** The event types its system sends, each equally often. */
  eventTypes: readonly string[];
  /** The average time between two of its events, in ms. */
  meanGapMs: number;
  endpoints: readonly SimEndpoint[];
}

export interface World {
  tenants: readonly SimTenant[];
}

/**
 * Who sends and who receives: three tenants, the producers, and six endpoints.
 * An endpoint belongs to one tenant and only ever gets that tenant's events,
 * as on the platform. Some event types reach two endpoints, so one event
 * visibly splits into two deliveries.
 */
export const WORLD: World = {
  tenants: [
    {
      id: 'bakery',
      eventTypes: ['order.placed', 'order.paid'],
      meanGapMs: 900,
      endpoints: [
        {
          id: 'bakery-kitchen',
          eventTypes: ['order.placed'],
          latency: { median: 60, spread: 0.4 },
        },
        {
          id: 'bakery-accounts',
          eventTypes: ['order.placed', 'order.paid'],
          latency: { median: 140, spread: 0.6 },
        },
      ],
    },
    {
      id: 'bookshop',
      eventTypes: ['book.sold', 'stock.low'],
      meanGapMs: 1_400,
      endpoints: [
        {
          id: 'bookshop-warehouse',
          eventTypes: ['book.sold', 'stock.low'],
          latency: { median: 90, spread: 0.5 },
        },
        {
          id: 'bookshop-newsletter',
          eventTypes: ['book.sold'],
          latency: { median: 320, spread: 0.7 },
        },
      ],
    },
    {
      id: 'clinic',
      eventTypes: ['visit.booked', 'visit.cancelled'],
      meanGapMs: 2_000,
      endpoints: [
        {
          id: 'clinic-calendar',
          eventTypes: ['visit.booked', 'visit.cancelled'],
          latency: { median: 110, spread: 0.4 },
        },
        {
          id: 'clinic-reminders',
          eventTypes: ['visit.booked'],
          latency: { median: 200, spread: 0.6 },
        },
      ],
    },
  ],
};
