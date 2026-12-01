// src/v2/features/cards/CardIntro.tsx — the short walkthrough a manager sees once, the first time they open the app
// after Card Processing was turned on for them: where it is, and how a sale goes by card, e-transfer or IOS. "How it works" on the Process a card
// screen opens it again. Seen once per grant (card_access.intro_seen_at); turning the permission off and on shows it again.
import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CheckCircle2, ChevronLeft, ChevronRight, CreditCard, FileText, History, Landmark, LayoutGrid, ListChecks, type LucideIcon } from 'lucide-react';
import { useAuth } from '../../lib/auth';
import { cardIntro, cardIntroDone } from '../../lib/cardSales';
import { ETRANSFER_TO, etransferMemo } from '../../../../supabase/functions/card-sale/sale';
import { Btn, Modal } from '../../ui';

interface Step { icon: LucideIcon; title: string; lines: React.ReactNode[]; picture?: React.ReactNode }
const Pill: React.FC<{ children: React.ReactNode }> = ({ children }) => <b style={{ background: '#e0f2fe', color: '#075985', borderRadius: 6, padding: '1px 7px', whiteSpace: 'nowrap' }}>{children}</b>;

/** A small picture of where it is: the menu button, then the Card Processing tile. */
const WherePicture: React.FC = () => (
  <div className="v2-intro-pic" aria-hidden="true">
    <span className="v2-intro-menu"><LayoutGrid size={18} /></span>
    <ChevronRight size={18} color="#9ca3af" />
    <span className="v2-intro-tile"><span className="ib"><CreditCard size={18} color="#0284c7" /></span><b>Card Processing</b></span>
  </div>
);

/** A small picture of what the customer is told for an e-transfer. */
const EtransferPicture: React.FC = () => (
  <div className="v2-cards-how" style={{ marginBottom: 14 }} aria-hidden="true">
    <div><span className="v2-label">Send the e-transfer to</span><b className="v2-cards-mono">{ETRANSFER_TO}</b></div>
    <div><span className="v2-label">They write in the message</span><b>{etransferMemo('12 Oak St', 'Sam Roy')}</b></div>
  </div>
);

export function introSteps(grantedBy: string | null): Step[] {
  return [
    { icon: CreditCard, title: 'You can now book sales over the phone',
      picture: <WherePicture />,
      lines: [
        <>{grantedBy ? `${grantedBy} turned on` : 'You now have'} <Pill>Card Processing</Pill>{grantedBy ? ' for your account' : ''}. It books a customer while you have them on the phone: charge their card through Bambora, or take the booking by e-transfer or IOS.</>,
        <><b>Where to find it:</b> tap the menu button at the top left and choose <Pill>Card Processing</Pill>. It is also a card on your home screen.</>,
      ] },
    { icon: ListChecks, title: 'Fill in the sale',
      lines: [
        <>Enter the customer’s name, phone and email, then the <b>service address</b> with the city and province.</>,
        <>Add each service they bought. For each one pick full property, front only or back only, and for grub-type plans spring only, fall only or both.</>,
        <>Tick <b>Locked gate</b> or <b>Sprinklers</b> if they apply, and add a note for the office or the crew.</>,
        <>Type a <b>price for each service, tax included</b>. The app adds them up into the total and works out the GST or HST inside it for the receipt.</>,
        <>Then pick <b>how they’re paying</b>: <Pill>Credit card</Pill>, <Pill>E-transfer</Pill> or <Pill>IOS</Pill>.</>,
      ] },
    { icon: CreditCard, title: 'Credit card: charge it now',
      lines: [
        <>Type the card number, expiry and CVV into the card boxes. They go straight to Bambora and are never saved in the app.</>,
        <>Press <Pill>Charge</Pill>, check the amount, and confirm. You’ll see <b>Approved</b> or the reason it was declined.</>,
        <>On an approved charge the customer is emailed a receipt automatically.</>,
        <>If a card is <b>declined</b>, nothing was charged. Enter the card again or try another one.</>,
      ] },
    { icon: Landmark, title: 'E-transfer: they send it after the call',
      picture: <EtransferPicture />,
      lines: [
        <>Nothing is charged. Read the customer the blue box: where to send it, and what to write in the message (the <b>street address</b>, then <b>your first name and last initial</b>).</>,
        <>No password is needed. If their bank asks for one, it is <b className="v2-cards-mono">spring</b>.</>,
        <>If the e-transfer will come from a different email than the customer’s, type it in so accounting can match it.</>,
        <>Press <Pill>Save · e-transfer</Pill> and confirm. The customer is emailed the same instructions with the amount.</>,
        <>The sale waits as <b>Awaiting e-transfer</b>. When the money arrives, open the sale in History and press <Pill>Mark e-transfer received</Pill>. That sends the receipt.</>,
      ] },
    { icon: FileText, title: 'IOS: invoice on service date',
      lines: [
        <>Use it when the customer pays on the day the work is done. Nothing is collected now.</>,
        <>Press <Pill>Save · IOS</Pill> and confirm.</>,
        <>The customer is emailed a booking confirmation showing the amount due on their service date.</>,
        <>The sale stays under <b>Owing</b> in History.</>,
      ] },
    { icon: History, title: 'History: everyone booked by phone',
      lines: [
        <><Pill>History</Pill> is the list of every customer booked by phone ahead of the season, by everyone, whatever the payment type. It opens on the last six months.</>,
        <><b>Paid</b> is cards that went through and e-transfers received. <b>Owing</b> is e-transfers still awaited and IOS. <b>Didn’t go through</b> is declined cards.</>,
        <>Open a sale to see it in full, send the customer’s email again, or mark an e-transfer received. <Pill>Export</Pill> downloads the list.</>,
        <>If the app says this customer <b>already has a sale</b> for the same amount, stop and check History before saving or charging again. Refunds are done by the office.</>,
      ] },
  ];
}

