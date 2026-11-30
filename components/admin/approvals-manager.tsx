'use client';

import { useCallback, useEffect, useState } from 'react';

type Approval = {
 id: string; action_type: string; resource_type?: string | null; resource_id?: string | null;
 summary: string; proposed_payload: Record<string, unknown>; risk_level: string; status: string;
 requested_by: string; reviewed_by?: string | null; reviewed_at?: string | null; review_note?: string | null; created_at: string; executed_at?: string | null; execution_reference?: string | null;
};
const pretty = (value: string) => value.replaceAll('_',' ').replace(/\b\w/g,c=>c.toUpperCase());
export default function ApprovalsManager() {
 const [requests,setRequests]=useState<Approval[]>([]);
 const [loading,setLoading]=useState(true);
 const [busy,setBusy]=useState('');
 const [error,setError]=useState('');
 const [notice,setNotice]=useState('');
 const [note,setNote]=useState('');
 const [executing,setExecuting]=useState('');
 const load=useCallback(async()=>{
  setLoading(true);setError('');
  try{
   const response=await fetch('/api/admin/approvals',{cache:'no-store'});
   const data=await response.json();
   if(!response.ok)throw new Error(data.error||'Could not load approval requests.');
   setRequests((data.requests??[]) as Approval[]);
  }catch(e){setError(e instanceof Error?e.message:'Could not load approval requests.');}
  finally{setLoading(false);}
 },[]);
 useEffect(()=>{void load();},[load]);
 async function executeInventory(item:Approval){
  if(!window.confirm('Execute this approved stock adjustment in Shopify now? The current stock will be rechecked and the change will be audited.'))return;
  setExecuting(item.id);setError('');setNotice('');
  try{const response=await fetch('/api/admin/inventory/adjustments/execute',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({approvalId:item.id})});const data=await response.json();if(!response.ok)throw new Error(data.error||'Could not execute the approved adjustment.');setNotice(data.message||'Inventory execution completed.');await load();}
  catch(e){setError(e instanceof Error?e.message:'Could not execute inventory adjustment.');}
  finally{setExecuting('');}
 }
 async function decide(item:Approval,decision:'approved'|'rejected'){
  const action=pretty(item.action_type);
  if(!window.confirm((decision==='approved'?'Approve':'Reject')+' this '+action+' request? This records a review decision only. It does not change a Shopify order.'))return;
  setBusy(item.id);setError('');setNotice('');
  try{
   const response=await fetch('/api/admin/approvals',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:item.id,decision,note:note.trim()})});
   const data=await response.json();
   if(!response.ok)throw new Error(data.error||'Could not save the review decision.');
   setNotice(data.message||'Review decision recorded. No Shopify action was executed.');
   setNote('');
   await load();
  }catch(e){setError(e instanceof Error?e.message:'Could not save the review decision.');}
  finally{setBusy('');}
 }
 const pending=requests.filter(item=>item.status==='pending');
 return <section className="admin-operations-manager admin-approvals-manager">
  <div className="admin-metrics">
   <article className="metric-card"><span>Pending review</span><strong>{pending.length}</strong><small>Waiting for owner decision</small></article>
   <article className="metric-card"><span>Approved</span><strong>{requests.filter(x=>x.status==='approved').length}</strong><small>Decision recorded, not executed</small></article>
   <article className="metric-card"><span>Rejected</span><strong>{requests.filter(x=>x.status==='rejected').length}</strong><small>Declined proposals</small></article>
   <article className="metric-card"><span>All requests</span><strong>{requests.length}</strong><small>Latest 100 records</small></article>
  </div>
  <div className="admin-card admin-products-toolbar">
   <div><strong>Owner approval queue</strong><p>Review proposed actions and their risk before recording a decision.</p></div>
   <button type="button" className="admin-products-secondary" onClick={()=>void load()} disabled={loading}>{loading?'Refreshing…':'Refresh queue'}</button>
  </div>
  {notice&&<p className="admin-products-notice" role="status">{notice}</p>}
  {error&&<p className="admin-products-error" role="alert">{error}</p>}
  {loading?<div className="admin-empty" role="status">Loading approval requests…</div>:requests.length===0?<div className="admin-card admin-empty"><strong>No approval requests yet</strong><p>Requests from product and order workflows will appear here.</p></div>:
   <div className="admin-approval-list">{requests.map(item=><article className="admin-card admin-approval-card" key={item.id}>
    <div className="card-heading"><div><p className="admin-kicker">{pretty(item.action_type)} · {pretty(item.resource_type||'general')}</p><h3>{item.summary}</h3><p>{new Date(item.created_at).toLocaleString()} · {item.resource_id||'No resource ID'}</p></div><span className={'state '+(item.risk_level==='critical'?'state-paused':'')}>{pretty(item.risk_level)} risk</span></div>
    <div className="admin-approval-payload"><strong>Proposed details</strong><pre>{JSON.stringify(item.proposed_payload,null,2)}</pre></div>
    <div className="admin-approval-meta"><span>Status: <strong>{pretty(item.status)}</strong></span>{item.reviewed_at&&<span>Reviewed: {new Date(item.reviewed_at).toLocaleString()}</span>}{item.review_note&&<span>Review note: {item.review_note}</span>}{item.executed_at&&<span>Executed: {new Date(item.executed_at).toLocaleString()}</span>}{item.execution_reference&&<span>Shopify adjustment: {item.execution_reference}</span>}</div>
    {item.status==='approved'&&item.action_type==='inventory_adjustment'&&!item.executed_at?<div className="admin-products-actions"><button type="button" className="admin-products-primary" onClick={()=>void executeInventory(item)} disabled={executing===item.id}>{executing===item.id?'Executing…':'Execute approved stock change'}</button></div>:null}
    {item.status==='pending'?<>
     <label className="admin-approval-note">Review note (optional)<textarea value={note} onChange={e=>setNote(e.target.value)} placeholder="Record why you approve or reject this proposal"/></label>
     <div className="admin-products-actions"><button type="button" className="admin-products-primary" onClick={()=>void decide(item,'approved')} disabled={busy===item.id}>{busy===item.id?'Saving…':'Approve request'}</button><button type="button" className="admin-products-secondary" onClick={()=>void decide(item,'rejected')} disabled={busy===item.id}>{busy===item.id?'Saving…':'Reject request'}</button></div>
    </>:null}
   </article>)}</div>}
  <p className="admin-products-footnote">Approval records a decision only. Refunds, cancellations, fulfilments, inventory restocks and customer notifications remain disabled and require a separate execution workflow with its own safeguards.</p>
 </section>;
}
