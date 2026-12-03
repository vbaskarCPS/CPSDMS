// src/v2/features/rep/EditLead.tsx — change a lead the rep added: its name, kind, address, phone and website.
// The address works like "Add remotely": type it, tap Find and pick the match, and the pin moves there. If the rep
// types a new address and saves without picking, it is looked up first, so the pin never stays at the old place
// by accident (unless they tick "keep the pin", for an address the map can't find). Needs signal.
import React, { useState } from 'react';
import { LocateFixed, MapPin, X } from 'lucide-react';
import { geocode, hereNow, hitForTyped, reverseGeocode, sameSpot, splitUnit, updateLead, withUnit } from '../../lib/rep';
import { BUSINESS_KINDS } from '../../lib/msCity';
import { isOffline } from '../../lib/repField';
import { Btn, ErrorBox, Field } from '../../ui';

export interface EditTarget { id: string; name: string; kind: string; address?: string | null; lat: number; lng: number; phone?: string | null; website?: string | null }
export interface EditedLead { moved: boolean; zone_name: string | null }
type Point = { lat: number; lng: number };

export const EditLead: React.FC<{ lead: EditTarget; onClose: () => void; onSaved: (r: EditedLead) => void }> = ({ lead, onClose, onSaved }) => {
  const was = splitUnit(lead.address);
  const [name, setName] = useState(lead.name);
  const [kind, setKind] = useState(lead.kind);
  const [address, setAddress] = useState(was.rest);
  const [unit, setUnit] = useState(was.unit);
  const [phone, setPhone] = useState(lead.phone || '');
  const [website, setWebsite] = useState(lead.website || '');
  // the pin: where it will be after saving (null = left where it is), and the address it is for
  const [point, setPoint] = useState<Point | null>(null);
  const [pinFor, setPinFor] = useState<string>(was.rest);
  const [hits, setHits] = useState<(Point & { label: string })[]>([]);
  const [keepPin, setKeepPin] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const near: Point = { lat: lead.lat, lng: lead.lng };

  const addressMoved = !sameSpot(address, pinFor);
  const fail = (e: unknown) => setError(isOffline(e) ? new Error('No signal: editing a lead needs a connection. Try again when you’re back online.') : e);
  const chooseHit = (h: Point & { label: string }) => { setAddress(h.label); setPinFor(h.label); setPoint({ lat: h.lat, lng: h.lng }); setHits([]); setKeepPin(false); setNotFound(false); setError(null); };
  const look = async () => {
    setError(null); setNotFound(false);
    try {
      const h = await geocode(address, near);
      setHits(h);
      if (!h.length) { setNotFound(true); setError(new Error('No match. Try the street number, street name and city.')); }
    } catch (e) { fail(e); }
  };
  const here = async () => {
    setBusy(true); setError(null);
    try {
      const p = await hereNow();
      if (!p) { setError(new Error('Your location isn’t available. Type the address and tap Find.')); return; }
      const a = await reverseGeocode(p);
      setPoint(p); setHits([]); setKeepPin(false); setNotFound(false);
      if (a) { setAddress(a); setPinFor(a); } else setPinFor(address);
    } finally { setBusy(false); }
  };
  const save = async () => {
    setBusy(true); setError(null);
    try {
      let p = point, addr = address.trim();
      if (addressMoved && !keepPin && addr) {   // a new address typed, no match picked: look it up so the pin goes there
        const h = await geocode(addr, near);
        const pick = hitForTyped(addr, h);
        if (!pick) {
          setHits(h); setNotFound(!h.length);
          setError(new Error(h.length ? 'Which one is it? Pick the address below, then tap Save.' : 'Couldn’t find that address. Check it, or tick “Keep the pin where it is” to save the wording only.'));
          return;
        }
        p = { lat: pick.lat, lng: pick.lng }; addr = pick.label;
        setAddress(addr); setPinFor(addr); setPoint(p); setHits([]);
      }
      const r = await updateLead(lead.id, { name: name.trim(), kind, address: withUnit(unit, addr), phone: phone.trim(), website: website.trim(), point: p });
      onSaved({ moved: r.moved, zone_name: r.zone_name });
    } catch (e) { fail(e); } finally { setBusy(false); }
  };

  return (
    <div className="v2-rep-sheet-bg" onClick={onClose}>
      <div className="v2-rep-sheet" role="dialog" aria-label="Edit lead" onClick={e => e.stopPropagation()}>
        <div style={{ display: 'flex', alignItems: 'center', marginBottom: 8 }}><h2 style={{ flex: 1 }}>Edit lead</h2>
          <button type="button" aria-label="Close" onClick={onClose} className="v2-rep-x"><X size={20} /></button></div>
        <Field label="Business name"><input className="v2-input" value={name} onChange={e => setName(e.target.value)} autoComplete="off" /></Field>
        <Field label="What kind">
          <div className="v2-rep-kinds">
            {BUSINESS_KINDS.map(k => <button key={k.key} type="button" className={`v2-rep-pill${kind === k.key ? ' on' : ''}`} onClick={() => setKind(k.key)}>{k.label}</button>)}
          </div>
        </Field>
        <Field label="Address">
          <div style={{ display: 'flex', gap: 6 }}>
            <input className="v2-input" placeholder="Street address, city" value={address} onChange={e => { setAddress(e.target.value); setHits([]); setNotFound(false); }}
              onKeyDown={e => { if (e.key === 'Enter') look(); }} autoComplete="off" />
            <Btn kind="o" onClick={look} disabled={!address.trim()}>Find</Btn>
          </div>
          <input className="v2-input" placeholder="Unit / suite (optional)" aria-label="Unit or suite" value={unit} onChange={e => setUnit(e.target.value)}
            autoComplete="off" style={{ marginTop: 6, maxWidth: 220 }} />
        </Field>
        {hits.length > 0 && (
          <div className="v2-rep-hits">{hits.map(h => (
            <button key={h.label} type="button" onClick={() => chooseHit(h)}>{h.label}</button>))}</div>)}
        <div className="v2-small" style={{ margin: '0 0 8px', display: 'flex', gap: 6, alignItems: 'flex-start' }}>
          <MapPin size={15} style={{ color: '#0f766e', flexShrink: 0, marginTop: 2 }} />
          {point ? <span>The pin moves to <b>{pinFor || 'where you are'}</b> when you save.</span>
            : addressMoved && address.trim() && !keepPin ? <span>New address: tap <b>Find</b> and pick it, so the pin moves there too.</span>
            : <span className="v2-mut">The pin stays where it is{keepPin ? ' (only the wording changes)' : ''}.</span>}
        </div>
        {(notFound || keepPin) && !point && (
          <label className="v2-check" style={{ display: 'flex', gap: 8, alignItems: 'center', margin: '0 0 8px', fontSize: 13.5 }}>
            <input type="checkbox" checked={keepPin} onChange={e => { setKeepPin(e.target.checked); setError(null); }} />
            Keep the pin where it is, just change the wording</label>)}
        <div className="v2-rep-acts" style={{ margin: '0 0 6px' }}>
          <button type="button" onClick={here} disabled={busy}><LocateFixed size={15} />I’m there now: use where I am</button>
        </div>
        <Field label="Phone (optional)"><input className="v2-input" type="tel" value={phone} onChange={e => setPhone(e.target.value)} autoComplete="off" /></Field>
        <Field label="Website (optional)"><input className="v2-input" type="url" inputMode="url" value={website} onChange={e => setWebsite(e.target.value)} autoComplete="off" autoCapitalize="none" /></Field>
        <ErrorBox error={error} />
        <Btn onClick={save} disabled={busy || !name.trim() || !kind} style={{ width: '100%', justifyContent: 'center', background: '#0f766e', borderColor: '#0f766e' }}>
          {busy ? 'Saving…' : 'Save'}</Btn>
        <div className="v2-small v2-mut" style={{ marginTop: 8 }}>Your visits, follow-ups and anything booked stay with it.</div>
      </div>
    </div>
  );
};
