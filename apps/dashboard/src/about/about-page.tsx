import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Link from '@mui/material/Link';
import Stack from '@mui/material/Stack';
import { createTheme, type Theme, ThemeProvider } from '@mui/material/styles';
import Typography from '@mui/material/Typography';
import { Link as RouterLink } from '@tanstack/react-router';
// The picture that shared links to the visualizer show, so the two never differ.
import visualizerPreview from '../../../visualizer/public/preview.jpg';
import {
  BusinessValue,
  Guarantees,
  HowBuilt,
  Intro,
  Limits,
  Problem,
  ReadMore,
  REPOSITORY_URL,
  Section,
  TechStack,
  TryIt,
} from './about-content.js';
import { useRuntime } from '../runtime-context.js';
import { useContact } from './about-queries.js';

interface AboutPageProps {
  /**
   * Signed in, the page asks the API for the contact address; signed out it
   * never does, since the API gives it to invite holders only.
   */
  signedIn: boolean;
  /** A public demo guest, who has scenes to run. Only ever signed in. */
  guest: boolean;
}

/**
 * Larger type than the dashboard's screens: this page is read, not worked
 * in. Body text goes from 1rem to 1.2rem and the rest scales with it.
 */
const readingTheme = (outer: Theme) =>
  createTheme(outer, {
    typography: {
      h5: { fontSize: '2.4rem' },
      h6: { fontSize: '1.6rem' },
      subtitle1: { fontSize: '1.4rem' },
      body1: { fontSize: '1.2rem', lineHeight: 1.6 },
      body2: { fontSize: '1.05rem', lineHeight: 1.55 },
      button: { fontSize: '1.05rem' },
    },
  });

/** What the project is, for someone who has never seen it. */
export function AboutPage({ signedIn, guest }: AboutPageProps) {
  return (
    <ThemeProvider theme={readingTheme}>
      <Stack spacing={5} sx={{ maxWidth: 880, mx: 'auto' }}>
        <Stack spacing={2.5}>
          <Typography variant="h5" component="h1">
            About this project
          </Typography>
          <Intro />
        </Stack>
        <Visualization />
        <Architecture />
        <Stack
          direction={{ xs: 'column', sm: 'row' }}
          spacing={2}
          sx={{ justifyContent: 'center', alignItems: 'center' }}
        >
          {guest && <DemoButton />}
          <Button
            variant={guest ? 'outlined' : 'contained'}
            size="large"
            href={REPOSITORY_URL}
            target="_blank"
            rel="noopener noreferrer"
          >
            Check it out on GitHub
          </Button>
        </Stack>
        <Problem />
        <Guarantees />
        <BusinessValue />
        <TryIt
          next={
            guest ? (
              <Box sx={{ display: 'flex', justifyContent: 'center', pt: 1 }}>
                <DemoButton />
              </Box>
            ) : signedIn ? (
              <Typography>
                Scene runs are open to visitors who come through an invite link.
              </Typography>
            ) : null
          }
        />
        <HowBuilt />
        <Limits />
        <TechStack />
        <ReadMore />
        {signedIn ? (
          <SignedInContact />
        ) : (
          <Section title="Contact">
            <Typography>
              Start the demo from your invite link to see contact details.
            </Typography>
          </Section>
        )}
      </Stack>
    </ThemeProvider>
  );
}

/** The visualizer, a page of its own that the dashboard's image serves too. */
function Visualization() {
  const { basePath } = useRuntime();
  return (
    <Section title="3D Visualization">
      <LinkedPicture
        href={`${basePath}visualizer/`}
        src={visualizerPreview}
        alt="A miniature post office at night: tubes lead from three senders through a sorting machine to six receivers, and one of them has a red lamp."
        caption="Click on the image to see in animated 3D how the platform works."
      />
    </Section>
  );
}

/** The system at a glance; the full interactive diagram is a click away. */
function Architecture() {
  const { basePath } = useRuntime();
  return (
    <Section title="Architecture">
      <LinkedPicture
        href={`${basePath}architecture/target-architecture.html`}
        src={`${basePath}system-overview.svg`}
        alt="Diagram of the Webhook Delivery Platform: a SaaS product posts events to the public API, which stores each in a PostgreSQL outbox; a relay moves them to RabbitMQ, and delivery workers send signed requests to the customer endpoints, consulting Redis for the circuit breaker and limits, logging every attempt to MongoDB, and retrying failures. The dashboard reads the log live."
        caption="Click on the image to see the full architectural diagram."
      />
    </Section>
  );
}

/** A picture that opens the page it stands for, beside the dashboard. */
function LinkedPicture({
  href,
  src,
  alt,
  caption,
}: {
  href: string;
  src: string;
  alt: string;
  caption: string;
}) {
  return (
    <Box component="figure" sx={{ m: 0 }}>
      <Link
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        sx={{ display: 'block' }}
      >
        <Box
          component="img"
          src={src}
          alt={alt}
          sx={{
            display: 'block',
            width: '100%',
            height: 'auto',
            border: 1,
            borderColor: 'divider',
            borderRadius: 2,
          }}
        />
      </Link>
      <Typography
        component="figcaption"
        variant="body2"
        color="text.secondary"
        sx={{ mt: 1, textAlign: 'center' }}
      >
        {caption}
      </Typography>
    </Box>
  );
}

/** Only rendered for a guest, who is always inside the router. */
function DemoButton() {
  return (
    <Button variant="contained" size="large" component={RouterLink} to="/demo">
      Run the demo scenes
    </Button>
  );
}

/** Nothing until the address arrives, and nothing if there is none. */
function SignedInContact() {
  const contact = useContact();
  if (contact.data === undefined || contact.data === null) return null;
  return (
    <Section title="Contact">
      <Typography>
        {/* Clarity records the page's text; the address stays out of it. */}
        <Link href={`mailto:${contact.data.email}`} data-clarity-mask="true">
          {contact.data.email}
        </Link>
      </Typography>
    </Section>
  );
}
