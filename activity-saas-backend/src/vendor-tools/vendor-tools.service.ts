import { allowNew } from '../finance/collections';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { createHash, randomBytes, randomUUID } from 'crypto';
import { Cron, CronExpression } from '@nestjs/schedule';
import nodemailer from 'nodemailer';
import ExcelJS from 'exceljs';
import { reportPdf, reportPages } from './report-output';
import { coverageDates, manifestOptions, nextRun, sendManifest, staffPhone, weekdays, whatsappReady } from './report-delivery';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuthUser } from '../common/auth.types';
import { productToolUser } from '../common/product-tool-user';
import { requireTenant } from '../common/tenant';
import { VendorOutletAccessService, OutletScope } from '../vendor-outlets/vendor-outlet-access.service';
import { VENDOR_REPORT_TYPES, vendorReportTypesFor, canManageVendorReportSchedules } from '../common/vendor-report-permissions';
import { csvCell } from '../common/csv';
import { activityLocationKey, activityLocationParts, matchesActivityLocality } from '../common/activity-location-matching';
import { validMeetingPin } from '../common/single-product-qc';
import { vendorPromotionImpact } from '../common/vendor-promotion-impact';
import { isSimulatedInvoice, issuedInvoiceScope } from '../finance/commission-invoice-scope';
import type { SaveActivityLocationDto } from './saved-activity-location.dto';

type ReportFormat = 'CSV' | 'XLSX' | 'PDF';
type ReportSnapshot = { id: string; name: string; type: string; format: ReportFormat; createdAt: string; status: 'READY'; rows: string[][] };
type ReportExportRequest = { slot?: string; includeCancelled?: boolean; type: string; from?: string; to?: string; format?: string; outletId?: string };
type LocationCandidate = { id: string; name: string; address: string; lat: number; lon: number; provider: string; providerPlaceId?: string; sourceUrl?: string };

