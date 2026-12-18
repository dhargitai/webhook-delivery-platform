import { type EndpointUrlOptions, validateEndpointUrl } from '@wdp/core';
import { z } from 'zod';

/**
 * The endpoint URL rules, with the hosts that may skip the https and port
 * rules, and whether those hosts are the only ones allowed.
 */
function urlSchema(options: EndpointUrlOptions) {
  return z
    .string()
    .max(2048)
    .transform((value, ctx) => {
      const result = validateEndpointUrl(value, options);
      if (!result.ok) {
        ctx.issues.push({
          code: 'custom',
          message: result.reason,
          input: value,
        });
        return z.NEVER;
      }
      return result.url;
    });
}

/**
 * `allowHosts` comes from `SSRF_ALLOW_HOSTS` (the dev mock receiver, or the
 * public demo's), `allowHostsOnly` from `SSRF_ALLOW_HOSTS_ONLY`.
 */
export function createEndpointSchema(options: EndpointUrlOptions = {}) {
  return z.strictObject({
    url: urlSchema(options),
    description: z
      .string()
      .max(500)
      .nullish()
      .transform((value) => value ?? null),
  });
}

export type CreateEndpointBody = z.output<
  ReturnType<typeof createEndpointSchema>
>;

/**
 * A partial update. Only the description and the status can change: the URL
 * and the secret are part of what a receiver trusts, so changing them means
 * a new endpoint (or a secret rotation). A field left out is left alone, and
 * a `null` description clears it.
 */
export const updateEndpointSchema = z
  .strictObject({
    description: z.string().max(500).nullable().optional(),
    status: z.enum(['active', 'disabled']).optional(),
  })
  .refine((body) => Object.keys(body).length > 0, {
    message: 'Give at least one of description and status',
  });

export type UpdateEndpointBody = z.output<typeof updateEndpointSchema>;

export const replaceSubscriptionsSchema = z.strictObject({
  event_types: z.array(z.string().min(1).max(255)).max(50),
});

export type ReplaceSubscriptionsBody = z.output<
  typeof replaceSubscriptionsSchema
>;
