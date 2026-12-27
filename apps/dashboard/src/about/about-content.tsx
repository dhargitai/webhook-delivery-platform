import Box from '@mui/material/Box';
import Chip from '@mui/material/Chip';
import Link from '@mui/material/Link';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import type { ReactNode } from 'react';
import { useRuntime } from '../runtime-context.js';

/*
 * The About page's text. Every number comes from the README's measured
 * results, and every design claim from the PRD, at the commit it ships with.
 */

export const REPOSITORY_URL =
  'https://github.com/dhargitai/webhook-delivery-platform';

/** The diagram pages the dashboard's image serves next to the app, in its folder. */
const ARCHITECTURE_PAGES = [
  ['Project overview', 'architecture/index.html'],
  ['System architecture', 'architecture/target-architecture.html'],
  ['One event, from POST to receiver', 'architecture/event-path.html'],
  ['Lifecycle of one delivery job', 'architecture/delivery-lifecycle.html'],
  ['Circuit breaker of one endpoint', 'architecture/circuit-breaker.html'],
] as const;

const STACK = [
  'TypeScript',
  'Node.js 24',
  'NestJS',
  'PostgreSQL',
  'MongoDB',
  'Redis',
  'RabbitMQ',
  'React 19',
  'TanStack Query',
  'Redux-saga',
  'Socket.IO',
  'RxJS',
  'Vitest',
  'Testcontainers',
  'Docker',
  'GitHub Actions',
];

export function Section({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <Box component="section">
      <Typography variant="h6" component="h2" gutterBottom>
        {title}
      </Typography>
      <Stack spacing={1.5}>{children}</Stack>
    </Box>
  );
}

/** A plain list of short points. */
function Points({ items }: { items: ReactNode[] }) {
  return (
    <Box component="ul" sx={{ m: 0, pl: 3, '& li': { mb: 1 } }}>
      {items.map((item, i) => (
        <Typography component="li" key={i}>
          {item}
        </Typography>
      ))}
    </Box>
  );
}

/** A link that opens beside the dashboard, never in its place. */
function OutLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </Link>
  );
}

export function Intro() {
  return (
    <Stack spacing={1.5}>
      <Typography variant="subtitle1">
        A portfolio project by David Hargitai, a full-stack software engineer.
      </Typography>
      <Typography>
        It is a webhook delivery platform: a service that lets a software
        company notify its customers&apos; systems whenever something happens,
        such as an invoice being paid, by sending each of them a signed HTTP
        request. The platform takes care of the hard parts, so that every
        notification arrives even when the receiving system is slow, failing or
        down for hours.
      </Typography>
    </Stack>
  );
}

export function Problem() {
  return (
    <Section title="The problem it solves">
      <Typography>
        Every SaaS product ends up sending webhooks, and the receivers are
        outside its control. Some answer slowly, some fail for a while, some
        disappear for a day. Done naively, one broken receiver can delay
        everyone else&apos;s notifications, a crash can lose an event a customer
        was billed for, and a malicious URL can make the platform call its own
        internal network.
      </Typography>
      <Typography>
        This platform is designed for a realistic production load: 1,000
        tenants, 5,000 events per second at peak, each fanned out to about three
        endpoints, with the first delivery attempt starting within 5 seconds for
        99% of events. It is built and demonstrated as a thin slice of that
        design, running at hundreds of events per second.
      </Typography>
    </Section>
  );
}

export function Guarantees() {
  return (
    <Section title="What it guarantees, measured">
      <Points
        items={[
          'Every accepted event reaches every subscribed endpoint at least once, with retries over about 17.6 hours before it gives up and keeps the failure for inspection.',
          'Throughput: 641.7 accepted events per second on a single delivery worker.',
          'Isolation: while one tenant flooded the API and one endpoint never answered, 99% of the other tenants’ first attempts started within 1.0 second.',
          'Correctness: a fault-injection run sent 13,500 events while a worker was killed every 15 seconds; 0 of 27,000 deliveries were lost.',
        ]}
      />
      <Typography variant="body2" color="text.secondary">
        Measured on one laptop running the whole stack, so these numbers are a
        lower bound for the design, not its capacity.
      </Typography>
    </Section>
  );
}

