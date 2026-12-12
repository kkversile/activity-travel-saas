import { hash } from 'bcryptjs';
import { AuthService } from './auth.service';
import { JwtAuthGuard } from './jwt-auth.guard';

describe('Demo staff password login', () => {
  const original = process.env;
  const address = '192.0.2.10';
  const request = {
    socket: { remoteAddress: '127.0.0.1' },
    headers: { 'x-real-ip': address, authorization: 'Bearer test' },
  };
  beforeEach(() => {
    process.env = { ...original, PORT: '4417', VOYA_DEMO_STAFF_IP: address,
      VOYA_DEMO_ADMIN_ID: 'demo-admin', VOYA_DEMO_SUPER_ADMIN_ID: 'demo-super' };
  });
  afterEach(() => { process.env = original; });

  it.each([['ADMIN', 'demo-admin'], ['SUPER_ADMIN', 'demo-super']])(
    'checks the password and binds the %s session to the configured account and network', async (role, id) => {
      const credentials = { email: 'demo@example.invalid', password: 'fixture-password' };
      const user = { id, role, active: true, email: credentials.email, passwordHash: await hash(credentials.password, 4) };
      const db = { user: { findUnique: jest.fn().mockResolvedValue(user), update: jest.fn() } };
      const jwt = { signAsync: jest.fn().mockResolvedValue('test'), verifyAsync: jest.fn() };
      const staff = { start: jest.fn().mockResolvedValue({ staffChallenge: {} }) };
      const auth = new AuthService(db as any, jwt as any, staff as any);
      const guard = new JwtAuthGuard(jwt as any, db as any);
      const context = { switchToHttp: () => ({ getRequest: () => ({ ...request }) }) } as any;
      await expect(auth.login({ ...credentials, password: 'invalid' }, request)).rejects.toMatchObject({status:401});
      await expect(auth.login(credentials, request)).resolves.toMatchObject({accessToken:'test'});
      expect(staff.start).not.toHaveBeenCalled();
      const claims = jwt.signAsync.mock.calls[0][0];
      expect(claims.demoStaff).toBe(true);
      jwt.verifyAsync.mockResolvedValue(claims);
      await expect(guard.canActivate(context)).resolves.toBe(true);
      jwt.verifyAsync.mockResolvedValueOnce({ ...claims, demoStaff: undefined });
      await expect(guard.canActivate(context)).rejects.toMatchObject({status:401});
      const challenge = {staffChallenge:{}};
      await expect(auth.login(credentials, { ...request, socket: {remoteAddress:'192.0.2.11'} })).resolves.toEqual(challenge);
      await expect(auth.login(credentials, { ...request, headers: {'x-real-ip':'192.0.2.11','x-forwarded-for':address} })).resolves.toEqual(challenge);
      db.user.findUnique.mockResolvedValueOnce({ ...user, id: 'another-user' });
      await expect(auth.login(credentials, request)).resolves.toEqual(challenge);
      delete process.env.VOYA_DEMO_STAFF_IP;
      await expect(auth.login(credentials, request)).resolves.toEqual(challenge);
      await expect(guard.canActivate(context)).rejects.toMatchObject({status:401});
    },
  );
});
