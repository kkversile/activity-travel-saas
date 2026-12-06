import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import PartnerExperienceRibbon from './PartnerExperienceRibbon';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('Voya experience ribbons', () => {
  it('links each activity photo to its public guide', () => {
    render(<PartnerExperienceRibbon />);
    const gallery = screen.getByRole('region', { name: 'Find your next adventure' });
    const photos = screen.getByRole('list', { name: 'Activity photos' });
    expect(within(photos).getAllByRole('link')).toHaveLength(7);
    expect(gallery.querySelectorAll('.partner-ribbon-track')).toHaveLength(2);
    expect(within(gallery).queryByRole('button', { name: /slideshow|activity/i })).not.toBeInTheDocument();
    for (const [name, target] of [
      ['Whitewater rafting', 'activity-rafting'],
      ['Ziplining', 'activity-ziplining'],
      ['Kayaking', 'activity-kayaking'],
      ['Paragliding', 'activity-paragliding'],
      ['Off-road rides', 'activity-off-road'],
      ['Wildlife safaris', 'activity-safaris'],
      ['Trekking', 'activity-trekking'],
    ]) {
      const link = within(photos).getByRole('link', { name });
      expect(link).toHaveAttribute('href', `${import.meta.env.BASE_URL}#${target}`);
      expect(link.querySelector('img')).toHaveAttribute('src');
      const copies = gallery.querySelectorAll(`[aria-hidden="true"] a[href="${link.getAttribute('href')}"]`);
      expect(copies).toHaveLength(3);
      for (const copy of copies) expect(copy).toHaveAttribute('tabindex', '-1');
    }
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
