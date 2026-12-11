import { SetMetadata } from '@nestjs/common';

export const API_KEY_ONLY = 'apiKeyOnly';

/**
 * Accepts only an API key on the route or controller, not the dashboard's
 * token: machine-to-machine traffic such as event ingestion.
 */
export const ApiKeyOnly = () => SetMetadata(API_KEY_ONLY, true);
