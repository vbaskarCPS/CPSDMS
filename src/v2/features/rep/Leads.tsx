// src/v2/features/rep/Leads.tsx — "Leads": every business the rep added, as a list (the same ones that are dots
// with a teal ring on the map). Search, filter by stage, newest first or A to Z. Tap one to open it like its dot;
// the pencil edits it (until it is Won). Opens from the phone's copy with no signal.
import React, { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Lock, Pencil, Search, X } from 'lucide-react';
import { FOLLOW_UP_RING, kindLabel, leadPin, repLeads, searchLeads, STAGE_PIN, whenLabel, type RepLead, type StagePin } from '../../lib/rep';
import { cacheGet, cacheSet } from '../../lib/repQueue';
import { ErrorBox, Loading } from '../../ui';
import { BusinessSheet } from './BusinessSheet';
import { EditLead } from './EditLead';
import { useRep } from './repContext';

type Loaded = { data: RepLead[]; at: number; cached: boolean };
async function loadLeads(): Promise<Loaded> {
  try { const data = await repLeads(); cacheSet('leads', data); return { data, at: Date.now(), cached: false }; }
  catch (e) { const c = await cacheGet<RepLead[]>('leads'); if (c) return { data: c.data, at: c.at, cached: true }; throw e; }
}
const ORDER: StagePin[] = ['new', 'pitched', 'questionnaire', 'booked', 'won', 'lost', 'off', 'taken'];
const day = (iso?: string) => (iso ? new Date(iso).toLocaleDateString('en-CA', { month: 'short', day: 'numeric' }) : '');

