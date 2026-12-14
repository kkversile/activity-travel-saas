import { eligibleTicket, previewBasket, previewMinimum } from './preview-basket';

const limits = { available: 3, unit: 'PERSON', min: 1, max: 5, adults: 1, minAge: 18,
  ages: [{travellerType:'CHILD', maxAge:12}], rules: [] };
const extra = { id:'d617c9e2-7d93-4f88-886f-282ab68f113d', name:'Tea', price:'120' };
const request = (counts: Record<string,number>, addOns: unknown[] = [], band = 'foreign') =>
  previewBasket(JSON.stringify({counts, addOns, band}),limits,[extra],['ADULT','SENIOR'],['foreign']);

it('filters tickets using product and plan ages', () => {
  expect(eligibleTicket('CHILD',limits)).toBe(false);
  expect(eligibleTicket('INFANT',limits)).toBe(false);
  expect(eligibleTicket('ADULT',limits)).toBe(true);
  expect(eligibleTicket('SENIOR',{...limits,maxAge:45,ages:[{travellerType:'SENIOR',minAge:60}]})).toBe(false);
});
it('prices only saved extras and checks visitor, capacity and supervision rules', () => {
  expect(request({ADULT:2},[{id:extra.id,quantity:2,price:'1'}])).toMatchObject({
    visitorCategory:'FOREIGN', pricedAddOns:[{...extra,quantity:2}], travellers:[{travellerType:'ADULT',quantity:2}]});
  expect(request({ADULT:4}).issue).toMatch(/availability/);
  expect(request({SENIOR:1}).issue).toMatch(/adult/);
  expect(() => request({CHILD:1})).toThrow();
  expect(() => request({ADULT:-1})).toThrow();
  expect(() => request({ADULT:1},[{id:'unknown',quantity:1}])).toThrow();
  expect(() => request({ADULT:1},[],'indian')).toThrow();
});

it('uses enabled ticket ages without relaxing a stricter product minimum', () => {
  const adult = {travellerType:'ADULT',minAge:18};
  const child = {travellerType:'CHILD',minAge:5,maxAge:12};
  const plan = {...limits,minAge:undefined,ages:[adult]};
  expect(previewMinimum(plan)).toBe(18);
  expect(previewMinimum({...plan,ages:[child,adult]})).toBe(5);
  expect(previewMinimum({...plan,minAge:21,ages:[child,adult]})).toBe(21);
});
