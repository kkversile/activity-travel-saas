import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../common/auth.types';
import type { PrismaService } from '../prisma/prisma.service';

const action = 'ADMIN_VENDOR_NOTE';
const pageSize = 20;
const noteSelect = { id: true, createdAt: true, reason: true, metadata: true } satisfies Prisma.AuditLogSelect;
type NoteRow = Prisma.AuditLogGetPayload<{ select: typeof noteSelect }>;

const noteScope = (tenantId: string) => ({ action, entityType: 'Tenant', entityId: tenantId, tenantId });

function noteView(note: NoteRow) {
  const metadata = note.metadata as { authorName?: string } | null;
  return { id: note.id, createdAt: note.createdAt, note: note.reason || '', authorName: metadata?.authorName || 'Voya staff' };
}

export async function listVendorStaffNotes(db: PrismaService, tenantId: string, before?: string) {
  const vendor = await db.tenant.findFirst({ where: { id: tenantId, kind: 'VENDOR' }, select: { id: true } });
  if (!vendor) throw new NotFoundException('Vendor not found.');
  const scope = noteScope(tenantId);
  const cursor = before ? await db.auditLog.findFirst({ where: { ...scope, id: before }, select: { id: true, createdAt: true } }) : null;
  if (before && !cursor) throw new BadRequestException('This note cursor is unavailable for the vendor.');
  const rows = await db.auditLog.findMany({
    where: { ...scope, ...(cursor && { OR: [
      { createdAt: { lt: cursor.createdAt } },
      { createdAt: cursor.createdAt, id: { lt: cursor.id } },
    ] }) },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: pageSize + 1, select: noteSelect,
  });
  const items = rows.slice(0, pageSize).map(noteView);
  return { items, nextBefore: rows.length > pageSize ? items.at(-1)!.id : null };
}

export async function addVendorStaffNote(db: PrismaService, audit: AuditService, actor: AuthUser, tenantId: string,
  input: { note: string; requestId: string },
) {
  const reason = input.note.trim();
  if (!reason || reason.length > 2000) throw new BadRequestException('Enter a vendor note of up to 2,000 characters.');
  return db.$transaction(async tx => {
    const [vendor] = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM "Tenant" WHERE id = ${tenantId} AND kind = 'VENDOR' FOR UPDATE
    `;
    if (!vendor) throw new NotFoundException('Vendor not found.');
    const scope = noteScope(tenantId);
    const prior = await tx.auditLog.findFirst({
      where: { ...scope, actorId: actor.sub, metadata: { path: ['requestId'], equals: input.requestId } },
      select: noteSelect,
    });
    if (prior) {
      if (prior.reason !== reason) throw new ConflictException('This request already saved a different vendor note.');
      return noteView(prior);
    }
    const row = await audit.write(tx, {
      ...scope, actor, reason, metadata: { requestId: input.requestId, authorName: actor.fullName?.trim() || 'Voya staff' },
    });
    return noteView(row);
  });
}
