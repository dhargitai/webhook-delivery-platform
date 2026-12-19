import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  type CircuitStatus,
  generateEndpointSecret,
  SECRET_ROTATION_OVERLAP_SECONDS,
  SecretCipher,
  secretAad,
  SsrfGuard,
} from '@wdp/core';
import {
  CircuitStatusUnavailableError,
  EndpointNotFoundError,
  SecretRotationInProgressError,
  UrlNotAllowedError,
} from '@wdp/domain';
import {
  type Endpoint,
  type EndpointChanges,
  EndpointsRepository,
  type NewEndpoint,
} from './endpoints.repository.js';
import { CircuitStatusReader } from './circuit-status.reader.js';

/** A new endpoint with its signing secret, which exists in the clear only here. */
export interface CreatedEndpoint {
  endpoint: Endpoint;
  secret: string;
}

/** A rotated secret, in the clear only here, and when the old one stops signing. */
export interface RotatedSecret {
  secret: string;
  previousExpiresAt: Date;
}

/** How many endpoints a public demo guest may have at once. */
export const GUEST_ENDPOINT_LIMIT = Symbol('GUEST_ENDPOINT_LIMIT');

@Injectable()
export class EndpointsService {
  constructor(
    private readonly endpoints: EndpointsRepository,
    private readonly guard: SsrfGuard,
    private readonly cipher: SecretCipher,
    private readonly circuits: CircuitStatusReader,
    @Inject(GUEST_ENDPOINT_LIMIT) private readonly guestLimit: number,
  ) {}

  /**
   * Refuses a target the worker would never call, so the developer hears why
   * now instead of watching every delivery fail. Advisory only: DNS can change
   * later, and the worker checks every connection again.
   */
  async create(tenantId: string, input: NewEndpoint): Promise<CreatedEndpoint> {
    const refusal = await this.guard.refusalReason(input.url);
    if (refusal !== undefined) {
      throw new UrlNotAllowedError(refusal);
    }
    // The id is chosen here, before the insert, because the sealed secret is
    // bound to it: a ciphertext moved onto another row no longer opens.
    const id = randomUUID();
    const secret = generateEndpointSecret();
    const sealed = await this.cipher.seal(secret, secretAad(tenantId, id));
    const endpoint = await this.endpoints.create(tenantId, id, input, sealed, {
      guestLimit: this.guestLimit,
    });
    return { endpoint, secret };
  }

  /**
   * Gives the endpoint a new secret. The old one keeps signing through the
   * overlap, so the receiver can deploy the new one without dropping
   * deliveries; a second rotation during the overlap is refused.
   */
  async rotateSecret(tenantId: string, id: string): Promise<RotatedSecret> {
    const secret = generateEndpointSecret();
    const sealed = await this.cipher.seal(secret, secretAad(tenantId, id));
    const result = await this.endpoints.rotateSecret(
      tenantId,
      id,
      sealed,
      SECRET_ROTATION_OVERLAP_SECONDS,
    );
    switch (result.kind) {
      case 'rotated':
        return { secret, previousExpiresAt: result.previousExpiresAt };
      case 'in_progress':
        throw new SecretRotationInProgressError(result.until);
      case 'not_found':
        throw new EndpointNotFoundError(id);
    }
  }

  list(tenantId: string): Promise<Endpoint[]> {
    return this.endpoints.list(tenantId);
  }

  async get(tenantId: string, id: string): Promise<Endpoint> {
    const endpoint = await this.endpoints.find(tenantId, id);
    if (endpoint === null) {
      throw new EndpointNotFoundError(id);
    }
    return endpoint;
  }

  /**
   * Disabling takes effect for new events at once (the dispatcher fans out to
   * active endpoints only), and a job already queued is skipped by the worker.
   */
  async update(
    tenantId: string,
    id: string,
    changes: EndpointChanges,
  ): Promise<Endpoint> {
    const endpoint = await this.endpoints.update(tenantId, id, changes);
    if (endpoint === null) {
      throw new EndpointNotFoundError(id);
    }
    return endpoint;
  }

  async delete(tenantId: string, id: string): Promise<void> {
    if (!(await this.endpoints.delete(tenantId, id))) {
      throw new EndpointNotFoundError(id);
    }
  }

  /**
   * The endpoint's circuit, as the workers see it. The endpoint is looked up
   * first, because the breaker's state is keyed by endpoint id alone: it is
   * the tenant check.
   */
  async circuit(tenantId: string, id: string): Promise<CircuitStatus> {
    await this.get(tenantId, id);
    try {
      return await this.circuits.status(id);
    } catch (error) {
      throw new CircuitStatusUnavailableError(error);
    }
  }

  /** The subscription set is a set: duplicates collapse, and the order is fixed. */
  async replaceSubscriptions(
    tenantId: string,
    id: string,
    eventTypes: string[],
  ): Promise<string[]> {
    const unique = [...new Set(eventTypes)].sort();
    if (!(await this.endpoints.replaceSubscriptions(tenantId, id, unique))) {
      throw new EndpointNotFoundError(id);
    }
    return unique;
  }

  async listSubscriptions(tenantId: string, id: string): Promise<string[]> {
    const eventTypes = await this.endpoints.listSubscriptions(tenantId, id);
    if (eventTypes === null) {
      throw new EndpointNotFoundError(id);
    }
    return eventTypes;
  }
}
