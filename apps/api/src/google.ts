import { HttpError } from './errors';

export type GoogleOAuthConfig = {
  clientId: string;
  clientSecret: string;
  authUrl: string;
  tokenUrl: string;
  userinfoUrl: string;
};

export type GoogleProfile = { sub: string; email: string; name: string };

/** URL of Google's consent screen (OpenID Connect: identity, email and name only). */
export function googleAuthorizeUrl(cfg: GoogleOAuthConfig, redirectUri: string, state: string): string {
  const url = new URL(cfg.authUrl);
  url.searchParams.set('client_id', cfg.clientId);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', 'openid email profile');
  url.searchParams.set('state', state);
  url.searchParams.set('prompt', 'select_account');
  return url.toString();
}

/**
 * Exchanges the authorization code server side (with the client secret) and reads the profile from
 * Google's userinfo endpoint. Nothing the browser sends is trusted beyond the one-time code.
 */
export async function fetchGoogleProfile(
  cfg: GoogleOAuthConfig,
  code: string,
  redirectUri: string,
  fetchImpl: typeof fetch = fetch,
): Promise<GoogleProfile> {
  const tokenRes = await fetchImpl(cfg.tokenUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: new URLSearchParams({
      code,
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
    }),
    signal: AbortSignal.timeout(15_000),
  });
  const token = (await tokenRes.json().catch(() => ({}))) as { access_token?: string };
  if (!tokenRes.ok || !token.access_token) throw new HttpError('bad_request', 'Google sign-in failed. Try again.');

  const infoRes = await fetchImpl(cfg.userinfoUrl, {
    headers: { authorization: `Bearer ${token.access_token}`, accept: 'application/json' },
    signal: AbortSignal.timeout(15_000),
  });
  const info = (await infoRes.json().catch(() => ({}))) as { sub?: string; email?: string; email_verified?: boolean | string; name?: string };
  if (!infoRes.ok || !info.sub || !info.email) throw new HttpError('bad_request', 'Google sign-in failed. Try again.');
  // Only addresses Google has verified may identify an account.
  if (info.email_verified !== true && info.email_verified !== 'true') {
    throw new HttpError('forbidden', 'Your Google account email is not verified.');
  }
  return { sub: info.sub, email: info.email.toLowerCase(), name: info.name?.trim() || info.email.split('@')[0]! };
}
