import { generateSessions, sessionEnd, slotIssue } from './vendor-slot-grid';

const settings = { interval: 30, breaks: [{ from: '13:00', to: '14:00' }] };
describe('vendor slot generation', () => {
  it('uses duration independently of start interval and skips sessions crossing either edge of a break', () => {
    const { slots } = generateSessions('09:00', '18:00', 90, settings);
    expect(slots.map(s => s.startTime)).toEqual(['09:00','09:30','10:00','10:30','11:00','11:30','14:00','14:30','15:00','15:30','16:00','16:30']);
    expect(slots.at(-1)?.endTime).toBe('18:00');
    expect(generateSessions('09:00','18:00',30,settings).slots).toHaveLength(16);
  });
  it('allows exact closing and adjacent breaks but rejects impossible schedules', () => {
    expect(generateSessions('09:00','10:30',90,{ interval: 120, breaks: [] }).slots).toHaveLength(1);
    expect(generateSessions('09:00','10:00',90,{ interval: 30, breaks: [] }).error).toMatch(/No full/);
    expect(generateSessions('09:00','18:00',30,{ ...settings, breaks: [...settings.breaks, { from: '13:45', to: '15:00' }] }).error).toMatch(/overlap/);
    expect(generateSessions('09:00','18:00',30,{ ...settings, breaks: [...settings.breaks, { from: '14:00', to: '15:00' }] }).slots).toHaveLength(14);
    expect(generateSessions('00:00','23:45',15,{ interval: 15, breaks: [] }).error).toMatch(/60/);
    expect(sessionEnd('23:30', 60)).toBe('');
    expect(slotIssue({ startTime: '12:55', endTime: '13:10' }, '09:00','18:00',settings.breaks)).toMatch(/break/);
  });
});
