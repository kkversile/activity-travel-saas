import { Injectable } from '@nestjs/common';
import { AiProvider, AiProviderResult } from './ai-provider.interface';
import { ACTIVITY_AI_REVIEW_FIELDS } from '../../common/activity-ai-review-fields';

@Injectable()
export class MockAiProvider implements AiProvider {
  async generate(input: { system: string; user: string }): Promise<AiProviderResult> {
    const request = JSON.parse(input.user) as { activityName?: string; city?: string; state?: string; country?: string; category?: string; mode?: string; selectedFields?: Array<{ key: string }>; currentFields?: Record<string, string>; task?: string; text?: string; items?: string[] };
    if (request.task === 'rewrite-listing-field') {
      const lines = request.items ?? (request.text || '').split(/\r?\n/);
      const revised = lines.map(line => line.trim().replace(/[^\S\r\n]+/g, ' ').replace(/^([a-z])/, (_, first: string) => first.toUpperCase()));
      return { model: 'mock', content: { text: request.items ? revised : revised.join('\n') } };
    }
    const name = request.activityName?.trim() || 'Untitled activity';
    const city = request.city?.trim() || 'Supplier to confirm';
    const state = request.state?.trim() || 'Supplier to confirm';
    const country = request.country?.trim() || 'Supplier to confirm';
    const draft = {
      Basic_Info: [{ product_key: `AI-${name.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toUpperCase() || 'ACTIVITY'}`, product_name: name, type: 'ACTIVITY', sub_type: 'Guided activity', sub_category: request.category || 'Activity', city, state, country, meeting_model: null, short_description: `A supplier-led ${name.toLowerCase()} in ${city}.`, meeting_point: null, labels: ['AI suggested'] }],
      Experience: [{ full_description: `Experience ${name.toLowerCase()} with a local supplier in ${city}. The supplier must verify the route, inclusions, restrictions and operating details before publication.`, highlights: ['Local experience', 'Supplier-led activity'], important_information: ['Supplier to confirm meeting instructions and requirements.'], things_to_carry: ['Comfortable clothing', 'Water'], safety_measures: ['Supplier to confirm safety instructions.'], terms: [], how_to_redeem: [], additional_information: [], metaname: name }],
      Options: [{ option_code: 'STANDARD', option_name: 'Standard option', description: `Standard ${name.toLowerCase()} option`, duration_minutes: null, sharing: 'SHARED', vehicle_guide_type: null, pickup_included: false, pickup_type: null, pickup_instructions: null, pickup_timings: null, dropoff_included: false, meal_included: false, inclusions: [], exclusions: [], suitable_for: [] }],
      Rate_Plans: [], Availability: [], Media: [], Booking_Questions: [], Fulfilment: [],
    };
    if (request.mode !== 'REFRESH_DESCRIPTION') return { model: 'mock', content: draft };

    const alternatives: Record<string, string | string[]> = {
      short_description: `Discover ${name.toLowerCase()} with a supplier in ${city}.`,
      description: `${name} offers a supplier-led experience in ${city}. Confirm the itinerary, included services and operating details with the supplier before booking.`,
      highlights: ['Explore the local area', 'Led by the supplier'],
      important_information: ['Confirm your meeting point and participation requirements with the supplier.'],
      things_to_carry: ['Bring drinking water', 'Wear comfortable clothing'],
      safety_measures: ['Check the supplier’s current safety guidance before participating.'],
    };
    const content: Record<string, Record<string, unknown>[]> = { Basic_Info: [{}], Experience: [{}] };
    for (const field of ACTIVITY_AI_REVIEW_FIELDS) {
      if (!request.selectedFields?.some(selection => selection.key === field.key)) continue;
      const alternative = alternatives[field.key];
      if (!alternative) continue;
      const alternativeText = Array.isArray(alternative) ? alternative.join('\n') : alternative;
      const original = draft[field.section][0] as Record<string, unknown>;
      content[field.section][0][field.source] = request.currentFields?.[field.key] === alternativeText ? original[field.source] : alternative;
    }
    return { model: 'mock', content };
  }
}
