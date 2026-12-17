import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { ProductRevisionStatus, ProductStatus, ProductType, UserRole, VariantStatus } from '@prisma/client';
import { ArchiveVariantDto, CreateProductDraftDto, CreateProductRevisionDto, ProductRevisionDto, UpdateProductRevisionDto, UpdateVariantDto } from './catalogue.dto';
import { CatalogueService, sourcePayloadForRole } from './catalogue.service';
import { attachCatalogueTestOutletAccess } from './catalogue-test-outlet-access';

const vendor = { sub: 'u1', email: 'vendor@test', role: UserRole.VENDOR, tenantId: 't1' } as any;
const admin = { sub: 'a1', email: 'admin@test', role: UserRole.SUPER_ADMIN, tenantId: null } as any;
const baseRevision = { id: 'r1', productId: 'p1', versionNumber: 1, status: ProductRevisionStatus.DRAFT, productName: 'Test', type: ProductType.ACTIVITY, subType: 'TOUR', description: 'Description', media: [], faqs: [], sourcePayload: null } as any;

function make() {
  const tx: any = { productRevision: { findFirst: jest.fn(), findUnique: jest.fn(), update: jest.fn(), updateMany: jest.fn(), create: jest.fn(), aggregate: jest.fn().mockResolvedValue({ _max: { versionNumber: 2 } }), findUniqueOrThrow: jest.fn() }, productMedia: { create: jest.fn(), findFirst: jest.fn(), update: jest.fn(), createMany: jest.fn(), aggregate: jest.fn().mockResolvedValue({ _max: { rank: 0 } }) }, fileAsset: { create: jest.fn() }, productVariant: { updateMany: jest.fn(), findUniqueOrThrow: jest.fn() }, product: { update: jest.fn(), findUniqueOrThrow: jest.fn() }, $queryRaw: jest.fn() };
  const prisma: any = { productRevision: { findFirst: jest.fn(), findFirstOrThrow: jest.fn() }, productMedia: { create: jest.fn() }, fileAsset: { findFirst: jest.fn() }, productVariant: { findFirst: jest.fn() }, product: { findFirst: jest.fn().mockResolvedValue({ id: 'p1', tenantId: 't1' }) }, $transaction: jest.fn((cb: any) => cb(tx)) };
  tx.productLocationVerification = { updateMany: jest.fn() };
  const storage: any = { save: jest.fn().mockResolvedValue({ storageKey: 'product-media/x.png', sizeBytes: 10 }), remove: jest.fn() };
  const audit: any = { write: jest.fn() }; const outbox: any = { enqueue: jest.fn() }; const catalogueEmail: any = { notifyAdminEdited: jest.fn().mockResolvedValue(undefined) };
  const catalogue = attachCatalogueTestOutletAccess(new CatalogueService(prisma, audit, outbox, storage, undefined, undefined, undefined, undefined, undefined, undefined, catalogueEmail));
  return { service: catalogue, prisma, tx, storage, audit, outbox, catalogueEmail };
}

