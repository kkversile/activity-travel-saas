import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { guideLanguageTokens, type GuideLanguageSelection } from './guide-languages';
import { productDestinationKey, type ProductDestination } from './product-entry-contract';

export const referenceAvailabilityKey = 'catalogue.retired-reference-choices';
export enum ReferenceChoiceKind {
  Destination = 'destination',
  Language = 'language',
}
type References = Record<ReferenceChoiceKind, string[]>;

export async function readReferenceAvailability(db: Pick<Prisma.TransactionClient, 'globalSetting'>) {
  const setting = await db.globalSetting.findFirst({
    where: { tenantId: null, key: referenceAvailabilityKey },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true, value: true },
  });
  const value = setting?.value as Partial<References> | null;
  return {
    id: setting?.id,
    retired: {
      destination: Array.isArray(value?.destination) ? value.destination : [],
      language: Array.isArray(value?.language) ? value.language : [],
    },
  };
}

export type ProductReferences = GuideLanguageSelection & {
  cityName?: string | null; stateName?: string | null; countryName?: string | null;
};

function destination(value: ProductReferences | undefined): ProductDestination {
  return { country: value?.countryName ?? '', state: value?.stateName ?? '', city: value?.cityName ?? '' };
}

export async function assertProductReferencesAvailable(db: Prisma.TransactionClient, input: ProductReferences, previous?: ProductReferences) {
  const current = destination(previous);
  const selection = {
    country: input.countryName ?? current.country,
    state: input.stateName ?? current.state,
    city: input.cityName ?? current.city,
  };
  const selectedPlace = productDestinationKey(selection);
  const changedPlace = selectedPlace !== productDestinationKey(current);
  const previousLanguages = new Set(guideLanguageTokens(previous));
  const addedLanguages = guideLanguageTokens(input).filter(language => !previousLanguages.has(language));
  if (!changedPlace && !addedLanguages.length) return;
  const { retired } = await readReferenceAvailability(db);
  if (changedPlace && retired.destination.includes(selectedPlace))
    throw new ConflictException('This destination has been retired. Choose an active destination.');
  if (addedLanguages.some(language => retired.language.includes(language)))
    throw new ConflictException('A selected guide language has been retired. Choose an active language.');
}
