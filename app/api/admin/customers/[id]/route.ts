import {NextResponse} from 'next/server';
import {shopifyAdminGraphql} from '@/lib/shopify-admin';
import {requireAdminOwner} from '@/lib/admin/owner-auth';
export const dynamic='force-dynamic';export const runtime='nodejs';
const json=(body:unknown,status=200)=>NextResponse.json(body,{status,headers:{'Cache-Control':'private, no-store','Vary':'Cookie'}});
type Scope={currentAppInstallation:{accessScopes:Array<{handle:string}>}};
const QUERY=`query AdminCustomerRecord($id:ID!){customer(id:$id){id displayName firstName lastName email phone createdAt updatedAt state numberOfOrders amountSpent{amount currencyCode} defaultAddress{name company address1 address2 city province zip country phone} addresses{address1 address2 city province zip country phone} tags note}}}`;
export async function GET(_request:Request,{params}:{params:Promise<{id:string}>}){
 const auth=await requireAdminOwner();if('response'in auth)return auth.response;
 const {id}=await params;if(!/^gid:\/\/shopify\/Customer\/\d+$/.test(id))return json({error:'Invalid customer ID.'},400);
 try{
  const scopes=await shopifyAdminGraphql<Scope>('query CustomerDetailScopes { currentAppInstallation { accessScopes { handle } } }');
  if(!scopes.currentAppInstallation.accessScopes.some(x=>x.handle==='read_customers'))return json({error:'Shopify app is missing read_customers.'},503);
  const data=await shopifyAdminGraphql<{customer:Record<string,unknown>|null}>(QUERY,{id});
  if(!data.customer)return json({error:'Customer not found.'},404);
  return json({customer:data.customer});
 }catch(e){const message=e instanceof Error?e.message:'unknown';console.error('Admin customer record failed:',message);
  if(/protected customer data|customer data/i.test(message))return json({error:'Shopify has not approved access to one or more protected customer fields. Review the app’s protected customer-data approval.'},502);
  return json({error:'Customer record unavailable. Verify Shopify customer read permissions.'},502);
 }
}
