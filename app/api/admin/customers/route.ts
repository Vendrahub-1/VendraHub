import {NextRequest,NextResponse} from 'next/server';
import {safeProviderMessage,shopifyAdminGraphql} from '@/lib/shopify-admin';
import {requireAdminOwner} from '@/lib/admin/owner-auth';
import {syncShopifyCustomerToSupabase} from '@/lib/shopify-sync';
export const dynamic='force-dynamic';export const runtime='nodejs';
const json=(body:unknown,status=200)=>NextResponse.json(body,{status,headers:{'Cache-Control':'private, no-store','Vary':'Cookie'}});
type Scope={currentAppInstallation:{accessScopes:Array<{handle:string}>}};
type Customer={id:string;displayName:string;firstName:string|null;lastName:string|null;defaultEmailAddress:{emailAddress:string|null}|null;defaultPhoneNumber:{phoneNumber:string|null}|null;numberOfOrders:number;amountSpent:{amount:string;currencyCode:string};createdAt:string;updatedAt?:string;state:string;defaultAddress?:Record<string,unknown>|null;addresses?:Array<Record<string,unknown>>;tags?:string[];note?:string|null};
type Directory={customers:{nodes:Customer[];pageInfo:{hasNextPage:boolean;endCursor:string|null}}};
const SCOPE_QUERY='query CustomerReadScopes { currentAppInstallation { accessScopes { handle } } }';
const DIRECTORY_QUERY=`query AdminCustomerDirectory($after:String,$search:String){customers(first:50,after:$after,query:$search,sortKey:CREATED_AT,reverse:true){nodes{id displayName firstName lastName defaultEmailAddress{emailAddress} defaultPhoneNumber{phoneNumber} numberOfOrders amountSpent{amount currencyCode} createdAt state} pageInfo{hasNextPage endCursor}}}`;
const DETAIL_QUERY=`query AdminCustomerRecord($id:ID!){customer(id:$id){id displayName firstName lastName defaultEmailAddress{emailAddress} defaultPhoneNumber{phoneNumber} createdAt updatedAt state numberOfOrders amountSpent{amount currencyCode} defaultAddress{name company address1 address2 city province zip country phone} addressesV2(first:50){nodes{address1 address2 city province zip country phone}} orders(first:10,sortKey:CREATED_AT,reverse:true){nodes{id name createdAt displayFinancialStatus displayFulfillmentStatus totalPriceSet{shopMoney{amount currencyCode}}}} tags note}}`;
function maskEmail(value:string|null){if(!value)return null;const [name,domain]=value.split('@');if(!domain)return '••••';return (name.slice(0,1)||'•')+'•••@'+domain;}
function maskPhone(value:string|null){if(!value)return null;return '••••••'+value.slice(-3);}
export async function GET(request:NextRequest){
 const auth=await requireAdminOwner();if('response'in auth)return auth.response;
 const id=request.nextUrl.searchParams.get('id');
 const raw=request.nextUrl.searchParams.get('q')?.trim()??'';
 if(raw.length>100)return json({error:'Search must be 100 characters or fewer.'},400);
 const after=request.nextUrl.searchParams.get('after')??'0';
 const offset=/^\\d+$/.test(after)?Number(after):NaN;
 if(!Number.isSafeInteger(offset)||offset<0||offset>1000000)return json({error:'Invalid customer pagination cursor.'},400);
 if(id){
  if(!/^gid:\\/\\/shopify\\/Customer\\/\\d+$/.test(id))return json({error:'Invalid customer ID.'},400);
  const {data,error}=await auth.supabase.from('shopify_customers').select('shopify_payload').eq('shopify_customer_gid',id).maybeSingle();
  if(error)return json({error:'Could not load the customer from Supabase.'},500);
  if(!data?.shopify_payload)return json({error:'Customer record is not yet available in Supabase.'},404);
  const customer=data.shopify_payload as Customer;
  return json({customer:{...customer,email:customer.defaultEmailAddress?.emailAddress??null,phone:customer.defaultPhoneNumber?.phoneNumber??null},source:'supabase'});
 }
 let query=auth.supabase.from('shopify_customers')
  .select('shopify_customer_gid,display_name,first_name,last_name,email,phone,number_of_orders,amount_spent,currency,customer_state,shopify_created_at,shopify_payload',{count:'exact'})
  .order('shopify_created_at',{ascending:false})
  .range(offset,offset+49);
 const term=raw.replace(/[%_,()]/g,' ').replace(/\\s+/g,' ').trim();
 if(term.length>=2)query=query.or('display_name.ilike.%'+term+'%,first_name.ilike.%'+term+'%,last_name.ilike.%'+term+'%,email.ilike.%'+term+'%,phone.ilike.%'+term+'%');
 const {data,error,count}=await query;
 if(error){console.error('Admin Supabase customer list failed:',error.message);return json({error:'Could not load customers from Supabase.'},500);}
 const rows=data??[];
 const customers=rows.map(row=>{
  const payload=(row.shopify_payload??{}) as Customer;
  return {id:row.shopify_customer_gid,displayName:(row.first_name||row.last_name)?[row.first_name,row.last_name].filter(Boolean).join(' '):(row.display_name?.includes('@')?'Customer •••'+row.shopify_customer_gid.slice(-4):row.display_name),emailMasked:maskEmail(row.email),phoneMasked:maskPhone(row.phone),numberOfOrders:row.number_of_orders,amountSpent:{amount:String(row.amount_spent??0),currencyCode:row.currency??'USD'},createdAt:row.shopify_created_at,state:row.customer_state};
 });
 const hasNextPage=offset+rows.length<(count??0);
 return json({customers,pageInfo:{hasNextPage,endCursor:hasNextPage?String(offset+rows.length):null},searchApplied:term.length>=2,source:'supabase'});
}
