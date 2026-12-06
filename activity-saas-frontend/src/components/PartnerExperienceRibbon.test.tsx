import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import PartnerExperienceRibbon from './PartnerExperienceRibbon';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('Voya experience ribbons', () => {
  it('links each activity photo to its public guide', () => {
    render(<PartnerExperienceRibbon />);
    const photos = screen.getByRole('list', { name: 'Activity photos' });
    expect(within(photos).getAllByRole('link')).toHaveLength(4);
    for (const [name, target] of [
      ['Whitewater rafting', 'activity-rafting'],
      ['Ziplining', 'activity-ziplining'],
      ['Paragliding', 'activity-paragliding'],
      ['Wildlife safaris', 'activity-safaris'],
    ]) {
      const link = within(photos).getByRole('link', { name });
      expect(link).toHaveAttribute('href', `${import.meta.env.BASE_URL}#${target}`);
      expect(link.querySelector('img')).toHaveAttribute('src');
    }
    fireEvent.click(screen.getByText('Photo credits', { exact: true }));
    expect(screen.getByRole('link', { name: 'Whitewater Rafting Surfing' })).toHaveAttribute('href', 'https://commons.wikimedia.org/wiki/File:Whitewater_Rafting_Surfing.jpg');
  });

  it('stops offscreen work and resumes when the gallery becomes visible', () => {
    vi.useFakeTimers();
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false })));
    let notify!: IntersectionObserverCallback;
    const disconnect = vi.fn();
    vi.stubGlobal('IntersectionObserver', class {
      constructor(callback: IntersectionObserverCallback) { notify = callback; }
      observe = vi.fn(); disconnect = disconnect;
    });
    const { unmount } = render(<PartnerExperienceRibbon />);
    const viewport = screen.getByRole('list', { name: 'Activity photos' });
    Object.defineProperties(viewport, {
      scrollTo: { value: vi.fn() },
      clientWidth: { value: 260 },
      scrollWidth: { value: 1000 },
    });
    vi.spyOn(viewport.children[1], 'getBoundingClientRect').mockReturnValue({ left: 250 } as DOMRect);
    act(() => notify([{ isIntersecting: false } as IntersectionObserverEntry], {} as IntersectionObserver));
    act(() => vi.advanceTimersByTime(5000));
    expect(viewport.scrollTo).not.toHaveBeenCalled();
    act(() => notify([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver));
    act(() => vi.advanceTimersByTime(5000));
    expect(viewport.scrollTo).toHaveBeenCalledWith({ left: 250 });
    fireEvent.click(screen.getByRole('button', { name: 'Pause slideshow' }));
    act(() => vi.advanceTimersByTime(5000));
    expect(viewport.scrollTo).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Previous activity' }));
    expect(viewport.scrollTo).toHaveBeenLastCalledWith({ left: 740 });
    unmount(); expect(disconnect).toHaveBeenCalledOnce();
  });
});