export function BusinessValue() {
  return (
    <Section title="Why the design matters to a business">
      <Points
        items={[
          <>
            <strong>No lost notifications.</strong> An event is stored in the
            same database transaction that accepts it, and only then sent on, so
            a crash can at worst send a notification twice, never drop it.
          </>,
          <>
            <strong>One bad customer cannot hurt the others.</strong> Each
            tenant has a rate limit, each endpoint a cap on calls and a circuit
            breaker that stops calling it while it is down, and retries never
            take more than a small share of a worker, so first attempts keep
            moving.
          </>,
          <>
            <strong>Safe with untrusted URLs.</strong> Every connection checks
            the address it actually connects to, so a customer&apos;s URL can
            never reach the platform&apos;s internal systems, not even through a
            DNS trick.
          </>,
          <>
            <strong>Honest about what HTTP can promise.</strong> Exactly-once
            delivery over HTTP is impossible, so every attempt carries the same
            signed id and receivers can safely ignore a repeat.
          </>,
        ]}
      />
    </Section>
  );
}

export function TryIt({ next }: { next?: ReactNode }) {
  return (
    <Section title="Try it in 3 minutes">
      <Typography>
        The Demo page runs three scripted scenes against your own sandbox and
        judges each one:
      </Typography>
      <Points
        items={[
          'Scene 1 takes the receiving system down: watch the retries, the circuit breaker opening and closing, and every delivery arriving once it is back.',
          'Scene 2 kills a delivery worker in the middle of a delivery: nothing is lost, and the receiver can tell the repeat by its id.',
          'Scene 3 sends the same event twice with one idempotency key: it is accepted once.',
        ]}
      />
      <Typography variant="body2" color="text.secondary">
        The sandbox can only ever call the platform&apos;s internal mock
        receiver, so nothing you do here reaches the outside world. The Delivery
        log shows every attempt as it happens.
      </Typography>
      {next}
    </Section>
  );
}

export function HowBuilt() {
  return (
    <Section title="How it was built">
      <Points
        items={[
          'Planned first: a product requirements document with locked parameters, then a task breakdown in vertical slices.',
          'Test-driven: every change starts with a failing test, and tests run against real PostgreSQL, Redis, RabbitMQ and MongoDB in containers, not mocks.',
          'Measured, not asserted: load tests, a fault-injection run and query plans, each recorded in the repository.',
          'Built with AI-assisted development (Claude Code): I wrote the requirements and the plan, made the design decisions, and reviewed every change before it was committed.',
          'Continuous integration runs type checks, lint and every test suite on each push, then builds the images and deploys this demo.',
        ]}
      />
    </Section>
  );
}

export function Limits() {
  return (
    <Section title="Known limits and next steps">
      <Points
        items={[
          'Runs on Docker Compose with one node of each data store; the next step is Kubernetes, three RabbitMQ nodes and replicated databases.',
          'Heavy tenants share the same queues as everyone else; dedicated queues and worker pools are the documented path for them.',
          'The outbox is one table; at higher volume it moves to time partitions or change data capture.',
          'Every simplification and its scale-up path is listed in the README.',
        ]}
      />
    </Section>
  );
}

export function TechStack() {
  return (
    <Section title="Tech stack">
      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
        {STACK.map((name) => (
          <Chip key={name} label={name} size="small" variant="outlined" />
        ))}
      </Box>
    </Section>
  );
}

export function ReadMore() {
  const { basePath } = useRuntime();
  return (
    <Section title="Read more">
      <Typography>Architecture diagrams, each an interactive page:</Typography>
      <Points
        items={ARCHITECTURE_PAGES.map(([name, page]) => (
          <OutLink key={page} href={`${basePath}${page}`}>
            {name}
          </OutLink>
        ))}
      />
      <Typography>
        <OutLink href={REPOSITORY_URL}>Source code on GitHub</OutLink>, with the
        requirements, the task breakdown and every measured result.
      </Typography>
    </Section>
  );
}
