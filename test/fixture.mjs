import {createTools} from '../src/tools.mjs';
import {serve} from '../src/protocol.mjs';

export const a='eeeeeeeeeeeeeeeeeeeeeeee', r='aaaaaaaaaaaaaaaaaaaaaaaa',
  b='bbbbbbbbbbbbbbbbbbbbbbbb', c='cccccccccccccccccccccccc', other='dddddddddddddddddddddddd';
const rock={_id:r,accountId:a,title:'Rockingham fixture',address:{city:'Rockingham',street:'7/123 Example Street'},currency:'AUD',basePrice:180,terms:{minNights:2},timezone:'Australia/Perth'};
const bald={_id:b,accountId:a,title:'Baldivis fixture',address:{city:'Baldivis',street:'9 Sample Road'},currency:'AUD'};
export const reservation=(i,status='confirmed',money={currency:'AUD',fareAccommodationAdjusted:100,fareAccommodation:90,hostPayout:75})=>
  ({_id:i,accountId:a,listingId:r,checkInDate:'2026-12-10',checkOutDate:'2026-12-13',status,source:'airbnb',money});
export const conversation={_id:c,accountId:a,createdAt:'2026-12-10T12:00:00Z',meta:{account:{_id:a},guest:{fullName:'Eva Sample'},reservations:[{listing:{_id:r}}]}};
export const fixtureResponse=(kind,id,p)=>{
  if(kind==='listings')return {results:[p.q==='Baldivis'?bald:rock],count:1};
  if(kind==='calendar')return {listingId:r,days:[{date:'2026-12-10',allotment:1,status:'unavailable',price:130},{date:'2026-12-11',status:'booked'}]};
  if(['reservations','report'].includes(kind))return {results:[reservation(c),reservation(other,'canceled')],pagination:{hasMore:false}};
  if(kind==='conversations')return {status:200,data:{conversations:[conversation],count:1,cursor:{after:''}}};
  if(kind==='posts')return {status:200,data:{posts:[{accountId:a,conversationId:c,sentBy:'guest',
    createdAt:'2026-12-10T12:00:00Z',body:'Hi Eva Sample, is parking available? Door code 123456. Phone +61 412 555 019. eva@example.invalid'}],count:1,cursor:{after:''}}};
  throw Error('unexpected fixture route');
};
export const stub=(override=fixtureResponse)=>({status:()=>({status:'mock'}),account:()=>a,read:async (...args)=>override(...args)});

if(process.argv[2]==='serve')await serve({call:createTools(stub())});
