import { createServerClient } from '@supabase/ssr';
import { cookies, headers } from 'next/headers';
import { userAgentHeader } from '@/lib/settings';

export async function createClient() {
  const cookieStore = await cookies();
  const requestHeaders = await headers();

  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      // So a login made here is recorded with the person's browser, not our server
      global: { headers: userAgentHeader(requestHeaders) },
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options)
            );
          } catch {
            // The `set` method was called from a Server Component.
            // This can be ignored if you have middleware refreshing sessions.
          }
        },
      },
    }
  );
}
