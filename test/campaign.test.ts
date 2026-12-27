import { describe, expect, it } from 'vitest';
import { cleanEmail, cleanPhone, fromLocal, nextTime, niceTime, personal, priceTables, readContacts, templateProblem, toLocal } from '../shared/campaign';

describe('campaigns', () => {
  it('cleans phone numbers and emails', () => {
    for (const p of ['077 123 4567', '+94 77 123 4567', '0094771234567', '771234567', '0771234567 / 0112345678']) expect(cleanPhone(p, '94')).toBe('94771234567');
    expect(cleanPhone('12', '94')).toBe(''); expect(cleanPhone('', '94')).toBe('');
    expect(cleanEmail(' Kamal@Shop.LK ')).toBe('kamal@shop.lk');
    for (const e of ['a@b', 'a b@c.lk', 'x@y.lk\r\nBcc: z@z.lk', '<a@b.lk>']) expect(cleanEmail(e)).toBe('');
  });
  it('keeps Sri Lanka time and finds the next date', () => {
    const t = fromLocal('2027-01-31T09:00')!;
    expect(new Date(t).toISOString()).toBe('2027-01-31T03:30:00.000Z'); expect(toLocal(t)).toBe('2027-01-31T09:00'); expect(niceTime(t)).toBe('31/01/2027, 9:00 am');
    expect(nextTime(t, 'none', 31, t)).toBe(null);
    expect(toLocal(nextTime(t, 'weekly', 31, t)!)).toBe('2027-02-07T09:00');
    const feb = nextTime(t, 'monthly', 31, t)!;
    expect(toLocal(feb)).toBe('2027-02-28T09:00'); expect(toLocal(nextTime(feb, 'monthly', 31, feb)!)).toBe('2027-03-31T09:00');
    expect(toLocal(nextTime(t, 'weekly', 31, t + 20 * 864e5)!)).toBe('2027-02-21T09:00');
    expect(toLocal(nextTime(fromLocal('2026-12-15T00:30')!, 'monthly', 15, 0)!)).toBe('2027-01-15T00:30');
  });
  it('reads contacts from phones, spreadsheets and pasted lines', () => {
    const v = readContacts('BEGIN:VCARD\r\nVERSION:2.1\r\nN:Perera;Kamal;;;\r\nTEL;CELL:077-123-4567\r\nEND:VCARD\r\nBEGIN:VCARD\r\nVERSION:3.0\r\nFN:Nimal\\, Shop\r\nitem1.TEL;type=CELL:+94 71 000 0000\r\nEMAIL:n@shop.lk\r\nEND:VCARD\r\nBEGIN:VCARD\r\nFN:No number\r\nEND:VCARD', '94');
    expect(v).toEqual({ good: [{ name: 'Kamal Perera', phone: '94771234567', email: '' }, { name: 'Nimal, Shop', phone: '94710000000', email: 'n@shop.lk' }], bad: 1 });
    expect(readContacts('BEGIN:VCARD\nFN;ENCODING=QUOTED-PRINTABLE;CHARSET=UTF-8:=E0=B6=9A\nTEL:0771234567\nEND:VCARD', '94').good[0].name).toBe('ක');
    expect(readContacts('Name,Phone,Email\n"Silva, A",0771234567,a@b.lk\nX,0771234567,a@b.lk\nBad,12,', '94')).toEqual({ good: [{ name: 'Silva, A', phone: '94771234567', email: 'a@b.lk' }], bad: 1 });
    expect(readContacts('0771234567\n0712223334', '94').good.length).toBe(2);
  });
  it('makes price tables without leaking the other price', () => {
    const p: any = { id: 'a', name: 'A', category: '', active: 1, layout: { rows: [], cols: [], rowGroups: [{ id: 'w', label: 'White' }, { id: 'c', label: 'Colour' }], colGroups: [{ id: '1', label: '30' }, { id: '2', label: '40' }] }, prices: [{ rg: 'w', cg: '1', price: 200, cost: 150 }] };
    expect(priceTables([p], 'selling', [])).toEqual([{ name: 'A', category: '', cols: ['30'], rows: [{ label: 'White', cents: [200] }] }]);
    expect(JSON.stringify(priceTables([p], 'selling', []))).not.toContain('150');
    expect(priceTables([p], 'cost', [])[0].rows[0].cents).toEqual([150]);
    expect(priceTables([p], 'none', [])).toEqual([]); expect(priceTables([p], 'selling', ['b'])).toEqual([]);
    expect(priceTables([{ ...p, prices: [] }], 'selling', [])).toEqual([]);
  });
  it('checks wording for WhatsApp', () => {
    expect(templateProblem('Hello {name}, new stock is here.')).toBe('');
    for (const m of ['', '{name} hi', 'hi {name}', 'x {{1}} y', 'x'.repeat(1001)]) expect(templateProblem(m)).not.toBe('');
    expect(personal('Hello {name}', ' ')).toBe('Hello Customer');
  });
});
