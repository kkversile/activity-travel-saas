export type FeaturedExperience = {
  id: string;
  name: string;
  location: string;
  duration?: string;
  price?: string;
  photo?: { src: string; alt: string };
  action: { kind: 'booking' | 'enquiry'; href: string };
};

// Add approved public listings in display order. Prices are traveller-facing, including currency and unit where applicable.
export const featuredExperiences: readonly FeaturedExperience[] = [];
