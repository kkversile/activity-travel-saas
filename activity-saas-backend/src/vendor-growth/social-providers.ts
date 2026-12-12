import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { SocialProvider } from '@prisma/client';
import { createHash, randomBytes } from 'node:crypto';
import { growthTestOrigin, ProviderFailure, providerJson, socialCallbackBase } from './growth-providers';

export type Credentials = { access: string; refresh?: string; expiresAt?: number };
export type SocialTarget = { id: string; name: string; credentials: Credentials };
type Token = { access_token: string; refresh_token?: string; expires_in?: number };
type SocialMedia = { mime: string; url?: string; buffer?: Buffer };
const graph = () => 'https://graph.facebook.com/' + (process.env.VOYA_META_GRAPH_VERSION || 'v26.0');
const google = 'https://oauth2.googleapis.com/token';
const metaProvider = (provider: SocialProvider) => provider === 'FACEBOOK' || provider === 'INSTAGRAM';
const accountId = (value: string) => {
  if (!/^[a-zA-Z0-9_-]+$/.test(value)) throw new ProviderFailure(400, 'The provider returned an unsupported account.');
  return value;
};
const withQuery = (url: string, values: Record<string, string>) => {
  const target = new URL(url);
  for (const [key, value] of Object.entries(values)) target.searchParams.set(key, value);
  return target;
};
const tokenHeaders = (token: string) => ({ Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' });
const form = (values: Record<string, string>) => ({ method: 'POST', body: new URLSearchParams(values), headers: {
  'Content-Type': 'application/x-www-form-urlencoded',
} });

@Injectable()
export class SocialProviders {
  configured(provider: SocialProvider) {
    if (growthTestOrigin()) return true;
    if (provider === 'YOUTUBE' && process.env.VOYA_YOUTUBE_PUBLIC_UPLOADS !== 'true') return false;
    return Boolean(metaProvider(provider) ? process.env.VOYA_META_APP_ID && process.env.VOYA_META_APP_SECRET
      : process.env.VOYA_GOOGLE_CLIENT_ID && process.env.VOYA_GOOGLE_CLIENT_SECRET);
  }

  private config(provider: SocialProvider) {
    if (!this.configured(provider)) throw new ServiceUnavailableException('This social provider is awaiting configuration.');
    const fixture = growthTestOrigin();
    const meta = metaProvider(provider);
    const clientId = fixture ? 'fixture-client' : meta ? process.env.VOYA_META_APP_ID! : process.env.VOYA_GOOGLE_CLIENT_ID!;
    const clientSecret = fixture ? 'fixture-secret' : meta ? process.env.VOYA_META_APP_SECRET! : process.env.VOYA_GOOGLE_CLIENT_SECRET!;
    const redirect = socialCallbackBase() + '/api/vendor/social/oauth/' + provider + '/callback';
    return { fixture, meta, clientId, clientSecret, redirect };
  }

  authorize(provider: SocialProvider, state: string) {
    const { fixture, meta, clientId, redirect } = this.config(provider);
    const verifier = !meta ? randomBytes(32).toString('base64url') : undefined;
    const scopes = provider === 'FACEBOOK' ? ['pages_show_list', 'pages_read_engagement', 'pages_manage_posts']
      : provider === 'INSTAGRAM' ? ['pages_show_list', 'pages_read_engagement', 'instagram_basic', 'instagram_content_publish']
      : provider === 'GOOGLE_BUSINESS' ? ['https://www.googleapis.com/auth/business.manage']
      : ['https://www.googleapis.com/auth/youtube.upload', 'https://www.googleapis.com/auth/youtube.readonly'];
    const origin = fixture ? fixture + '/social/authorize' : meta
      ? 'https://www.facebook.com/' + (process.env.VOYA_META_GRAPH_VERSION || 'v26.0') + '/dialog/oauth'
      : 'https://accounts.google.com/o/oauth2/v2/auth';
    return { verifier, url: withQuery(origin, { client_id: clientId, redirect_uri: redirect, response_type: 'code',
      state, scope: scopes.join(meta ? ',' : ' '), ...(verifier ? { code_challenge: createHash('sha256').update(verifier).digest('base64url'),
        code_challenge_method: 'S256', access_type: 'offline', prompt: 'consent' } : {}),
      ...(fixture && { provider }),
    }).href };
  }

  async targets(provider: SocialProvider, code: string, verifier?: string): Promise<SocialTarget[]> {
    const { fixture, meta, clientId, clientSecret, redirect } = this.config(provider);
    if (fixture) return providerJson<SocialTarget[]>(fixture + '/social/targets', { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ provider, code, redirect, verifier }),
    }, 'Social fixture');
    const parameters = { client_id: clientId, client_secret: clientSecret, redirect_uri: redirect, code };
    if (meta) {
      const login = await providerJson<Token>(withQuery(graph() + '/oauth/access_token', parameters), {}, 'Meta');
      const user = await providerJson<Token>(withQuery(graph() + '/oauth/access_token', { client_id: clientId,
        client_secret: clientSecret, grant_type: 'fb_exchange_token', fb_exchange_token: login.access_token }), {}, 'Meta');
      const pages = await providerJson<{ data: { id: string; name: string; tasks: string[]; access_token: string;
        instagram_business_account?: { id: string; username: string } }[] }>(withQuery(graph() + '/me/accounts', {
        fields: 'id,name,tasks,access_token,instagram_business_account{id,username}', limit: '100',
      }), { headers: tokenHeaders(user.access_token) }, 'Meta');
      return pages.data.filter(page => page.access_token && page.tasks?.some(task => task === 'CREATE_CONTENT' || task === 'MANAGE'))
        .flatMap(page => provider === 'FACEBOOK' ? [{ id: accountId(page.id), name: page.name, credentials: { access: page.access_token } }]
          : page.instagram_business_account ? [{ id: accountId(page.instagram_business_account.id),
            name: '@' + page.instagram_business_account.username, credentials: { access: page.access_token } }] : []);
    }
    const googleToken = await providerJson<Token>(google, form({ ...parameters, grant_type: 'authorization_code',
      ...(verifier && { code_verifier: verifier }) }), 'Google');
    if (!googleToken.refresh_token) throw new ProviderFailure(400, 'Google did not grant offline access. Reconnect and approve access.');
    const credentials = { access: googleToken.access_token, refresh: googleToken.refresh_token,
      expiresAt: Date.now() + (googleToken.expires_in ?? 3600) * 1000 };
    const init = { headers: tokenHeaders(credentials.access) };
    if (provider === 'YOUTUBE') {
      const channels = await providerJson<{ items: { id: string; snippet: { title: string } }[] }>(
        'https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true', init, 'YouTube');
      return (channels.items || []).map(channel => ({ id: accountId(channel.id), name: channel.snippet.title, credentials }));
    }
    const accounts = await providerJson<{ accounts: { name: string }[] }>('https://mybusinessaccountmanagement.googleapis.com/v1/accounts', init, 'Google Business Profile');
    const targets: SocialTarget[] = [];
    for (const account of (accounts.accounts || []).slice(0, 30)) {
      if (!/^accounts\/[0-9]+$/.test(account.name)) continue;
      const locations = await providerJson<{ locations: { name: string; title: string }[] }>(
        'https://mybusinessbusinessinformation.googleapis.com/v1/' + account.name + '/locations?readMask=name,title&pageSize=100', init, 'Google Business Profile');
      for (const location of locations.locations || []) {
        if (/^locations\/[0-9]+$/.test(location.name)) targets.push({ id: account.name + '/' + location.name, name: location.title, credentials });
      }
    }
    return targets;
  }

  private async refresh(provider: SocialProvider, credentials: Credentials) {
    if (!credentials.refresh || (credentials.expiresAt ?? Number.MAX_SAFE_INTEGER) > Date.now() + 120_000) return credentials;
    const { clientId, clientSecret } = this.config(provider);
    const result = await providerJson<Token>(google, form({ grant_type: 'refresh_token', refresh_token: credentials.refresh,
      client_id: clientId, client_secret: clientSecret }), 'Google authorization');
    return { access: result.access_token, refresh: result.refresh_token ?? credentials.refresh,
      expiresAt: Date.now() + (result.expires_in ?? 3600) * 1000 };
  }

  async publish(provider: SocialProvider, target: string, stored: Credentials, caption: string, media?: SocialMedia) {
    const { fixture } = this.config(provider);
    if (fixture) {
      const result = await providerJson<{ id: string }>(fixture + '/social/publish', { method: 'POST',
        headers: tokenHeaders(stored.access), body: JSON.stringify({ provider, target, caption, mime: media?.mime }),
      }, 'Social fixture');
      return { id: result.id, credentials: stored };
    }
    const credentials = await this.refresh(provider, stored);
    const headers = tokenHeaders(credentials.access);
    const send = <T>(url: string, body: object) => providerJson<T>(url, { method: 'POST', headers, body: JSON.stringify(body) }, provider);
    if (provider === 'FACEBOOK') {
      const path = graph() + '/' + accountId(target);
      const row = media?.url ? await send<{ post_id?: string; id: string }>(path + '/photos', { url: media.url, caption })
        : await send<{ id: string; post_id?: string }>(path + '/feed', { message: caption });
      return { id: row.post_id || row.id, credentials };
    }
    if (provider === 'INSTAGRAM') {
      if (!media?.url || media.mime !== 'image/jpeg') throw new ProviderFailure(400, 'Instagram requires a JPEG image.');
      const path = graph() + '/' + accountId(target);
      const creation = await send<{ id: string }>(path + '/media', { image_url: media.url, caption });
      const row = await send<{ id: string }>(path + '/media_publish', { creation_id: creation.id });
      return { id: row.id, credentials };
    }
    if (provider === 'GOOGLE_BUSINESS') {
      if (!/^accounts\/[0-9]+\/locations\/[0-9]+$/.test(target)) throw new ProviderFailure(400, 'The Google location is invalid.');
      const row = await send<{ name: string }>('https://mybusiness.googleapis.com/v4/' + target + '/localPosts', {
        languageCode: 'en', summary: caption, topicType: 'STANDARD', ...(media?.url ? { media: [{ mediaFormat: 'PHOTO', sourceUrl: media.url }] } : {}),
      });
      return { id: row.name, credentials };
    }
    if (!media?.buffer || media.mime !== 'video/mp4') throw new ProviderFailure(400, 'YouTube requires an MP4 video.');
    const boundary = 'voya_' + randomBytes(18).toString('hex');
    const payload = Buffer.concat([
      Buffer.from('--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' +
        JSON.stringify({ snippet: { title: caption.split('\n')[0].slice(0, 100), description: caption, categoryId: '19' },
          status: { privacyStatus: 'public', selfDeclaredMadeForKids: false } }) +
        '\r\n--' + boundary + '\r\nContent-Type: video/mp4\r\n\r\n'),
      media.buffer, Buffer.from('\r\n--' + boundary + '--\r\n'),
    ]);
    const row = await providerJson<{ id: string; status: { privacyStatus: string } }>(
      'https://www.googleapis.com/upload/youtube/v3/videos?part=snippet,status&uploadType=multipart',
      { method: 'POST', headers: { ...headers, 'Content-Type': 'multipart/related; boundary=' + boundary }, body: new Uint8Array(payload) }, 'YouTube');
    return { id: row.id, credentials, ...(row.status.privacyStatus !== 'public' && { review: 'YouTube received the upload but returned private visibility.' }) };
  }
}