export const Leads: React.FC = () => {
  const { mapTick, bumpMap, toast } = useRep();
  const [l, setL] = useState<Loaded | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => { let live = true; loadLeads().then(r => { if (live) { setL(r); setError(null); } }).catch(e => { if (live) setError(e); }); return () => { live = false; }; }, [tick, mapTick]);

  const [q, setQ] = useState('');
  const [stage, setStage] = useState<StagePin | 'all'>('all');
  const [sort, setSort] = useState<'new' | 'az'>('new');
  const [editing, setEditing] = useState<RepLead | null>(null);
  const [sp, setSp] = useSearchParams();
  const openId = sp.get('b');
  const setOpen = (id: string | null) => { const n = new URLSearchParams(sp); if (id) n.set('b', id); else n.delete('b'); setSp(n, { replace: !id }); };

  const all = l?.data || [];
  const found = useMemo(() => searchLeads(all, q), [all, q]);
  const counts = useMemo(() => { const c = new Map<StagePin, number>(); for (const x of found) c.set(leadPin(x), (c.get(leadPin(x)) || 0) + 1); return c; }, [found]);
  const shown = useMemo(() => {
    const xs = found.filter(x => stage === 'all' || leadPin(x) === stage);
    return sort === 'az' ? [...xs].sort((a, b) => a.name.localeCompare(b.name)) : xs;   // the server sends newest first
  }, [found, stage, sort]);
  const open = openId ? all.find(x => x.id === openId) || null : null;
  const refresh = () => { setTick(t => t + 1); bumpMap(); };

  return (
    <>
      <div className="v2-rep-row" style={{ margin: 0 }}>
        <h1 style={{ margin: 0 }}>Leads</h1>
        {l && <span className="v2-small v2-mut">{all.length} added by you</span>}
      </div>
      {l?.cached && <div className="v2-rep-note">No signal: showing your leads from {new Date(l.at).toLocaleTimeString('en-CA', { hour: 'numeric', minute: '2-digit' })}.</div>}
      <ErrorBox error={!l ? error : null} />
      {!l && !error ? <Loading label="Loading your leads…" /> : l && all.length === 0 ? (
        <div className="v2-rep-zone v2-mut">No leads yet. On the Map, tap <b>Add</b> to add a business you found; it shows here.</div>
      ) : l && (
        <>
          <div className="v2-lead-search">
            <Search size={16} />
            <input className="v2-input" type="search" placeholder="Search name, address or zone" value={q} onChange={e => setQ(e.target.value)} aria-label="Search your leads" />
            {q && <button type="button" aria-label="Clear search" onClick={() => setQ('')}><X size={16} /></button>}
          </div>
          <div className="v2-lead-filters">
            <button type="button" className={`v2-rep-pill${stage === 'all' ? ' on' : ''}`} onClick={() => setStage('all')}>All {found.length}</button>
            {ORDER.filter(k => counts.get(k)).map(k => (
              <button key={k} type="button" className={`v2-rep-pill${stage === k ? ' on' : ''}`} onClick={() => setStage(stage === k ? 'all' : k)}>
                <i style={{ background: STAGE_PIN[k].color, boxShadow: '0 0 0 1px #9ca3af' }} />{STAGE_PIN[k].label} {counts.get(k)}</button>))}
          </div>
          <div className="v2-rep-row" style={{ margin: '2px 0 8px' }}>
            <span className="v2-small v2-mut">{shown.length === all.length ? `${shown.length} lead${shown.length === 1 ? '' : 's'}` : `${shown.length} of ${all.length}`}</span>
            <div className="v2-rep-seg">
              <button type="button" className={sort === 'new' ? 'on' : ''} onClick={() => setSort('new')}>Newest</button>
              <button type="button" className={sort === 'az' ? 'on' : ''} onClick={() => setSort('az')}>A to Z</button>
            </div>
          </div>
          {!shown.length && <div className="v2-rep-zone v2-mut">Nothing matches. Clear the search or pick All.</div>}
          {shown.map(x => {
            const pin = leadPin(x), fu = !x.by && x.state === 'follow_up';
            const status = x.by ? `${x.by} is on it` : fu && x.follow_up_at ? `Follow up ${whenLabel(x.follow_up_at)}` : pin !== 'new' ? STAGE_PIN[pin].label : x.visits ? 'Visited' : 'Not visited';
            return (
              <div key={x.id} className="v2-rep-item v2-lead">
                <button type="button" className="v2-lead-open" onClick={() => setOpen(x.id)}>
                  <i className="v2-rep-dot" style={{ background: STAGE_PIN[pin].color, width: 14, height: 14, flexShrink: 0, ...(fu ? { boxShadow: `0 0 0 2.5px ${FOLLOW_UP_RING}` } : {}) }} />
                  <span style={{ minWidth: 0, flex: 1 }}>
                    <span className="n">{x.name}</span>
                    <span className="a">{x.address || 'No address yet'}</span>
                    <span className="a">{[status, kindLabel(x.kind), x.zone, x.added_at && `added ${day(x.added_at)}`].filter(Boolean).join(' · ')}</span>
                  </span>
                </button>
                {x.locked
                  ? <span className="v2-lead-edit off" title="Won: ask your manager to change it" aria-label={`${x.name} is Won, so it can’t be edited`}><Lock size={15} /></span>
                  : <button type="button" className="v2-lead-edit" onClick={() => setEditing(x)} aria-label={`Edit ${x.name}`}><Pencil size={15} />Edit</button>}
              </div>);
          })}
        </>)}
      {open && <BusinessSheet key={open.id} id={open.id} campaign={open.campaign_id}
        fallback={{ id: open.id, name: open.name, address: open.address, kind: open.kind, lat: open.lat, lng: open.lng, lead: true }}
        onClose={() => setOpen(null)} onSaved={() => { refresh(); setOpen(null); }} onStage={() => setTick(t => t + 1)}
        onGone={() => { refresh(); setOpen(null); }} onEdited={() => setTick(t => t + 1)} takenBy={open.by || null} />}
      {editing && <EditLead lead={editing} onClose={() => setEditing(null)}
        onSaved={r => { setEditing(null); refresh(); toast(r.moved ? `Saved. The pin moved${r.zone_name ? ` (now in ${r.zone_name})` : ''}.` : 'Saved.'); }} />}
    </>
  );
};