function verifiedPublicEntrance(details: unknown) {
  if (!details || typeof details !== 'object' || !('publicEntrance' in details)) return;
  const entrance = details.publicEntrance;
  if (!entrance || typeof entrance !== 'object') return;
  const { status, label, lat, lon, source, url } = entrance as Record<string, unknown>;
  if (status !== 'verified_mapped_public_entrance' || typeof label !== 'string' || !label.trim() ||
    typeof lat !== 'number' || typeof lon !== 'number' || !validMeetingPin(lat, lon) || typeof url !== 'string') return;
  if (source !== 'OpenStreetMap' && source !== 'Wikidata') return;
  const allowed = source === 'OpenStreetMap' ? /^https:\/\/www\.openstreetmap\.org\/node\/\d+$/ :
    /^https:\/\/www\.wikidata\.org\/wiki\/Q\d+(?:#[\w$-]+)?$/;
  if (!allowed.test(url)) return;
  return { label, lat, lon, source, url };
}

const REPORT_TYPES = VENDOR_REPORT_TYPES;
function reportNameFor(type: string) {
  if (type === 'COMMISSION_INVOICES') return 'Commission and settlement report';
  if (type === 'TDS_TCS_CERTIFICATES') return 'TDS & TCS report';
  return type[0] + type.slice(1).toLowerCase().replaceAll('_', ' ') + ' report';
}
import { bookingDefaults, staffEmailReady, preference, preferenceKeys as VENDOR_NOTIFICATION_PREFERENCE_KEYS, settingsKey, syncGuestLists, validateDefaults } from './team-settings';
import { messagingReady } from '../outbox/staff-messaging';

const DEFAULT_TAXONOMY = [
  ['DAY_TOURS_SIGHTSEEING', 'Day tours & sightseeing', ['CITY_TOURS', 'SIGHTSEEING']],
  ['THEME_WATER_PARKS', 'Theme & water parks', ['WATER_PARK', 'THEME_PARK']],
  ['AMUSEMENT_PARKS', 'Amusement parks', ['AMUSEMENT_PARK', 'FAMILY_ENTERTAINMENT']],
  ['MONUMENTS_MUSEUMS', 'Monuments & museums', ['MONUMENT', 'MUSEUM']],
  ['ADVENTURE_WATER_SPORTS', 'Adventure & water sports', ['ADVENTURE', 'WATER_SPORTS', 'JEEP_SAFARI']],
  ['CRUISES_FERRIES', 'Cruises & ferries', ['CRUISE', 'FERRY', 'BACKWATER_CRUISE']],
  ['CAMPING_TREKS', 'Camping & treks', ['CAMPING', 'TREKKING']],
] as const;

@Injectable()
export class VendorToolsService {
  constructor(private readonly prisma: PrismaService, private readonly outletAccess?: VendorOutletAccessService) {}

  reportCapabilities(user: AuthUser) {
    return { allowedTypes: vendorReportTypesFor(user), canSchedule: canManageVendorReportSchedules(user), canReply: user.role === 'VENDOR' && ['OWNER', 'CATALOGUE'].includes(user.organizationRole || '') };
  }
  private assertReportAllowed(user: AuthUser, type: string) {
    if (!vendorReportTypesFor(user).includes(type)) throw new ForbiddenException('Your role cannot access this report type.');
  }
  private assertScheduleOwner(user: AuthUser) {
    if (user.partnerSupportPreview || user.isImpersonating || !canManageVendorReportSchedules(user)) throw new ForbiddenException('Only workspace owners can manage report recipients and schedules.');
  }

  private async resolveOutlet(user: AuthUser, outletId?: string, aggregateRead = false): Promise<OutletScope> {
    if (this.outletAccess) return this.outletAccess.resolve(user, outletId, { aggregateRead, mutation: !aggregateRead });
    const tenantId = requireTenant(user);
    return { tenantId, outletIds: outletId ? [outletId] : null, aggregate: !outletId };
  }

  private requireVendorOwner(user: AuthUser) {
    const tenantId = requireTenant(user);
    if (user.organizationRole !== 'OWNER') throw new ForbiddenException('Only workspace owners can change team membership or account-wide notification settings.');
    return tenantId;
  }

  private reportDeliveryAvailable() {
    return staffEmailReady();
  }

  async listActivityCategories() {
    const count = await this.prisma.activityCategory.count();
    if (!count) {
      for (const [code, name, subcategories] of DEFAULT_TAXONOMY) {
        await this.prisma.activityCategory.create({ data: { code, name, displayOrder: DEFAULT_TAXONOMY.findIndex((item) => item[0] === code), subcategories: { create: subcategories.map((subCode, index) => ({ code: subCode, name: subCode.replaceAll('_', ' ').toLowerCase().replace(/(^| )\w/g, (letter) => letter.toUpperCase()), displayOrder: index })) } } });
      }
    }
    return this.prisma.activityCategory.findMany({ where: { active: true }, orderBy: { displayOrder: 'asc' }, include: { subcategories: { where: { active: true }, orderBy: { displayOrder: 'asc' } } } });
  }

  async searchLocations(user: AuthUser, query: string, openStreetMapOnly = false, vendorId?: string): Promise<LocationCandidate[]> {
    user = await productToolUser(this.prisma, user, vendorId);
    requireTenant(user);
    const q = String(query || '').trim();
    if (q.length < 3) throw new BadRequestException('Enter at least three characters to search for a location.');
    const key = process.env.GOOGLE_PLACES_API_KEY || process.env.GOOGLE_MAPS_API_KEY;
    if (key && !openStreetMapOnly) {
      const response = await fetch(`https://maps.googleapis.com/maps/api/place/textsearch/json?query=${encodeURIComponent(q)}&key=${encodeURIComponent(key)}`);
      if (!response.ok) throw new ServiceUnavailableException('Google location search is unavailable.');
      const payload = await response.json() as { results?: Array<{ place_id: string; name: string; formatted_address: string; geometry?: { location?: { lat: number; lng: number } } }>; status?: string };
      if (payload.status && !['OK', 'ZERO_RESULTS'].includes(payload.status)) throw new ServiceUnavailableException(`Google location search failed: ${payload.status}.`);
      return (payload.results || []).flatMap((item) => item.geometry?.location ? [{ id: item.place_id, name: item.name, address: item.formatted_address, lat: item.geometry.location.lat, lon: item.geometry.location.lng, provider: 'GOOGLE_PLACES', providerPlaceId: item.place_id, sourceUrl: `https://www.google.com/maps/search/?api=1&query=Google&query_place_id=${encodeURIComponent(item.place_id)}` }] : []);
    }
    const response = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=5&q=${encodeURIComponent(q)}`, { headers: { 'User-Agent': 'VOYA-Vendor-Portal/1.0 location search' } });
    if (!response.ok) throw new ServiceUnavailableException('OpenStreetMap location search is unavailable. Try again or set the pin on the map.');
    const payload = await response.json() as Array<{ place_id: number; display_name: string; lat: string; lon: string }>;
    return payload.flatMap((item) => { const lat = Number(item.lat); const lon = Number(item.lon); return Number.isFinite(lat) && Number.isFinite(lon) ? [{ id: String(item.place_id), name: item.display_name.split(',')[0], address: item.display_name, lat, lon, provider: 'OPENSTREETMAP_NOMINATIM', sourceUrl: `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=18/${lat}/${lon}` }] : []; });
  }

  async searchSavedActivityLocations(user: AuthUser, query?: string, vendorId?: string) {
    user = await productToolUser(this.prisma, user, vendorId);
    const tenantId = requireTenant(user);
    const [name, ...localities] = activityLocationParts(typeof query === 'string' ? query.slice(0, 500) : '');
    if (!name || name.length < 3) return [];
    const nameKey = activityLocationKey(name);
    const fullKey = activityLocationKey([name, ...localities].join(' '));
    const aliasMatch = { key: { in: [...new Set([nameKey, fullKey])] } };
    const matches = await this.prisma.savedActivityLocation.findMany({
      where: { tenantId, OR: [{ nameKey }, { nameKey: fullKey }, { addressKey: fullKey }, { aliases: { some: aliasMatch } }] },
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
      select: { id: true, name: true, nameKey: true, address: true, addressKey: true, lat: true, lon: true,
        aliases: { where: aliasMatch, select: { key: true } },
      },
    });
    const workspace = matches.filter(location => location.addressKey === fullKey || location.nameKey === fullKey ||
      location.aliases.some(alias => alias.key === fullKey) ||
      localities.every(locality => matchesActivityLocality(location, [locality]))).slice(0, 2)
      .map(({ id, name, address, lat, lon }) => ({ id, name, address, lat, lon }));
    const catalogue = await this.prisma.openActivityLocation.findMany({
      where: { OR: [{ nameKey: { in: [nameKey, fullKey] } }, { addressKey: fullKey }, { aliasKeys: { hasSome: [nameKey, fullKey] } }] },
      orderBy: [{ name: 'asc' }, { state: 'asc' }, { id: 'asc' }],
      select: { id: true, name: true, nameKey: true, aliasKeys: true, address: true, addressKey: true,
        lat: true, lon: true, locality: true, source: true, sourceUrl: true, license: true, licenseUrl: true, verificationDetails: true },
    });
    const exact = (location: typeof catalogue[number]) =>
      location.addressKey === fullKey || location.nameKey === fullKey || location.nameKey === nameKey;
    const references = catalogue.filter(location => location.addressKey === fullKey || location.nameKey === fullKey ||
      location.aliasKeys.includes(fullKey) || localities.every(locality => matchesActivityLocality(location, [locality])))
      .sort((a, b) => Number(exact(b)) - Number(exact(a)))
      .slice(0, 5).map(({ nameKey: _nameKey, aliasKeys: _aliasKeys, addressKey: _addressKey, locality, verificationDetails, ...result }) => {
        const publicEntrance = verifiedPublicEntrance(verificationDetails);
        return { ...result, ...(locality ? { locality } : {}), ...(publicEntrance ? { publicEntrance } : {}) };
      });
    return workspace.length ? [...workspace, ...references.filter(result => 'publicEntrance' in result)].slice(0, 5) : references;
  }

  async saveActivityLocation(user: AuthUser, input: SaveActivityLocationDto, vendorId?: string) {
    user = await productToolUser(this.prisma, user, vendorId);
    const tenantId = requireTenant(user);
    const { lat, lon } = input;
    const name = input.name.trim();
    const address = input.address.trim();
    const nameKey = activityLocationKey(name);
    const addressKey = activityLocationKey(address);
    if (!nameKey || !addressKey) throw new BadRequestException('Enter a venue name and address.');
    const searchName = input.searchName?.trim() ?? '';
    const aliasKey = activityLocationKey(searchName);
    const pin = {
      where: { tenantId_nameKey_lat_lon: { tenantId, nameKey, lat, lon } },
      create: { tenantId, nameKey, name, addressKey, address, lat, lon },
      update: { name, addressKey, address },
      select: { id: true },
    } as const;
    if (aliasKey.length < 3 || aliasKey === nameKey || aliasKey === addressKey) {
      return this.prisma.savedActivityLocation.upsert(pin);
    }
    return this.prisma.$transaction(async tx => {
      const location = await tx.savedActivityLocation.upsert(pin);
      await tx.savedActivityLocationAlias.upsert({
        where: { locationId_key: { locationId: location.id, key: aliasKey } },
        create: { locationId: location.id, name: searchName, key: aliasKey },
        update: { name: searchName },
      });
      return location;
    });
  }

  async saveLocation(user: AuthUser, input: Record<string, unknown>, outletId?: string) {
    const scope = await this.resolveOutlet(user, outletId); const revisionId = String(input.productRevisionId || '');
    const revision = await this.prisma.productRevision.findFirst({ where: { id: revisionId, product: { tenantId: scope.tenantId, ...(scope.outletIds ? { outletId: { in: scope.outletIds } } : {}) } }, select: { id: true } });
    if (!revision) throw new NotFoundException('Product revision not found in this vendor workspace.');
    const lat = input.lat == null || input.lat === '' ? null : Number(input.lat); const lon = input.lon == null || input.lon === '' ? null : Number(input.lon);
    if ((lat !== null && !Number.isFinite(lat)) || (lon !== null && !Number.isFinite(lon))) throw new BadRequestException('Latitude and longitude must be valid numbers.');
    return this.prisma.productLocationVerification.upsert({ where: { productRevisionId: revisionId }, update: { address: String(input.address || '') || null, lat, lon, meetingPoint: String(input.meetingPoint || '') || null, provider: String(input.provider || '') || null, providerPlaceId: String(input.providerPlaceId || '') || null, sourceUrl: String(input.sourceUrl || '') || null, verifiedAt: input.verifiedAt ? new Date(String(input.verifiedAt)) : new Date() }, create: { productRevisionId: revisionId, address: String(input.address || '') || null, lat, lon, meetingPoint: String(input.meetingPoint || '') || null, provider: String(input.provider || '') || null, providerPlaceId: String(input.providerPlaceId || '') || null, sourceUrl: String(input.sourceUrl || '') || null, verifiedAt: input.verifiedAt ? new Date(String(input.verifiedAt)) : new Date() } });
  }

  async listItinerary(user: AuthUser, revisionId: string, outletId?: string) {
    const scope = await this.resolveOutlet(user, outletId, true);
    const revision = await this.prisma.productRevision.findFirst({ where: { id: revisionId, product: { tenantId: scope.tenantId, ...(scope.outletIds ? { outletId: { in: scope.outletIds } } : {}) } }, select: { id: true } });
    if (!revision) throw new NotFoundException('Product revision not found in this vendor workspace.');
    return this.prisma.itineraryStop.findMany({ where: { productRevisionId: revisionId }, orderBy: { sequence: 'asc' } });
  }

  async replaceItinerary(user: AuthUser, revisionId: string, input: Record<string, unknown>, outletId?: string) {
    const scope = await this.resolveOutlet(user, outletId); const tenantId = scope.tenantId;
    const revision = await this.prisma.productRevision.findFirst({ where: { id: revisionId, product: { tenantId, ...(scope.outletIds ? { outletId: { in: scope.outletIds } } : {}) } }, select: { id: true } });
    if (!revision) throw new NotFoundException('Product revision not found in this vendor workspace.');
    const rawStops = Array.isArray(input.stops) ? input.stops : [];
    const stops = rawStops.map((raw, index) => {
      const item = raw as Record<string, unknown>;
      const stopName = String(item.stopName || '').trim();
      if (!stopName) throw new BadRequestException(`Itinerary stop ${index + 1} needs a name.`);
      const positiveInt = (value: unknown) => value == null || value === '' ? null : Math.max(0, Math.round(Number(value)));
      const rawStopType = String(item.stopType || 'guided').trim(); const normalizedStopType = ['MEETING_POINT', 'ACTIVITY', 'MEAL', 'TRANSFER', 'ATTRACTION', 'FREE_TIME'].includes(rawStopType.toUpperCase()) ? rawStopType.toUpperCase() : rawStopType.toLowerCase();
      return { productRevisionId: revisionId, sequence: index + 1, stopName, stopType: normalizedStopType, stayDurationMinutes: positiveInt(item.stayDurationMinutes), travelTimeToNextMinutes: positiveInt(item.travelTimeToNextMinutes), ticketPolicy: String(item.ticketPolicy || '').trim() || null, replacementStop: String(item.replacementStop || '').trim() || null };
    });
    if (stops.some((stop) => (stop.stayDurationMinutes !== null && !Number.isFinite(stop.stayDurationMinutes)) || (stop.travelTimeToNextMinutes !== null && !Number.isFinite(stop.travelTimeToNextMinutes)))) throw new BadRequestException('Itinerary durations must be valid numbers.');
    await this.prisma.$transaction([this.prisma.itineraryStop.deleteMany({ where: { productRevisionId: revisionId } }), ...(stops.length ? [this.prisma.itineraryStop.createMany({ data: stops })] : [])]);
    return this.listItinerary(user, revisionId, outletId);
  }

  async listTeam(user: AuthUser) {
    const tenantId = requireTenant(user);
    const [members, invitations] = await Promise.all([this.prisma.user.findMany({ where: { tenantId, role: 'VENDOR' }, select: { id: true, email: true, fullName: true, organizationRole: true, active: true, lastLoginAt: true, createdAt: true, outletAccess: { where: { active: true }, select: { outletId: true, active: true, outlet: { select: { outletCode: true, name: true, status: true } } } } } }), this.prisma.vendorTeamInvitation.findMany({ where: { tenantId }, orderBy: { createdAt: 'desc' }, include: { outletAssignments: { include: { outlet: { select: { id: true, outletCode: true, name: true } } } } } })]);
    return { members, invitations: invitations.filter(i => i.status !== 'ACCEPTED').map(({tokenHash, ...i}) => ({
      ...i, status: i.status === 'INVITED' && i.expiresAt <= new Date() ? 'EXPIRED' : i.status
    })) };
  }

  async updateTeamMember(user: AuthUser, id: string, input: Record<string, unknown>) {
    const tenantId = this.requireVendorOwner(user);
    const updates: { active?: boolean; organizationRole?: any } = {};
    if (typeof input.active === 'boolean') updates.active = input.active;
    if (input.organizationRole !== undefined) {
      const role = String(input.organizationRole).toUpperCase();
      if (!['OWNER', 'CATALOGUE', 'OPERATIONS', 'FINANCE', 'VIEWER', 'CHECK_IN'].includes(role)) throw new BadRequestException('Invalid workspace role.');
      if (role === 'OWNER') throw new BadRequestException('Use a separate owner invitation.');
      if (id === user.sub) throw new BadRequestException('You cannot change your own workspace role.');
      updates.organizationRole = role;
    }
    const outletIds = Array.isArray(input.outletIds) ? [...new Set(input.outletIds.map((value) => String(value)))] : undefined;
    if (updates.active === undefined && updates.organizationRole === undefined && outletIds === undefined) throw new BadRequestException('Provide active, organizationRole, or outletIds.');
    if (id === user.sub && updates.active === false) throw new BadRequestException('You cannot deactivate your own account.');
    const member = await this.prisma.user.findFirst({ where: { id, tenantId, role: 'VENDOR' }, select: { id: true, organizationRole: true } });
    if (member?.organizationRole === 'OWNER') throw new ForbiddenException('Owners cannot be edited here.');
    if (!member) throw new NotFoundException('Team member not found in this vendor workspace.');
    if (updates.organizationRole === 'CHECK_IN' && !outletIds?.length) throw new BadRequestException('Assign at least one outlet to check-in staff.');
    if (outletIds) {
      const valid = await this.prisma.vendorOutlet.findMany({ where: { tenantId, id: { in: outletIds }, status: 'ACTIVE' }, select: { id: true } });
      if (valid.length !== outletIds.length || !outletIds.length) throw new BadRequestException('Choose one or more active outlets in this vendor workspace.');
    }
    const result = await this.prisma.$transaction(async (tx) => {
      const updated = Object.keys(updates).length
        ? await tx.user.update({ where: { id }, data: updates, select: { id: true, email: true, fullName: true, organizationRole: true, active: true, lastLoginAt: true, createdAt: true } })
        : await tx.user.findFirst({ where: { id, tenantId }, select: { id: true, email: true, fullName: true, organizationRole: true, active: true, lastLoginAt: true, createdAt: true } });
      if (outletIds) {
        await tx.userOutletAccess.deleteMany({ where: { tenantId, userId: id } });
        await tx.userOutletAccess.createMany({ data: outletIds.map((outletId) => ({ tenantId, userId: id, outletId, active: true })) });
      }
      await tx.auditLog.create({ data: { tenantId, actorId: user.sub, actorRole: user.role, action: 'VENDOR_TEAM_MEMBER_UPDATED', entityType: 'User', entityId: id, afterState: { ...updates, ...(outletIds ? { outletIds } : {}) } } });
      if(member.organizationRole==='CHECK_IN' || updates.organizationRole==='CHECK_IN') await syncGuestLists(tx,tenantId,this.reportDeliveryAvailable());
      return updated;
    });
    return result;
  }

  async inviteTeamMember(user: AuthUser, input: Record<string, unknown>) {
    const tenantId = this.requireVendorOwner(user);
    const fullName = String(input.fullName || '').trim() || null;
    if (fullName && (fullName.length < 2 || fullName.length > 100)) throw new BadRequestException('Enter a name of 2 to 100 characters.');
    const contact = String(input.mobile || input.email || '').trim().toLowerCase();
    const mobile = contact.includes('@') ? null : contact.replace(/[ ()-]/g, '').replace(/^([6-9]\d{9})$/, '+91$1');
    if (mobile !== null && !/^\+[1-9]\d{7,14}$/.test(mobile)) throw new BadRequestException('Enter an email or a mobile number with country code.');
    // The existing tenant/contact unique key also prevents duplicate mobile invites.
    const email = mobile || contact;
    const role = String(input.role || 'VIEWER').toUpperCase();
    if ((!mobile && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) || !['OWNER', 'CATALOGUE', 'OPERATIONS', 'FINANCE', 'VIEWER', 'CHECK_IN'].includes(role)) throw new BadRequestException('Provide a valid email and organization role.');
    if (role === 'OWNER' && (mobile || input.confirmOwner !== true)) throw new BadRequestException('Confirm owner access using an email address.');
    const inviteToken = randomBytes(32).toString('base64url');
    const tokenHash = createHash('sha256').update(inviteToken).digest('hex');
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRawUnsafe('SELECT "id" FROM "Tenant" WHERE "id" = $1 FOR UPDATE', tenantId);
      if (await tx.user.findUnique({ where: { email }, select: { id: true } })) throw new BadRequestException('That email already belongs to an account.');
      let outletIds = Array.isArray(input.outletIds) ? [...new Set(input.outletIds.map(String))] : [];
      if (role === 'OWNER' && outletIds.length) throw new BadRequestException('Owner access is automatic.');
      if (role !== 'OWNER') {
        const outlets = await tx.vendorOutlet.findMany({ where: { tenantId, status: 'ACTIVE' }, select: { id: true, name: true, outletCode: true } });
        if (!outletIds.length && outlets.length === 1) outletIds = [outlets[0].id];
        if (!outletIds.length || outletIds.some((id) => !outlets.some((outlet) => outlet.id === id))) throw new BadRequestException('Choose one or more active outlets in this vendor workspace.');
      }
      const invitation = await tx.vendorTeamInvitation.upsert({ where: { tenantId_email: { tenantId, email } }, update: { fullName, mobile, role: role as any, status: 'INVITED', tokenHash, acceptedAt: null, expiresAt: new Date(Date.now() + 7 * 86400000) }, create: { tenantId, email, fullName, mobile, role: role as any, tokenHash, expiresAt: new Date(Date.now() + 7 * 86400000) } });
      await tx.vendorTeamInvitationOutlet.deleteMany({ where: { tenantId, invitationId: invitation.id } });
      if (outletIds.length) await tx.vendorTeamInvitationOutlet.createMany({ data: outletIds.map((outletId) => ({ tenantId, invitationId: invitation.id, outletId })) });
      await tx.auditLog.create({ data: { tenantId, actorId: user.sub, actorRole: user.role, action: 'VENDOR_TEAM_INVITED', entityType: 'VendorTeamInvitation', entityId: invitation.id, afterState: { email, role, outletIds } } });
      return { id: invitation.id, email, role, expiresAt: invitation.expiresAt, outletAssignments: outletIds.map((id) => ({ id })), inviteToken };
    });
  }

  async updateTeamInvitation(user: AuthUser, id: string, input: Record<string, unknown>) {
    const tenantId = this.requireVendorOwner(user); const invitation = await this.prisma.vendorTeamInvitation.findFirst({ where: { id, tenantId } });
    if (!invitation) throw new NotFoundException('Invitation not found.');
    if (input.status !== 'DISABLED' || invitation.status !== 'INVITED') throw new BadRequestException('Only pending invites can be revoked.');
    const changed = await this.prisma.vendorTeamInvitation.updateMany({ where: { id, tenantId, status: 'INVITED', tokenHash: invitation.tokenHash }, data: { status: 'DISABLED', tokenHash: null } });
    if (!changed.count) throw new ConflictException('Invitation has changed. Reload and try again.');
    return { id, status: 'DISABLED' };
  }

  async bookingSettings(user: AuthUser) {
    const tenantId = requireTenant(user);
    const saved = await this.prisma.globalSetting.findFirst({ where: { tenantId, key:settingsKey } });
    return { ...bookingDefaults, ...(saved?.value as object), configured: !!saved, deliveryAvailable:this.reportDeliveryAvailable() };
  }

  async saveBookingSettings(user: AuthUser, input: Record<string,unknown>) {
    const tenantId = this.requireVendorOwner(user);
    const value = validateDefaults(input);
    const deliveryAvailable = this.reportDeliveryAvailable();
    return this.prisma.$transaction(async tx => {
      await tx.globalSetting.upsert({where:{tenantId_key:{tenantId,key:settingsKey}},create:{tenantId,key:settingsKey,value},update:{value}});
      const schedules = await syncGuestLists(tx,tenantId,deliveryAvailable,value);
      await tx.auditLog.create({data:{ tenantId,actorId:user.sub,actorRole:user.role,action:'VENDOR_BOOKING_DEFAULTS',entityType:'Tenant',entityId:tenantId,afterState:value }});
      return {...value,configured:true,deliveryAvailable,schedules};
    });
  }

  async getNotificationPreferences(user: AuthUser) {
    const tenantId = requireTenant(user);
    const setting = await this.prisma.globalSetting.findFirst({ where: { tenantId, key: 'vendor_notification_preferences' }, select: { value: true } });
    const value = setting?.value && typeof setting.value === 'object' ? setting.value as Record<string, unknown> : {};
    const smtpConfigured = Boolean(process.env.SMTP_HOST?.trim() && process.env.SMTP_USER?.trim() && process.env.SMTP_PASSWORD);
    return {
      ...Object.fromEntries(VENDOR_NOTIFICATION_PREFERENCE_KEYS.map((key) => [key, preference(value,key)])),
      delivery: Object.fromEntries(VENDOR_NOTIFICATION_PREFERENCE_KEYS.map((key) => [key, key.endsWith('Email') ? smtpConfigured : messagingReady(key.endsWith('Sms')?'Sms':'Whatsapp')])),
    };
  }

  async updateNotificationPreferences(user: AuthUser, input: Record<string, unknown>) {
    const tenantId = this.requireVendorOwner(user);
    const existing = await this.prisma.globalSetting.findFirst({ where: { tenantId, key: 'vendor_notification_preferences' }, select: { id: true, value: true } });
    const previous = existing?.value && typeof existing.value === 'object' ? existing.value as Record<string, unknown> : {};
    const value = Object.fromEntries(VENDOR_NOTIFICATION_PREFERENCE_KEYS.map((key) => [key, typeof input[key] === 'boolean' ? input[key] : preference(previous,key)]));
    if (existing) await this.prisma.globalSetting.update({ where: { id: existing.id }, data: { value } });
    else await this.prisma.globalSetting.create({ data: { tenantId, key: 'vendor_notification_preferences', value } });
    return value;
  }

  async listReportSchedules(user: AuthUser, outletId?: string) {
    if (!canManageVendorReportSchedules(user)) return { items: [], deliveryAvailable: false };
    const scope = await this.resolveOutlet(user, outletId, true);
    const items = await this.prisma.reportSchedule.findMany({ where: { tenantId: scope.tenantId, ...(scope.outletIds ? { outletId: { in: scope.outletIds } } : {}) }, orderBy: { createdAt: 'desc' } });
    const staff = await this.manifestStaff(scope);
    return { items: items.map(schedule => ({ ...schedule, nextRun: nextRun(schedule),
        available: schedule.channel === 'WHATSAPP'
          ? whatsappReady() && staff.some(m => m.id === schedule.staffId && m.connected) : this.reportDeliveryAvailable() })),
      deliveryAvailable: this.reportDeliveryAvailable(), whatsappAvailable: whatsappReady(), staff };
  }

  async listReports(user: AuthUser, outletId?: string) {
    const scope = await this.resolveOutlet(user, outletId, true); const tenantId = scope.tenantId;
    const allowed = vendorReportTypesFor(user);
    const rows = await this.prisma.vendorReportExport.findMany({ where: { tenantId, type: { in: allowed }, ...(scope.outletIds ? { outletId: { in: scope.outletIds } } : {}) }, orderBy: { createdAt: 'desc' }, take: 20, omit: { rows: true } });
    if (rows.length) return rows.map(report => ({ ...report, downloadUrl: `/api/vendor/reports/${report.id}/download` }));
    // Read pre-migration exports until tenants have generated their first normalized export.
    return (scope.aggregate ? await this.readReports(tenantId) : []).filter((report) => allowed.includes(report.type)).map(({ rows: _data, ...report }) => ({ ...report, downloadUrl: `/api/vendor/reports/${report.id}/download` }));
  }

  async enqueueReport(user: AuthUser, input: ReportExportRequest) {
    const scope = await this.resolveOutlet(user, input.outletId, true); const tenantId = scope.tenantId;
    const normalized = String(input.type || '').toUpperCase();
    if (!REPORT_TYPES.includes(normalized as typeof REPORT_TYPES[number])) throw new BadRequestException('Unsupported report type.');
    this.assertReportAllowed(user, normalized);
    const format = String(input.format || 'CSV').toUpperCase();
    if (!['CSV', 'XLSX', 'PDF'].includes(format)) throw new BadRequestException('Unsupported report format.');
    if (user.isImpersonating || user.partnerSupportPreview) throw new ForbiddenException('This session is read only.');
    const options = manifestOptions(input, normalized);
    const fromDate = input.from ? new Date(input.from) : null;
    const toDate = input.to ? new Date(input.to) : null;
    if (toDate && /^\d{4}-\d{2}-\d{2}$/.test(String(input.to))) toDate.setUTCHours(23, 59, 59, 999);
    if ((fromDate && Number.isNaN(fromDate.getTime())) || (toDate && Number.isNaN(toDate.getTime())) || (fromDate && toDate && toDate < fromDate)) throw new BadRequestException('Report date range is invalid.');
    const name = reportNameFor(normalized);
    const report = await this.prisma.vendorReportExport.create({ data: { tenantId, outletId: scope.outletIds?.[0] || null, name, type: normalized, format, fromDate, toDate, ...options, status: 'PENDING' } });
    void this.processReportExport(report.id, tenantId).catch(() => undefined);
    const { rows: _rows, error: _error, ...publicReport } = report;
    return { ...publicReport, downloadUrl: `/api/vendor/reports/${report.id}/download` };
  }

  @Cron('*/10 * * * * *')
  async resumePendingReportExports() {
    // Interrupted exports must reach an actionable terminal state instead of
    // polling forever after a process restart. A fresh request can regenerate.
    await this.prisma.vendorReportExport.updateMany({ where: { status: 'PROCESSING', OR: [{ startedAt: { lt: new Date(Date.now() - 15 * 60_000) } }, { startedAt: null }] }, data: { status: 'FAILED', error: 'Report generation was interrupted. Please generate the report again.', completedAt: new Date() } });
    const pending = await this.prisma.vendorReportExport.findMany({ where: { status: 'PENDING' }, select: { id: true, tenantId: true }, orderBy: { createdAt: 'asc' }, take: 10 });
    for (const report of pending) await this.processReportExport(report.id, report.tenantId);
  }

  private async processReportExport(id: string, tenantId: string) {
    const startedAt = new Date();
    const claim = await this.prisma.vendorReportExport.updateMany({ where: { id, tenantId, status: 'PENDING' }, data: { status: 'PROCESSING', startedAt, error: null } });
    if (!claim.count) return;
    try {
      const queued = await this.prisma.vendorReportExport.findFirst({ where: { id, tenantId }, select: { type: true, format: true, fromDate: true, toDate: true, outletId: true, slot: true, includeCancelled: true } });
      if (!queued) return;
      const workerUser = { tenantId, sub: 'report-export-worker', role: 'VENDOR', organizationRole: 'OWNER' } as AuthUser;
      const snapshot = await this.createReport(workerUser, { type: queued.type, format: queued.format, slot: queued.slot || undefined, includeCancelled: queued.includeCancelled, from: queued.fromDate?.toISOString(), to: queued.toDate?.toISOString(), outletId: queued.outletId || undefined }, false);
      await this.prisma.vendorReportExport.updateMany({ where: { id, tenantId, status: 'PROCESSING', startedAt }, data: { status: 'READY', rows: snapshot.rows, rowCount: snapshot.rows.length - 1, completedAt: new Date() } });
    } catch {
      await this.prisma.vendorReportExport.updateMany({ where: { id, tenantId, status: 'PROCESSING', startedAt }, data: { status: 'FAILED', error: 'Report generation failed. Please retry.', completedAt: new Date() } });
    }
  }

  private async manifestStaff(scope: OutletScope) {
    const staff = await this.prisma.user.findMany({
      where: { tenantId: scope.tenantId, role: 'VENDOR', active: true,
        OR: [{ organizationRole: 'OWNER' }, { organizationRole: 'OPERATIONS', outletAccess: {
          some: { active: true, ...(scope.outletIds ? { outletId: { in: scope.outletIds } } : {}) }
        } }] },
      select: { id: true, fullName: true, organizationRole: true }, orderBy: { fullName: 'asc' }
    });
    return staff.map(m => ({ ...m, connected: !!staffPhone(m.id) }));
  }

  async reportSlots(user: AuthUser, outletId?: string) {
    this.assertReportAllowed(user, 'GUEST_MANIFEST');
    const scope = await this.resolveOutlet(user, outletId, true);
    const sessions = await this.prisma.serviceSession.findMany({
      where: { localStartTime: { not: null }, scheduleTemplate: { variant: { product: { tenantId: scope.tenantId,
        ...(scope.outletIds ? { outletId: { in: scope.outletIds } } : {}) } } } },
      select: { localStartTime: true }, distinct: ['localStartTime'], orderBy: { localStartTime: 'asc' }
    });
    return sessions.map(s => s.localStartTime).filter(Boolean);
  }

  private async scheduleById(user: AuthUser, id: string, outletId?: string) {
    this.assertScheduleOwner(user);
    const scope = await this.resolveOutlet(user, outletId, true);
    const schedule = await this.prisma.reportSchedule.findFirst({ where: { id, tenantId: scope.tenantId,
      ...(scope.outletIds ? { outletId: { in: scope.outletIds } } : {}) } });
    if (!schedule) throw new NotFoundException('Report schedule not found.');
    return schedule;
  }

  async removeSchedule(user: AuthUser, id: string, outletId?: string) {
    const schedule = await this.scheduleById(user, id, outletId);
    if (schedule.teamKey) throw new BadRequestException('Manage staff lists in Team & settings.');
    await this.prisma.reportSchedule.delete({ where: { id: schedule.id } });
    return { removed: true };
  }

  async previewSchedule(user: AuthUser, id: string, outletId?: string) {
    const schedule = await this.scheduleById(user, id, outletId);
    return this.enqueueReport(user, { type: schedule.reportType, format: schedule.format, outletId: schedule.outletId || undefined,
      slot: schedule.slot || undefined, includeCancelled: schedule.includeCancelled, ...coverageDates(schedule, nextRun(schedule)) });
  }

  async createReportSchedule(user: AuthUser, input: Record<string, unknown>) {
    this.assertScheduleOwner(user);
    const scope = await this.resolveOutlet(user, input.outletId ? String(input.outletId) : undefined);
    const reportName = String(input.reportName || '').trim();
    const reportType = String(input.reportType || '').toUpperCase();
    const frequency = String(input.frequency || '').toUpperCase();
    const channel = String(input.channel || 'EMAIL');
    const weekday = String(input.weekday || 'Mon');
    const format = String(input.format || 'CSV');
    const coverage = String(input.coverage || 'PREVIOUS');
    const runTime = String(input.runTime || '').trim();
    if (!reportName || reportName.length > 120 || /[\r\n]/.test(reportName) || !REPORT_TYPES.includes(reportType as typeof REPORT_TYPES[number]) ||
        !['DAILY','WEEKLY','MONTHLY'].includes(frequency) || !weekdays.includes(weekday) ||
        !['CSV','PDF','XLSX'].includes(format) || !['WHATSAPP','EMAIL'].includes(channel) ||
        !/^([01]\d|2[0-3]):[0-5]\d$/.test(runTime) ||
        (coverage !== 'PREVIOUS' && !(coverage === 'NEXT_DAY' && reportType === 'GUEST_MANIFEST' && frequency === 'DAILY'))) {
      throw new BadRequestException('Check the report name, delivery format, coverage and time.');
    }
    this.assertReportAllowed(user, reportType);
    const options = manifestOptions(input, reportType);
    let recipient = String(input.recipient || '').trim();
    let available = this.reportDeliveryAvailable();
    let staffId: string | null = null;
    if (channel === 'WHATSAPP') {
      if (reportType !== 'GUEST_MANIFEST' || format !== 'PDF') throw new BadRequestException('WhatsApp supports PDF guest lists only.');
      const staff = (await this.manifestStaff(scope)).find(s => s.id === input.staffId);
      if (!staff) throw new BadRequestException('Select an active check-in team member for this outlet.');
      recipient = staff.fullName;
      staffId = staff.id;
      available = whatsappReady() && staff.connected;
    } else if (!/^[^\s,;<>@]+@[^\s,;<>@]+\.[^\s,;<>@]+$/.test(recipient)) {
      throw new BadRequestException('Enter a valid email recipient.');
    }
    return this.prisma.reportSchedule.create({ data: { tenantId: scope.tenantId, outletId: scope.outletIds?.[0] || null,
      reportName, reportType, frequency, recipient, runTime, weekday, coverage, channel, staffId, format, ...options,
      status: available && input.paused !== true ? 'ACTIVE' : 'PAUSED' } });
  }

  @Cron('0 55 5,19 * * *', { timeZone:'Asia/Kolkata' })
  async refreshGuestLists() {
    if (!this.reportDeliveryAvailable()) return;
    const settings = await this.prisma.globalSetting.findMany({where:{key:settingsKey},select:{tenantId:true}});
    for (const {tenantId} of settings) if (tenantId) await this.prisma.$transaction(tx=>syncGuestLists(tx,tenantId,true));
  }

  @Cron(CronExpression.EVERY_MINUTE)
  async dispatchScheduledReports() {
    if (!this.reportDeliveryAvailable() && !whatsappReady()) return;
    const smtpHost = process.env.SMTP_HOST?.trim(); const smtpUser = process.env.SMTP_USER?.trim(); const smtpPassword = process.env.SMTP_PASSWORD;
    const now = new Date();
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now);
    const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value || '';
    const localDate = `${part('year')}-${part('month')}-${part('day')}`; const localTime = `${part('hour')}:${part('minute')}`; const weekday = part('weekday'); const dayOfMonth = Number(part('day'));
    const schedules = await this.prisma.reportSchedule.findMany({ where: { status: 'ACTIVE', runTime: { lte: localTime } }, orderBy: { createdAt: 'asc' } });
    const transporter = nodemailer.createTransport({ host: smtpHost, port: Number(process.env.SMTP_PORT || 587), secure: String(process.env.SMTP_SECURE || '').toLowerCase() === 'true' || Number(process.env.SMTP_PORT || 587) === 465, auth: { user: smtpUser, pass: smtpPassword }, connectionTimeout: 15000, greetingTimeout: 10000, socketTimeout: 30000 });
    for (const candidate of schedules) {
      try {
        // A per-schedule database lock covers generation, provider acceptance and
        // lastRunAt. Re-read after locking: another worker may just have sent it.
        await this.prisma.$transaction(async (tx) => {
          const [lock] = await tx.$queryRaw<Array<{ claimed: boolean }>>`SELECT pg_try_advisory_xact_lock(hashtextextended(${candidate.id}, 0)) AS claimed`;
          if (!lock?.claimed) return;
          await tx.$queryRaw`SELECT id FROM "ReportSchedule" WHERE id = ${candidate.id} FOR UPDATE`;
          const schedule = await tx.reportSchedule.findUnique({ where: { id: candidate.id } });
          if (!schedule || schedule.status !== 'ACTIVE' || schedule.runTime > localTime) return;
          if ((schedule.frequency === 'WEEKLY' && weekday !== schedule.weekday) || (schedule.frequency === 'MONTHLY' && dayOfMonth !== 1)) return;
          if (schedule.lastRunAt) {
            const lastRunParts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(schedule.lastRunAt);
            const lastRunDate = `${lastRunParts.find((item) => item.type === 'year')?.value}-${lastRunParts.find((item) => item.type === 'month')?.value}-${lastRunParts.find((item) => item.type === 'day')?.value}`;
            if (lastRunDate === localDate) return;
          }
          if (schedule.teamKey) {
            const allowed = schedule.staffId && schedule.outletId && await tx.userOutletAccess.findFirst({
              where: { tenantId:schedule.tenantId, outletId:schedule.outletId, userId:schedule.staffId, active:true,
                outlet:{status:'ACTIVE'},user:{active:true,role:'VENDOR',organizationRole:'CHECK_IN',email:schedule.recipient,tenantId:schedule.tenantId} }
            });
            if (!allowed) return;
          }
          const whatsapp = schedule.channel === 'WHATSAPP';
          if (whatsapp ? !whatsappReady() : !this.reportDeliveryAvailable()) return;
          const range = coverageDates(schedule, now);
          const workerUser = { tenantId: schedule.tenantId, sub: 'scheduled-report-worker', role: 'VENDOR', organizationRole: 'OWNER' } as AuthUser;
          // Reuse this transaction's connection throughout generation/download,
          // including when the configured application pool has only one slot.
          const reportWorker = new VendorToolsService(tx as PrismaService, new VendorOutletAccessService(tx as PrismaService));
          if (whatsapp) {
            const staff = await reportWorker.manifestStaff({ tenantId: schedule.tenantId, outletIds: schedule.outletId ? [schedule.outletId] : [], aggregate: false });
            if (schedule.reportType !== 'GUEST_MANIFEST' || schedule.format !== 'PDF' ||
                !staff.some(m => m.id === schedule.staffId && m.connected)) {
              await tx.reportSchedule.update({ where: { id: schedule.id }, data: { status: 'PAUSED' } });
              return;
            }
          }
          const report = await reportWorker.createReport(workerUser, { type: schedule.reportType, ...range, format: schedule.format,
            slot: schedule.slot || undefined, includeCancelled: schedule.includeCancelled, outletId: schedule.outletId || undefined }, false);
          await tx.vendorReportExport.upsert({
            where: { id: report.id },
            create: { id: report.id, tenantId: schedule.tenantId, outletId: schedule.outletId, name: report.name, type: report.type, format: report.format, fromDate: new Date(range.from), toDate: new Date(range.to), slot: schedule.slot, includeCancelled: schedule.includeCancelled, rowCount: report.rows.length - 1, status: 'READY', rows: report.rows, startedAt: now, completedAt: now },
            update: { status: 'READY', rows: report.rows, error: null, completedAt: now },
          });
          const attachment = await reportWorker.downloadReport(workerUser, report.id);
          if (whatsapp) await sendManifest(schedule.staffId!, attachment.body as Buffer, range.from);
          else await transporter.sendMail({ from: { name: process.env.SMTP_FROM_NAME?.trim() || 'Voya', address: process.env.SMTP_FROM_EMAIL?.trim() || smtpUser }, to: schedule.recipient, subject: `${schedule.reportName} · ${localDate}`, text: `Your scheduled ${schedule.frequency.toLowerCase()} report is attached.`, attachments: [{ filename: attachment.filename, content: attachment.body, contentType: attachment.contentType }] });
          await tx.reportSchedule.update({ where: { id: schedule.id }, data: { lastRunAt: now } });
        }, { maxWait: 3000, timeout: 60000 });
      } catch (error) {
        console.error('Scheduled vendor report delivery failed', { scheduleId: candidate.id, message: error instanceof Error ? error.message : String(error) });
      }
    }
  }

  async updateReportSchedule(user: AuthUser, id: string, input: Record<string, unknown>, outletId?: string) {
    const schedule = await this.scheduleById(user, id, outletId);
    if (schedule.teamKey) throw new BadRequestException('Manage staff lists in Team & settings.');
    const status = String(input.status || '').toUpperCase();
    if (!['ACTIVE', 'PAUSED'].includes(status)) throw new BadRequestException('Invalid report schedule status.');
    if (status === 'ACTIVE') {
      const available = schedule.channel === 'WHATSAPP' ? whatsappReady() &&
        (await this.manifestStaff({ tenantId: schedule.tenantId, outletIds: schedule.outletId ? [schedule.outletId] : [], aggregate: false }))
          .some(m => m.id === schedule.staffId && m.connected) : this.reportDeliveryAvailable();
      if (!available) throw new ServiceUnavailableException('Scheduled report delivery is unavailable for this recipient.');
    }
    return this.prisma.reportSchedule.update({ where: { id }, data: { status } });
  }

  private async eligiblePromotionProducts(scope: OutletScope, ids?: string[]) {
    const products = await this.prisma.product.findMany({
      where: {
        tenantId: scope.tenantId, status: 'LIVE', deletedAt: null, isTestData: false,
        currentRevision: { status: 'PUBLISHED' },
        ...(scope.outletIds ? { outletId: { in: scope.outletIds } } : {}),
        ...(ids ? { id: { in: ids } } : {}),
      },
      select: { id: true, productCode: true, currency: true, currentRevision: { select: { productName: true } } },
      orderBy: { currentRevision: { productName: 'asc' } },
    });
    // Older QA fixtures can predate the isTestData flag.
    const fixture = /^(?:qa|test)(?:$|[\s_:.–-])/i;
    return products.filter(p => !fixture.test(p.currentRevision?.productName.trim() ?? '') && !fixture.test(p.productCode))
      .map(p => ({ id: p.id, experienceName: p.currentRevision?.productName || p.productCode, currency: p.currency }));
  }

  async promotionProducts(user: AuthUser, outletId?: string) {
    return this.eligiblePromotionProducts(await this.resolveOutlet(user, outletId, true));
  }

  async promotionSummary(user: AuthUser, outletId?: string) {
    const { tenantId, outletIds } = await this.resolveOutlet(user, outletId, true);
    const until = new Date();
    const since = new Date(until.getTime() - 90 * 86400000);
    const outlets = outletIds === null ? Prisma.empty : outletIds.length
      ? Prisma.sql`AND b."outletId" IN (${Prisma.join(outletIds)})` : Prisma.sql`AND FALSE`;
    // Null promotion groups are part of the denominator. Each booking has at most one economics snapshot.
    const rows = await this.prisma.$queryRaw<Array<{
      id: string | null; name: string | null; currency: string; bookings: bigint; funded: string;
    }>>`
      SELECT p.id, p.name, b.currency, COUNT(*)::bigint AS bookings,
        SUM(COALESCE((s."promotionContext" #>> '{fundingBreakdown,SUPPLIER}')::numeric,
          CASE WHEN s."promotionFunder" = 'SUPPLIER' THEN s."promotionAmount" ELSE 0 END))::text AS funded
      FROM "Booking" b
      LEFT JOIN "BookingEconomicsSnapshot" s ON s."bookingId" = b.id
      LEFT JOIN "Promotion" p ON p.id = s."promotionContext" ->> 'vendorPromotionId'
        AND p."productId" = b."productId"
      WHERE b."vendorTenantId" = ${tenantId} ${outlets}
        AND b."createdAt" >= ${since} AND b."createdAt" < ${until}
        AND b.status NOT IN ('CANCELLED','VENDOR_REJECTED','MANUAL_REJECTED','CONFIRMATION_EXPIRED')
      GROUP BY p.id, p.name, b.currency
      ORDER BY bookings DESC, p.id ASC
    `;
    const totals = new Map<string, { currency: string; funded: number; bookings: number }>();
    const ranking = new Map<string, { name: string; bookings: number }>();
    let allBookings = 0;
    let bookings = 0;
    for (const row of rows) {
      const count = Number(row.bookings);
      allBookings += count;
      if (!row.id || !row.name) continue;
      bookings += count;
      const currency = totals.get(row.currency) ?? { currency: row.currency, funded: 0, bookings: 0 };
      currency.funded += Number(row.funded);
      currency.bookings += count;
      totals.set(row.currency, currency);
      ranking.set(row.id, { name: row.name, bookings: (ranking.get(row.id)?.bookings ?? 0) + count });
    }
    const best = [...ranking.values()].sort((a, b) => b.bookings - a.bookings)[0] ?? null;
    return { bookings, allBookings, amounts: [...totals.values()], best };
  }

  async listPromotions(user: AuthUser, outletId?: string) {
    const scope = await this.resolveOutlet(user, outletId, true); const tenantId = scope.tenantId;
    const rows = await this.prisma.promotion.findMany({ where: { product: { tenantId, ...(scope.outletIds ? { outletId: { in: scope.outletIds } } : {}) } }, include: { product: { include: { currentRevision: { select: { productName: true } } } } }, orderBy: [{ active: 'desc' }, { startsAt: 'desc' }] });
    const impact = await vendorPromotionImpact(this.prisma, rows.map(row => row.id));
    return rows.map(row => ({
      id: row.id, name: row.name, productId: row.productId, currency: row.product.currency, productName: row.product.currentRevision?.productName || row.product.productCode,
      promotionType: row.promotionType, discountPercent: Number(row.discountPercent),
      discountAmount: row.discountAmount == null ? null : Number(row.discountAmount), conditionValue: row.conditionValue,
      startsAt: row.startsAt, endsAt: row.endsAt, bookingStartsAt: row.bookingStartsAt, bookingEndsAt: row.bookingEndsAt,
      validWeekdays: row.validWeekdays, stackWithPlatform: row.stackWithPlatform, fundingOwner: row.fundingOwner,
      maxDiscountedBookings: row.maxDiscountedBookings, bookings: impact.get(row.id)?.bookings ?? 0,
      sales: impact.get(row.id)?.sales ?? 0, impactTrackingAvailable: true, active: row.active, draft: row.draft,
      adminPauseReason: row.adminPauseReason,
    }));
  }

  async createPromotion(user: AuthUser, input: Record<string, unknown>, outletId?: string) {
    const scope = await this.resolveOutlet(user, outletId);
    const productIds = Array.isArray(input.productIds) ? [...new Set(input.productIds.map(String).filter(Boolean))] : input.productId ? [String(input.productId)] : [];
    const draft = Boolean(input.draft);
    const name = String(input.name || '').trim() || (draft ? 'Untitled promotion' : '');
    const promotionType = String(input.promotionType || 'PERCENTAGE_OFF').toUpperCase();
    const discountPercent = Number(input.discountPercent || 0);
    const discountAmount = input.discountAmount == null || input.discountAmount === '' ? null : Number(input.discountAmount);
    const conditionValue = input.conditionValue == null || input.conditionValue === '' ? null : Number(input.conditionValue);
    const startsAtInput = String(input.startsAt || '');
    const endsAtInput = String(input.endsAt || '');
    const startsAt = startsAtInput ? new Date(startsAtInput) : null;
    const endsAt = endsAtInput ? new Date(endsAtInput) : null;
    if (endsAt && /^\d{4}-\d{2}-\d{2}$/.test(endsAtInput)) endsAt.setUTCHours(23, 59, 59, 999);
    const bookingStartsAtInput = String(input.bookingStartsAt || '');
    const bookingEndsAtInput = String(input.bookingEndsAt || '');
    const bookingStartsAt = bookingStartsAtInput ? new Date(bookingStartsAtInput) : null;
    const bookingEndsAt = bookingEndsAtInput ? new Date(bookingEndsAtInput) : null;
    if (bookingEndsAt && /^\d{4}-\d{2}-\d{2}$/.test(bookingEndsAtInput)) bookingEndsAt.setUTCHours(23, 59, 59, 999);
    const validWeekdays = Array.isArray(input.validWeekdays) ? input.validWeekdays.map(String) : [];
    const requiresCondition = ['EARLY_BIRD', 'LAST_MINUTE', 'GROUP_DISCOUNT'].includes(promotionType);
    const maxDiscountedBookings = input.maxDiscountedBookings == null || input.maxDiscountedBookings === '' ? null : Number(input.maxDiscountedBookings);
    const supportedType = ['PERCENTAGE_OFF', 'FLAT_OFF', 'EARLY_BIRD', 'LAST_MINUTE', 'GROUP_DISCOUNT'].includes(promotionType);
    const fixed = promotionType === 'FLAT_OFF' || (['EARLY_BIRD','LAST_MINUTE','GROUP_DISCOUNT'].includes(promotionType) && discountAmount != null && discountPercent === 0);
    const invalidDiscount = fixed
      ? (draft ? (discountAmount != null && (!Number.isFinite(discountAmount) || discountAmount < 0)) : (!Number.isFinite(discountAmount) || (discountAmount as number) <= 0))
      : (draft ? (!Number.isFinite(discountPercent) || discountPercent < 0 || discountPercent > 100) : (!Number.isFinite(discountPercent) || discountPercent <= 0 || discountPercent > 100));
    const datesInvalid = (startsAt && Number.isNaN(startsAt.getTime())) || (endsAt && Number.isNaN(endsAt.getTime())) || (startsAt && endsAt && endsAt <= startsAt);
    const conditionInvalid = requiresCondition && (draft ? conditionValue != null && (!Number.isInteger(conditionValue) || conditionValue < 1) : (!Number.isInteger(conditionValue) || (conditionValue as number) < 1));
    if (!productIds.length || !supportedType || invalidDiscount || datesInvalid || (!draft && (!name || !startsAt || !endsAt)) || conditionInvalid || (maxDiscountedBookings != null && (!Number.isInteger(maxDiscountedBookings) || maxDiscountedBookings < 1)) || (bookingStartsAt && Number.isNaN(bookingStartsAt.getTime())) || (bookingEndsAt && Number.isNaN(bookingEndsAt.getTime())) || (bookingStartsAt && bookingEndsAt && bookingEndsAt <= bookingStartsAt) || validWeekdays.some((day) => !['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'].includes(day))) throw new BadRequestException('Choose a product and provide valid promotion details. Published promotions require a discount and activity date range.');
    const products = await this.eligiblePromotionProducts(scope, productIds);
    if (products.length !== productIds.length) throw new NotFoundException('Choose live products available in this outlet.');
    if (fixed && new Set(products.map(p => p.currency)).size > 1) throw new BadRequestException('Fixed discounts require products in one currency.');
    const overlap = draft || !startsAt || !endsAt ? null : await this.prisma.promotion.findFirst({ where: { productId: { in: productIds }, active: true, draft: false, startsAt: { lt: endsAt }, endsAt: { gt: startsAt } }, select: { id: true } });
    if (overlap) throw new BadRequestException('An active promotion already overlaps this product and activity window.');
    await allowNew(this.prisma,scope.tenantId,'promotion');
    const rows = await this.prisma.$transaction(productIds.map((productId) => this.prisma.promotion.create({ data: { productId, name, promotionType, discountPercent: fixed ? 0 : discountPercent, discountAmount: fixed ? discountAmount : null, conditionValue, startsAt, endsAt, bookingStartsAt, bookingEndsAt, validWeekdays, stackWithPlatform: Boolean(input.stackWithPlatform), fundingOwner: 'SUPPLIER', maxDiscountedBookings, draft, active: !draft } })));
    return { ids: rows.map((row) => row.id) };
  }

  async updatePromotion(user: AuthUser, id: string, input: Record<string, unknown>, outletId?: string) {
    const scope = await this.resolveOutlet(user, outletId); const tenantId = scope.tenantId;
    const existing = await this.prisma.promotion.findFirst({ where: { id, product: { tenantId, ...(scope.outletIds ? { outletId: { in: scope.outletIds } } : {}) } }, select: { id: true, productId: true, draft: true, startsAt: true, endsAt: true, adminPauseReason: true } });
    if (!existing) throw new NotFoundException('Promotion not found.');
    if (input.active !== false && existing.adminPauseReason) throw new ConflictException('Voya Admin paused this promotion. Contact Voya for review.');
    if (input.active !== false && !(await this.eligiblePromotionProducts(scope, [existing.productId])).length) {
      throw new BadRequestException('This product is no longer live. Choose a live product for a new promotion.');
    }
    if (typeof input.active === 'boolean') {
      if (input.active && existing.draft) throw new BadRequestException('Edit and complete the promotion draft before publishing it.');
      if (input.active && existing.startsAt && existing.endsAt) {
        const overlap = await this.prisma.promotion.findFirst({ where: { id: { not: id }, productId: existing.productId, active: true, draft: false, startsAt: { lt: existing.endsAt }, endsAt: { gt: existing.startsAt } }, select: { id: true } });
        if (overlap) throw new BadRequestException('An active promotion already overlaps this product and activity window.');
      }
      if (!input.active) {
        return this.prisma.promotion.update({ where: { id }, data: { active: false }, select: { id: true, active: true, draft: true } });
      }
      const updated = await this.prisma.promotion.updateMany({
        where: { id, draft: false, adminPauseReason: null }, data: { active: true },
      });
      if (!updated.count) throw new ConflictException('The promotion changed. Reload to check the current status.');
      return { id, active: true, draft: false };
    }
    if (!existing.draft) throw new BadRequestException('Only draft promotions can be edited.');
    const active = input.draft === false;
    const name = String(input.name || '').trim() || (active ? '' : 'Untitled promotion');
    const promotionType = String(input.promotionType || '').toUpperCase();
    const discountPercent = Number(input.discountPercent || 0);
    const discountAmount = input.discountAmount == null || input.discountAmount === '' ? null : Number(input.discountAmount);
    const conditionValue = input.conditionValue == null || input.conditionValue === '' ? null : Number(input.conditionValue);
    const startsAtInput = String(input.startsAt || '');
    const endsAtInput = String(input.endsAt || '');
    const startsAt = startsAtInput ? new Date(startsAtInput) : null;
    const endsAt = endsAtInput ? new Date(endsAtInput) : null;
    if (endsAt && /^\d{4}-\d{2}-\d{2}$/.test(endsAtInput)) endsAt.setUTCHours(23, 59, 59, 999);
    const bookingStartsAt = input.bookingStartsAt ? new Date(String(input.bookingStartsAt)) : null;
    const bookingEndsAt = input.bookingEndsAt ? new Date(String(input.bookingEndsAt)) : null;
    if (bookingEndsAt && /^\d{4}-\d{2}-\d{2}$/.test(String(input.bookingEndsAt))) bookingEndsAt.setUTCHours(23, 59, 59, 999);
    const validWeekdays = Array.isArray(input.validWeekdays) ? input.validWeekdays.map(String) : [];
    const conditionRequired = ['EARLY_BIRD', 'LAST_MINUTE', 'GROUP_DISCOUNT'].includes(promotionType);
    const maxDiscountedBookings = input.maxDiscountedBookings == null || input.maxDiscountedBookings === '' ? null : Number(input.maxDiscountedBookings);
    const fixed = promotionType === 'FLAT_OFF' || (['EARLY_BIRD','LAST_MINUTE','GROUP_DISCOUNT'].includes(promotionType) && discountAmount != null && discountPercent === 0);
    const invalidDiscount = fixed
      ? (active ? (!Number.isFinite(discountAmount) || (discountAmount as number) <= 0) : discountAmount != null && (!Number.isFinite(discountAmount) || discountAmount < 0))
      : (active ? (!Number.isFinite(discountPercent) || discountPercent <= 0 || discountPercent > 100) : (!Number.isFinite(discountPercent) || discountPercent < 0 || discountPercent > 100));
    const datesInvalid = (startsAt && Number.isNaN(startsAt.getTime())) || (endsAt && Number.isNaN(endsAt.getTime())) || (startsAt && endsAt && endsAt <= startsAt);
    const conditionInvalid = conditionRequired && (active ? (!Number.isInteger(conditionValue) || (conditionValue as number) < 1) : conditionValue != null && (!Number.isInteger(conditionValue) || conditionValue < 1));
    if (!name || !['PERCENTAGE_OFF', 'FLAT_OFF', 'EARLY_BIRD', 'LAST_MINUTE', 'GROUP_DISCOUNT'].includes(promotionType) || invalidDiscount || datesInvalid || (active && (!startsAt || !endsAt)) || conditionInvalid || (maxDiscountedBookings != null && (!Number.isInteger(maxDiscountedBookings) || maxDiscountedBookings < 1)) || (bookingStartsAt && Number.isNaN(bookingStartsAt.getTime())) || (bookingEndsAt && Number.isNaN(bookingEndsAt.getTime())) || (bookingStartsAt && bookingEndsAt && bookingEndsAt <= bookingStartsAt) || validWeekdays.some((day) => !['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'].includes(day))) throw new BadRequestException('Choose a product and provide valid promotion details. Published promotions require a discount and activity date range.');
    if (active && startsAt && endsAt) {
      const overlap = await this.prisma.promotion.findFirst({ where: { id: { not: id }, productId: existing.productId, active: true, draft: false, startsAt: { lt: endsAt }, endsAt: { gt: startsAt } }, select: { id: true } });
      if (overlap) throw new BadRequestException('An active promotion already overlaps this product and activity window.');
    }
    return this.prisma.promotion.update({ where: { id }, data: { name, promotionType, discountPercent: fixed ? 0 : discountPercent, discountAmount: fixed ? discountAmount : null, conditionValue, startsAt, endsAt, bookingStartsAt, bookingEndsAt, validWeekdays, stackWithPlatform: Boolean(input.stackWithPlatform), maxDiscountedBookings, draft: !active, active } });
  }

  private async readReports(tenantId: string): Promise<ReportSnapshot[]> {
    const setting = await this.prisma.globalSetting.findFirst({ where: { tenantId, key: 'vendor_reports' }, select: { value: true } });
    const value = setting?.value;
    return value && typeof value === 'object' && Array.isArray((value as { reports?: unknown }).reports) ? (value as { reports: ReportSnapshot[] }).reports : [];
  }

  private async writeReports(tenantId: string, reports: ReportSnapshot[]) {
    const existing = await this.prisma.globalSetting.findFirst({ where: { tenantId, key: 'vendor_reports' }, select: { id: true } });
    if (existing) return this.prisma.globalSetting.update({ where: { id: existing.id }, data: { value: { reports } } });
    return this.prisma.globalSetting.create({ data: { tenantId, key: 'vendor_reports', value: { reports } } });
  }

  async createReport(user: AuthUser, input: ReportExportRequest, persistLegacy = true) {
    const scope = await this.resolveOutlet(user, input.outletId, true); const tenantId = scope.tenantId; const normalized = String(input.type || '').toUpperCase();
    if (!REPORT_TYPES.includes(normalized as typeof REPORT_TYPES[number])) throw new BadRequestException('Unsupported report type.');
    this.assertReportAllowed(user, normalized);
    const format = String(input.format || 'CSV').toUpperCase();
    if (!['CSV', 'XLSX', 'PDF'].includes(format)) throw new BadRequestException('Unsupported report format.');
    const from = input.from ? new Date(input.from) : null; const to = input.to ? new Date(input.to) : null;
    // Date inputs from the reports form are calendar dates. Include the full final day.
    if (to && /^\d{4}-\d{2}-\d{2}$/.test(String(input.to))) to.setUTCHours(23, 59, 59, 999);
    if ((from && Number.isNaN(from.getTime())) || (to && Number.isNaN(to.getTime())) || (from && to && to < from)) throw new BadRequestException('Report date range is invalid.');
    const serviceDate = from || to ? { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } : undefined;
    const rows: string[][] = [];
    const options = manifestOptions(input, normalized);
    const outletWhere = scope.outletIds ? { outletId: { in: scope.outletIds } } : {};
    if (normalized === 'BOOKINGS') {
      const bookings = reportPages(page => this.prisma.booking.findMany({ ...page, where: { vendorTenantId: tenantId, ...outletWhere, ...(serviceDate ? { serviceDate } : {}) }, orderBy: [{ serviceDate: 'desc' }, { id: 'desc' }], include: { product: { select: { productCode: true, currentRevision: { select: { productName: true } } } } } }));
      rows.push(['Booking', 'Product', 'Service date', 'Status', 'Pax', 'Amount']);
      for await (const booking of bookings) rows.push([booking.bookingCode, booking.product.currentRevision?.productName || booking.product.productCode, booking.serviceDate.toISOString().slice(0, 10), booking.status, String(booking.pax), String(booking.amount)]);
    } else if (normalized === 'PRODUCTS') {
      const products = reportPages(page => this.prisma.product.findMany({ ...page, where: { tenantId, ...outletWhere }, orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }], include: { currentRevision: { select: { productName: true, cityName: true } } } }));
      rows.push(['Product code', 'Name', 'Destination', 'Status', 'Updated']);
      for await (const product of products) rows.push([product.productCode, product.currentRevision?.productName || '', product.currentRevision?.cityName || '', product.status, product.updatedAt.toISOString()]);
    } else if (normalized === 'PAYOUTS') {
      const payoutProductInclude = { select: { productCode: true, currentRevision: { select: { productName: true } } } };
      const batches = reportPages(page => this.prisma.settlementBatch.findMany({ ...page,
        where: { vendorTenantId: tenantId, ...outletWhere, ...(from || to ? { createdAt: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } } : {}) },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        include: { lines: { include: { booking: { include: { product: payoutProductInclude } } } } },
      }));
      rows.push(['Payout batch', 'Activity period', 'Booking', 'Product', 'Currency', 'Gross booking value', 'Adjustments', 'Net payout', 'Status']);
      for await (const batch of batches) for (const line of batch.lines) rows.push([batch.batchCode, `${batch.periodFrom?.toISOString().slice(0, 10) || ''} – ${batch.periodTo?.toISOString().slice(0, 10) || ''}`, line.booking?.bookingCode || line.lineType, line.booking?.product.currentRevision?.productName || line.booking?.product.productCode || line.lineType, line.currency, String(line.grossBookingValue), String(line.adjustmentAmount), String(line.netVendorPayable), batch.status]);
    } else if (normalized === 'COMMISSION_INVOICES') {
      const invoices = reportPages(page => this.prisma.commissionInvoice.findMany({ ...page,
        where: {
          ...issuedInvoiceScope(), vendorTenantId: tenantId,
          ...(scope.outletIds && { AND: { settlementBatch: outletWhere } }),
          ...(from || to ? { issuedAt: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } } : {}),
        },
        orderBy: [{ issuedAt: 'desc' }, { id: 'desc' }], include: { settlementBatch: { select: { batchCode: true } } },
      }));
      rows.push(['Invoice number', 'Financial year', 'Settlement batch', 'Period from', 'Period to', 'Currency', 'Commission subtotal', 'GST on commission', 'Invoice total', 'Status', 'Issued at', 'Invoice type']);
      for await (const invoice of invoices) rows.push([invoice.invoiceNumber, invoice.financialYear, invoice.settlementBatch.batchCode, invoice.periodFrom?.toISOString().slice(0, 10) || '', invoice.periodTo?.toISOString().slice(0, 10) || '', invoice.currency, String(invoice.commissionSubtotal), String(invoice.gstOnCommissionAmount), String(invoice.totalAmount), invoice.status, invoice.issuedAt?.toISOString() || '', isSimulatedInvoice(invoice.invoiceNumber) ? 'Simulated · Demo only · Not a tax invoice' : 'Standard']);
    } else if (normalized === 'TDS_TCS_CERTIFICATES') {
      const batches = reportPages(page => this.prisma.settlementBatch.findMany({ ...page, where: { vendorTenantId: tenantId, ...outletWhere, ...(from || to ? { createdAt: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } } : {}) }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], include: { lines: { select: { currency: true, components: true, booking: { select: { bookingCode: true } } } } } }));
      rows.push(['Settlement batch', 'Booking', 'Currency', 'GST on commission', 'TDS 194-O', 'GST TCS', 'Status', 'Created']);
      for await (const batch of batches) for (const line of batch.lines) {
        const components = line.components && typeof line.components === 'object' ? line.components as Record<string, unknown> : {};
        rows.push([batch.batchCode, line.booking?.bookingCode || 'Adjustment', line.currency, String(components.gstOnCommissionAmount ?? 0), String(components.tds194OAmount ?? 0), String(components.gstTcsAmount ?? 0), batch.status, batch.createdAt.toISOString()]);
      }
    } else if (normalized === 'PROMOTIONS') {
      // Match the Promotions summary, including supplier funding on split-funded discounts.
      const funded = await this.prisma.$queryRaw<Array<{ id: string; name: string; product: string; currency: string; bookings: bigint; funded: string }>>`
        SELECT p.id, p.name, pr."productCode" AS product, b.currency, COUNT(*)::bigint AS bookings,
          SUM(COALESCE((s."promotionContext" #>> '{fundingBreakdown,SUPPLIER}')::numeric,
            CASE WHEN s."promotionFunder" = 'SUPPLIER' THEN s."promotionAmount" ELSE 0 END))::text AS funded
        FROM "Booking" b
        JOIN "BookingEconomicsSnapshot" s ON s."bookingId" = b.id
        JOIN "Promotion" p ON p.id = s."promotionContext" ->> 'vendorPromotionId' AND p."productId" = b."productId"
        JOIN "Product" pr ON pr.id = b."productId" AND pr."tenantId" = b."vendorTenantId"
        WHERE b."vendorTenantId" = ${tenantId}
          ${scope.outletIds === null ? Prisma.empty : scope.outletIds.length ? Prisma.sql`AND b."outletId" IN (${Prisma.join(scope.outletIds)})` : Prisma.sql`AND FALSE`}
          ${from ? Prisma.sql`AND b."createdAt" >= ${from}` : Prisma.empty}
          ${to ? Prisma.sql`AND b."createdAt" <= ${to}` : Prisma.empty}
          AND b.status NOT IN ('CANCELLED','VENDOR_REJECTED','MANUAL_REJECTED','CONFIRMATION_EXPIRED')
        GROUP BY p.id, p.name, pr."productCode", b.currency ORDER BY bookings DESC, p.id, b.currency
      `;
      rows.push(['Promotion', 'Product code', 'Currency', 'Bookings', 'Vendor-funded discount', 'Promotion ID']);
      for (const item of funded) rows.push([item.name, item.product, item.currency, String(item.bookings), item.funded, item.id]);
    } else if (normalized === 'PRODUCT_PERFORMANCE') {
      const viewCounts = await this.prisma.productViewEvent.groupBy({
        by: ['productId'],
        where: { vendorTenantId: tenantId, ...(scope.outletIds ? { productId: { in: (await this.prisma.product.findMany({ where: { tenantId, ...outletWhere }, select: { id: true } })).map((item) => item.id) } } : {}), ...(from || to ? { viewedAt: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } } : {}) },
        _count: { _all: true },
      });
      const viewedProducts = viewCounts.length ? await this.prisma.product.findMany({ where: { tenantId, ...outletWhere, id: { in: viewCounts.map((view) => view.productId) } }, select: { id: true, productCode: true, currentRevision: { select: { productName: true } } } }) : [];
      const bookings = reportPages(page => this.prisma.booking.findMany({ ...page, orderBy: { id: 'asc' },  where: { vendorTenantId: tenantId, ...outletWhere, ...(serviceDate ? { serviceDate } : {}) }, include: { product: { select: { productCode: true, currentRevision: { select: { productName: true } } } } } }));
      const grouped = new Map<string, { name: string; views: number; bookings: number; guests: number; revenue: number }>();
      const viewedProductById = new Map(viewedProducts.map((product) => [product.id, product]));
      for (const view of viewCounts) {
        const product = viewedProductById.get(view.productId); if (!product) continue; const key = product.productCode;
        const current = grouped.get(key) || { name: product.currentRevision?.productName || key, views: 0, bookings: 0, guests: 0, revenue: 0 };
        current.views += view._count._all; grouped.set(key, current);
      }
      for await (const booking of bookings) {
        const key = booking.product.productCode; const current = grouped.get(key) || { name: booking.product.currentRevision?.productName || key, views: 0, bookings: 0, guests: 0, revenue: 0 };
        current.bookings += 1; current.guests += booking.pax; current.revenue += Number(booking.amount); grouped.set(key, current);
      }
      rows.push(['Product code', 'Product', 'Views', 'Bookings', 'Guests', 'Conversion (bookings / views)', 'Revenue']);
      for (const [code, item] of grouped) rows.push([code, item.name, String(item.views), String(item.bookings), String(item.guests), item.views ? `${((item.bookings / item.views) * 100).toFixed(2)}%` : '—', item.revenue.toFixed(2)]);
    } else if (normalized === 'REVIEWS') {
      const reviews = reportPages(page => this.prisma.vendorReview.findMany({ ...page,
        where: { tenantId, ...(scope.outletIds ? { product: { outletId: { in: scope.outletIds } } } : {}), status: 'PUBLISHED', ...(from || to ? { reviewedAt: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } } : {}) },
        orderBy: [{ reviewedAt: 'desc' }, { id: 'desc' }], omit: { photos: true },
        include: { product: { select: { productCode: true, currentRevision: { select: { productName: true } } } } },
      }), 1000);
      rows.push(['Review date', 'Product', 'Rating', 'Reviewer', 'Title', 'Review', 'Vendor reply', 'Reply date', 'Source']);
      for await (const review of reviews) rows.push([
        review.reviewedAt.toISOString().slice(0, 10),
        review.product.currentRevision?.productName || review.product.productCode,
        String(review.rating), review.reviewerName || '', review.title || '', review.comment || '', review.vendorReply || '',
        review.repliedAt?.toISOString().slice(0, 10) || '', review.source,
      ]);
    } else {
      const bookings = reportPages(page => this.prisma.booking.findMany({ ...page, where: { vendorTenantId: tenantId, ...outletWhere, ...(serviceDate ? { serviceDate } : {}), ...(normalized === 'CANCELLATIONS' ? { status: 'CANCELLED' as const } : {
        status: { in: ['CONFIRMED','FULFILLED','REDEEMED','CUSTOMER_CHANGE_REQUESTED','COMPLETED', ...(options.includeCancelled ? ['CANCELLED' as const] : [])] },
        ...(options.slot ? { session: { localStartTime: options.slot } } : {})
      }) }, orderBy: [{ serviceDate: 'desc' }, { id: 'desc' }], include: { product: { select: { productCode: true, currentRevision: { select: { productName: true } } } }, session: { select: { localStartTime: true } }, travellers: { orderBy: { sequence: 'asc' } }, operationalSnapshot: true, cancellation: { include: { refund: true } } } }));
      if (normalized === 'GUEST_MANIFEST') {
        rows.push(['Booking', 'Service date', 'Product', 'Guest name', 'Contact number', 'Guest count', 'Pickup details', 'Status', 'Departure (local)']);
        for await (const booking of bookings) {
          const product = booking.product.currentRevision?.productName || booking.product.productCode;
          const suppliedPickup = (booking.operationalSnapshot?.pickupSnapshot as any)?.supplied;
          const pickup = typeof suppliedPickup === 'string' ? suppliedPickup : suppliedPickup ? Object.entries(suppliedPickup).map(([key, value]) => `${key}: ${String(value)}`).join('; ') : '';
          const guests = booking.travellers.length ? booking.travellers : [{ fullName: booking.customerName, phone: null, quantity: booking.pax }];
          for (const guest of guests) rows.push([booking.bookingCode, booking.serviceDate.toISOString().slice(0, 10), product, guest.fullName || '', guest.phone || '', String(guest.quantity), pickup, booking.status, booking.session?.localStartTime || 'Day']);
        }
      } else {
        rows.push(['Booking', 'Service date', 'Product', 'Cancellation reason', 'Reason category', 'Refund amount', 'Refund status', 'Refund entitlement', 'Booking amount', 'Status', 'Cancelled by']);
        for await (const booking of bookings) rows.push([booking.bookingCode, booking.serviceDate.toISOString().slice(0, 10), booking.product.currentRevision?.productName || booking.product.productCode, booking.cancellation?.reason || '', booking.cancellation?.reasonCategory || '', booking.cancellation?.refund ? String(booking.cancellation.refund.amount) : '', booking.cancellation?.refund?.status || '', String(booking.cancellation?.refundEntitlement ?? ''), String(booking.amount), booking.status, booking.cancellation?.initiator || 'Unknown']);
      }
    }
    const reportName = reportNameFor(normalized);
    const report: ReportSnapshot = { id: randomUUID(), name: reportName, type: normalized, format: format as ReportFormat, createdAt: new Date().toISOString(), status: 'READY', rows };
    if (!persistLegacy) return { ...report, downloadUrl: '/api/vendor/reports/' + report.id + '/download' };
    const reports = [report, ...(await this.readReports(tenantId)).filter((item) => item.id !== report.id)].slice(0, 20); await this.writeReports(tenantId, reports); return { ...report, downloadUrl: `/api/vendor/reports/${report.id}/download` };
  }

  async downloadReport(user: AuthUser, id: string, outletId?: string) {
    const scope = await this.resolveOutlet(user, outletId, true); const tenantId = scope.tenantId;
    const allowed = vendorReportTypesFor(user);
    const saved = await this.prisma.vendorReportExport.findFirst({ where: { id, tenantId, type: { in: allowed }, ...(scope.outletIds ? { outletId: { in: scope.outletIds } } : {}) } });
    const legacy = saved || !scope.aggregate ? null : (await this.readReports(tenantId)).find((item) => item.id === id && allowed.includes(item.type));
    if (!saved && !legacy) throw new NotFoundException('Report not found.');
    if (saved && saved.status !== 'READY') throw new BadRequestException(saved.status === 'FAILED' ? 'This report could not be generated.' : 'This report is not ready to download yet.');
    const report = saved ? { ...saved, rows: Array.isArray(saved.rows) ? saved.rows as string[][] : [], createdAt: saved.createdAt.toISOString(), format: saved.format as ReportFormat } : legacy!;
    // Older exports could include drafts. Filter a copy without rewriting the snapshot.
    if (report.type === 'COMMISSION_INVOICES') {
      const statusColumn = report.rows[0]?.indexOf('Status');
      report.rows = report.rows.filter((row, index) => index === 0 || row[statusColumn] === 'ISSUED');
    }
    if (report.format === 'PDF') {
      return { filename: report.type.toLowerCase() + '-' + report.id + '.pdf', contentType: 'application/pdf', body: await reportPdf(report) };
    }
    if (report.format === 'XLSX') {
      const workbook = new ExcelJS.Workbook();
      workbook.creator = 'VOYA Partner Hub'; workbook.created = new Date(report.createdAt);
      const worksheet = workbook.addWorksheet('Report', { views: [{ state: 'frozen', ySplit: 1 }] });
      worksheet.addRows(report.rows);
      const header = worksheet.getRow(1); header.font = { bold: true }; header.eachCell((cell) => { cell.alignment = { vertical: 'middle' }; });
      worksheet.columns.forEach((column, index) => { column.width = Math.min(42, report.rows.reduce((max, row) => Math.max(max, String(row[index] ?? '').length + 2), 14)); });
      return { filename: `${report.type.toLowerCase()}-${report.id}.xlsx`, contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', body: Buffer.from(await workbook.xlsx.writeBuffer()) };
    }
    const csv = report.rows.map((row) => row.map((cell) => csvCell(cell)).join(',')).join('\r\n');
    return { filename: `${report.type.toLowerCase()}-${report.id}.csv`, contentType: 'text/csv; charset=utf-8', body: csv };
  }
}
