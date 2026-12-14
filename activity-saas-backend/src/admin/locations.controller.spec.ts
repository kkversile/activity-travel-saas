import { BadRequestException, ConflictException } from '@nestjs/common';
import { LocationsController } from './locations.controller';

const input = {
  name: 'River Park', aliases: ['Ríver Gardens'], address: 'Near Riverside, Kochi', locality: 'Kochi',
  state: 'Kerala', stateCode: 'IN-KL', category: 'Park', lat: 10, lon: 76,
  addressPrecision: 'Nearby mapped locality', sourceUrl: 'https://example.org/park',
};

function fixture() {
  const table = {
    findFirst: jest.fn(), findUnique: jest.fn(), delete: jest.fn(),
    create: jest.fn(({data}) => ({id:'new', ...data})),
    update: jest.fn(({data}) => ({id:'new', ...data})),
  };
  const tx = {openActivityLocation: table, $executeRaw: jest.fn()};
  const audit = {write: jest.fn()};
  const db = {...tx, $transaction: (work: any) => work(tx)};
  return {table, audit, ctrl: new LocationsController(db as any, audit as any)};
}

describe('Shared admin locations', () => {
  const actor = {sub: 'admin'} as any;
  it('normalizes vendor search keys and audits creation', async () => {
    const {ctrl, table, audit} = fixture();
    await ctrl.create(actor, input);
    expect(table.create.mock.calls[0][0].data).toMatchObject({
      nameKey:'river park', aliasKeys:['river gardens'], addressKey:'near riverside kochi', source:'Admin'
    });
    expect(audit.write).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({action:'LOCATION_CREATED'}));
  });
  it('rejects duplicates and empty names', async () => {
    const {ctrl, table} = fixture();
    table.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({id:'existing'});
    await expect(ctrl.create(actor,input)).rejects.toThrow(ConflictException);
    await expect(ctrl.create(actor,{...input,name:'   '})).rejects.toThrow(BadRequestException);
    expect(table.create).not.toHaveBeenCalled();
  });
  it('rejects stale changes and deletes only the specified location', async () => {
    const {ctrl, table} = fixture();
    table.findUnique.mockResolvedValue({...input,id:'one',aliasKeys:[],nameKey:'river park'});
    const current = await ctrl.detail('one');
    await expect(ctrl.remove(actor,'one','stale')).rejects.toThrow(ConflictException);
    await expect(ctrl.update(actor,'one','stale',input)).rejects.toThrow(ConflictException);
    expect(table.delete).not.toHaveBeenCalled();
    await ctrl.remove(actor,'one',current.version);
    expect(table.delete).toHaveBeenCalledWith({where:{id:'one'}});
  });
});
