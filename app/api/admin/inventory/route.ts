import {NextRequest} from 'next/server';
import {shopifyAdminGraphql} from '@/lib/shopify-admin';
import {jsonResponse as json,requireAdminOwner as requireOwner} from '@/lib/admin/owner-auth';
export const dynamic='force-dynamic';export const runtime='nodejs';
type Level={location:{id:string;name:string};quantities:Array<{name:string;quantity:number}>};
type Variant={id:string;title:string;sku:string|null;inventoryQuantity:number|null;product:{id:string;title:string};inventoryItem:{tracked:boolean;inventoryLevels:{nodes:Level[]}}};
type Data={productVariants:{nodes:Variant[];pageInfo:{hasNextPage:boolean;endCursor:string|null}}};
type InventoryRow={productId:string;productTitle:string;variantId:string;variantTitle:string;sku:string|null;tracked:boolean;locationId:string|null;locationName:string;available:number|null;reorderPoint:number|null;lowStock:boolean};
const QUERY=`query VendraHubInventory($after:String){productVariants(first:25,after:$after,sortKey:ID,reverse:true){nodes{id title sku inventoryQuantity product{id title} inventoryItem{tracked inventoryLevels(first:20){nodes{location{id name} quantities(names:["available"]){name quantity}}}}} pageInfo{hasNextPage endCursor}}}`;
export async function GET(request:NextRequest){
 const auth=await requireOwner();if('response'in auth)return auth.response;
 const after=request.nextUrl.searchParams.get('after');if(after&&after.length>512)return json({error:'Invalid inventory cursor.'},400);
 try{
  const [data,controls]=await Promise.all([shopifyAdminGraphql<Data>(QUERY,{after:after||null}),auth.supabase.from('inventory_stock_controls').select('variant_gid,location_gid,reorder_point')]);
  if(controls.error)return json({error:'Could not load saved reorder points.'},503);
  const map=new Map<string,number>((controls.data??[]).map((x:{variant_gid:string;location_gid:string;reorder_point:number})=>[x.variant_gid+'|'+x.location_gid,x.reorder_point]));
  const items:InventoryRow[]=data.productVariants.nodes.flatMap((v):InventoryRow[]=>{
   const levels=v.inventoryItem.inventoryLevels.nodes;
   if(!levels.length){const threshold=map.get(v.id+'|all')??null;return [{productId:v.product.id,productTitle:v.product.title,variantId:v.id,variantTitle:v.title,sku:v.sku,tracked:v.inventoryItem.tracked,locationId:null,locationName:'All locations',available:v.inventoryQuantity,reorderPoint:threshold,lowStock:v.inventoryItem.tracked&&threshold!==null&&v.inventoryQuantity!==null&&v.inventoryQuantity<=threshold}];}
   return levels.map(l=>{const available=l.quantities.find(q=>q.name==='available')?.quantity??null;const threshold=map.get(v.id+'|'+l.location.id)??map.get(v.id+'|all')??null;return {productId:v.product.id,productTitle:v.product.title,variantId:v.id,variantTitle:v.title,sku:v.sku,tracked:v.inventoryItem.tracked,locationId:l.location.id,locationName:l.location.name,available,reorderPoint:threshold,lowStock:v.inventoryItem.tracked&&threshold!==null&&available!==null&&available<=threshold};});
  });
  return json({items,pageInfo:data.productVariants.pageInfo});
 }catch(e){console.error('Inventory query failed:',e instanceof Error?e.message:String(e));return json({error:'Inventory is unavailable. Verify Shopify product, inventory and location read scopes.'},502);}
}
