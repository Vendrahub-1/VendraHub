import {NextRequest,NextResponse} from 'next/server';
import {shopifyAdminGraphql} from '@/lib/shopify-admin';
import {requireAdminOwner} from '@/lib/admin/owner-auth';
export const dynamic='force-dynamic';export const runtime='nodejs';
const json=(body:unknown,status=200)=>NextResponse.json(body,{status,headers:{'Cache-Control':'private, no-store','Vary':'Cookie'}});
type Scope={currentAppInstallation:{accessScopes:Array<{handle:string}>}};
type Result={customers:{nodes:Array<{id:string;displayName:string;email:string|null;phone:string|null;numberOfOrders:number;amountSpent:{amount:string;currencyCode:string};createdAt:string;state:string}>;pageInfo:{hasNextPage:boolean;endCursor:string|null}}};
const SCOPE_QUERY='query CustomerReadScopes { currentAppInstallation { accessScopes { handle } } }';
const QUERY=`query AdminCustomerDirectory($after:String,$search:String){customers(first:50,after:$after,query:$search,sortKey:CREATED_AT,reverse:true){nodes{id displayName email phone numberOfOrders amountSpent{amount currencyCode} createdAt state} pageInfo{hasNextPage endCursor}}}`;
function maskEmail(value:string|null){if(!value)return null;const [name,domain]=value.split('@');if(!domain)return '••••';return (name.slice(0,1)||'•')+'•••@'+domain;}
function maskPhone(value:string|null){if(!value)return null;return '••••••'+value.slice(-3);}
export async function GET(request:NextRequest){
 const auth=await requireAdminOwner();if('response'in auth)return auth.response;
 const raw=request.nextUrl.searchParams.get('q')?.trim()??'';
 if(raw.length>100)return json({error:'Search must be 100 characters or fewer.'},400);
 const after=request.nextUrl.searchParams.get('after');
 if(after&&after.length>512)return json({error:'Invalid customer pagination cursor.'},400);
 const term=raw.replace(/[^\p{L}\p{N} @._+\-]/gu,' ').replace(/\s+/g,' ').trim();
 const search=term.length>=2?['email','first_name','last_name','phone'].map(field=>field+':"'+term.replace(/["\\]/g,'\\$&')+'"').join(' OR '):null;
 try{
  const scopes=await shopifyAdminGraphql<Scope>(SCOPE_QUERY);
  if(!scopes.currentAppInstallation.accessScopes.some(x=>x.handle==='read_customers'))return json({error:'Shopify app is missing read_customers. Grant the scope and reauthorize the app.'},503);
  const data=await shopifyAdminGraphql<Result>(QUERY,{after:after||null,search});
  return json({customers:data.customers.nodes.map(c=>({id:c.id,displayName:c.displayName,emailMasked:maskEmail(c.email),phoneMasked:maskPhone(c.phone),numberOfOrders:c.numberOfOrders,amountSpent:c.amountSpent,createdAt:c.createdAt,state:c.state})),pageInfo:data.customers.pageInfo,searchApplied:Boolean(search)});
 }catch(e){const message=e instanceof Error?e.message:'unknown';
  console.error('Admin customer directory failed:',message);
  if(/protected customer data|customer data/i.test(message))return json({error:'Shopify protected customer-data approval is required before contact details can be displayed. The directory is unavailable until Shopify grants the requested access.'},502);
  if(/access denied|not authorized|permission|scope/i.test(message))return json({error:'Shopify denied customer access. Verify read_customers and protected customer-data approval.'},502);
  return json({error:'Customer directory unavailable. Verify the Shopify Admin API connection and permissions.'},502);
 }
}
