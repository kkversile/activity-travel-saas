import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import FeaturedExperiences from './FeaturedExperiences';

afterEach(cleanup);

it('shows listing details and links to the supplied booking or enquiry destination', () => {
  render(<FeaturedExperiences experiences={[
    {
      id: 'booking-fixture',
      name: 'Booking fixture',
      location: 'Munnar, Kerala',
      duration: '3 hours',
      price: '₹1,500 per person',
      action: { kind: 'booking', href: 'https://example.com/book' },
    },
    {
      id: 'enquiry-fixture',
      name: 'Enquiry fixture',
      location: 'Wayanad, Kerala',
      action: { kind: 'enquiry', href: 'mailto:enquiries@example.com' },
    },
  ]} />);

  const section = screen.getByRole('region', { name: 'Featured experiences' });
  const booking = within(section).getByRole('article', { name: 'Booking fixture' });
  expect(within(booking).getByText('Munnar, Kerala')).toBeVisible();
  expect(within(booking).getByText('3 hours')).toBeVisible();
  expect(within(booking).getByText('₹1,500 per person')).toBeVisible();
  expect(within(booking).getByRole('link', { name: /^Book now/ })).toHaveAttribute('href', 'https://example.com/book');

  const enquiry = within(section).getByRole('article', { name: 'Enquiry fixture' });
  expect(within(enquiry).getByText('Wayanad, Kerala')).toBeVisible();
  expect(within(enquiry).queryByText('Duration')).not.toBeInTheDocument();
  expect(within(enquiry).queryByText('Price')).not.toBeInTheDocument();
  expect(within(enquiry).getByRole('link', { name: /^Enquire/ })).toHaveAttribute('href', 'mailto:enquiries@example.com');
});

it('keeps the section hidden when there are no approved listings', () => {
  render(<FeaturedExperiences experiences={[]} />);
  expect(screen.queryByRole('region', { name: 'Featured experiences' })).not.toBeInTheDocument();
});