export const CardIntroModal: React.FC<{ grantedBy: string | null; onClose: (open: boolean) => void }> = ({ grantedBy, onClose }) => {
  const steps = introSteps(grantedBy);
  const [i, setI] = useState(0);
  const s = steps[i], Icon = s.icon, last = i === steps.length - 1;
  return (
    <Modal title="Card Processing: a quick tour" onClose={() => onClose(false)}
      footer={<>
        <span className="v2-mut v2-small">{i + 1} of {steps.length}</span><span className="v2-spacer" />
        {i > 0 && <Btn icon={ChevronLeft} onClick={() => setI(i - 1)}>Back</Btn>}
        {last ? <><Btn onClick={() => onClose(false)}>Done</Btn><Btn kind="g" icon={CreditCard} onClick={() => onClose(true)}>Open Card Processing</Btn></>
          : <Btn kind="g" onClick={() => setI(i + 1)}>Next<ChevronRight size={15} /></Btn>}
      </>}>
      <div className="v2-intro">
        <div className="v2-row" style={{ gap: 12, marginBottom: 12, flexWrap: 'nowrap' }}>
          <span className="v2-intro-ic"><Icon size={22} color="#0284c7" /></span>
          <b style={{ fontSize: 18, lineHeight: 1.25 }}>{s.title}</b>
        </div>
        {s.picture}
        {s.lines.map((l, n) => <div key={n} className="v2-intro-line"><CheckCircle2 size={16} color="#059669" style={{ flex: 'none', marginTop: 3 }} /><span>{l}</span></div>)}
      </div>
    </Modal>
  );
};

/** Shows the tour once to someone who has just been given Card Processing. Sits beside every signed-in screen. */
export const CardIntroGate: React.FC = () => {
  const { can, profile } = useAuth();
  const nav = useNavigate();
  const has = !!profile && can('card_processing');
  const [state, setState] = useState<{ show: boolean; granted_by: string | null } | null>(null);
  useEffect(() => {
    let live = true;
    if (!has) { setState(null); return; }
    cardIntro().then(r => { if (live) setState(r); }).catch(() => { /* no tour is better than a broken screen */ });
    return () => { live = false; };
  }, [has, profile?.id]);
  if (!has || !state?.show) return null;
  return <CardIntroModal grantedBy={state.granted_by} onClose={open => {
    setState({ ...state, show: false });
    cardIntroDone().catch(() => { /* it will show once more next time */ });
    if (open) nav('/app/cards');
  }} />;
};
