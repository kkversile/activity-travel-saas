import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OnboardingLocationMap } from './OnboardingLocationMap';

afterEach(cleanup);

describe('OnboardingLocationMap', () => {
  it('keeps the map available without a pin until both coordinates are entered', async () => {
    const onChange = vi.fn();
    const { rerender } = render(<OnboardingLocationMap latitude="" longitude="" onChange={onChange} />);
    const map = screen.getByLabelText('Business location map');
    await waitFor(() => expect(map.querySelector('.leaflet-control-zoom')).not.toBeNull());
    const marker = () => map.querySelector('.voyaMapMarker');

    expect(marker()).toBeNull();
    rerender(<OnboardingLocationMap latitude="10.0889" longitude="" onChange={onChange} />);
    expect(marker()).toBeNull();
    rerender(<OnboardingLocationMap latitude="10.0889" longitude="77.0595" onChange={onChange} />);
    expect(marker()).not.toBeNull();
    rerender(<OnboardingLocationMap latitude="10.0889" longitude="" onChange={onChange} />);
    expect(marker()).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('displays a pin for an existing coordinate pair in a read-only map', async () => {
    render(<OnboardingLocationMap latitude={10.0889} longitude={77.0595} interactive={false} onChange={vi.fn()} />);
    const map = screen.getByLabelText('Business location map');
    await waitFor(() => expect(map.querySelector('.voyaMapMarker')).not.toBeNull());
  });
});
