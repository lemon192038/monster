export interface Env {
  SUPABASE_URL: string;
  SUPABASE_ANON_KEY: string;
  SUPABASE_PUBLIC_URL?: string; // browser-facing Supabase URL when it differs from SUPABASE_URL
  SUPABASE_SERVICE_ROLE_KEY: string; // secret
  SUPABASE_JWT_SECRET?: string; // secret; when absent JWTs are verified with the project's JWKS
  TICKET_SECRET: string;
  ANTHROPIC_API_KEY?: string; // secret; enables the in-game assistant (menu 「AI」)
  ANTHROPIC_BASE_URL?: string; // optional API gateway; local tests point it at a stand-in server // secret used to sign short-lived WebSocket tickets
  ALLOWED_ORIGINS?: string; // comma separated
  ENVIRONMENT?: string;
  DO_LOCATION_HINT?: string; // e.g. "apac": where new rooms and the hub are created
  DO_GENERATION?: string; // name prefix of rooms and the hub; change to recreate them elsewhere
  AREA: DurableObjectNamespace;
  SOCIAL: DurableObjectNamespace;
  ASSETS_BUCKET?: R2Bucket;
}
