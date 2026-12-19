import { Controller, Get } from '@nestjs/common';
import { AboutService, type Contact } from './about.service.js';

/**
 * Not `@Public()`: the address goes only to a signed-in visitor, which on the
 * public demo is someone who came through an invite link, so it never sits
 * where a crawler can read it.
 */
@Controller('about')
export class AboutController {
  constructor(private readonly about: AboutService) {}

  @Get('contact')
  contact(): Contact {
    return this.about.contact();
  }
}
