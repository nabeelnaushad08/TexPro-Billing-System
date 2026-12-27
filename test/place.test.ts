import { describe, expect, it } from 'vitest';
import { directionsUrl, isLate, isShortLink, niceTime, readPlace, stepsFrom } from '../shared/place';

describe('reading a pasted location', () => {
  const p = { lat: 6.9271, lng: 79.8612 };
  it.each([
    ['6.9271, 79.8612'], ['(6.9271 79.8612)'],
    ['https://maps.google.com/?q=6.9271,79.8612'], ['https://www.google.com/maps/search/?api=1&query=6.9271%2C79.8612'],
    ['https://www.google.com/maps/place/Shop/@6.9,79.8,17z/data=!3m1!4b1!4m6!3m5!1s0x0:0x0!8m2!3d6.9271!4d79.8612!16s'],
    ['https://www.google.com/maps/search/6.9271,+79.8612?entry=tts'], ['https://www.google.com/maps/@6.9271,79.8612,17z'],
  ])('%s', (t) => expect(readPlace(t)).toEqual(p));
  it.each([['12 Main Street'], ['91, 200'], ['0,0'], [''], ['https://maps.app.goo.gl/abc123']])('refuses %s', (t) => expect(readPlace(t)).toBeNull());
  it('knows short links, and only from Google', () => { expect(isShortLink('https://maps.app.goo.gl/AbC12')).toBe(true); expect(isShortLink('https://evil.example/maps.app.goo.gl/x')).toBe(false); });
});
it('directions use the pin, or the address when there is no pin', () => {
  expect(directionsUrl({ lat: 6.9, lng: 79.8, address: 'x' })).toContain('destination=6.9%2C79.8');
  expect(directionsUrl({ lat: null, lng: null, address: '1 Main St\nKandy', place: 'Shop' })).toContain('destination=Shop%2C%201%20Main%20St%2C%20Kandy');
});
it('steps go forward only, and only the office can cancel or open again', () => {
  expect(stepsFrom('assigned', false)).toEqual(['accepted', 'declined', 'on_way', 'arrived', 'done', 'failed']);
  expect(stepsFrom('arrived', false)).toEqual(['done', 'failed']); expect(stepsFrom('new', false)).toEqual([]);
  expect(stepsFrom('done', false)).toEqual([]); expect(stepsFrom('done', true)).toEqual(['reopened']); expect(stepsFrom('new', true)).toEqual(['cancelled']);
});
it('late, and times', () => {
  const d = { status: 'accepted', due_date: '2026-12-27', due_time: '14:00' };
  expect(isLate(d, '2026-12-27T14:01')).toBe(true); expect(isLate(d, '2026-12-27T13:59')).toBe(false); expect(isLate({ ...d, due_time: null }, '2026-12-27T20:00')).toBe(false); expect(isLate({ ...d, status: 'done' }, '2027-01-01T00:00')).toBe(false);
  expect([niceTime('00:05'), niceTime('12:00'), niceTime('14:30')]).toEqual(['12:05 AM', '12:00 PM', '2:30 PM']);
});
