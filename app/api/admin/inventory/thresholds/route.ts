import {NextRequest} from 'next/server';
import {jsonResponse as json,requireAdminOwner as requireOwner} from '@/lib/admin/owner-auth';
export const dynamic='force-dynamic';export const runtime='nodejs';
export async function POST(request:NextRequest){
 const auth=await requireOwner();if('response'in auth)return auth.response;
 let body:unknown;try{body=await request.json()}catch{return json({error:'Valid JSON is required.'},400)}
 if(!body||typeof body!=='object'||Array.isArray(body))return json({error:'Invalid reorder point.'},400);
 const x=body as Record<string,unknown>,variantId=typeof x.variantId==='string'?x.variantId:'',locationId=typeof x.locationId==='string'&&x.locationId?x.locationId:'all',n=x.reorderPoint;
 if(!/^gid:\/\/shopify\/ProductVariant\/\d+$/.test(variantId)||!(locationId==='all'||/^gid:\/\/shopify\/Location\/\d+$/.test(locationId))||typeof n!=='number'||!Number.isInteger(n)||n<0||n>1000000000)return json({error:'Provide a valid variant, location and non-negative whole-number reorder point.'},400);
 const key={variant_gid:variantId,location_gid:locationId};
 const {data:old,error:readError}=await auth.supabase.from('inventory_stock_controls').select('id,reorder_point,created_by').match(key).maybeSingle();
 if(readError)return json({error:'Could not read the existing reorder point.'},503);
 const {data,error}=await auth.supabase.from('inventory_stock_controls').upsert({...key,reorder_point:n,created_by:old?.created_by??auth.user.id,updated_by:auth.user.id},{onConflict:'variant_gid,location_gid'}).select('id,reorder_point').single();
 if(error)return json({error:'Could not save reorder point.'},503);
 const audit=await auth.supabase.from('audit_events').insert({actor_id:auth.user.id,action:'inventory.reorder_point.updated',resource_type:'shopify_variant',resource_id:variantId,outcome:'success',details:{location_gid:locationId,reorder_point:n,previous_reorder_point:old?.reorder_point??null}});
 if(audit.error){if(old)await auth.supabase.from('inventory_stock_controls').update({reorder_point:old.reorder_point,updated_by:auth.user.id}).eq('id',data.id);else await auth.supabase.from('inventory_stock_controls').delete().eq('id',data.id);return json({error:'Audit logging failed. The change was rolled back.'},503);}
 return json({control:data,message:'Reorder point saved. Low-stock status recalculates on refresh.'});
}