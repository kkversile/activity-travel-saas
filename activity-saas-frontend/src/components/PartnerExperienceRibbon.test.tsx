import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import PartnerExperienceRibbon from './PartnerExperienceRibbon';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('Voya experience ribbons', () => {
  it('links two distinct sets of activity photos to their public guides', () => {
    render(<PartnerExperienceRibbon />);
    const gallery = screen.getByRole('region', { name: 'Find your next adventure' });
    expect(gallery.querySelectorAll('.partner-ribbon-track')).toHaveLength(2);
    expect(within(gallery).queryByRole('button', { name: /slideshow|activity/i })).not.toBeInTheDocument();
    const rowLinks = [
      {
        label: 'Activity photos, top row',
        items: [
          ['Whitewater rafting', 'activity-rafting'],
          ['Ziplining', 'activity-ziplining'],
          ['Kayaking', 'activity-kayaking'],
          ['Paragliding', 'activity-paragliding'],
          ['Off-road rides', 'activity-off-road'],
          ['Wildlife safaris', 'activity-safaris'],
          ['Trekking', 'activity-trekking'],
        ],
      },
      {
        label: 'Activity photos, bottom row',
        items: [
          ['Stand-up paddleboarding', 'activity-rafting'],
          ['4×4 trail rides', 'activity-off-road'],
          ['Mountain hikes', 'activity-trekking'],
          ['River ziplining', 'activity-ziplining'],
          ['Elephant spotting', 'activity-safaris'],
          ['Coastal kayaking', 'activity-kayaking'],
          ['Scenic paragliding', 'activity-paragliding'],
        ],
      },
    ];
    const sources = rowLinks.flatMap(({ label, items }) => {
      const row = within(gallery).getByRole('list', { name: label });
      expect(within(row).getAllByRole('link')).toHaveLength(items.length);
      const loopCopies = row.parentElement!.querySelectorAll('[data-repeat=true]');
      expect(loopCopies).toHaveLength(2);
      for (const loopCopy of loopCopies) expect(loopCopy).toHaveAttribute('aria-hidden', 'true');

      return items.map(([name, target]) => {
        const photoLink = within(row).getByRole('link', { name });
        const source = photoLink.querySelector('img')!.getAttribute('src');
        const href = `${import.meta.env.BASE_URL}#${target}`;
        expect(photoLink).toHaveAttribute('href', href);
        expect(source).toBeTruthy();
        for (const loopCopy of loopCopies) {
          const copy = loopCopy.querySelector(`a[href="${href}"]`);
          expect(copy).toHaveAttribute('tabindex', '-1');
          expect(copy?.querySelector('img')).toHaveAttribute('src', source);
        }
        return source;
      });
    });
    expect(new Set(sources).size).toBe(14);
    fireEvent.click(screen.getByText('Photo credits', { exact: true }));
    expect(screen.getByRole('link', { name: 'Whitewater Rafting Surfing' })).toHaveAttribute('href', 'https://commons.wikimedia.org/wiki/File:Whitewater_Rafting_Surfing.jpg');
  });

  it('stops offscreen work and resumes when the gallery becomes visible', () => {
    let notify!: IntersectionObserverCallback;
    const disconnect = vi.fn();
    vi.stubGlobal('IntersectionObserver', class {
      constructor(callback: IntersectionObserverCallback) { notify = callback; }
      observe = vi.fn(); disconnect = disconnect;
    });
    const { unmount } = render(<PartnerExperienceRibbon />);
    const gallery = screen.getByRole('region');
    act(() => notify([{ isIntersecting: false } as IntersectionObserverEntry], {} as IntersectionObserver));
    expect(gallery).toHaveAttribute('data-offscreen', 'true');
    act(() => notify([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver));
    expect(gallery).toHaveAttribute('data-offscreen', 'false');
    unmount(); expect(disconnect).toHaveBeenCalledOnce();
  });
});
