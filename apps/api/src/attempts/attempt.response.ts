import type { AttemptView } from '@wdp/core';

/** A page of the delivery log; `next_cursor` is null on the last page. */
export interface AttemptPageResponse {
  data: AttemptView[];
  next_cursor: string | null;
  has_more: boolean;
}
