import {NextRequest} from 'next/server';
import {shopifyAdminGraphql} from '@/lib/shopify-admin-supabase';
import {jsonResponse as json,requireAdminOwner as requireOwner} from '@/lib/admin/owner-auth';
export const dynamic='force-dynamic';export const runtime='nodejs';
const QUERY=`query InventoryAdjustmentCheck($id:ID!){productVariant(id:$id){id title sku inventoryItem{tracked inventoryLevels(first:50){nodes{location{id name} quantities(names:["available"]){name quantity}}}}}}`;
type Check={productVariant:{id:string;title:string;sku:string|null;inventoryItem:{tracked:boolean;inventoryLevels:{nodes:Array<{location:{id:string;name:string};quantities:Array<{name:string;quantity:number}>}>}}}|null};
export async function POST(request:NextRequest){
 const auth=await requireOwner();if('response'in auth)return auth.response;
 let body:unknown;try{body=await request.json()}catch{return json({error:'Valid JSON is required.'},400)}
 if(!body||typeof body!=='object'||Array.isArray(body))return json({error:'Invalid adjustment.'},400);
 const x=body as Record<string,unknown>,variantId=typeof x.variantId==='string'?x.variantId:'',locationId=typeof x.locationId==='string'?x.locationId:'',delta=x.delta,reason=typeof x.reason==='string'?x.reason.trim():'';
 if(!/^gid:\/\/shopify\/ProductVariant\/\d+$/.test(variantId)||!/^gid:\/\/shopify\/Location\/\d+$/.test(locationId)||typeof delta!=='number'||!Number.isInteger(delta)||delta===0||Math.abs(delta)>100000||reason.length<5||reason.length>500)return json({error:'Valid variant, location, non-zero whole-number quantity and reason are required.'},400);
 try{
  const result=await shopifyAdminGraphql<Check>(QUERY,{id:variantId}),v=result.productVariant;if(!v)return json({error:'Variant not found.'},404);
  if(!v.inventoryItem.tracked)return json({error:'Inventory tracking is disabled for this variant.'},409);
  const level=v.inventoryItem.inventoryLevels.nodes.find(l=>l.location.id===locationId);if(!level)return json({error:'No inventory level exists at that location.'},404);
  const available=level.quantities.find(q=>q.name==='available')?.quantity;if(typeof available!=='number')return json({error:'Shopify did not return available stock.'},503);
  if(available+delta<0)return json({error:'Adjustment would make stock negative.'},400);
  const {data,error}=await auth.supabase.from('ai_approval_requests').insert({action_type:'inventory_adjustment',resource_type:'shopify_inventory_level',resource_id:variantId,summary:'Stock adjustment '+(delta>0?'+':'')+delta+' for '+v.title+' at '+level.location.name,proposed_payload:{variantId,locationId,locationName:level.location.name,sku:v.sku,delta,expectedAvailable:available,resultingAvailable:available+delta,reason},risk_level:'high',status:'pending',requested_by:auth.user.id}).select('id,action_type,summary,risk_level,status,created_at').single();
  if(error)return json({error:'Could not create adjustment approval request.'},503);
  const audit=await auth.supabase.from('audit_events').insert({actor_id:auth.user.id,action:'inventory.adjustment.requested',resource_type:'ai_approval_request',resource_id:data.id,outcome:'success',details:{variant_id:variantId,location_id:locationId,delta,expected_available:available,resulting_available:available+delta}});
  if(audit.error){await auth.supabase.from('ai_approval_requests').update({status:'cancelled',review_note:'Cancelled because audit logging failed.',updated_at:new Date().toISOString()}).eq('id',data.id).eq('status','pending');return json({error:'Audit logging failed. Request was cancelled.'},503);}
  return json({request:data,message:'Submitted for owner approval. Shopify stock has not been changed.'},201);
 }catch(e){console.error('Adjustment preflight failed:',e instanceof Error?e.message:String(e));return json({error:'Could not verify current Shopify stock. No request was created.'},503);}
}