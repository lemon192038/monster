export interface Env {
  SUPABASE_URL: string;
  SUPABASE_ANON_KEY: string;
  SUPABASE_PUBLIC_URL?: string; // browser-facing Supabase URL when it differs from SUPABASE_URL
  SUPABASE_SERVICE_ROLE_KEY: string; // secret
  SUPABASE_JWT_SECRET?: string; // secret; when absent JWTs are verified with the project's JWKS
  TICKET_SECRET: string; // secret used to sign short-lived WebSocket tickets
  ALLOWED_ORIGINS?: string; // comma separated
  ENVIRONMENT?: string;
  AREA: DurableObjectNamespace;
  SOCIAL: DurableObjectNamespace;
  ASSETS_BUCKET?: R2Bucket;
}
