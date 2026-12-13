import { BadRequestException, NotFoundException } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { productToolUser } from './product-tool-user';

const staff = { sub: 'staff-1', role: UserRole.ADMIN, tenantId: null, email: 'admin@example.test' };

it('keeps vendors in their own tenant even when passed another vendor ID', async () => {
  const vendor = { ...staff, role: UserRole.VENDOR, tenantId: 'own' };
  expect(await productToolUser({} as never, vendor, 'different')).toBe(vendor);
});

it.each([UserRole.ADMIN, UserRole.SUPER_ADMIN])('scopes %s product tools to a verified vendor without replacing the actor', async role => {
  const findFirst = jest.fn().mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'vendor-1' });
  const prisma = { tenant: { findFirst } } as never;
  const actor = { ...staff, role };
  await expect(productToolUser(prisma, actor)).rejects.toThrow(BadRequestException);
  await expect(productToolUser(prisma, actor, 'invalid')).rejects.toThrow(NotFoundException);
  const scoped = await productToolUser(prisma, actor, 'vendor-1');
  expect(findFirst).toHaveBeenLastCalledWith({ where: { id: 'vendor-1', kind: 'VENDOR' }, select: { id: true } });
  expect(scoped).toEqual({ ...actor, tenantId: 'vendor-1' });
  expect(actor.tenantId).toBeNull();
});