describe('Catalogue revision privacy', () => {
  const staffSettings = {
    channels: ['WEBSITE_APP'], internalNote: 'Private instructions', rankingBoost: 'PLUS_ONE',
    marginOverride: 'CUSTOM_RULE', approvalMode: 'SEND_TO_QC',
  };
  const notice = { editedByAdmin: true, lastEditedAt: '2026-06-01T00:00:00Z', lastEditedByName: 'Ops' };
  const revision = {
    ...baseRevision, channels: staffSettings.channels, highlightedPriority: 1, rank: 2,
    sourcePayload: {
      meetingPinConfirmed: true, admin: staffSettings,
      adminEdit: { ...notice, lastEditedById: 'operator', changedFields: ['admin.internalNote'] },
    },
    media: [{ id: 'photo', rank: 1 }],
  };

  function expectVendorRevision(value: any) {
    expect(value.sourcePayload).toEqual({ meetingPinConfirmed: true, adminEdit: notice });
    expect(value).not.toHaveProperty('channels');
    expect(value).not.toHaveProperty('highlightedPriority');
    expect(value).not.toHaveProperty('rank');
    expect(value.media).toEqual(revision.media);
  }

  it('filters both current and historical revisions in the catalogue and details, preserving staff reads', async () => {
    const { prisma, service } = make();
    const product = {
      id: 'p1', tenantId: 't1', currentRevision: { ...revision, id: 'live', status: 'PUBLISHED' },
      revisions: [revision, { ...revision, id: 'past', status: 'SUPERSEDED' }], variants: [],
    };
    prisma.product.findMany = jest.fn().mockResolvedValue([product]);
    prisma.product.findFirstOrThrow = jest.fn().mockResolvedValue(product);
    const [listed] = await service.list(vendor, {});
    const detail = await service.get(vendor, product.id);
    for (const result of [listed, detail]) {
      expectVendorRevision(result.currentRevision);
      expect(result.revisions).toHaveLength(2);
      result.revisions.forEach(expectVendorRevision);
    }
    for (const role of [UserRole.ADMIN, UserRole.SUPER_ADMIN]) {
      const full = await service.get({ ...admin, role }, product.id);
      expect(full.currentRevision.sourcePayload.admin).toEqual(staffSettings);
      expect(full.revisions[0].channels).toEqual(['WEBSITE_APP']);
    }
  });

  it('keeps hidden settings in storage when the vendor editor sends empty channels or replacement metadata', async () => {
    const { service, prisma, tx } = make();
    prisma.productRevision.findFirst.mockResolvedValue(revision);
    tx.productRevision.findUnique.mockResolvedValue(revision);
    tx.productRevision.update.mockImplementation(({ data }: any) => Promise.resolve({ ...revision, ...data }));
    const saved = await service.updateRevision(vendor, revision.id, {
      description: 'Edited', channels: [], rank: 10, highlightedPriority: 8,
      sourcePayload: { meetingPinConfirmed: true, admin: { internalNote: 'Overwrite' }, adminEdit: {} },
    });
    expectVendorRevision(saved);
    expect(tx.productRevision.update.mock.calls[0][0].data).toEqual({
      description: 'Edited', sourcePayload: revision.sourcePayload,
    });
  });

  it('filters responses from opening a working revision, submitting it and withdrawing it', async () => {
    const { service, tx } = make();
    tx.productRevision.findFirst.mockResolvedValue(revision);
    expectVendorRevision(await service.createRevision(vendor, 'p1'));
    tx.productRevision.updateMany.mockResolvedValue({ count: 1 });
    const submitted = { ...revision, status: ProductRevisionStatus.UNDER_REVIEW };
    tx.productRevision.findUniqueOrThrow.mockResolvedValueOnce(submitted).mockResolvedValueOnce(revision);
    expectVendorRevision(await service.submitRevision(vendor, revision.id));
    tx.productRevision.findFirst.mockResolvedValue(submitted);
    expectVendorRevision(await service.withdrawRevision(vendor, revision.id));
  });
});

function photoFixture(width = 1500, height = 1000) {
  const buffer = Buffer.alloc(1024 * 1024);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buffer);
  buffer.writeUInt32BE(width, 16);
  buffer.writeUInt32BE(height, 20);
  return { buffer, size: buffer.length, originalname: 'activity.png' };
}

