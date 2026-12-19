import { ContactNotConfiguredError } from '@wdp/domain';

export interface Contact {
  email: string;
}

/** The About page's details that stay out of the repository and the bundle. */
export class AboutService {
  constructor(private readonly contactEmail: string | undefined) {}

  contact(): Contact {
    if (this.contactEmail === undefined) {
      throw new ContactNotConfiguredError();
    }
    return { email: this.contactEmail };
  }
}
