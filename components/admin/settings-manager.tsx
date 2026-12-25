'use client';
import { FormEvent, useEffect, useState } from 'react';
import PaystackConnectionCheck from '@/components/admin/paystack-connection-check';
type Preferences={dashboard:boolean;email:boolean;sms:boolean;events:{low_stock:boolean;order_updates:boolean;refund_updates:boolean;reconciliation_exceptions:boolean;security_alerts:boolean}};
type Profile={brand_tagline?:string;business_model?:string;store_domain?:string;base_currency?:string};
const defaults:Preferences={dashboard:true,email:false,sms:false,events:{low_stock:true,order_updates:true,refund_updates:true,reconciliation_exceptions:true,security_alerts:true}};
export default function SettingsManager(){
 const [profile,setProfile]=useState<Profile>({});
 const [prefs,setPrefs]=useState<Preferences>(defaults);
 const [loading,setLoading]=useState(true),[saving,setSaving]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 useEffect(()=>{let active=true;fetch('/api/admin/settings',{cache:'no-store'}).then(async r=>{const d=await r.json();if(!r.ok)throw Error(d.error||'Settings unavailable');if(active){setProfile(d.storeProfile??{});setPrefs({...defaults,...d.notificationPreferences,events:{...defaults.events,...d.notificationPreferences?.events}});}}).catch(e=>{if(active)setError(e instanceof Error?e.message:'Settings unavailable');}).finally(()=>{if(active)setLoading(false);});return()=>{active=false;}},[]);
 async function save(settingKey:'store_profile'|'notification_preferences',settingValue:unknown){setSaving(true);setError('');setNotice('');try{const r=await fetch('/api/admin/settings',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({settingKey,settingValue})});const d=await r.json();if(!r.ok)throw Error(d.error||'Settings could not be saved');setNotice(d.message||'Settings saved.');}catch(e){setError(e instanceof Error?e.message:'Settings could not be saved');}finally{setSaving(false);}}
 async function saveProfile(e:FormEvent){e.preventDefault();await save('store_profile',{brand_tagline:profile.brand_tagline??'',business_model:profile.business_model??'dropshipping'});}
 async function savePrefs(e:FormEvent){e.preventDefault();await save('notification_preferences',prefs);}
 if(loading)return <div className="admin-card admin-empty">Loading secure settings…</div>;
 return <><PaystackConnectionCheck /><section className="admin-card admin-settings-card" style={{marginBottom:'1rem'} }>
  <div className="card-heading"><div><h3>Editable settings</h3><p>Changes are validated server-side and written to the audit log. Domain, currency and live-commerce safety switches remain locked.</p></div><span className="state">Audited updates</span></div>
  {error&&<p className="admin-products-error" role="alert">{error}</p>}{notice&&<p className="admin-products-notice" role="status">{notice}</p>}
  <form className="admin-product-form" onSubmit={saveProfile}>
   <label>Brand tagline<input value={profile.brand_tagline??''} maxLength={100} onChange={e=>setProfile(p=>({...p,brand_tagline:e.target.value}))}/></label>
   <label>Business model<select value={profile.business_model??'dropshipping'} onChange={e=>setProfile(p=>({...p,business_model:e.target.value}))}><option value="dropshipping">Dropshipping</option><option value="marketplace">Marketplace</option><option value="hybrid">Hybrid</option></select></label>
   <button className="admin-products-primary" type="submit" disabled={saving}>Save store profile</button>
  </form>
  <form className="admin-product-form" onSubmit={savePrefs} style={{marginTop:'1rem'}}>
   <h3>Notification preferences</h3>
   {(['dashboard','email','sms'] as const).map(k=><label key={k} style={{display:'flex',gap:'.6rem',alignItems:'center'}}><input type="checkbox" checked={prefs[k]} onChange={e=>setPrefs(p=>({...p,[k]:e.target.checked}))}/>{k==='dashboard'?'In-dashboard alerts':k==='email'?'Email delivery':'SMS delivery'}</label>)}
   <p className="admin-products-footnote">Email requires a verified sender and server credentials. SMS requires a connected provider and verified sender number. Enabling an unavailable channel will be rejected.</p>
   <h4>Alert categories</h4>
   {(Object.keys(defaults.events) as Array<keyof Preferences['events']>).map(k=><label key={k} style={{display:'flex',gap:'.6rem',alignItems:'center'}}><input type="checkbox" checked={prefs.events[k]} onChange={e=>setPrefs(p=>({...p,events:{...p.events,[k]:e.target.checked}}))}/>{k.replaceAll('_',' ')}</label>)}
   <button className="admin-products-primary" type="submit" disabled={saving}>Save notification preferences</button>
  </form>
 </section></>;
}
