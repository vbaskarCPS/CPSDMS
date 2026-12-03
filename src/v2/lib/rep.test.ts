import { describe, expect, it } from 'vitest';
import { addrKey, hitForTyped, houseNo, isOpen, leadPin, pinMatchesAddress, sameSpot, searchLeads, splitUnit, withUnit, OUTCOMES, pinOf, streetOf, visitProblem, walkOrder, whenLabel, type RepBusiness } from './rep';

const biz = (id: string, address: string | null, plaza: string | null = null): RepBusiness => ({
  id, name: id, address, lat: 0, lng: 0, kind: 'trades', plaza, plaza_id: plaza ? `p-${plaza}` : null, state: 'new', last_at: null, follow_up_at: null, visits: 0,
});

describe('rep · walking order', () => {
  it('reads the street and number from an address', () => {
    expect(streetOf('123 Main St W, Oakville, ON')).toBe('Main St W');
    expect(streetOf('Unit 4 - 2 Elm Rd, Oakville')).toBe('Elm Rd');
    expect(streetOf('12A Oak Ave')).toBe('Oak Ave');
    expect(houseNo('1530 Lakeshore Rd E, Oakville')).toBe(1530);
    expect(houseNo(null)).toBe(Number.MAX_SAFE_INTEGER);
  });
  it('plazas first (biggest first), then streets alphabetically, by number along each', () => {
    const order = walkOrder([
      biz('a', '20 Elm Rd'), biz('b', '5 Elm Rd'), biz('c', '1 Ash St'),
      biz('d', '100 Main St', 'Small Plaza'), biz('e', '200 Main St', 'Big Centre'), biz('f', '202 Main St', 'Big Centre'),
    ]);
    expect(order.map(g => g.group)).toEqual(['Big Centre', 'Small Plaza', 'Ash St', 'Elm Rd']);
    expect(order[3].items.map(b => b.id)).toEqual(['b', 'a']);
  });
});

describe('rep · logging a visit', () => {
  const now = new Date('2026-10-28T12:00:00');
  it('a follow-up needs a time that hasn’t passed', () => {
    expect(visitProblem({ outcome: 'follow_up' }, now)).toMatch(/When should you follow up/);
    expect(visitProblem({ outcome: 'follow_up', follow_up_at: '2026-10-27T09:00:00' }, now)).toMatch(/already passed/);
    expect(visitProblem({ outcome: 'follow_up', follow_up_at: '2026-10-29T09:00:00' }, now)).toBeNull();
  });
  it('can’t sell here needs a reason; emails are checked', () => {
    expect(visitProblem({ outcome: 'cant_sell', notes: '  ' }, now)).toMatch(/Say why/);
    expect(visitProblem({ outcome: 'cant_sell', notes: 'Shut down' }, now)).toBeNull();
    expect(visitProblem({ outcome: 'interested', contact_email: 'nope' }, now)).toMatch(/email/);
    expect(visitProblem({ outcome: 'come_back' }, now)).toBeNull();
  });
  it('has the six outcomes in order', () => {
    expect(OUTCOMES.map(o => o.key)).toEqual(['come_back', 'not_interested', 'follow_up', 'interested', 'closed', 'cant_sell']);
  });
});

describe('rep · pins', () => {
  it('what is still worth a knock', () => {
    expect(['new', 'come_back', 'follow_up', 'interested', 'rejected'].every(s => isOpen(s as never))).toBe(true);
    expect(['not_interested', 'pending', 'closed', 'cant_sell'].some(s => isOpen(s as never))).toBe(false);
  });
  it('an unknown state shows as not visited', () => {
    expect(pinOf('bogus').label).toBe('Not visited');
    expect(pinOf('pending').label).toBe('Onboarding booked');
  });
  it('says today / tomorrow / yesterday', () => {
    const now = new Date('2026-10-28T12:00:00');
    expect(whenLabel('2026-10-28T15:30:00', now)).toMatch(/^Today/);
    expect(whenLabel('2026-10-29T09:00:00', now)).toMatch(/^Tomorrow/);
    expect(whenLabel('2026-10-27T09:00:00', now)).toMatch(/^Yesterday/);
    expect(whenLabel('2026-11-03T09:00:00', now)).toMatch(/Nov/);
  });
});

