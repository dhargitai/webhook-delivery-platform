/// <reference types="vite/client" />

/** The VITE_* settings the dashboard reads, inlined by Vite at build time. */
interface ImportMetaEnv {
  readonly VITE_API_URL?: string;
  readonly VITE_GATEWAY_URL?: string;
}
