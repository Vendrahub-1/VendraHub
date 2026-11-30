import { NextRequest, NextResponse } from 'next/server';
import { shopifyAdminGraphql } from '@/lib/shopify-admin';
import { requireAdminOwner } from '@/lib/admin/owner-auth';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
async function ownerSession() {
  return requireAdminOwner();
}

type Result = { customers:{nodes:Array<{id:string;displayName:string;firstName:string|null;lastName:string|null;email:string|null;phone:string|null;numberOfOrders:number;amountSpent:{amount:string;currencyCode:string};createdAt:string}>} };
const QUERY = `query AdminCustomers { customers(first:50,sortKey:CREATED_AT,reverse:true) { nodes { id displayName firstName lastName email phone numberOfOrders amountSpent { amount currencyCode } createdAt } } }`;
export async function GET() {
 const auth=await ownerSession(); if ('response' in auth) return auth.response;
 try { const data=await shopifyAdminGraphql<Result>(QUERY); return json({customers:data.customers.nodes}); }
 catch(e) { console.error('Admin customers lookup failed:',e instanceof Error?e.message:String(e)); return json({error:'Customers are unavailable. Verify Shopify read_customers permission and protected customer-data access.'},502); }
}
