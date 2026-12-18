import Alert from '@mui/material/Alert';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import CardActions from '@mui/material/CardActions';
import CardContent from '@mui/material/CardContent';
import Chip from '@mui/material/Chip';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { useState } from 'react';
import { ApiError } from '../api/api-client.js';
import type { DemoRun, DemoScene } from './demo-api.js';
import { isStale, useRun, useStartRun } from './demo-queries.js';

const SCENES: { scene: DemoScene; title: string; story: string }[] = [
  {
    scene: 1,
    title: 'The receiver goes down',
    story:
      'Events go to a receiver that answers 503. Failed attempts are retried with backoff, the circuit breaker opens, and when the receiver comes back one probe closes it and every event is delivered. About a minute.',
  },
  {
    scene: 2,
    title: 'A worker is killed mid-delivery',
    story:
      'While the worker holds a slow call, it is killed with SIGKILL. The job was never acknowledged, so it comes back and is delivered: the receiver sees the same webhook-id twice and can deduplicate. About 10 seconds.',
  },
  {
    scene: 3,
    title: 'The same Idempotency-Key twice',
    story:
      'One event is sent twice under one key and once more with another body. The repeat returns the same event, the different body is refused, and only one delivery goes out. A few seconds.',
  },
];

function refusalText(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 409) {
      return error.retryAfterSeconds === undefined
        ? "Another visitor's scene is running. Try again in a moment."
        : `Another visitor's scene is running. Try again in ${error.retryAfterSeconds} s.`;
    }
    if (error.detail !== undefined) return error.detail;
  }
  return 'Could not start the scene, try again.';
}

/**
 * The public demo's three scenes, each run on the live stack and judged.
 * Started here, followed as they play: what happens, then the verdict.
 */
export function DemoPage() {
  const [runId, setRunId] = useState<string | null>(null);
  const start = useStartRun();
  const run = useRun(runId);
  const playing =
    start.isPending ||
    (run.data !== undefined &&
      run.data.state === 'running' &&
      !isStale(run.data)) ||
    (runId !== null && run.data === undefined && !run.isError);

  return (
    <Stack spacing={3}>
      <Typography variant="h5" component="h1">
        Demo
      </Typography>
      <Typography>
        Each scene runs on this live stack, for your own guest tenant, and is
        judged on what it observes. One scene runs at a time for all visitors.
        Watch your endpoints and the delivery log while it plays.
      </Typography>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={2}>
        {SCENES.map(({ scene, title, story }) => (
          <Card key={scene} variant="outlined" sx={{ flex: 1 }}>
            <CardContent>
              <Typography variant="h6" component="h2" gutterBottom>
                {scene}. {title}
              </Typography>
              <Typography variant="body2">{story}</Typography>
            </CardContent>
            <CardActions>
              <Button
                variant="contained"
                disabled={playing}
                onClick={() =>
                  start.mutate(scene, { onSuccess: (id) => setRunId(id) })
                }
              >
                Run scene {scene}
              </Button>
            </CardActions>
          </Card>
        ))}
      </Stack>
      {start.isError && (
        <Alert severity="warning">{refusalText(start.error)}</Alert>
      )}
      {run.data !== undefined && <RunView run={run.data} />}
      {run.isError && (
        <Alert severity="error">Could not read the run, try again.</Alert>
      )}
    </Stack>
  );
}

function RunView({ run }: { run: DemoRun }) {
  const scene = SCENES.find((s) => s.scene === run.scene);
  return (
    <Card variant="outlined">
      <CardContent>
        <Stack direction="row" spacing={2} sx={{ mb: 2, alignItems: 'center' }}>
          <Typography variant="h6" component="h2">
            Scene {run.scene}: {scene?.title}
          </Typography>
          <Verdict run={run} />
        </Stack>
        <Stack component="ol" spacing={1} sx={{ pl: 2, m: 0 }}>
          {run.narration.map((said, i) => (
            <li key={i}>
              <Typography variant="body2">
                <Typography component="span" variant="caption" sx={{ mr: 1 }}>
                  {said.at.toLocaleTimeString()}
                </Typography>
                {said.line}
              </Typography>
            </li>
          ))}
        </Stack>
        {isStale(run) && (
          <Alert severity="info" sx={{ mt: 2 }}>
            This run seems to have stopped without an outcome. You can start
            another.
          </Alert>
        )}
        {run.evidence.length > 0 && (
          <List title="What it saw" items={run.evidence} />
        )}
        {run.reasons.length > 0 && (
          <List title="Why it failed" items={run.reasons} />
        )}
      </CardContent>
    </Card>
  );
}

function Verdict({ run }: { run: DemoRun }) {
  if (run.state === 'passed') return <Chip color="success" label="PASS" />;
  if (run.state === 'failed') return <Chip color="error" label="FAIL" />;
  if (run.state === 'error') return <Chip color="error" label="ERROR" />;
  if (isStale(run)) return <Chip label="STOPPED" />;
  return <Chip color="info" label="Playing…" />;
}

function List({ title, items }: { title: string; items: string[] }) {
  return (
    <>
      <Typography variant="subtitle2" sx={{ mt: 2 }}>
        {title}
      </Typography>
      <Stack component="ul" spacing={0.5} sx={{ pl: 2, m: 0 }}>
        {items.map((item) => (
          <li key={item}>
            <Typography variant="body2">{item}</Typography>
          </li>
        ))}
      </Stack>
    </>
  );
}
