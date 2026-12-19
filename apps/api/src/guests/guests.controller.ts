import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { Public } from '../auth/public.decorator.js';
import { PerIpLimit } from '../common/per-ip-limit.guard.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import {
  type GuestSignInBody,
  guestSignInSchema,
} from './guest-sign-in.schema.js';
import { GuestsService } from './guests.service.js';

interface TokenResponse {
  access_token: string;
  token_type: 'Bearer';
  expires_in: number;
}

/**
 * A guest is a resource the invite link creates, next to the login's tokens.
 * It answers as the login does, so the dashboard treats both alike.
 */
@Controller('auth/guests')
export class GuestsController {
  constructor(private readonly guests: GuestsService) {}

  @Post()
  @Public()
  @PerIpLimit('guest_sign_ins')
  @HttpCode(201)
  async create(
    @Body(new ZodValidationPipe(guestSignInSchema)) body: GuestSignInBody,
  ): Promise<TokenResponse> {
    const { token, expiresIn } = await this.guests.signIn(body.invite);
    return { access_token: token, token_type: 'Bearer', expires_in: expiresIn };
  }
}
