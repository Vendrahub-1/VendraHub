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
 let stage='shopify_scope_check';
 try{
  const scopes=await shopifyAdminGraphql<Scope>(SCOPE_QUERY);
  if(!scopes.currentAppInstallation.accessScopes.some(x=>x.handle==='read_customers'))return json({error:'Shopify app is missing read_customers. Grant the scope and reauthorize the app.',diagnostics:{stage:'missing_scope',message:'The Cloudflare-connected Shopify app token does not have read_customers.'}},503);
  const id=request.nextUrl.searchParams.get('id');
  if(id){
   if(!/^gid:\/\/shopify\/Customer\/\d+$/.test(id))return json({error:'Invalid customer ID.'},400);
   stage='shopify_customer_detail';
   const data=await shopifyAdminGraphql<{customer:Customer|null}>(DETAIL_QUERY,{id});
   if(!data.customer)return json({error:'Customer not found.'},404);
   const customer=await syncShopifyCustomerToSupabase(auth.supabase,data.customer);
   return json({customer:{...customer,email:data.customer.defaultEmailAddress?.emailAddress??null,phone:data.customer.defaultPhoneNumber?.phoneNumber??null},source:'supabase_mirror'});
  }
  const raw=request.nextUrl.searchParams.get('q')?.trim()??'';
  if(raw.length>100)return json({error:'Search must be 100 characters or fewer.'},400);
  const after=request.nextUrl.searchParams.get('after');
  if(after&&after.length>512)return json({error:'Invalid customer pagination cursor.'},400);
  const term=raw.replace(/[^\p{L}\p{N} @._+\-]/gu,' ').replace(/\s+/g,' ').trim();
  const search=term.length>=2?['email','first_name','last_name','phone'].map(field=>field+':"'+term.replace(/["\\]/g,'\\$&')+'"').join(' OR '):null;
  stage='shopify_customer_directory';
  const data=await shopifyAdminGraphql<Directory>(DIRECTORY_QUERY,{after:after||null,search});
  const mirrored=await Promise.all(data.customers.nodes.map(customer=>syncShopifyCustomerToSupabase(auth.supabase,customer)));
  return json({customers:mirrored.map(c=>({id:c.id,displayName:(c.firstName||c.lastName)?[c.firstName,c.lastName].filter(Boolean).join(' '):(c.displayName.includes('@')?'Customer •••'+c.id.slice(-4):c.displayName),emailMasked:maskEmail(c.defaultEmailAddress?.emailAddress??null),phoneMasked:maskPhone(c.defaultPhoneNumber?.phoneNumber??null),numberOfOrders:c.numberOfOrders,amountSpent:c.amountSpent,createdAt:c.createdAt,state:c.state})),pageInfo:data.customers.pageInfo,searchApplied:Boolean(search),source:'supabase_mirror'});
 }catch(e){const message=e instanceof Error?e.message:'unknown';const safeMessage=safeProviderMessage(message);console.error('Admin customer lookup failed:',safeMessage);
  if(/protected customer data|customer data/i.test(message))return json({error:'Shopify protected customer-data approval is required before contact details can be displayed. Review the app approval and field access.',diagnostics:{stage,message:safeMessage}},502);
  if(/access denied|not authorized|permission|scope/i.test(message))return json({error:'Shopify denied customer access. Verify read_customers and protected customer-data approval.',diagnostics:{stage,message:safeMessage}},502);
  return json({error:'Customer records are unavailable. '+safeMessage,diagnostics:{stage,message:safeMessage}},502);
 }
}
