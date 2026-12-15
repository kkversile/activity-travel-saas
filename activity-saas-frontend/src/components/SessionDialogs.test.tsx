import { afterEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { api } from '../api';
import { SessionButton, SessionDialogs } from './SessionDialogs';

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); api.setToken(null); });

it('confirms remote sign out and keeps the current session', async () => {
  const now = new Date().toISOString();
  const here = { id:'mine', current:true, lastUsedAt:now, expiresAt:now, device:'Chrome · Windows', persistent:true };
  const other = { ...here, id:'other', current:false, device:'Firefox · Linux' };
  const request = vi.spyOn(api,'request').mockResolvedValueOnce([here,other]).mockResolvedValueOnce({count:1}).mockResolvedValueOnce([here]);
  render(<><SessionButton/><SessionDialogs/></>);
  fireEvent.click(screen.getByRole('button',{name:'Security & active sessions'}));
  expect(await screen.findByText('Current device')).toBeVisible();
  fireEvent.click(screen.getByRole('button',{name:'Sign out'}));
  expect(request).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button',{name:'Confirm sign out'}));
  await screen.findByText('Session signed out.');
  expect(request).toHaveBeenCalledWith('/auth/sessions/other/revoke',{method:'POST'});
  expect(screen.getByRole('button',{name:'Sign out of all other devices'})).toBeDisabled();
});

it('resumes a protected action only after successful fresh verification', async () => {
  const fetch = vi.fn().mockResolvedValueOnce(new Response(null,{status:403,headers:{'X-Voya-Auth':'verify'}}))
    .mockResolvedValueOnce(new Response('{"verified":true}')).mockResolvedValueOnce(new Response('{"saved":true}'));
  vi.stubGlobal('fetch',fetch);
  api.setToken('h.' + btoa(JSON.stringify({sid:'mine'})) + '.s');
  render(<SessionDialogs/>);
  const pending = api.request('/vendor/approved-profile/business',{method:'POST',body:'{}'});
  const dialog = within(await screen.findByRole('dialog',{name:'Confirm your password'}));
  expect(fetch).toHaveBeenCalledTimes(1);
  fireEvent.change(dialog.getByLabelText('Password'),{target:{value:'fixture value'}});
  fireEvent.click(dialog.getByRole('button',{name:'Verify and continue'}));
  await expect(pending).resolves.toEqual({saved:true});
  expect(fetch.mock.calls[1][0]).toMatch(/auth\/verify-password$/);
  expect(fetch.mock.calls[2][0]).toBe(fetch.mock.calls[0][0]);
  await waitFor(()=>expect(screen.queryByRole('dialog')).toBeNull());
});
