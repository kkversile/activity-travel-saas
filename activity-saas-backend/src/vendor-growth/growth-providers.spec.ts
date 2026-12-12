import { socialCallbackBase, storefrontBase } from './growth-providers';

describe('Voya public portal addresses', () => {
  afterEach(() => jest.restoreAllMocks());

  it('generates primary links on /voya and keeps an explicitly registered callback on /voya-new', () => {
    jest.replaceProperty(process, 'env', {
      ...process.env,
      VOYA_NEW_PUBLIC_URL: 'https://demo.dhisoft.in/voya/',
      VOYA_SOCIAL_CALLBACK_BASE_URL: 'https://demo.dhisoft.in/voya-new/',
    });
    expect(storefrontBase()).toBe('https://demo.dhisoft.in/voya');
    expect(socialCallbackBase()).toBe('https://demo.dhisoft.in/voya-new');
  });

  it('keeps the local acceptance base available and rejects invalid public destinations', () => {
    jest.replaceProperty(process, 'env', {
      ...process.env,
      NODE_ENV: 'test',
      DATABASE_URL: 'postgresql://test@127.0.0.1:55437/voya_new_local',
      VENDOR_GROWTH_TEST_ORIGIN: 'http://127.0.0.1:4767',
      VOYA_NEW_PUBLIC_URL: 'http://127.0.0.1:3307/voya-new',
    });
    expect(storefrontBase()).toBe('http://127.0.0.1:3307/voya-new');
    process.env.VOYA_NEW_PUBLIC_URL = 'https://demo.dhisoft.in/voya-old';
    expect(() => storefrontBase()).toThrow('VOYA_NEW_PUBLIC_URL');
  });
});
