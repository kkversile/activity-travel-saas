import { ServiceUnavailableException } from '@nestjs/common';

export function vendorPortalUrl() {
  const configured = process.env.VENDOR_PORTAL_URL?.trim();
  const fallback = process.env.CORS_ORIGINS?.split(',').map(value => value.trim()).find(Boolean)
    || (process.env.NODE_ENV === 'production' ? 'https://demo.dhisoft.in' : 'http://localhost:3007');
  const url = new URL(configured || fallback);
  if (!['http:', 'https:'].includes(url.protocol)) throw new ServiceUnavailableException('Vendor portal URL must use HTTP or HTTPS');
  if (!configured && process.env.NODE_ENV === 'production' && !url.pathname.replace(/\/+$/, '')) url.pathname = '/voya';
  url.search = '';
  url.hash = '';
  return url;
}

export function vendorSetupUrl() {
  const url = vendorPortalUrl();
  url.pathname = url.pathname.replace(/\/+$/, '') + '/';
  url.hash = 'vendor-setup';
  return url.toString();
}
