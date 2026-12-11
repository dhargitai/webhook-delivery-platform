import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { DashboardAuthService } from './dashboard-auth.service.js';
import { type LoginBody, loginSchema } from './login.schema.js';
import { Public } from './public.decorator.js';

interface TokenResponse {
  access_token: string;
  token_type: 'Bearer';
  expires_in: number;
}

/** A token is a resource the login creates, so the path names no verb. */
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: DashboardAuthService) {}

  @Post('tokens')
  @Public()
  @HttpCode(201)
  async createToken(
    @Body(new ZodValidationPipe(loginSchema)) body: LoginBody,
  ): Promise<TokenResponse> {
    const { token, expiresIn } = await this.auth.login(
      body.email,
      body.password,
    );
    return { access_token: token, token_type: 'Bearer', expires_in: expiresIn };
  }
}
