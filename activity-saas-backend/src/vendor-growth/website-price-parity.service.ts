import { ConflictException, Injectable } from '@nestjs/common';
import { Prisma, TravellerType } from '@prisma/client';
import { cacheQuoteReads, CommercialService } from '../commercial/commercial.service';
import { guestEligibilityOf } from '../common/guest-eligibility';
import { groupGuestRule, vendorGroupPricing } from '../common/vendor-group-pricing';
import { CutoffService } from '../eligibility/cutoff.service';
import { calculatedAvailable } from '../inventory/inventory.types';

type Rule = { type: TravellerType; minCount: number; maxCount: number };
type Party = { travellerType: TravellerType; quantity: number }[];

function representativeParties(plan: {
  travellerRules: Rule[]; adultRequired: boolean; minAdultRequired: number; minPax: number; maxPax: number;
}, maxCapacity: number): Party[] {
  const rules = plan.travellerRules;
  const adultMinimum = Math.max(Number(plan.adultRequired), plan.minAdultRequired);
  if (adultMinimum && !rules.some(rule => rule.type === 'ADULT')) return [];
  const minimum = Math.max(1, plan.minPax);
  const maximum = Math.min(24, maxCapacity, plan.maxPax);
  const base = rules.map(rule => Math.max(rule.minCount, rule.type === 'ADULT' ? adultMinimum : 0));
  if (base.some((value, index) => value > rules[index].maxCount)) return [];
  const parties = new Map<string, Party>();
  for (const [index, rule] of rules.entries()) {
    if (!rule.maxCount) continue;
    for (const target of new Set([minimum, maximum])) {
      const quantities = [...base];
      const otherMinimum = base.reduce((sum, value, i) => sum + (i === index ? 0 : value), 0);
      quantities[index] = Math.min(rule.maxCount, Math.max(base[index], 1, target - otherMinimum));
      const total = quantities.reduce((sum, value) => sum + value, 0);
      if (total > maximum) continue;
      let missing = Math.max(0, target - total);
      for (const [i, fallback] of rules.entries()) {
        const extra = Math.min(missing, fallback.maxCount - quantities[i]);
        quantities[i] += extra;
        missing -= extra;
      }
      if (quantities.reduce((sum, value) => sum + value, 0) < minimum) continue;
      parties.set(quantities.join(','), rules.flatMap(({ type }, i) =>
        quantities[i] ? [{ travellerType: type, quantity: quantities[i] }] : []));
    }
  }
  return [...parties.values()];
}

const visitorCategories = ['INDIAN', 'FOREIGN', 'SAARC'] as const;

@Injectable()
export class WebsitePriceParityService {
  constructor(private readonly commercial: CommercialService, private readonly cutoff: CutoffService) {}

  async assertPublishable(client: Prisma.TransactionClient, productIds: string[]) {
    await this.evaluate(client, productIds, false);
  }

  async startingPrices(client: Prisma.TransactionClient, productIds: string[]) {
    return this.evaluate(client, productIds, true);
  }

