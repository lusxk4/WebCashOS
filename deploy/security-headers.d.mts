export declare const DEFAULT_SUPABASE_ORIGIN: string
export declare function contentSecurityPolicy(supabaseOrigin?: string): string
export declare function securityHeaders(supabaseOrigin?: string): Record<string, string>
export declare const CACHE_RULES: { source: string; netlify: string; value: string }[]