describe('adding a business: the pin and the address', () => {
  it('compares addresses loosely', () => {
    expect(addrKey('1501 34 Ave SW')).toBe(addrKey('1501 34 AVE SW, Calgary, AB T2T 2B1'));
    expect(addrKey(' 1501  34 Ave SW, Calgary ')).toBe('1501 34 ave sw');
  });
  it('knows when the rep typed an address the pin isn’t at', () => {
    expect(pinMatchesAddress('', '12 Main St, Calgary')).toBe(true);                       // nothing typed
    expect(pinMatchesAddress('12 Main St, Calgary, AB', '12 Main St, Calgary')).toBe(true); // the pin's own address
    expect(pinMatchesAddress('1501 34 Ave SW', '980 Main St SE, Calgary')).toBe(false);     // typed over the phone
    expect(pinMatchesAddress('1501 34 Ave SW', null)).toBe(false);                          // no address for the pin
  });
  it('uses the only match, or the first when it is plainly the typed address; otherwise asks', () => {
    const a = { lat: 1, lng: 1, label: '1501 34 Ave SW, Calgary, Alberta T2T 2B1' };
    const b = { lat: 2, lng: 2, label: '1501 34 Ave NW, Calgary, Alberta' };
    expect(hitForTyped('1501 34 ave sw', [b])).toBe(b);
    expect(hitForTyped('1501 34 Ave SW', [a, b])).toBe(a);
    expect(hitForTyped('1501 34 Ave', [a, b])).toBeNull();
    expect(hitForTyped('1501 34 Ave SW', [])).toBeNull();
  });
});

describe('unit / suite on an added business', () => {
  it('puts the unit in front of the address', () => {
    expect(withUnit('5', '123 Main St, Calgary')).toBe('Unit 5, 123 Main St, Calgary');
    expect(withUnit('Suite 200', '123 Main St')).toBe('Suite 200, 123 Main St');
    expect(withUnit('#4', '123 Main St')).toBe('#4, 123 Main St');
    expect(withUnit('  ', '123 Main St')).toBe('123 Main St');
    expect(withUnit('B', '')).toBe('Unit B');
  });
});

describe('my leads: the list and editing one', () => {
  it('takes the unit back off an address, the opposite of withUnit', () => {
    expect(splitUnit('Unit 5, 123 Main St, Calgary')).toEqual({ unit: 'Unit 5', rest: '123 Main St, Calgary' });
    expect(splitUnit('Suite 200, 123 Main St')).toEqual({ unit: 'Suite 200', rest: '123 Main St' });
    expect(splitUnit('#4, 123 Main St')).toEqual({ unit: '#4', rest: '123 Main St' });
    expect(splitUnit('123 Main St, Calgary')).toEqual({ unit: '', rest: '123 Main St, Calgary' });
    expect(splitUnit('Bayview Ave, Toronto')).toEqual({ unit: '', rest: 'Bayview Ave, Toronto' });   // a street, not a bay
    expect(splitUnit(null)).toEqual({ unit: '', rest: '' });
    for (const [u, a] of [['5', '123 Main St, Calgary'], ['Suite 200', '9 Oak Ave'], ['#4', '1 Elm Rd']]) {
      const back = splitUnit(withUnit(u, a));
      expect(withUnit(back.unit, back.rest)).toBe(withUnit(u, a));
    }
  });
  it('knows when the address was changed to a different place', () => {
    expect(sameSpot('123 Main St, Calgary, AB T2T 2B1', '123 Main St, Calgary')).toBe(true);   // wording only
    expect(sameSpot('123 main st', '123 Main St, Calgary')).toBe(true);
    expect(sameSpot('125 Main St, Calgary', '123 Main St, Calgary')).toBe(false);              // another number
    expect(sameSpot('123 Main St, Airdrie', '123 Main St, Calgary')).toBe(false);              // another city
    expect(sameSpot('123 Main St', null)).toBe(false);                                         // it had no address
    expect(sameSpot('', '')).toBe(true);
  });
  it('searches leads by every word typed, in the name, address, zone or kind', () => {
    const list = [
      { name: 'Oak Dental', address: '12 King St, Guelph', zone: 'Guelph North 1', kind: 'clinic' },
      { name: 'King Auto', address: '90 Oak Rd, Guelph', zone: undefined, kind: 'auto' },
    ];
    expect(searchLeads(list, '').length).toBe(2);
    expect(searchLeads(list, 'oak').map(l => l.name)).toEqual(['Oak Dental', 'King Auto']);
    expect(searchLeads(list, 'oak clinic').map(l => l.name)).toEqual(['Oak Dental']);
    expect(searchLeads(list, 'NORTH king').map(l => l.name)).toEqual(['Oak Dental']);
    expect(searchLeads(list, 'pizza')).toEqual([]);
  });
  it('gives a lead the same pin as its dot on the map', () => {
    expect(leadPin({ stage: 'pitched', state: 'interested' })).toBe('pitched');
    expect(leadPin({ stage: 'won', state: 'closed', by: 'Sam Roy' })).toBe('taken');
    expect(leadPin({ state: 'new' })).toBe('new');
    expect(leadPin({ stage: 'new', state: 'cant_sell' })).toBe('off');
  });
});