  private async evaluate(client: Prisma.TransactionClient, productIds: string[], preview: boolean) {
    const prices = new Map<string, number>();
    if (!productIds.length) return prices;
    const now = new Date();
    const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const plans = await client.ratePlan.findMany({
      where: { variant: { status: 'ACTIVE', archivedAt: null, productId: { in: productIds } },
        status: 'ACTIVE', currency: 'INR', validTo: { gt: day },
        commercialVersions: { some: { status: 'ACTIVE', bookingMode: 'INSTANT', OR: [{ effectiveTo: null }, { effectiveTo: { gt: day } }] } },
        ...(preview ? {} : { channelMappings: { some: { status: 'ACTIVE', channel: { active: true } } } }),
      },
      orderBy: { id: 'asc' },
      include: { travellerRules: { orderBy: { type: 'asc' } },
        variant: { select: { name: true, productId: true, unitRows: { orderBy: { rank: 'asc' }, take: 1 },
          product: { select: { currentRevision: { select: { productName: true, sourcePayload: true } } } } } },
        scheduleMappings: { where: { active: true, scheduleTemplate: { status: 'ACTIVE', archivedAt: null, capacityUnitReviewRequired: false } },
          include: { scheduleTemplate: { include: {
            sessions: { where: { serviceDate: { gte: day }, status: 'OPEN', archivedAt: null, OR: [{ slotTemplateId: null }, { slotTemplate: { active: true, archivedAt: null } }] },
              orderBy: [{ serviceDate: 'asc' }, { localStartTime: 'asc' }], include: { slotTemplate: { select: { slotCode: true } }, inventoryState: true } },
          } } } },
      },
    });
    const conflicts = [];
    for (const plan of plans) {
      const { productId, product } = plan.variant;
      const channels = await this.commercial.websiteBenchmarkChannels(client, productId, plan.variantId, plan.id);
      if (!preview && !channels.length) continue;
      const revision = product.currentRevision;
      const minAge = guestEligibilityOf(revision?.sourcePayload)?.minAge ?? 0;
      const group = vendorGroupPricing(plan);
      const rules = group && !plan.travellerRules.length ? [groupGuestRule] : plan.travellerRules;
      const partyPlan = { ...plan, travellerRules: minAge < 3 ? rules : rules.filter(rule => rule.type !== 'INFANT') };
      departures: for (const { scheduleTemplate: schedule } of plan.scheduleMappings) {
        if (schedule.variantId !== plan.variantId) continue;
        for (const session of schedule.sessions) {
          const date = session.serviceDate;
          const stock = session.inventoryState;
          if (!stock || date < plan.validFrom || date >= plan.validTo || date < schedule.effectiveFrom ||
              (schedule.effectiveTo && date >= schedule.effectiveTo) ||
              !this.cutoff.evaluate({ ...session, scheduleTemplate: schedule }, plan.cutOffMinutes, plan.dateLevelCutoffTime, now).eligible) continue;
          const available = calculatedAvailable(stock.totalCapacity, stock.blockedCapacity, stock.heldCapacity, stock.confirmedCapacity, session.status);
          if (available < 1) continue;
          const read = cacheQuoteReads();
          const unitsToCheck = schedule.capacityUnit === 'UNIT' ? new Set([1, Math.min(available, 24)]) : [1];
          const parties = Array.from(unitsToCheck).flatMap(units => {
            const pricedUnits = group?.perUnit && schedule.capacityUnit === 'UNIT' ? units : 1;
            const limits = group ? { minPax: group.minPax * pricedUnits, maxPax: group.maxPax * pricedUnits } : {};
            return representativeParties({ ...partyPlan, ...limits }, schedule.capacityUnit === 'PERSON' ? available : 24)
              .map(travellers => ({ travellers, units }));
          });
          for (const { travellers, units } of preview ? parties.slice(0, 1) : parties) {
            const input = { ratePlanId: plan.id, serviceDate: date, activityStartsAt: session.startsAt,
              slotCode: session.slotTemplate?.slotCode ?? session.sessionKey, scheduleTemplateId: schedule.id,
              units, travellers, channel: 'VOYA_WEB', agentFacingRequired: false, openDated: false };
            const base = await this.commercial.evaluateInternal(input, client, read);
            const categories = base.visitorPricingAvailable
              ? [undefined, ...visitorCategories.filter(category => category !== 'SAARC' || base.saarcPricingAvailable)] : [undefined];
            for (const visitorCategory of categories) {
              const selection = { ...input, visitorCategory };
              const website = visitorCategory ? await this.commercial.evaluateInternal(selection, client, read) : base;
              if (!website.ready || website.bookingMode !== 'INSTANT' || website.currency !== 'INR') continue;
              const rates = await this.commercial.websiteBenchmarkRates(client, selection, website.currency, channels, read);
              if (preview) {
                const amount = Math.max(Number(website.finalAmount), ...rates.map(rate => Number(rate.price)));
                prices.set(productId, Math.min(prices.get(productId) ?? Infinity, amount));
                break departures;
              }
              const higher = rates.filter(rate => new Prisma.Decimal(rate.price).gt(website.finalAmount));
              if (!higher.length) continue;
              for (const rate of higher) conflicts.push({
                productId, productName: revision?.productName || productId, variantName: plan.variant.name,
                ratePlanId: plan.id, ratePlanName: plan.name, serviceDate: date.toISOString().slice(0, 10),
                localStartTime: session.localStartTime, timezone: schedule.timezone,
                websitePrice: website.finalAmount, channelPrice: rate.price, currency: website.currency,
                channel: rate.channel, channelName: rate.name, travellers, units, visitorCategory,
              });
              break departures;
            }
          }
        }
      }
    }
    if (conflicts.length) throw new ConflictException({ code: 'WEBSITE_PRICE_PARITY',
      message: 'The website price is lower than a published channel rate. Adjust the affected rates or remove the activity from this website, then publish again.',
      details: conflicts });
    return prices;
  }
}