describe('Phase 2.2 revision and media immutability', () => {
  it('strips Admin-only product metadata from vendor-created products', () => { const submitted = { admin: { rankingBoost: 'PLUS_TWO' }, adminEdit: { editedByAdmin: true, lastEditedByName: 'Spoofed' }, prototype: { durationValue: '3' } }; expect(sourcePayloadForRole(UserRole.VENDOR, submitted)).toEqual({ prototype: { durationValue: '3' } }); expect(sourcePayloadForRole(UserRole.ADMIN, submitted)).toEqual(submitted); });
  it('updates a DRAFT revision under a row lock and audits the result', async () => { const s = make(); s.prisma.productRevision.findFirst.mockResolvedValue(baseRevision); s.tx.productRevision.findUnique.mockResolvedValue(baseRevision); s.tx.productRevision.update.mockResolvedValue({ ...baseRevision, description: 'Updated' }); await expect(s.service.updateRevision(vendor, 'r1', { description: 'Updated' } as any)).resolves.toMatchObject({ description: 'Updated' }); expect(s.tx.$queryRaw).toHaveBeenCalled(); expect(s.tx.productRevision.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'r1' } })); expect(s.audit.write).toHaveBeenCalled(); });
  it('clears a saved location and its verification together when the revision update gives nulls', async () => {
    const s = make();
    const current = { ...baseRevision, meetingPoint: 'Main gate', address: 'Munnar bus stand', lat: 10.07288, lon: 77.062019 };
    const blankLocation = { meetingPoint: null, address: null, lat: null, lon: null };
    const update = plainToInstance(UpdateProductRevisionDto, blankLocation);
    await expect(validate(update)).resolves.toEqual([]);
    s.prisma.productRevision.findFirst.mockResolvedValue(current);
    s.tx.productRevision.findUnique.mockResolvedValue(current);
    s.tx.productRevision.update.mockImplementation(({ data }: any) => Promise.resolve({ ...current, ...data }));
    await expect(s.service.updateRevision(vendor, 'r1', update)).resolves.toMatchObject(blankLocation);
    expect(s.tx.productLocationVerification.updateMany).toHaveBeenCalledWith({
      where: { productRevisionId: 'r1' },
      data: { ...blankLocation, provider: null, providerPlaceId: null, sourceUrl: null, verifiedAt: null },
    });
  });
  it('prevents vendor revision edits from replacing Admin ranking metadata', async () => { const s = make(); const current = { ...baseRevision, sourcePayload: { admin: { rankingBoost: 'PLUS_TWO' }, prototype: { followItinerary: true } } }; s.prisma.productRevision.findFirst.mockResolvedValue(current); s.tx.productRevision.findUnique.mockResolvedValue(current); s.tx.productRevision.update.mockImplementation(({ data }: any) => Promise.resolve({ ...current, ...data })); await s.service.updateRevision(vendor, 'r1', { sourcePayload: { admin: { rankingBoost: 'NONE' }, prototype: { followItinerary: false } } } as any); expect(s.tx.productRevision.update).toHaveBeenCalledWith(expect.objectContaining({ data: { sourcePayload: { admin: { rankingBoost: 'PLUS_TWO' }, prototype: { followItinerary: false } } } })); });
  it('preserves the trusted Admin edit marker when a vendor saves revision metadata', async () => {
    const s = make();
    const current = { ...baseRevision, sourcePayload: { adminEdit: { editedByAdmin: true, lastEditedByName: 'Ops Admin' }, prototype: { followItinerary: true } } };
    s.prisma.productRevision.findFirst.mockResolvedValue(current);
    s.tx.productRevision.findUnique.mockResolvedValue(current);
    s.tx.productRevision.update.mockImplementation(({ data }: any) => Promise.resolve({ ...current, ...data }));
    await s.service.updateRevision(vendor, 'r1', { sourcePayload: { adminEdit: { editedByAdmin: false }, prototype: { followItinerary: false } } } as any);
    expect(s.tx.productRevision.update).toHaveBeenCalledWith(expect.objectContaining({ data: { sourcePayload: { adminEdit: { editedByAdmin: true, lastEditedByName: 'Ops Admin' }, prototype: { followItinerary: false } } } }));
  });
  it('detects Admin changes stored only inside product source payloads', async () => {
    const s = make();
    const standardAdmin = { sub: 'admin-1', email: 'admin@test', fullName: 'Ops Admin', role: UserRole.ADMIN, tenantId: null } as any;
    const current = { ...baseRevision, tenantId: 't1', sourcePayload: { prototype: { durationValue: '2', durationUnit: 'hours' } } };
    s.prisma.productRevision.findFirst.mockResolvedValue({ product: { tenantId: 't1' } });
    s.tx.productRevision.findUnique.mockResolvedValue(current);
    s.tx.productRevision.update.mockImplementation(({ data }: any) => Promise.resolve({ ...current, ...data }));
    await s.service.updateRevision(standardAdmin, 'r1', { sourcePayload: { prototype: { durationValue: '3', durationUnit: 'hours' } } } as any);
    expect(s.audit.write).toHaveBeenCalledWith(s.tx, expect.objectContaining({ action: 'PRODUCT_REVISION_ADMIN_EDITED', metadata: expect.objectContaining({ changedFields: ['sourcePayload.prototype.durationValue'] }) }));
    expect(s.catalogueEmail.notifyAdminEdited).toHaveBeenCalledWith('r1', 'Ops Admin');
  });
  it('tags, audits, queues notification for, and emails a vendor after normal Admin content edits', async () => {
    const s = make();
    const standardAdmin = { sub: 'admin-1', email: 'admin@test', fullName: 'Ops Admin', role: UserRole.ADMIN, tenantId: null } as any;
    const current = { ...baseRevision, tenantId: 't1', description: 'Original description', sourcePayload: { prototype: { followItinerary: true } } };
    s.prisma.productRevision.findFirst.mockResolvedValue({ product: { tenantId: 't1' } });
    s.tx.productRevision.findUnique.mockResolvedValue(current);
    s.tx.productRevision.update.mockImplementation(({ data }: any) => Promise.resolve({ ...current, ...data }));
    await expect(s.service.updateRevision(standardAdmin, 'r1', { description: 'Admin corrected description' } as any)).resolves.toMatchObject({ description: 'Admin corrected description', sourcePayload: expect.objectContaining({ adminEdit: expect.objectContaining({ editedByAdmin: true, lastEditedById: 'admin-1', lastEditedByName: 'Ops Admin' }) }) });
    expect(s.audit.write).toHaveBeenCalledWith(s.tx, expect.objectContaining({ action: 'PRODUCT_REVISION_ADMIN_EDITED', metadata: { editedByAdmin: true, changedFields: ['description'] } }));
    expect(s.outbox.enqueue).toHaveBeenCalledWith(s.tx, expect.objectContaining({ tenantId: 't1', eventType: 'PRODUCT_ADMIN_EDITED', payload: expect.objectContaining({ productId: 'p1', revisionId: 'r1', editorId: 'admin-1', changedFields: ['description'] }) }));
    expect(s.catalogueEmail.notifyAdminEdited).toHaveBeenCalledWith('r1', 'Ops Admin');
  });
  it('tags and notifies the vendor when an Admin edits revision media', async () => {
    const s = make();
    const standardAdmin = { sub: 'admin-1', email: 'admin@test', fullName: 'Ops Admin', role: UserRole.ADMIN, tenantId: null } as any;
    s.prisma.productRevision.findFirst.mockResolvedValue({ ...baseRevision, product: { tenantId: 't1' } });
    s.tx.productRevision.findFirst.mockResolvedValue(baseRevision);
    s.tx.productRevision.findUnique.mockResolvedValue({ ...baseRevision, product: { tenantId: 't1' }, sourcePayload: null });
    s.tx.productMedia.create.mockResolvedValue({ id: 'm1', revisionId: 'r1', kind: 'VIDEO' });
    await expect(s.service.addMedia(standardAdmin, 'r1', { kind: 'VIDEO', externalUrl: 'https://example.com/video' } as any)).resolves.toMatchObject({ id: 'm1' });
    expect(s.tx.productRevision.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'r1' }, data: { sourcePayload: expect.objectContaining({ adminEdit: expect.objectContaining({ editedByAdmin: true, lastEditedByName: 'Ops Admin', changedFields: ['photos.m1'] }) }) } }));
    expect(s.audit.write).toHaveBeenCalledWith(s.tx, expect.objectContaining({ action: 'PRODUCT_ADMIN_EDITED', entityId: 'r1' }));
    expect(s.outbox.enqueue).toHaveBeenCalledWith(s.tx, expect.objectContaining({ eventType: 'PRODUCT_ADMIN_EDITED', aggregateId: 'r1' }));
    expect(s.catalogueEmail.notifyAdminEdited).toHaveBeenCalledWith('r1', 'Ops Admin');
  });
  it('rejects an update when submit wins before the row lock is released', async () => { const s = make(); s.prisma.productRevision.findFirst.mockResolvedValue({ ...baseRevision, status: ProductRevisionStatus.DRAFT }); s.tx.productRevision.findUnique.mockResolvedValue({ ...baseRevision, status: ProductRevisionStatus.UNDER_REVIEW }); await expect(s.service.updateRevision(vendor, 'r1', { description: 'stale' } as any)).rejects.toMatchObject({ status: 409 }); expect(s.tx.productRevision.update).not.toHaveBeenCalled(); });
  it.each([ProductRevisionStatus.UNDER_REVIEW, ProductRevisionStatus.REJECTED, ProductRevisionStatus.PUBLISHED, ProductRevisionStatus.SUPERSEDED])('blocks external media on %s revisions', async (status) => { const s = make(); s.prisma.productRevision.findFirst.mockResolvedValue({ ...baseRevision, status }); await expect(s.service.addMedia(vendor, 'r1', { kind: 'IMAGE', externalUrl: 'https://example.com/a.jpg' })).rejects.toMatchObject({ status: 409 }); expect(s.tx.productMedia.create).not.toHaveBeenCalled(); });
  it.each([ProductRevisionStatus.UNDER_REVIEW, ProductRevisionStatus.REJECTED, ProductRevisionStatus.PUBLISHED])('blocks media archive on %s revisions', async (status) => { const s = make(); s.prisma.productRevision.findFirst.mockResolvedValue({ ...baseRevision, status }); await expect(s.service.archiveMedia(vendor, 'r1', 'm1')).rejects.toMatchObject({ status: 409 }); expect(s.tx.productMedia.update).not.toHaveBeenCalled(); });
  it('rejects unverified external images on DRAFT revisions', async () => { const s = make(); s.prisma.productRevision.findFirst.mockResolvedValue(baseRevision); await expect(s.service.addMedia(vendor, 'r1', { kind: 'IMAGE', externalUrl: 'https://example.com/a.jpg' })).rejects.toMatchObject({ status: 409 }); expect(s.tx.productMedia.create).not.toHaveBeenCalled(); });
  it('imports a selected cover first and keeps existing media without duplicates', async () => {
    const s = make();
    s.prisma.productRevision.findFirst.mockResolvedValue(baseRevision);
    s.tx.productRevision.findFirst.mockResolvedValue(baseRevision);
    const existing = { id: 'old', sourceUrl: 'https://commons.wikimedia.org/wiki/File:old.jpg', rank: 1 };
    s.tx.productMedia.findMany = jest.fn().mockResolvedValue([existing]);
    s.tx.fileAsset.create.mockResolvedValue({id: 'asset'});
    s.tx.productMedia.create.mockResolvedValue({id: 'new', rank: 2});
    s.storage.save.mockResolvedValueOnce({ storageKey: 'duplicate' }).mockResolvedValueOnce({ storageKey: 'newfile' });
    const photos = ['old', 'new'].map(id => ({ ...photoFixture(), id, title: id, license: 'CC0',
      sourceUrl: 'https://commons.wikimedia.org/wiki/File:' + id + '.jpg' }));
    const result = await s.service.importSuggestedPhotos(vendor, 'r1', {ids:['old','new'], confirmed:true, coverId:'new'}, photos as any);
    expect(result).toEqual({
      added: 1,
      cover: 'new',
      imported: [
        { photoId: 'old', mediaId: existing.id },
        { photoId: 'new', mediaId: 'new' },
      ],
    });
    expect(s.storage.remove).toHaveBeenCalledWith('duplicate');
    expect(s.tx.productMedia.create).toHaveBeenCalledTimes(1);
    expect(s.tx.productMedia.update).toHaveBeenCalledWith({ where: { id: 'new' }, data: { rank: 1 } });
    expect(s.tx.productMedia.update).toHaveBeenCalledWith({ where: { id: 'old' }, data: { rank: 2 } });
  });
  it('attributes licensed web photos and records consent with the original and page in the media transaction', async () => {
    const s = make();
    s.prisma.productRevision.findFirst.mockResolvedValue(baseRevision);
    s.tx.productRevision.findFirst.mockResolvedValue(baseRevision);
    s.tx.productMedia.findMany = jest.fn().mockResolvedValue([]);
    s.tx.fileAsset.create.mockResolvedValue({id:'asset'});
    s.tx.productMedia.create.mockImplementation(({data}: any) => ({ ...data, id:'added' }));
    const photo = { ...photoFixture(), id:'web:one', title:'Walk', credit:'Photographer',
      sourceUrl:'https://media.example/walk.jpg', webSource:'https://venue.example/gallery' };
    await s.service.importSuggestedPhotos(vendor, 'r1', {ids:[photo.id], confirmed:true, coverId:photo.id}, [photo] as any);
    expect(s.tx.productMedia.create.mock.calls[0][0].data).toMatchObject({
      sourceType:'AI_WEB_SEARCH', rightsStatus:'VENDOR_CONFIRMED', description:'Walk · Photo credit Photographer', rank:1,
    });
    expect(s.audit.write.mock.calls[0][1].afterState).toMatchObject({ confirmed:true, confirmedBy:'u1',
      confirmedAt:expect.any(String), declaration:expect.stringContaining('commercially'), cover:'added',
      webPhotos:[{mediaId:'added', page:photo.webSource, original:photo.sourceUrl, credit:photo.credit, id:photo.id}] });
  });
  it('prevents attaching an illustration without an original cover or promoting one later', async () => {
    const s = make();
    const revision = { ...baseRevision, sourcePayload: {editorVersion:2} };
    s.prisma.productRevision.findFirst.mockResolvedValue(revision);
    s.tx.productRevision.findFirst.mockResolvedValue(revision);
    await expect(s.service.uploadMedia(vendor, 'r1', photoFixture(), {kind:'IMAGE'}, true)).rejects.toThrow('original cover');
    expect(s.tx.fileAsset.create).not.toHaveBeenCalled();
    s.tx.productMedia.findFirst.mockResolvedValue({ id:'m1', kind:'IMAGE', sourceType:'AI_GENERATED' });
    await expect(s.service.rankMedia(vendor, 'r1', 'm1', {rank:1})).rejects.toThrow('original photos');
    s.tx.productMedia.findFirst.mockResolvedValue({ id:'m2', kind:'IMAGE', sourceType:null });
    s.tx.productMedia.findMany = jest.fn().mockResolvedValue([{sourceType:'AI_GENERATED'}]);
    await expect(s.service.archiveMedia(vendor, 'r1', 'm2')).rejects.toThrow('replacement cover');
  });
  it('stores reviewed illustrations after originals with provenance visible to QC', async () => {
    const s = make();
    const revision = { ...baseRevision, sourcePayload: {editorVersion:2} };
    s.prisma.productRevision.findFirst.mockResolvedValue(revision);
    s.tx.productRevision.findFirst.mockResolvedValue(revision);
    s.tx.productMedia.findFirst.mockResolvedValue({id:'photo'});
    s.tx.productMedia.aggregate.mockResolvedValue({_max:{rank:null}});
    s.tx.fileAsset.create.mockResolvedValue({id:'asset'});
    s.tx.productMedia.create.mockResolvedValue({id:'illustration',kind:'IMAGE'});
    await s.service.uploadMedia(vendor, 'r1', photoFixture(), {kind:'IMAGE'}, true);
    expect(s.tx.productMedia.create).toHaveBeenCalledWith({data:expect.objectContaining({
      sourceType:'AI_GENERATED',rightsStatus:'VENDOR_REVIEWED',rank:1000001,
    })});
  });
  it('cleans physical storage when media transaction fails', async () => {
    const s = make();
    s.prisma.productRevision.findFirst.mockResolvedValue(baseRevision);
    s.tx.productRevision.findFirst.mockResolvedValue(baseRevision);
    s.tx.fileAsset.create.mockRejectedValue(new Error('db failure'));
    const photo = photoFixture();
    await expect(s.service.uploadMedia(vendor, 'r1', photo, { kind: 'IMAGE' })).rejects.toThrow('db failure');
    expect(s.storage.save).toHaveBeenCalledWith(photo.buffer, 'PRODUCT_MEDIA', '.png');
    expect(s.storage.remove).toHaveBeenCalledWith('product-media/x.png');
  });
  it('accepts the smaller photo and its 3:2 crop only for manual uploads in the new editor', async () => {
    const s = make();
    const revision = { ...baseRevision, sourcePayload: { editorVersion: 2 } };
    s.prisma.productRevision.findFirst.mockResolvedValue(revision);
    s.tx.productRevision.findFirst.mockResolvedValue(revision);
    s.tx.fileAsset.create.mockResolvedValue({ id: 'asset' });
    s.tx.productMedia.create.mockResolvedValue({ id: 'media', kind: 'IMAGE' });
    await expect(s.service.uploadMedia(vendor, 'r1', photoFixture(1072, 619), { kind: 'IMAGE' })).resolves.toMatchObject({ id: 'media' });
    await expect(s.service.uploadMedia(vendor, 'r1', photoFixture(929, 619), { kind: 'IMAGE' })).resolves.toMatchObject({ id: 'media' });
    await expect(s.service.uploadMedia(vendor, 'r1', photoFixture(900, 599), { kind: 'IMAGE' })).rejects.toThrow('900 × 600');
    await expect(s.service.uploadMedia(vendor, 'r1', photoFixture(1072, 619), { kind: 'IMAGE' }, true)).rejects.toThrow('1500 × 1000');
    s.prisma.productRevision.findFirst.mockResolvedValue(baseRevision);
    await expect(s.service.uploadMedia(vendor, 'r1', photoFixture(1072, 619), { kind: 'IMAGE' })).rejects.toThrow('1500 × 1000');
    expect(s.storage.save).toHaveBeenCalledTimes(2);
  });
  it('does not accept upload media on UNDER_REVIEW even when the file is valid', async () => {
    const s = make();
    s.prisma.productRevision.findFirst.mockResolvedValue({ ...baseRevision, status: ProductRevisionStatus.UNDER_REVIEW });
    await expect(s.service.uploadMedia(vendor, 'r1', photoFixture(), { kind: 'IMAGE' })).rejects.toThrow('Only a DRAFT revision can be changed');
    expect(s.storage.save).not.toHaveBeenCalled();
  });
  it('defaults correction source to a newer rejected revision', async () => { const s = make(); const rejected = { ...baseRevision, id: 'r2', versionNumber: 2, status: ProductRevisionStatus.REJECTED, description: 'Vendor correction', media: [] }; s.tx.productRevision.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce(null).mockResolvedValueOnce(rejected); s.tx.productRevision.create.mockResolvedValue({ id: 'r3', productId: 'p1', versionNumber: 3, status: ProductRevisionStatus.DRAFT }); await expect(s.service.createRevision(vendor, 'p1')).resolves.toMatchObject({ versionNumber: 3 }); expect(s.tx.productRevision.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ description: 'Vendor correction', versionNumber: 3 }) })); });
  it('rejects an explicit source revision belonging to another Product', async () => { const s = make(); s.tx.productRevision.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce(null); await expect(s.service.createRevision(vendor, 'p1', { sourceRevisionId: 'other-product-revision' })).rejects.toMatchObject({ status: 409 }); expect(s.tx.productRevision.create).not.toHaveBeenCalled(); });
  it('rejects stale Variant updates atomically', async () => { const s = make(); s.prisma.productVariant.findFirst.mockResolvedValue({ id: 'v1', productId: 'p1', product: { tenantId: 't1' }, status: VariantStatus.ACTIVE, archivedAt: null, version: 3 }); s.tx.productVariant.updateMany.mockResolvedValue({ count: 0 }); await expect(s.service.updateVariant(vendor, 'v1', { expectedVersion: 2, name: 'stale' })).rejects.toMatchObject({ status: 409 }); });
  it('blocks edits and archives of options attached to immutable revisions', async () => {
    const s = make();
    s.prisma.productVariant.findFirst.mockResolvedValue({ id: 'v1', productId: 'p1', revisionId: 'r1', product: { tenantId: 't1' }, status: VariantStatus.ACTIVE, archivedAt: null, version: 3 });
    s.tx.productRevision.findUniqueOrThrow.mockResolvedValue({ id: 'r1', status: ProductRevisionStatus.PUBLISHED });
    await expect(s.service.updateVariant(vendor, 'v1', { expectedVersion: 3, name: 'changed' })).rejects.toMatchObject({ status: 409 });
    await expect(s.service.archiveVariant(vendor, 'v1', { expectedVersion: 3 })).rejects.toMatchObject({ status: 409 });
    expect(s.tx.productVariant.updateMany).not.toHaveBeenCalled();
  });
  it('rejects the second archive with a stale expected version', async () => { const s = make(); s.prisma.productVariant.findFirst.mockResolvedValue({ id: 'v1', productId: 'p1', product: { tenantId: 't1' }, status: VariantStatus.ACTIVE, archivedAt: null, version: 3 }); s.tx.productVariant.updateMany.mockResolvedValue({ count: 0 }); await expect(s.service.archiveVariant(vendor, 'v1', { expectedVersion: 3 })).rejects.toMatchObject({ status: 409 }); });
  it('requires expectedVersion and omits variantCode from update DTO', async () => { const updateErrors = await validate(Object.assign(new UpdateVariantDto(), { name: 'x' })); expect(updateErrors.some((error) => error.property === 'expectedVersion')).toBe(true); expect('variantCode' in new UpdateVariantDto()).toBe(false); const archiveErrors = await validate(new ArchiveVariantDto()); expect(archiveErrors.some((error) => error.property === 'expectedVersion')).toBe(true); expect(new CreateProductRevisionDto()).toBeDefined(); });
  it('accepts channel strings for create and revision updates while rejecting non-string values', async () => { const createErrors = await validate(Object.assign(new CreateProductDraftDto(), { channels: ['WEBSITE_APP', 'TRAVEL_AGENTS', 'API_PARTNERS'] })); const updateErrors = await validate(Object.assign(new ProductRevisionDto(), { channels: ['LEGACY_CHANNEL', 12] })); expect(createErrors.some((error) => error.property === 'channels')).toBe(false); expect(updateErrors.some((error) => error.property === 'channels')).toBe(true); });
  it('keeps the product live while a corrected revision remains a draft', async () => { const s = make(); const published = { ...baseRevision, id: 'r1', status: ProductRevisionStatus.PUBLISHED }; const rejected = { ...baseRevision, id: 'r2', versionNumber: 2, status: ProductRevisionStatus.REJECTED, media: [] }; s.tx.productRevision.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce(published).mockResolvedValueOnce(rejected).mockResolvedValueOnce(rejected); s.tx.productRevision.create.mockResolvedValue({ id: 'r3', productId: 'p1', versionNumber: 3, status: ProductRevisionStatus.DRAFT }); await expect(s.service.createRevision(vendor, 'p1', { sourceRevisionId: 'r2' })).resolves.toMatchObject({ status: ProductRevisionStatus.DRAFT }); expect(s.tx.product.update).not.toHaveBeenCalled(); });
});
