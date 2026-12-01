// src/v2/features/cards/CardProcessing.tsx — Card Processing: take a card over the phone for a spring or fall booking.
//   Process a card   how they pay (a card charged now, an e-transfer they send, or IOS: invoice on service date),
//                    the customer, where the work is, what they bought (each service asked the way the worker app's
//                    upsell recipes ask: full property / front / back, and when for the grub-type plans), a locked
//                    gate, sprinklers, a note, a price on each service (tax included; their sum is charged), and the
//                    card, typed into Bambora's own fields: the number never touches this app.
//   History          every sale, by anyone and however it is paid: the list of customers booked by phone before
//                    the season. Who sold what to whom, what is paid or owed, and what Bambora answered
//   Receipt email    the one receipt every customer gets (a super admin edits it)
// For managers with the Card Processing permission. Nothing here writes to Master Bookings yet.
import React, { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { CheckCircle2, CircleHelp, CreditCard, Download, FileText, Landmark, Mail, Plus, Save, Send, Trash2 } from 'lucide-react';
import { useLoad } from '../../lib/data';
import { CardIntroModal } from './CardIntro';
import { useAuth } from '../../lib/auth';
import { Btn, Card, ErrorBox, Field, Loading, Modal, Tabs, Tag } from '../../ui';
import {
  blankItem, cardOf, cardSales, chargeCard, customerName, isoDay, itemsToInput, markReceived, newChargeKey, paidWith, receiptTemplate, recordSale, resendReceipt, salesCsv,
  saleGroup, saveReceiptTemplate, searchSales, sendTestReceipt, serviceOptions, STATUS_LABEL, STATUS_TONE, type CardSale, type ChargeAnswer, type ItemDraft, type SaleGroup, type SaleStatus,
} from '../../lib/cardSales';
import {
  addressLine, asksTiming, cardName, checkSale, EMAIL_RE, ETRANSFER_TO, etransferMemo, itemLine, money, PAYMENT_METHODS, pct, PROPERTY_TYPES, propertyFlags, PROVINCES, renderReceipt, sampleReceipt, TIMINGS,
  type PaymentMethod, type ReceiptTemplate, type Sale,
} from '../../../../supabase/functions/card-sale/sale';

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const when = (iso: string) => new Date(iso).toLocaleString('en-CA', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/Toronto' });

// ───────────── Bambora's card fields ─────────────
// The card number, expiry and CVV are typed into frames Bambora serves. All this app ever holds is a one-time token.
interface CardFieldsHandle { token: () => Promise<string> }
type FieldsState = 'loading' | 'ready' | 'failed';
interface Checkout { create: (kind: string, opts: unknown) => { mount: (sel: string) => void; unmount?: () => void }; createToken: (cb: (r: { token?: string; error?: { message?: string } }) => void) => void }
const SCRIPT_ID = 'bambora-checkout-script';
const SCRIPT_SRC = 'https://libs.na.bambora.com/customcheckout/1/customcheckout.js';

const CardFields = forwardRef<CardFieldsHandle, { disabled?: boolean }>(({ disabled }, ref) => {
  const [state, setState] = useState<FieldsState>('loading');
  const checkout = useRef<Checkout | null>(null);
  const uid = useRef(`cf${Math.random().toString(36).slice(2, 8)}`).current;

  useEffect(() => {
    let live = true;
    const made: { unmount?: () => void }[] = [];
    const start = () => {
      if (!live) return;
      try {
        const make = (window as unknown as { customcheckout?: () => Checkout }).customcheckout;
        if (!make) throw new Error('no library');
        const c = make();
        const style = { base: { color: '#111827', fontSize: '16px', fontFamily: 'Helvetica, Arial, sans-serif', '::placeholder': { color: '#9ca3af' } }, complete: { color: '#047857' }, error: { color: '#b91c1c' } };
        ([['card-number', 'num', '0000 0000 0000 0000'], ['expiry', 'exp', 'MM / YY'], ['cvv', 'cvv', '123']] as const).forEach(([kind, slot, placeholder]) => {
          const el = c.create(kind, { style, placeholder });
          el.mount(`#${uid}-${slot}`);
          made.push(el);
        });
        checkout.current = c;
        setState('ready');
      } catch { setState('failed'); }
    };
    if ((window as unknown as { customcheckout?: unknown }).customcheckout) start();
    else {
      let s = document.getElementById(SCRIPT_ID) as HTMLScriptElement | null;
      if (!s) { s = document.createElement('script'); s.id = SCRIPT_ID; s.src = SCRIPT_SRC; document.head.appendChild(s); }
      const fail = () => { if (live) setState('failed'); };
      s.addEventListener('load', start); s.addEventListener('error', fail);
      const el = s;
      return () => { live = false; el.removeEventListener('load', start); el.removeEventListener('error', fail); made.forEach(m => { try { m.unmount?.(); } catch { /* already gone */ } }); };
    }
    return () => { live = false; made.forEach(m => { try { m.unmount?.(); } catch { /* already gone */ } }); };
  }, [uid]);

  useImperativeHandle(ref, () => ({
    token: () => new Promise<string>((resolve, reject) => {
      const c = checkout.current;
      if (!c) { reject(new Error('The card fields haven’t loaded. Check your connection and reload the page.')); return; }
      c.createToken(r => (r?.token ? resolve(r.token) : reject(new Error(r?.error?.message || 'Check the card number, expiry and CVV.'))));
    }),
  }), []);

  return (
    <div style={disabled ? { opacity: .55, pointerEvents: 'none' } : undefined}>
      {state === 'failed' && <div className="v2-err" style={{ marginBottom: 10 }}>The card fields couldn’t load. Check your connection and reload the page.</div>}
      <div className="v2-field"><span className="v2-label">Card number</span><div id={`${uid}-num`} className="v2-cardfield" /></div>
      <div className="v2-grid2">
        <div className="v2-field"><span className="v2-label">Expiry</span><div id={`${uid}-exp`} className="v2-cardfield" /></div>
        <div className="v2-field"><span className="v2-label">CVV</span><div id={`${uid}-cvv`} className="v2-cardfield" /></div>
      </div>
      <div className="v2-note" style={{ marginTop: 0 }}>{state === 'loading' ? 'Loading the secure card fields…' : 'Typed straight into Bambora. The card number is never saved here.'}</div>
    </div>
  );
});
CardFields.displayName = 'CardFields';

// ───────────── Process a card ─────────────
const BLANK = { first_name: '', last_name: '', phone: '', email: '', address: '', city: '', province: '', postal_code: '', notes: '' };
/** A row of buttons where one is picked (full property / front only / back only; spring only / fall only / both). */
function Pick<T extends string>({ label, options, value, onChange }: { label: string; options: readonly { key: T; label: string }[]; value: string; onChange: (k: T) => void }) {
  return (
    <div className="v2-seg" role="group" aria-label={label}>
      {options.map(o => <button key={o.key} type="button" className={value === o.key ? 'on' : ''} aria-pressed={value === o.key} onClick={() => onChange(o.key)}>{o.label}</button>)}
    </div>
  );
}

/** What the customer is told for an e-transfer: the worker app's protocol (EtransferProtocolModal). */
const EtransferProtocol: React.FC<{ address: string; soldBy: string | null; amount?: number }> = ({ address, soldBy, amount }) => (
  <div className="v2-cards-how">
    <div><span className="v2-label">Send {amount ? money(amount) : 'the e-transfer'} to</span><b className="v2-cards-mono">{ETRANSFER_TO}</b></div>
    <div><span className="v2-label">They write in the message</span><b>{etransferMemo(address, soldBy) || 'Street address, your first name and last initial'}</b></div>
    <div className="v2-mut v2-small">No password is needed. If their bank asks for one, it is <b className="v2-cards-mono">spring</b>.</div>
  </div>
);
const WORDS: Record<PaymentMethod, { side: string; total: string; button: (amount: string) => string; busy: string; note: string; ask: (amount: string) => string; sum: string }> = {
  card: { side: 'Charge', total: 'Total to charge', button: a => `Charge ${a}`.trim(), busy: 'Charging…', note: 'You’ll confirm the amount before the card is charged.',
    ask: a => `Charge ${a}?`, sum: 'This is what the card is charged.' },
  etransfer: { side: 'E-transfer', total: 'Total to send', button: a => `Save · e-transfer ${a}`.trim(), busy: 'Saving…', note: 'Nothing is charged. The sale waits until the e-transfer is marked received in History.',
    ask: a => `Save this sale: ${a} by e-transfer?`, sum: 'This is what the customer sends by e-transfer.' },
  ios: { side: 'IOS', total: 'Total due on service date', button: a => `Save · IOS ${a}`.trim(), busy: 'Saving…', note: 'Nothing is charged. The customer is invoiced on the service date.',
    ask: a => `Save this sale: ${a} as IOS?`, sum: 'This is what the customer is invoiced on the service date.' },
};

export const CardProcess: React.FC = () => {
  const { profile } = useAuth();
  const nextId = useRef(2);
  const [f, setF] = useState({ ...BLANK });
  const [gate, setGate] = useState(false);
  const [sprinklers, setSprinklers] = useState(false);
  const [items, setItems] = useState<ItemDraft[]>([blankItem(1)]);
  const [method, setMethod] = useState<PaymentMethod>('card');
  const [fromEmail, setFromEmail] = useState('');      // the address the e-transfer comes from, when it isn't the customer's
  const [cardKey, setCardKey] = useState(0);          // a new one clears the card fields
  const fields = useRef<CardFieldsHandle>(null);
  const [tried, setTried] = useState(false);
  const [confirm, setConfirm] = useState<Sale | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [warn, setWarn] = useState<string | null>(null);
  const [done, setDone] = useState<{ answer: ChargeAnswer; sale: Sale; method: PaymentMethod } | null>(null);
  const [dup, setDup] = useState<{ info: NonNullable<ChargeAnswer['duplicate']>; key: string; token: string; sale: Sale; method: PaymentMethod } | null>(null);
  const [tour, setTour] = useState(false);

  const set = (k: keyof typeof BLANK) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF(p => ({ ...p, [k]: e.target.value }));
  const setItem = (id: number, patch: Partial<ItemDraft>) => setItems(rows => rows.map(r => (r.id === id ? { ...r, ...patch } : r)));
  const input = { ...f, items: itemsToInput(items), locked_gate: gate, sprinklers };
  const checked = checkSale(input);
  const prov = PROVINCES.find(p => p.code === f.province);
  const words = WORDS[method];
  const soldBy = profile?.full_name || null;
  const runningTotal = items.reduce((sum, r) => sum + (Number(r.price.replace(/[$,\s]/g, '')) || 0), 0);

  const reset = () => { setF({ ...BLANK }); setGate(false); setSprinklers(false); setItems([blankItem(nextId.current++)]); setMethod('card'); setFromEmail(''); setCardKey(k => k + 1); setTried(false); setErr(null); setWarn(null); setDone(null); };

  const finish = (answer: ChargeAnswer, sale: Sale, key: string, token: string, how: PaymentMethod) => {
    if (answer.duplicate) { setDup({ info: answer.duplicate, key, token, sale, method: how }); return; }
    if (answer.approved || answer.saved) { setDone({ answer, sale, method: how }); return; }
    setCardKey(k => k + 1);    // a token works once: the card is typed again for another try
    if (answer.unsure || answer.pending) setWarn(answer.message || 'The charge didn’t finish. Check History before trying again.');
    else setErr(`Declined: ${answer.message || 'the card was declined'}. Nothing was charged. Enter the card again to retry, or try another card.`);
  };
  /** Charges the card, or saves an e-transfer or IOS sale (nothing charged). */
  const submit = async (sale: Sale) => {
    setBusy(true); setErr(null); setWarn(null);
    try {
      const key = newChargeKey();
      if (method === 'card') {
        const token = await fields.current!.token();
        finish(await chargeCard(key, token, input), sale, key, token, 'card');
      } else finish(await recordSale(key, method, input, fromEmail.trim()), sale, key, '', method);
    } catch (e) { setErr(errText(e)); }
    finally { setBusy(false); setConfirm(null); }
  };
  const again = async () => {
    if (!dup) return;
    const d = dup;
    setBusy(true); setErr(null);
    try {
      finish(d.method === 'card' ? await chargeCard(d.key, d.token, input, true) : await recordSale(d.key, d.method, input, fromEmail.trim(), true), d.sale, d.key, d.token, d.method);
    } catch (e) { setErr(errText(e)); setCardKey(k => k + 1); }
    finally { setBusy(false); setDup(null); }
  };

  if (done) {
    const a = done.answer, s = done.sale, how = done.method;
    const sentWhat = how === 'card' ? 'Receipt' : how === 'etransfer' ? 'The e-transfer details were' : 'A booking confirmation was';
    return (
      <div className="v2-main v2-narrow">
        <Card style={{ maxWidth: 620, margin: '10px auto' }}>
          <div className="v2-row" style={{ gap: 12, marginBottom: 12 }}>
            <CheckCircle2 size={34} color={how === 'card' ? '#059669' : '#0284c7'} />
            <div><div style={{ fontSize: 20, fontWeight: 800 }}>{how === 'card' ? 'Approved' : how === 'etransfer' ? 'Saved · awaiting e-transfer' : 'Saved · IOS'} · {money(s.total)}</div>
              <div className="v2-mut">{customerName(s)} · {how === 'card' ? (a.last4 ? `${cardName(a.cardType)} ending ${a.last4}` : 'Card') : how === 'etransfer' ? 'Nothing was charged' : 'Invoice on service date. Nothing was charged'}</div></div>
          </div>
          <table className="v2-table"><tbody>
            {s.items.map((i, n) => <tr key={n}><td>{itemLine(i)}</td><td style={{ textAlign: 'right' }}>{money(i.price)}</td></tr>)}
            <tr><td className="v2-mut">Subtotal</td><td style={{ textAlign: 'right' }}>{money(s.subtotal)}</td></tr>
            <tr><td className="v2-mut">{s.tax_name} ({pct(s.tax_rate)})</td><td style={{ textAlign: 'right' }}>{money(s.tax_amount)}</td></tr>
            <tr><td><b>{how === 'card' ? 'Total charged' : WORDS[how].total}</b></td><td style={{ textAlign: 'right' }}><b>{money(s.total)}</b></td></tr>
          </tbody></table>
          {how === 'card' && <div className="v2-note">Approval code {a.authCode || '—'} · Bambora transaction {a.transactionId || '—'}</div>}
          {how === 'etransfer' && <><div style={{ height: 12 }} /><EtransferProtocol address={s.address} soldBy={soldBy} amount={s.total} />
            <div className="v2-note">When the e-transfer arrives, open this sale in History and press “Mark e-transfer received”.</div></>}
          {a.receipt === 'sent' && <div className="v2-ok" style={{ marginTop: 12 }}>{sentWhat} emailed to {a.receiptTo}.</div>}
          {a.receipt === 'failed' && <div className="v2-err" style={{ marginTop: 12 }}>{how === 'card' ? 'The card was charged' : 'The sale was saved'}, but the email to {a.receiptTo} didn’t send. Send it again from History.</div>}
          {a.receipt === 'none' && <div className="v2-note" style={{ marginTop: 12 }}>No email address was entered, so nothing was emailed. You can send it from History.</div>}
          <div className="v2-row" style={{ marginTop: 16 }}><Btn kind="g" icon={Plus} onClick={reset}>New sale</Btn></div>
        </Card>
      </div>
    );
  }

  return (
    <div className="v2-main v2-narrow">
      <div className="v2-head"><span className="v2-h1">Process a card</span><span className="v2-mut">Sold by {profile?.full_name || 'you'}</span><span className="v2-spacer" />
        <Btn size="sm" icon={CircleHelp} onClick={() => setTour(true)}>How it works</Btn></div>
      {tour && <CardIntroModal grantedBy={null} onClose={() => setTour(false)} />}
      <div className="v2-cards-cols">
        <div>
          <Card title="Customer">
            <div className="v2-grid2">
              <Field label="First name"><input className="v2-input" value={f.first_name} onChange={set('first_name')} autoComplete="off" /></Field>
              <Field label="Last name"><input className="v2-input" value={f.last_name} onChange={set('last_name')} autoComplete="off" /></Field>
              <Field label="Phone"><input className="v2-input" value={f.phone} onChange={set('phone')} inputMode="tel" autoComplete="off" /></Field>
              <Field label="Email" hint="The receipt goes here."><input className="v2-input" value={f.email} onChange={set('email')} inputMode="email" autoComplete="off" /></Field>
            </div>
          </Card>
          <Card title="Service address">
            <Field label="Street address"><input className="v2-input" value={f.address} onChange={set('address')} autoComplete="off" /></Field>
            <div className="v2-grid3">
              <Field label="City"><input className="v2-input" value={f.city} onChange={set('city')} autoComplete="off" /></Field>
              <Field label="Province"><select className="v2-sel" value={f.province} onChange={set('province')}>
                <option value="">Pick…</option>{PROVINCES.map(p => <option key={p.code} value={p.code}>{p.name}</option>)}</select></Field>
              <Field label="Postal code"><input className="v2-input" value={f.postal_code} onChange={set('postal_code')} autoComplete="off" /></Field>
            </div>
          </Card>
          <Card title="What they bought">
            {items.map((r, n) => (
              <div key={r.id} className="v2-cards-item">
                <div className="v2-row" style={{ flexWrap: 'nowrap' }}>
                  <span className="v2-cards-num">{n + 1}</span>
                  <select className="v2-sel" aria-label="Service" value={r.service} onChange={e => setItem(r.id, { service: e.target.value, timing: asksTiming(e.target.value) ? r.timing : '' })}>
                    <option value="">Service…</option>{serviceOptions.map(s => <option key={s.key} value={s.key}>{s.label}</option>)}</select>
                  <input className="v2-input v2-cards-price" aria-label="Price" placeholder="Price" inputMode="decimal" value={r.price} onChange={e => setItem(r.id, { price: e.target.value })} />
                  <button type="button" className="v2-gbtn" aria-label="Remove this service" disabled={items.length === 1} onClick={() => setItems(rows => rows.filter(x => x.id !== r.id))}><Trash2 size={15} /></button>
                </div>
                {r.service === 'other' && <input className="v2-input" aria-label="What is it" placeholder="What is it?" value={r.description} onChange={e => setItem(r.id, { description: e.target.value })} />}
                {r.service && <div className="v2-row">
                  <Pick label="How much of the property" options={PROPERTY_TYPES} value={r.property_type} onChange={k => setItem(r.id, { property_type: k })} />
                  {asksTiming(r.service) && <Pick label="When" options={TIMINGS} value={r.timing} onChange={k => setItem(r.id, { timing: k })} />}
                </div>}
              </div>
            ))}
            <Btn size="sm" icon={Plus} onClick={() => setItems(rows => [...rows, blankItem(nextId.current++)])}>Add another service</Btn>
            <div className="v2-cards-prop">
              <span className="v2-label" style={{ margin: 0 }}>The property</span>
              <label className="v2-check" style={{ border: 0, padding: 0 }}><input type="checkbox" checked={gate} onChange={e => setGate(e.target.checked)} /><span>Locked gate</span></label>
              <label className="v2-check" style={{ border: 0, padding: 0 }}><input type="checkbox" checked={sprinklers} onChange={e => setSprinklers(e.target.checked)} /><span>Sprinklers</span></label>
            </div>
            <Field label="Note"><textarea className="v2-input" rows={2} value={f.notes} onChange={set('notes')} placeholder="Anything the office or the crew should know" /></Field>
            <div className="v2-cards-sum">
              <span>Total price<span className="v2-mut v2-small" style={{ display: 'block', fontWeight: 400 }}>All services added up, tax included{prov ? ` (${prov.tax} ${pct(prov.rate)})` : ''}. {words.sum}</span></span>
              <b>{money(runningTotal)}</b>
            </div>
          </Card>
          <Card title="How they’re paying">
            <Pick label="How they’re paying" options={PAYMENT_METHODS} value={method} onChange={k => { setMethod(k); setErr(null); setWarn(null); }} />
            <div style={{ height: 14 }} />
            {method === 'card' && <CardFields key={cardKey} ref={fields} disabled={busy} />}
            {method === 'etransfer' && <>
              <div className="v2-note" style={{ marginTop: 0, marginBottom: 8 }}>Read this to the customer. Nothing is charged now.</div>
              <EtransferProtocol address={f.address.trim()} soldBy={soldBy} amount={checked.sale?.total} />
              <div style={{ height: 12 }} />
              <Field label="Email the e-transfer will come from" hint="Leave it blank when it is the customer’s email above. It helps accounting match the payment.">
                <input className="v2-input" value={fromEmail} onChange={e => setFromEmail(e.target.value)} placeholder={f.email.trim() || 'name@example.com'} inputMode="email" autoComplete="off" /></Field>
            </>}
            {method === 'ios' && <div className="v2-cards-how"><div><b>Invoice on service date</b></div>
              <div className="v2-mut v2-small">Nothing is collected now. The customer is invoiced on the day the work is done, and is emailed a booking confirmation with the amount.</div></div>}
          </Card>
        </div>
        <div className="v2-cards-side">
          <Card title={words.side}>
            {checked.sale ? (
              <table className="v2-table"><tbody>
                {checked.sale.items.map((i, n) => <tr key={n}><td>{itemLine(i)}</td><td style={{ textAlign: 'right' }}>{money(i.price)}</td></tr>)}
                <tr><td className="v2-mut">Subtotal</td><td style={{ textAlign: 'right' }}>{money(checked.sale.subtotal)}</td></tr>
                <tr><td className="v2-mut">{checked.sale.tax_name} ({pct(checked.sale.tax_rate)})</td><td style={{ textAlign: 'right' }}>{money(checked.sale.tax_amount)}</td></tr>
                <tr><td><b>{words.total}</b></td><td style={{ textAlign: 'right' }}><b>{money(checked.sale.total)}</b></td></tr>
              </tbody></table>
            ) : (
              <div className="v2-mut" style={{ fontSize: 14 }}>{runningTotal > 0 ? <>Total so far <b style={{ color: '#111827' }}>{money(runningTotal)}</b>{prov ? `, ${prov.tax} ${pct(prov.rate)} included` : ''}</> : 'Fill in the sale to see the total.'}</div>
            )}
            {tried && checked.errors && <div className="v2-err" style={{ marginTop: 12 }}>{checked.errors.map((e, i) => <div key={i}>{e.charAt(0).toUpperCase() + e.slice(1)}</div>)}</div>}
            {err && <div className="v2-err" style={{ marginTop: 12 }}>{err}</div>}
            {warn && <div className="v2-warn" style={{ marginTop: 12 }}>{warn}</div>}
            <Btn kind="g" icon={method === 'card' ? CreditCard : method === 'etransfer' ? Landmark : FileText} style={{ width: '100%', justifyContent: 'center', marginTop: 14, padding: '12px 14px', fontSize: 16 }} disabled={busy}
              onClick={() => {
                setTried(true); setErr(null); setWarn(null);
                if (method === 'etransfer' && fromEmail.trim() && !EMAIL_RE.test(fromEmail.trim())) { setErr('The e-transfer email address doesn’t look right.'); return; }
                if (checked.sale) setConfirm(checked.sale);
              }}>
              {busy ? words.busy : words.button(checked.sale ? money(checked.sale.total) : '')}
            </Btn>
            <div className="v2-note">{words.note}</div>
          </Card>
        </div>
      </div>

      {confirm && (
        <Modal title={words.ask(money(confirm.total))} onClose={() => { if (!busy) setConfirm(null); }}
          footer={<><Btn onClick={() => setConfirm(null)} disabled={busy}>Cancel</Btn><Btn kind="g" icon={method === 'card' ? CreditCard : Save} onClick={() => submit(confirm)} disabled={busy}>{busy ? words.busy : words.button(money(confirm.total))}</Btn></>}>
          <div style={{ fontSize: 15, lineHeight: 1.6 }}>
            <b>{customerName(confirm)}</b><br />{addressLine(confirm)}<br />
            {confirm.items.map((i, n) => <div key={n}>{itemLine(i)} · {money(i.price)}</div>)}
            {propertyFlags(confirm) && <div>{propertyFlags(confirm)}</div>}
            <div className="v2-mut" style={{ marginTop: 8 }}>{confirm.tax_name} {pct(confirm.tax_rate)} included: {money(confirm.tax_amount)}.{' '}
              {method === 'card' ? 'The card is charged as soon as you confirm.' : method === 'etransfer' ? 'Nothing is charged. The sale waits for the e-transfer.' : 'Nothing is charged. The customer is invoiced on the service date.'}
              {confirm.email ? ` ${method === 'card' ? 'The receipt goes' : method === 'etransfer' ? 'The e-transfer details go' : 'A booking confirmation goes'} to ${confirm.email}.` : ' No email address, so nothing is emailed.'}</div>
          </div>
        </Modal>
      )}
      {dup && (
        <Modal title="This looks like the same sale" onClose={() => { if (!busy) { setDup(null); setCardKey(k => k + 1); } }}
          footer={<><Btn onClick={() => { setDup(null); setCardKey(k => k + 1); }} disabled={busy}>{dup.method === 'card' ? 'Don’t charge' : 'Don’t save'}</Btn><Btn kind="r" onClick={again} disabled={busy}>{busy ? WORDS[dup.method].busy : dup.method === 'card' ? `Charge ${money(dup.sale.total)} again` : 'Save it anyway'}</Btn></>}>
          <div style={{ fontSize: 15, lineHeight: 1.6 }}>
            A sale of {money(dup.info.total)} for this customer was already saved at {when(dup.info.at)} by {dup.info.by}
            {dup.info.method === 'etransfer' ? ' (e-transfer)' : dup.info.method === 'ios' ? ' (IOS)' : dup.info.last4 ? ` (card ending ${dup.info.last4})` : ''}.
            <div className="v2-mut" style={{ marginTop: 8 }}>Nothing has been {dup.method === 'card' ? 'charged' : 'saved'} this time. Only go ahead if this is a second, separate sale.</div>
          </div>
        </Modal>
      )}
    </div>
  );
};

// ───────────── History ─────────────
type Show = 'all' | SaleGroup;
export const CardHistory: React.FC = () => {
  const today = useMemo(() => new Date(), []);
  // the list of everyone booked by phone ahead of the season: it opens on the last six months, not just the last few weeks
  const [from, setFrom] = useState(() => isoDay(new Date(today.getTime() - 183 * 86400000)));
  const [to, setTo] = useState(() => isoDay(today));
  const [q, setQ] = useState('');
  const [show, setShow] = useState<Show>('all');
  const [open, setOpen] = useState<CardSale | null>(null);
  const list = useLoad(() => cardSales(from, to), [from, to]);
  const all = list.data || [];
  const found = useMemo(() => searchSales(all, q), [all, q]);
  const rows = found.filter(s => show === 'all' || saleGroup(s) === show);
  const paid = found.filter(s => saleGroup(s) === 'paid'), owing = found.filter(s => saleGroup(s) === 'owing');
  const sum = paid.reduce((t, s) => t + s.total, 0), owed = owing.reduce((t, s) => t + s.total, 0);
  const download = () => {
    const url = URL.createObjectURL(new Blob([`﻿${salesCsv(rows)}`], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a'); a.href = url; a.download = `card-sales-${from}-to-${to}.csv`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  };
  return (
    <div className="v2-main">
      <div className="v2-head"><span className="v2-h1">History</span><span className="v2-mut">{paid.length} paid · {money(sum)}{owing.length ? ` · ${owing.length} owing · ${money(owed)}` : ''}</span><span className="v2-spacer" />
        <Btn icon={Download} onClick={download} disabled={!rows.length}>Export</Btn></div>
      <div className="v2-row" style={{ marginBottom: 12 }}>
        <input className="v2-input" style={{ maxWidth: 300 }} placeholder="Search name, phone, email, address, card, e-transfer…" value={q} onChange={e => setQ(e.target.value)} />
        <label className="v2-row v2-small v2-mut" style={{ gap: 6 }}>From <input type="date" className="v2-input" style={{ width: 150 }} value={from} max={to} onChange={e => e.target.value && setFrom(e.target.value)} /></label>
        <label className="v2-row v2-small v2-mut" style={{ gap: 6 }}>To <input type="date" className="v2-input" style={{ width: 150 }} value={to} min={from} onChange={e => e.target.value && setTo(e.target.value)} /></label>
        <span className="v2-spacer" />
        <Tabs<Show> value={show} onChange={setShow} items={[{ key: 'all', label: 'All', count: found.length }, { key: 'paid', label: 'Paid', count: paid.length }, { key: 'owing', label: 'Owing', count: owing.length },
          { key: 'failed', label: 'Didn’t go through', count: found.length - paid.length - owing.length }]} />
      </div>
      <ErrorBox error={list.error} />
      {list.loading && !list.data ? <Loading /> : (
        <Card style={{ padding: 0 }}>
          <div className="v2-table-wrap">
            <table className="v2-table">
              <thead><tr><th>When</th><th>Customer</th><th>Where</th><th>Sold</th><th style={{ textAlign: 'right' }}>Total</th><th>Paid by</th><th>Status</th><th>Sold by</th></tr></thead>
              <tbody>
                {rows.map(s => (
                  <tr key={s.id} className="click" onClick={() => setOpen(s)}>
                    <td style={{ whiteSpace: 'nowrap' }}>{when(s.created_at)}</td>
                    <td><b style={{ fontWeight: 600 }}>{customerName(s)}</b><div className="v2-mut v2-small">{[s.phone, s.email].filter(Boolean).join(' · ')}</div></td>
                    <td>{s.address}<div className="v2-mut v2-small">{[s.city, s.province].filter(Boolean).join(', ')}</div></td>
                    <td>{s.items.map((i, n) => <div key={n}>{itemLine(i)}</div>)}</td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}><b>{money(s.total)}</b><div className="v2-mut v2-small">{s.tax_name} {money(s.tax_amount)}</div></td>
                    <td style={{ whiteSpace: 'nowrap' }}>{paidWith(s) || '—'}</td>
                    <td><Tag tone={STATUS_TONE[s.status]}>{STATUS_LABEL[s.status]}</Tag></td>
                    <td>{s.processed_by_name}</td>
                  </tr>
                ))}
                {rows.length === 0 && <tr><td colSpan={8} className="v2-mut" style={{ padding: 18 }}>{all.length ? 'Nothing matches.' : 'No sales in these dates.'}</td></tr>}
              </tbody>
            </table>
          </div>
        </Card>
      )}
      {open && <SaleDetail sale={open} onClose={() => setOpen(null)} onChanged={() => list.reload()} />}
    </div>
  );
};

const NOTE: Partial<Record<SaleStatus, string>> = {
  error: 'Bambora never answered, so this may or may not have been charged. Look it up in Bambora before charging the card again.',
  processing: 'This attempt never finished. Look it up in Bambora before charging the card again.',
};
const SaleDetail: React.FC<{ sale: CardSale; onClose: () => void; onChanged: () => void }> = ({ sale, onClose, onChanged }) => {
  const [s, setS] = useState(sale);
  const [email, setEmail] = useState(s.email || s.receipt_to || '');
  const [busy, setBusy] = useState<'send' | 'received' | null>(null);
  const [sure, setSure] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const group = saleGroup(s);
  const how = s.payment_method || 'card';
  const send = async () => {
    setBusy('send'); setMsg(null);
    try { const r = await resendReceipt(s.id, email.trim()); setMsg({ ok: true, text: `Sent to ${r.to}.` }); onChanged(); }
    catch (e) { setMsg({ ok: false, text: errText(e) }); }
    finally { setBusy(null); }
  };
  const received = async () => {
    setBusy('received'); setMsg(null);
    try {
      const a = await markReceived(s.id);
      setS({ ...s, status: 'received', paid_at: new Date().toISOString() });
      setMsg({ ok: a.receipt !== 'failed', text: a.receipt === 'sent' ? `Marked received. The receipt was emailed to ${a.receiptTo}.` : a.receipt === 'failed' ? 'Marked received, but the receipt email didn’t send. Send it below.' : 'Marked received. There is no email address, so no receipt was sent.' });
      onChanged();
    } catch (e) { setMsg({ ok: false, text: errText(e) }); }
    finally { setBusy(null); setSure(false); }
  };
  const fact = (l: string, v: React.ReactNode) => <tr><td className="v2-mut" style={{ whiteSpace: 'nowrap', width: 150 }}>{l}</td><td>{v || '—'}</td></tr>;
  const sendLabel = group === 'paid' ? 'Send the receipt' : how === 'etransfer' ? 'Send the e-transfer details' : 'Send the booking confirmation';
  return (
    <Modal title={<>{customerName(s)} · {money(s.total)} <Tag tone={STATUS_TONE[s.status]}>{STATUS_LABEL[s.status]}</Tag></>} onClose={onClose}>
      {group === 'failed' && <div className={s.status === 'declined' ? 'v2-err' : 'v2-warn'} style={{ marginBottom: 12 }}>{s.status === 'declined' ? `Declined: ${s.message || 'no reason given'}. Nothing was charged.` : NOTE[s.status]}</div>}
      {s.status === 'awaiting' && (
        <div className="v2-warn" style={{ marginBottom: 12 }}>
          Waiting for an e-transfer of {money(s.total)}. Nothing has been paid yet.
          <div className="v2-row" style={{ marginTop: 8 }}>
            {!sure ? <Btn kind="g" icon={CheckCircle2} onClick={() => setSure(true)} disabled={busy !== null}>Mark e-transfer received</Btn>
              : <><span>The {money(s.total)} has arrived?</span><Btn kind="g" onClick={received} disabled={busy !== null}>{busy === 'received' ? 'Saving…' : 'Yes, it’s in'}</Btn><Btn onClick={() => setSure(false)} disabled={busy !== null}>Not yet</Btn></>}
          </div>
        </div>
      )}
      {s.status === 'ios' && <div className="v2-note" style={{ marginTop: 0, marginBottom: 12 }}>IOS: nothing has been collected. The customer is invoiced on the service date.</div>}
      <table className="v2-table"><tbody>
        {fact('When', `${when(s.created_at)} ET`)}
        {fact('Sold by', s.processed_by_name)}
        {fact('Phone', s.phone)}
        {fact('Email', s.email)}
        {fact('Service address', addressLine(s))}
        {fact('Sold', s.items.map((i, n) => <div key={n}>{itemLine(i)}{i.price != null ? ` · ${money(i.price)}` : ''}</div>))}
        {propertyFlags(s) && fact('Property', propertyFlags(s))}
        {fact(how === 'card' ? 'Charged' : 'Total', <>{money(s.total)} <span className="v2-mut">({money(s.subtotal)} + {s.tax_name} {pct(s.tax_rate)} {money(s.tax_amount)})</span></>)}
        {fact('Paid by', how === 'card' ? cardOf(s) : PAYMENT_METHODS.find(m => m.key === how)?.label)}
        {how === 'card' && fact('Approval code', s.auth_code)}
        {how === 'card' && fact('Bambora transaction', s.transaction_id)}
        {how === 'etransfer' && fact('E-transfer from', s.etransfer_email)}
        {how === 'etransfer' && fact('They write', etransferMemo(s.address, s.processed_by_name))}
        {s.status === 'received' && fact('Received', `${s.paid_at ? when(s.paid_at) : ''}${s.paid_by_name ? ` · marked by ${s.paid_by_name}` : ''}`)}
        {fact('Emailed', s.receipt_sent_at ? `Sent to ${s.receipt_to} · ${when(s.receipt_sent_at)}` : s.receipt_error ? `Didn’t send to ${s.receipt_to}` : group === 'failed' ? '' : 'Not sent')}
        {s.notes && fact('Note', s.notes)}
      </tbody></table>
      {group !== 'failed' && (
        <div style={{ marginTop: 14 }}>
          <span className="v2-label">{sendLabel}{s.receipt_sent_at ? ' again' : ''}</span>
          <div className="v2-row"><input className="v2-input" style={{ flex: 1, minWidth: 200 }} value={email} onChange={e => setEmail(e.target.value)} placeholder="Email address" inputMode="email" />
            <Btn kind="g" icon={Send} onClick={send} disabled={busy !== null || !EMAIL_RE.test(email.trim())}>{busy === 'send' ? 'Sending…' : 'Send'}</Btn></div>
          {how === 'card' && <div className="v2-note">A refund is done in Bambora with the transaction number above.</div>}
        </div>
      )}
      {msg && <div className={msg.ok ? 'v2-ok' : 'v2-err'} style={{ marginTop: 10 }}>{msg.text}</div>}
    </Modal>
  );
};

// ───────────── Receipt email ─────────────
export const CardReceipt: React.FC = () => {
  const tpl = useLoad(receiptTemplate, []);
  const [draft, setDraft] = useState<ReceiptTemplate | null>(null);
  const [busy, setBusy] = useState<'save' | 'test' | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [view, setView] = useState<PaymentMethod>('card');
  useEffect(() => { if (tpl.data && !draft) setDraft({ subject: tpl.data.subject, greeting: tpl.data.greeting, closing: tpl.data.closing, footer: tpl.data.footer }); }, [tpl.data, draft]);
  const sample = useMemo(() => sampleReceipt(new Date().toISOString(), { method: view, paid: view === 'card' }), [view]);
  const mail = useMemo(() => (draft ? renderReceipt(draft, sample) : null), [draft, sample]);
  if (tpl.error) return <div className="v2-main v2-narrow"><ErrorBox error={tpl.error} /></div>;
  if (!tpl.data || !draft || !mail) return <div className="v2-main v2-narrow"><Loading /></div>;
  const canEdit = tpl.data.can_edit;
  const saved = tpl.data;
  const dirty = draft.subject !== saved.subject || draft.greeting !== saved.greeting || draft.closing !== saved.closing || draft.footer !== saved.footer;
  const set = (k: keyof ReceiptTemplate) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => { setMsg(null); setDraft(d => ({ ...d!, [k]: e.target.value })); };
  const save = async () => {
    setBusy('save'); setMsg(null);
    try { await saveReceiptTemplate(draft); tpl.reload(); setMsg({ ok: true, text: 'Saved. Every receipt from now on uses it.' }); }
    catch (e) { setMsg({ ok: false, text: errText(e) }); } finally { setBusy(null); }
  };
  const test = async () => {
    setBusy('test'); setMsg(null);
    try { const r = await sendTestReceipt(); setMsg({ ok: true, text: `A test of the saved receipt was sent to ${r.to}.` }); }
    catch (e) { setMsg({ ok: false, text: errText(e) }); } finally { setBusy(null); }
  };
  return (
    <div className="v2-main v2-narrow">
      <div className="v2-head"><span className="v2-h1">Receipt email</span><span className="v2-mut">One receipt for every customer · from receipts@propertystars.app</span></div>
      <div className="v2-cards-cols">
        <div>
          <Card title="Wording" right={saved.updated_by ? <span className="v2-mut v2-small">Last changed by {saved.updated_by}</span> : undefined}>
            {!canEdit && <div className="v2-note" style={{ marginTop: 0, marginBottom: 10 }}>Only a super admin can change the receipt.</div>}
            <Field label="Subject"><input className="v2-input" value={draft.subject} onChange={set('subject')} disabled={!canEdit} /></Field>
            <Field label="Before the receipt" hint="{first_name}, {last_name} and {name} are filled in for each customer."><textarea className="v2-input" rows={4} value={draft.greeting} onChange={set('greeting')} disabled={!canEdit} /></Field>
            <Field label="After the receipt"><textarea className="v2-input" rows={4} value={draft.closing} onChange={set('closing')} disabled={!canEdit} /></Field>
            <Field label="Small print at the bottom" hint="For example the company name and tax registration number."><textarea className="v2-input" rows={2} value={draft.footer} onChange={set('footer')} disabled={!canEdit} /></Field>
            <div className="v2-note" style={{ marginTop: 0 }}>The services, tax, total, card, date and address are filled in from each sale and can’t be edited here.</div>
            {msg && <div className={msg.ok ? 'v2-ok' : 'v2-err'} style={{ marginTop: 10 }}>{msg.text}</div>}
            <div className="v2-row" style={{ marginTop: 12 }}>
              {canEdit && <Btn kind="g" icon={Save} onClick={save} disabled={!dirty || busy !== null || !draft.subject.trim()}>{busy === 'save' ? 'Saving…' : 'Save'}</Btn>}
              <Btn icon={Mail} onClick={test} disabled={busy !== null || dirty} title={dirty ? 'Save first: the test uses the saved receipt' : undefined}>{busy === 'test' ? 'Sending…' : 'Send me a test'}</Btn>
            </div>
          </Card>
        </div>
        <div>
          <Card title="What the customer gets" right={<span className="v2-mut v2-small">Sample sale</span>}>
            <Tabs<PaymentMethod> value={view} onChange={setView} items={[{ key: 'card', label: 'Card receipt' }, { key: 'etransfer', label: 'E-transfer' }, { key: 'ios', label: 'IOS' }]} />
            <div className="v2-small v2-mut" style={{ margin: '10px 0 8px' }}>Subject: <b style={{ color: '#111827' }}>{mail.subject}</b>
              {view !== 'card' && <span style={{ display: 'block', marginTop: 4 }}>This one goes out when the sale is saved. Its opening lines are fixed; the wording after the details and the small print are yours. Once an e-transfer is marked received, the customer gets the receipt.</span>}</div>
            <iframe title="Receipt preview" sandbox="" srcDoc={mail.html} style={{ width: '100%', height: 620, border: '1px solid #e5e7eb', borderRadius: 10, background: '#fff' }} />
          </Card>
        </div>
      </div>
    </div>
  );
};
