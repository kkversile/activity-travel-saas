import { ProductDestinationsService } from './product-destinations.service';
import { ProductReferenceController } from './product-reference.controller';
import { UserRole } from '@prisma/client';

describe('destination catalogue configuration',()=>{
  function fixture(value:any=null,retired:string[]=[]){const tx:any={globalSetting:{findFirst:jest.fn(async({where})=>where.key==='catalogue.retired-reference-choices'?{value:{destination:retired}}:value),create:jest.fn(async({data})=>{value={id:'setting',...data};return value;}),update:jest.fn(async({data})=>{value={...value,...data};return value;})},$executeRaw:jest.fn(),$queryRaw:jest.fn()};const prisma:any={...tx,$transaction:jest.fn(fn=>fn(tx))};const audit:any={write:jest.fn()};return{tx,audit,service:new ProductDestinationsService(prisma,audit)};}
  it('merges configured locations without losing standard destinations or creating case duplicates',async()=>{
    const s=fixture({value:{destinations:[{country:'India',state:'Kerala',city:'kochi'},{country:'India',state:'Kerala',city:'Athirappilly'}]}});
    const all=await s.service.list();expect(all.filter(row=>row.city.toLowerCase()==='kochi')).toHaveLength(1);expect(all).toContainEqual({country:'India',state:'Kerala',city:'Athirappilly'});
  });
  it('adds idempotently under a transaction lock and writes an audit record',async()=>{
    const s=fixture(),actor={sub:'admin',role:UserRole.ADMIN} as any;
    const first=await s.service.add(actor,{country:'india',state:'kerala',city:' Athirappilly '});expect(first.added).toBe(true);expect(first.destinations).toContainEqual({country:'India',state:'Kerala',city:'Athirappilly'});expect(s.tx.$executeRaw).toHaveBeenCalled();
    expect((await s.service.add(actor,{country:'India',state:'Kerala',city:'Athirappilly'})).added).toBe(false);expect(s.audit.write).toHaveBeenCalledTimes(1);
  });
  it('deduplicates a large configured catalogue while preserving every distinct hierarchy',async()=>{
    const rows=Array.from({length:2500},(_,index)=>({country:'India',state:'Kerala',city:`Demonstration village ${index}`}));
    const s=fixture({value:{destinations:[...rows,...rows.map(row=>({...row,country:'india'}))]}}),all=await s.service.list();
    expect(all.filter(row=>row.city.startsWith('Demonstration village'))).toHaveLength(2500);
  });
  it.each([null,[],{country:'India',state:'Kerala',city:''},{country:'India',state:'Kerala',city:'bad\ncity'}])('rejects malformed settings before writes (%s)',async input=>{const s=fixture();await expect(s.service.add({sub:'admin'} as any,input)).rejects.toThrow();expect(s.tx.globalSetting.create).not.toHaveBeenCalled();});
  it('restricts catalogue mutation to platform administrators with settings permission',()=>{
    const fn=ProductReferenceController.prototype.add;
    expect(Reflect.getMetadata('roles',fn)).toEqual([UserRole.ADMIN,UserRole.SUPER_ADMIN]);
    expect(Reflect.getMetadata('permissions',fn)).toContain('platform.settings.manage');
  });
  it('keeps a retired destination and its aliases out of product entry until restoration',async()=>{
    const s=fixture({value:{destinations:[{country:'India',state:'Kerala',city:'Cochin'}]}},['["india","kerala","kochi"]']);
    expect((await s.service.list()).some(place=>['Kochi','Cochin'].includes(place.city))).toBe(false);
    expect((await s.service.list(s.tx,true)).some(place=>place.city==='Kochi')).toBe(true);
    await expect(s.service.add({sub:'admin'} as any,{country:'IN',state:'Kerala',city:'Cochin'})).rejects.toThrow('Restore this destination');
  });
  it('lets regular Admin inspect availability and reserves status changes for settings managers',()=>{
    const { listAvailability, usage, setStatus }=ProductReferenceController.prototype;
    expect(Reflect.getMetadata('roles',usage)).toEqual([UserRole.ADMIN,UserRole.SUPER_ADMIN]);
    expect(Reflect.getMetadata('permissions',listAvailability)).toEqual(['product.view']);
    expect(Reflect.getMetadata('permissions',usage)).toEqual(['product.view']);
    expect(Reflect.getMetadata('permissions',setStatus)).toEqual(['platform.settings.manage']);
  });
});
