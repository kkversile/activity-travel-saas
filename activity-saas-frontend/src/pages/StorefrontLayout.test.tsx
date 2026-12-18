import { render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import StorefrontLayout, { type StorefrontContent } from './StorefrontLayout';

const site: StorefrontContent = {
  name: 'Blue Mountain Adventures', template: 'Adventure', colour: '#0d5e55',
  tagline: 'Walk the hills of Munnar', description: 'Explore the tea country.',
  about: 'Guided walks in Munnar', sectionOrder: ['about', 'activities'],
  products: [{ id: 'tea', name: 'Tea Garden Walk', city: 'Munnar', imageId: 'tea-photo', price: 1200 }],
};

describe('StorefrontLayout', () => {
  it('follows the section order and avoids repeating the hero photo for a single activity', () => {
    const { container } = render(<StorefrontLayout site={site} />);
    const nav = within(screen.getByRole('navigation', { name: 'Website' }));
    expect(nav.getAllByRole('link').map(link => link.textContent)).toEqual(['About', 'Activities', 'FAQ', 'Policies']);
    expect(container.querySelectorAll('img')).toHaveLength(1);
    expect(screen.getByText('Online booking unavailable')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Book now' })).not.toBeInTheDocument();
  });

  it('uses the configured public contact as the alternative when payment is disconnected', () => {
    render(<StorefrontLayout site={{ ...site, contact: 'Munnar visitor office' }} />);
    expect(screen.getByRole('link', { name: 'Ask about booking' })).toHaveAttribute('href', '#contact');
    expect(screen.getByText('Munnar visitor office')).toBeInTheDocument();
  });

  it('passes the activity through to checkout and never opens a checkout from preview', () => {
    const select = vi.fn();
    const { rerender } = render(<StorefrontLayout site={site} canBook onSelect={select} />);
    screen.getByRole('button', { name: 'Book now' }).click();
    expect(select).toHaveBeenCalledWith('tea');
    rerender(<StorefrontLayout site={site} canBook preview />);
    expect(screen.getByText('Book now')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Book now' })).not.toBeInTheDocument();
  });
});
