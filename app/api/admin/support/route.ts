import {NextRequest,NextResponse} from 'next/server';
import {requireAdminPermission} from '@/lib/admin/owner-auth';
export const dynamic='force-dynamic';export const runtime='nodejs';
const json=(body:unknown,status=200)=>NextResponse.json(body,{status,headers:{'Cache-Control':'private, no-store','Vary':'Cookie'}});
const statuses=['open','in_progress','waiting_on_customer','resolved','closed'];
export async function GET(request:NextRequest){
 const auth=await requireAdminPermission('customers.manage');if('response'in auth)return auth.response;
 const ticketId=request.nextUrl.searchParams.get('ticketId');
 if(ticketId){
  if(!/^[0-9a-f-]{36}$/i.test(ticketId))return json({error:'Invalid ticket ID.'},400);
  const [{data:ticket,error:ticketError},{data:messages,error:messageError}]=await Promise.all([
   (auth.isOwner?auth.supabase.from('support_tickets').select('id,user_id,subject,status,assigned_to,assigned_at,created_at,updated_at').eq('id',ticketId):auth.supabase.from('support_tickets').select('id,user_id,subject,status,assigned_to,assigned_at,created_at,updated_at').eq('id',ticketId).eq('assigned_to',auth.user.id)).maybeSingle(),
   auth.supabase.from('support_ticket_messages').select('id,sender_user_id,sender_type,message,is_internal,created_at').eq('ticket_id',ticketId).order('created_at',{ascending:true}).limit(200)
  ]);
  if(ticketError||!ticket)return json({error:'Support ticket not found.'},404);
  if(messageError)return json({error:'Could not load the support conversation.'},500);
  return json({ticket,messages});
 }
 const ticketQuery=auth.supabase.from('support_tickets').select('id,user_id,subject,message,status,assigned_to,assigned_at,created_at,updated_at').order('created_at',{ascending:false});
 const scopedTicketQuery=auth.isOwner?ticketQuery:ticketQuery.eq('assigned_to',auth.user.id);
 const [{data:tickets,error},{data:staff, error:staffError},{data:permittedRoles,error:permissionError}]=await Promise.all([
  scopedTicketQuery.limit(100),
  auth.supabase.from('admin_profiles').select('user_id,display_name,staff_status').eq('staff_status','active'),
  auth.supabase.from('admin_role_permissions').select('role_code').eq('permission_code','customers.manage')
 ]);
 if(error||staffError||permissionError)return json({error:'Could not load support records under the owner session.'},500);
 const permittedCodes=new Set((permittedRoles??[]).map(r=>r.role_code));
 const activeStaffIds=new Set((staff??[]).map(s=>s.user_id));
 const {data:assignments,error:assignmentError}=activeStaffIds.size?await auth.supabase.from('admin_role_assignments').select('user_id,role_code').in('user_id',[...activeStaffIds]):{data:[],error:null};
 if(assignmentError)return json({error:'Could not verify support staff permissions.'},500);
 const eligibleIds=new Set((assignments??[]).filter(r=>permittedCodes.has(r.role_code)).map(r=>r.user_id));
 const eligibleStaff=(staff??[]).filter(s=>eligibleIds.has(s.user_id));
 const ids=[...new Set((tickets??[]).map(t=>t.user_id))];
 const {data:customers, error:customerError}=ids.length?await auth.supabase.from('customers').select('user_id,first_name,last_name,email,phone,country').in('user_id',ids):{data:[],error:null};
 if(customerError)return json({error:'Could not load customer references for support.'},500);
 const customerMap=new Map((customers??[]).map(c=>[c.user_id,{name:[c.first_name,c.last_name].filter(Boolean).join(' ')||'Customer',email:c.email,phone:c.phone,country:c.country}]));
 return json({tickets:(tickets??[]).map(t=>({...t,customer:customerMap.get(t.user_id)??null})),assignees:eligibleStaff});
}
export async function PATCH(request:NextRequest){
 const auth=await requireAdminPermission('customers.manage');if('response'in auth)return auth.response;
 let body:unknown;try{body=await request.json();}catch{return json({error:'A valid JSON body is required.'},400);}
 if(!body||typeof body!=='object')return json({error:'Invalid request.'},400);
 const input=body as {id?:unknown;status?:unknown;assigned_to?:unknown};
 if(typeof input.id!=='string'||!/^[0-9a-f-]{36}$/i.test(input.id))return json({error:'A valid ticket ID is required.'},400);
 const {data:before,error:readError}=await auth.supabase.from('support_tickets').select('id,status,assigned_to,assigned_at,assigned_by').eq('id',input.id).maybeSingle();
 if(readError||!before||(!auth.isOwner&&before.assigned_to!==auth.user.id))return json({error:'Support ticket not found.'},404);
 if(!auth.isOwner&&input.assigned_to!==undefined)return json({error:'Only an authorized owner can reassign support tickets.'},403);
 const patch:Record<string,unknown>={updated_at:new Date().toISOString()};
 const details:Record<string,unknown>={};
 if(input.status!==undefined){if(typeof input.status!=='string'||!statuses.includes(input.status))return json({error:'Invalid support status.'},400);patch.status=input.status;details.status=input.status;}
 if(input.assigned_to!==undefined){
  if(input.assigned_to!==null&&(typeof input.assigned_to!=='string'||!/^[0-9a-f-]{36}$/i.test(input.assigned_to)))return json({error:'Invalid staff assignment.'},400);
  if(input.assigned_to){const [{data:staff},{data:roles},{data:permitted}]=await Promise.all([auth.supabase.from('admin_profiles').select('user_id').eq('user_id',input.assigned_to).eq('staff_status','active').maybeSingle(),auth.supabase.from('admin_role_assignments').select('role_code').eq('user_id',input.assigned_to),auth.supabase.from('admin_role_permissions').select('role_code').eq('permission_code','customers.manage')]);const allowed=new Set<string>((permitted??[]).map((r:{role_code:string})=>r.role_code));if(!staff||!(roles??[]).some((r:{role_code:string})=>allowed.has(r.role_code)))return json({error:'Assignee must be an active administrator with customer-support permissions.'},400);}
  patch.assigned_to=input.assigned_to;patch.assigned_at=input.assigned_to?new Date().toISOString():null;patch.assigned_by=input.assigned_to?auth.user.id:null;details.assigned_to=input.assigned_to;
 }
 if(Object.keys(details).length===0)return json({error:'No supported changes were provided.'},400);
 const audit=await auth.supabase.from('audit_events').insert({actor_id:auth.user.id,action:'support_ticket.updated',resource_type:'support_ticket',resource_id:input.id,outcome:'requested',details});
 if(audit.error)return json({error:'The audit log is unavailable; no support changes were made.'},503);
 const {data,error}=await auth.supabase.from('support_tickets').update(patch).eq('id',input.id).select('id,status,assigned_to,assigned_at').single();
 if(error||!data){await auth.supabase.from('audit_events').insert({actor_id:auth.user.id,action:'support_ticket.update_failed',resource_type:'support_ticket',resource_id:input.id,outcome:'failed',details:{reason:'database_update_failed'}});return json({error:'Support ticket update failed.'},500);}
 await auth.supabase.from('audit_events').insert({actor_id:auth.user.id,action:'support_ticket.update_succeeded',resource_type:'support_ticket',resource_id:input.id,outcome:'success',details});
 return json({ticket:data,message:'Support ticket updated and audit recorded.'});
}
export async function POST(request:NextRequest){
 const auth=await requireAdminPermission('customers.manage');if('response'in auth)return auth.response;
 let body:unknown;try{body=await request.json();}catch{return json({error:'A valid JSON body is required.'},400);}
 if(!body||typeof body!=='object')return json({error:'Invalid request.'},400);
 const input=body as {ticketId?:unknown;message?:unknown;isInternal?:unknown};
 if(typeof input.ticketId!=='string'||!/^[0-9a-f-]{36}$/i.test(input.ticketId))return json({error:'A valid ticket ID is required.'},400);
 if(input.isInternal!==undefined&&typeof input.isInternal!=='boolean')return json({error:'isInternal must be a boolean.'},400);
 if(typeof input.message!=='string'||input.message.trim().length<1||input.message.trim().length>5000)return json({error:'Reply must contain between 1 and 5,000 characters.'},400);
 const isInternal=input.isInternal===true;
 const {data:ticket}=await auth.supabase.from('support_tickets').select('id,assigned_to').eq('id',input.ticketId).maybeSingle();
 if(!ticket||(!auth.isOwner&&ticket.assigned_to!==auth.user.id))return json({error:'Support ticket not found.'},404);
 const audit=await auth.supabase.from('audit_events').insert({actor_id:auth.user.id,action:isInternal?'support_ticket.internal_note_added':'support_ticket.reply_added',resource_type:'support_ticket',resource_id:input.ticketId,outcome:'requested',details:{is_internal:isInternal,body_length:input.message.trim().length}});
 if(audit.error)return json({error:'The audit log is unavailable; no message was saved.'},503);
 const {data,error}=await auth.supabase.from('support_ticket_messages').insert({ticket_id:input.ticketId,sender_user_id:auth.user.id,sender_type:'admin',message:input.message.trim(),is_internal:isInternal}).select('id,sender_user_id,sender_type,message,is_internal,created_at').single();
 if(error||!data)return json({error:'Could not save the support reply. Check support message permissions.'},500);
 await auth.supabase.from('audit_events').insert({actor_id:auth.user.id,action:isInternal?'support_ticket.internal_note_saved':'support_ticket.reply_saved',resource_type:'support_ticket',resource_id:input.ticketId,outcome:'success',details:{is_internal:isInternal,body_length:input.message.trim().length}});
 return json({message:data,delivery:'saved_only',notice:isInternal?'Internal note saved. It is hidden from the customer.':'Reply saved to the customer conversation. No email or SMS notification was sent.'},201);
}
