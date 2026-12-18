import './website-guest.css';
import { useAppUpdateBlock } from '../updates/updateBlockers';
import { GuestFeedback, type Feedback } from './GuestFeedback';
import { SharedDatePicker } from '../components/SharedDatePicker';
import PickupAreaChoice, { type PickupOffer } from '../components/PickupAreaChoice';
import type { PickupOption } from '../../../activity-saas-backend/src/common/pickup-options';
import { ticketForAge, type TicketAgeBand } from '../../../activity-saas-backend/src/common/vendor-editor-rules';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { API_BASE } from '../api';
import { ErrorBox, Loading, money } from '../components/Ui';

type Product = { price?: number; reviews?: Feedback[]; id: string; name: string; city?: string; summary?: string; imageId?: string };
type Google = { name?: string; rating?: number; count?: number; url?: string };
type Provider = 'RAZORPAY' | 'CASHFREE' | 'PAYU';
const paymentNames: Record<Provider, string> = { RAZORPAY: 'Razorpay', CASHFREE: 'Cashfree', PAYU: 'PayU' };
type Site = { provider?: Provider; title?: string; logo?: string; phone?: string; placeId?: string; embedKey?: string;
  contact?: string; faq?: string; policies?: string; name: string; tagline: string; about: string; description: string; template: string; colour: string; payments: 'TEST' | 'LIVE' | null; products: Product[] };
type Slot = { id: string; ratePlanId: string; title: string; time?: string; timezone: string; available: number; unit: string; travellers: string[]; ticketAgeBands?: TicketAgeBand[]; groupPricing?: boolean; minPax: number; maxPax: number };
type Question = { code: string; label: string; type: 'TEXT' | 'NUMBER' | 'BOOLEAN' | 'SELECT'; required: boolean; options?: string[]; appliesPerTraveller: boolean };
type Quote = { amount: number; pickup?: PickupOffer; pickupOption?: PickupOption; pickupPostalCode?: string; pickupIssue?: string; pickupFee?: string; ticketMrp?: string; ticketAmount?: string; currency: string; context: string; policy: Policy[]; requiresPickup: boolean; questions: Question[];
  guestEligibility?: { minAge?: number; maxAge?: number; healthRestrictions?: string[] };
  guestIssues?: { code: string; message: string }[]; addOns: { id: string; name: string; price: string; maxQuantity?: number }[] };
type Policy = { preset?: string; rules?: { noticeMinutes: number; refundPct: number }[]; finalRefundPct?: number;
  minDaysBefore?: number; maxDaysBefore?: number | null; chargeType?: string; chargeValue?: string };
type Guest = { reviewWhatsApp?: boolean; travellerType: string; fullName: string; age: string; phone: string; heightCm: string; weightKg: string; canSwim: string; answers: Record<string, unknown> };
type Order = { id: string; statusToken: string; status: string; amount: number; currency: string; keyId?: string; providerOrderId?: string;
  provider?: Provider; mode?: 'TEST' | 'LIVE'; paymentSession?: string; payu?: { url: string; fields: Record<string, string> };
  booking?: { bookingCode: string; status: string } | null;
  weather?: { id: string; reason: string; refundAllowed: boolean } | null;
  cancellation?: { financialState: string; refundEntitlement: string } | null };
type CancelQuote = { eligible: boolean; cancellationFingerprint?: string; refundEntitlement?: string };
type WeatherChoices = { sessions: { id: string; serviceDate: string; localStartTime: string | null }[] };
type RazorpayResponse = { razorpay_payment_id: string; razorpay_signature: string };
type Razorpay = new (options: Record<string, unknown>) => { open(): void; on(event: string, listener: () => void): void };

async function request<T>(path: string, data?: object, token?: string): Promise<T> {
  const response = await fetch(API_BASE + '/storefront' + path, { method: data ? 'POST' : 'GET',
    headers: { ...(data ? { 'Content-Type': 'application/json' } : {}), ...(token ? { 'X-Checkout-Token': token } : {}) },
    ...(data ? { body: JSON.stringify(data) } : {}),
  });
  const body = await response.json();
  if (!response.ok) throw new Error(Array.isArray(body.message) ? body.message.join(' ') : body.message || 'The request failed.');
  return body;
}
const today = () => new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'Asia/Kolkata' }).format(new Date());
const guest = (travellerType: string): Guest => ({ travellerType, fullName: '', age: '', phone: '', heightCm: '', weightKg: '', canSwim: '', answers: {} });
const pending = (order: Order) => ['CREATING', 'AWAITING_PAYMENT', 'REFUND_REQUIRED', 'REFUNDING'].includes(order.status) ||
  order.cancellation?.financialState === 'REFUND_PENDING';
let loadingRazorpay: Promise<Razorpay> | undefined;
function loadRazorpay() {
  const provider = () => (window as Window & { Razorpay?: Razorpay }).Razorpay;
  if (provider()) return Promise.resolve(provider()!);
  if (!loadingRazorpay) loadingRazorpay = new Promise<Razorpay>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    script.onload = () => provider() ? resolve(provider()!) : fail();
    const fail = () => { loadingRazorpay = undefined; script.remove(); reject(new Error('Razorpay checkout could not be loaded. Try again.')); };
    script.onerror = fail;
    document.head.appendChild(script);
  });
  return loadingRazorpay;
}

type Cashfree = (options: { mode: 'sandbox' | 'production' }) => {
  checkout(options: { paymentSessionId: string; redirectTarget: '_modal' }): Promise<{ error?: { message?: string } }>;
};
let loadingCashfree: Promise<Cashfree> | undefined;
function loadCashfree() {
  const sdk = () => (window as Window & { Cashfree?: Cashfree }).Cashfree;
  const loaded = sdk();
  if (loaded) return Promise.resolve(loaded);
  if (!loadingCashfree) loadingCashfree = new Promise<Cashfree>((resolve, reject) => {
    const script = document.createElement('script');
    const fail = () => { loadingCashfree = undefined; script.remove(); reject(new Error('Cashfree checkout could not be loaded. Try again.')); };
    script.src = 'https://sdk.cashfree.com/js/v3/cashfree.js';
    script.async = true;
    script.onload = () => sdk() ? resolve(sdk()!) : fail();
    script.onerror = fail;
    document.head.appendChild(script);
  });
  return loadingCashfree;
}

function QuestionField({ question, value, onChange }: { question: Question; value: unknown; onChange: (value: unknown) => void }) {
  const label = question.label + (question.required ? ' *' : '');
  if (question.type === 'BOOLEAN') return <label>{label}<select required={question.required} value={value === undefined ? '' : String(value)}
    onChange={event => onChange(event.target.value ? event.target.value === 'true' : undefined)}><option value="">Choose</option>
    <option value="true">Yes</option><option value="false">No</option></select></label>;
  if (question.type === 'SELECT') return <label>{label}<select required={question.required} value={String(value ?? '')}
    onChange={event => onChange(event.target.value || undefined)}><option value="">Choose</option>
    {question.options?.map(item => <option key={item}>{item}</option>)}</select></label>;
  return <label>{label}<input required={question.required} type={question.type === 'NUMBER' ? 'number' : 'text'}
    value={String(value ?? '')} onChange={event => onChange(event.target.value ? (question.type === 'NUMBER' ? Number(event.target.value) : event.target.value) : undefined)} /></label>;
}

function PolicyText({ policy }: { policy: Policy }) {
  if ('finalRefundPct' in policy) return <div>
    {policy.rules?.map(rule => <div key={rule.noticeMinutes}>{rule.refundPct}% refund with at least {rule.noticeMinutes} minutes’ notice.</div>)}
    <div>{policy.finalRefundPct}% refund with less notice or for a no-show.</div>
  </div>;
  return <div>{policy.minDaysBefore ?? 0}{policy.maxDaysBefore != null ? '–' + policy.maxDaysBefore : '+'} days before the activity · cancellation charge {policy.chargeType === 'PERCENTAGE' ? policy.chargeValue + '%' : money(Number(policy.chargeValue), 'INR')}</div>;
}

function Checkout({ slug, site, product }: { slug: string; site: Site; product: Product }) {
  const path = '/sites/' + encodeURIComponent(slug) + '/products/' + product.id;
  const storageKey = 'voya-storefront:' + slug + ':' + product.id;
  const [day, setDay] = useState('');
  const [slots, setSlots] = useState<Slot[]>([]);
  const [slotIndex, setSlotIndex] = useState('');
  const [guests, setGuests] = useState<Guest[]>([]);
  const [email, setEmail] = useState('');
  const [units, setUnits] = useState(1);
  const [quote, setQuote] = useState<Quote>();
  const [answers, setAnswers] = useState<Record<string, unknown>>({});
  const [pickupOption, setPickupOption] = useState<PickupOption | ''>('');
  const [pickup, setPickup] = useState({ address: '', landmark: '', phone: '', postalCode: '' });
  const [addOns, setAddOns] = useState<Record<string, number>>({});
  const [accepted, setAccepted] = useState(false);
  const [restrictions, setRestrictions] = useState(false);
  const [order, setOrder] = useState<Order | undefined>(() => {
    try { return JSON.parse(sessionStorage.getItem(storageKey) || 'null') ?? undefined; } catch { return undefined; }
  });
  const [busy, setBusy] = useState(false);
  useAppUpdateBlock(busy || !order || pending(order) ? 'quiet' : false);
  const [error, setError] = useState('');
  const [cancellation, setCancellation] = useState<CancelQuote>();
  const [weatherChoices, setWeatherChoices] = useState<WeatherChoices>();
  const [replacement, setReplacement] = useState('');
  const [loadingSlots, setLoadingSlots] = useState(false);
  const attempt = useRef(crypto.randomUUID());
  const slot = slotIndex === '' ? undefined : slots[Number(slotIndex)];
  const guestLimit = slot?.groupPricing ? slot.maxPax * (slot.unit === 'UNIT' ? units : 1) : 24;
  const ageBands = slot?.ticketAgeBands ?? [];
  const assignedTicket = (age: string) => age === '' ? undefined : ticketForAge(ageBands, Number(age));
  function changeOrder(saved: Order) {
    setOrder(saved);
    const { payu: _payu, ...persisted } = saved;
    try { sessionStorage.setItem(storageKey, JSON.stringify(persisted)); } catch { /* The current tab can still check payment. */ }
  }
  useEffect(() => {
    if (!day) return;
    let active = true;
    setLoadingSlots(true);
    request<Slot[]>(path + '/departures?date=' + encodeURIComponent(day)).then(items => { if (active) setSlots(items); })
      .catch(cause => { if (active) setError(cause.message); }).finally(() => { if (active) setLoadingSlots(false); });
    return () => { active = false; };
  }, [day, path]);
  useEffect(() => {
    if (!order || (!order.booking && !pending(order))) return;
    let active = true;
    const refresh = () => request<Order>('/checkout/' + order.id, undefined, order.statusToken).then(result => {
      if (active) changeOrder({ ...order, ...result });
    }).catch(() => undefined);
    void refresh();
    const timer = window.setInterval(refresh, pending(order) ? 5000 : 30_000);
    return () => { active = false; window.clearInterval(timer); };
  }, [order?.id, order?.status, order?.booking?.status, order?.cancellation?.financialState]);
  const phoneRequired = Boolean(quote?.questions.some(question => question.code === 'mobile' && question.required));
  const weightRequired = Boolean(quote?.questions.some(question => question.code === 'guest_weight_kg' && question.required));
  const ageRequired = ageBands.length > 0 || Boolean(quote?.questions.some(question => question.code === 'guest_age' && question.required));
  const customQuestions = quote?.questions.filter(question => !['traveller_name', 'guest_age', 'guest_weight_kg', 'mobile'].includes(question.code)) || [];
  const hasCurrentPickupPrice = quote?.pickup?.pricedByPostalCode
    ? Boolean(quote.pickupPostalCode && quote.pickupPostalCode === pickup.postalCode)
    : !quote?.pickup?.distantFee || Boolean(pickupOption && quote.pickupOption === pickupOption);
  const updatePickup = (field: keyof typeof pickup, value: string) => {
    setPickup(current => ({ ...current, [field]: value }));
    setAccepted(false);
  };
  const selection = () => ({
    ratePlanId: slot!.ratePlanId, sessionId: slot!.id, ...(slot?.unit === 'UNIT' && { units }),
    travellers: guests.map((item, index) => ({ travellerType: assignedTicket(item.age)?.travellerType ?? item.travellerType, quantity: 1, fullName: item.fullName,
      ...(item.age && { age: Number(item.age) }), ...(item.phone && { phone: item.phone }),
      ...(item.heightCm && { heightCm: Number(item.heightCm) }), ...(item.weightKg && { weightKg: Number(item.weightKg) }),
      ...(item.canSwim && { canSwim: item.canSwim === 'yes' }), isLead: index === 0, ...(index === 0 && item.phone && item.reviewWhatsApp && { reviewWhatsApp: true }), answers: item.answers })),
    guestRestrictionsAcknowledged: restrictions, bookingAnswers: answers, ...(quote?.requiresPickup && { pickupDetails: pickup, ...(pickupOption ? { pickupOption } : {}) }),
    addOns: Object.entries(addOns).filter(([, quantity]) => quantity > 0).map(([id, quantity]) => ({ id, quantity })),
  });
  function updateGuest(index: number, fields: Partial<Guest>, affectsPrice = false) {
    setGuests(items => items.map((item, at) => at === index ? { ...item, ...fields } : item));
    if (affectsPrice) setAccepted(false);
  }
  async function fetchQuote() {
    const current = await request<Quote>(path + '/quote', selection());
    setQuote(current);
    return current;
  }
  const merchant = paymentNames[site.provider ?? 'RAZORPAY'];
  const [paymentPhone, setPaymentPhone] = useState('');
  async function openPayment(saved: Order) {
    if (saved.provider === 'CASHFREE' && saved.paymentSession) {
      const cashfree = await loadCashfree();
      const result = await cashfree({ mode: saved.mode === 'LIVE' ? 'production' : 'sandbox' })
        .checkout({ paymentSessionId: saved.paymentSession, redirectTarget: '_modal' });
      if (result.error) setError(result.error.message || 'Cashfree checkout closed. Check your payment status.');
      changeOrder(await request<Order>('/checkout/' + saved.id + '/refresh', {}, saved.statusToken));
      return;
    }
    if (saved.provider === 'PAYU') return; // The PayU form below opens on the guest's next click.
    if (!saved.providerOrderId || !saved.keyId) return;
    const Razorpay = await loadRazorpay();
    const gateway = new Razorpay({ key: saved.keyId, order_id: saved.providerOrderId, amount: saved.amount, currency: saved.currency,
      name: site.name, description: product.name, prefill: { name: guests[0].fullName, email },
      handler: (proof: RazorpayResponse) => {
        void request<Order>('/checkout/' + saved.id + '/verify', { providerPaymentId: proof.razorpay_payment_id, signature: proof.razorpay_signature }, saved.statusToken)
          .then(changeOrder).catch(cause => setError(cause.message));
      },
    });
    gateway.on('payment.failed', () => setError('Payment failed. You can retry in Razorpay or wait for the hold to expire.'));
    gateway.open();
  }
  async function pay(event: FormEvent) {
    event.preventDefault();
    if (!slot || busy) return;
    setError(''); setBusy(true);
    try {
      if (!quote || !accepted || !hasCurrentPickupPrice) {
        const current = await fetchQuote();
        if (current.pickupIssue && (pickup.postalCode || quote?.requiresPickup)) setError(current.pickupIssue);
        return;
      }
      const current = await fetchQuote();
      if (current.context !== quote.context) { setAccepted(false); setError('The price or terms changed. Review the new quote.'); return; }
      if (current.pickupIssue) { setError(current.pickupIssue); return; }
      if (current.guestIssues?.length) { setError(current.guestIssues[0].message); return; }
      const saved = await request<Order>(path + '/checkout', { ...selection(), customerName: guests[0].fullName, customerEmail: email,
        expectedContext: current.context, acceptPolicy: accepted, attempt: attempt.current,
        ...(site.provider && site.provider !== 'RAZORPAY' && { paymentPhone }) });
      changeOrder(saved);
      await openPayment(saved);
    } catch (cause) { setError((cause as Error).message); }
    finally { setBusy(false); }
  }
  async function cancelBooking(commit: boolean) {
    if (!order || busy) return;
    setBusy(true); setError('');
    try {
      const endpoint = '/checkout/' + order.id + '/cancellation';
      if (commit && cancellation?.cancellationFingerprint) {
        const updated = await request<Order>(endpoint, { expectedFingerprint: cancellation.cancellationFingerprint }, order.statusToken);
        setCancellation(undefined);
        changeOrder({ ...order, ...updated });
      } else {
        const result = await request<CancelQuote>(endpoint, undefined, order.statusToken);
        if (!result.eligible) throw new Error('This booking can no longer be cancelled here.');
        setCancellation(result);
      }
    } catch (cause) { setError((cause as Error).message); }
    finally { setBusy(false); }
  }
  async function updateWeather(action: 'choices' | 'replace' | 'refund') {
    if (!order?.weather || busy) return;
    setBusy(true); setError('');
    try {
      const endpoint = '/checkout/' + order.id + '/weather/' + order.weather.id;
      if (action === 'choices') setWeatherChoices(await request<WeatherChoices>(endpoint, undefined, order.statusToken));
      else {
        const result = await request<Order>(endpoint, action === 'replace' ? { replacementId: replacement } : {}, order.statusToken);
        changeOrder({ ...order, ...result }); setWeatherChoices(undefined); setReplacement('');
      }
    } catch (cause) { setError((cause as Error).message); }
    finally { setBusy(false); }
  }
  return <form className="storefront-form" onSubmit={pay}>
    {error && <ErrorBox error={error} />}
    {order ? <div className="storefront-order" role="status">
      <b>{order.booking ? 'Booking ' + order.booking.bookingCode : order.status === 'AWAITING_PAYMENT' ? 'Waiting for payment confirmation' : order.status.replaceAll('_', ' ')}</b>
      {order.booking?.status === 'CONFIRMED' && <><p>Show this booking reference at check-in. Your confirmation email includes a private link to manage the booking on another device.</p>
        {cancellation ? <div><p>Refund under the booking policy: {money(Number(cancellation.refundEntitlement), order.currency)}.</p>
          <button type="button" disabled={busy} onClick={() => void cancelBooking(true)}>Confirm cancellation</button>
          <button type="button" disabled={busy} onClick={() => setCancellation(undefined)}>Keep booking</button>
        </div> : <button type="button" disabled={busy} onClick={() => void cancelBooking(false)}>Review cancellation</button>}
      </>}
      {order.booking?.status === 'CANCELLED' && <p>Booking cancelled. {order.cancellation &&
        (order.cancellation.financialState === 'CANCELLED_NO_REFUND' ? 'No refund under this policy.' :
          'Refund ' + money(Number(order.cancellation.refundEntitlement), order.currency) + ' · ' +
          ({ REFUND_PENDING: 'processing', REFUNDED: 'refunded', REFUND_FAILED: 'needs review' } as Record<string, string>)[order.cancellation.financialState])}</p>}
      {order.weather && <div>
        <p>Weather rescheduling. {order.weather.reason}</p>
        {weatherChoices ? <><label>Replacement departure<select value={replacement} onChange={event => setReplacement(event.target.value)}>
          <option value="">Choose a departure</option>
          {weatherChoices.sessions.map(item => <option key={item.id} value={item.id}>{item.serviceDate.slice(0, 10)} {item.localStartTime || ''}</option>)}
        </select></label>
          <button type="button" disabled={busy || !replacement} onClick={() => void updateWeather('replace')}>Confirm new departure</button>
        </> : <button type="button" disabled={busy} onClick={() => void updateWeather('choices')}>See replacement departures</button>}
        {order.weather.refundAllowed && <button type="button" disabled={busy} onClick={() => {
          if (window.confirm('Cancel this booking and request a full refund?')) void updateWeather('refund');
        }}>Choose full refund</button>}
      </div>}
      {!pending(order) && !order.booking && <button type="button" onClick={() => { setOrder(undefined); setAccepted(false); attempt.current = crypto.randomUUID();
        try { sessionStorage.removeItem(storageKey); } catch { /* Start again in the current tab. */ }
      }}>Start again</button>}
      {order.status === 'AWAITING_PAYMENT' && order.payu &&
        <button type="button" onClick={() => {
          const hosted = order.payu!;
          const form = document.createElement('form');
          form.method = 'POST';
          form.action = hosted.url;
          form.target = '_blank';
          form.rel = 'noopener';
          for (const [name, value] of Object.entries(hosted.fields)) {
            const field = document.createElement('input');
            field.type = 'hidden';
            field.name = name;
            field.value = value;
            form.append(field);
          }
          document.body.append(form);
          form.submit();
          form.remove();
        }}>Continue to PayU</button>}
      {order.status === 'AWAITING_PAYMENT' && order.provider === 'CASHFREE' && order.paymentSession &&
        <button type="button" disabled={busy} onClick={() => {
          setBusy(true);
          void openPayment(order).catch(error => setError(error.message)).finally(() => setBusy(false));
        }}>Open Cashfree checkout</button>}
    </div> : <>
      <label>Activity date<SharedDatePicker ariaLabel="Activity date" placeholder="Activity date" required min={today()} value={day} onChange={nextDate => {
        setDay(nextDate); setSlotIndex(''); setSlots([]); setQuote(undefined); setAccepted(false); setError('');
      }} /></label>
      {loadingSlots && <p role="status">Loading departures…</p>}
      {day && !loadingSlots && !slots.length && <p>No departures for this date.</p>}
      {slots.length > 0 && <label>Departure<select required value={slotIndex} onChange={event => {
        setSlotIndex(event.target.value); setUnits(1); setQuote(undefined); setPickupOption(''); setPickup({ address: '', landmark: '', phone: '', postalCode: '' }); setAccepted(false); setAddOns({}); setAnswers({});
        setGuests(event.target.value === '' ? [] : [guest(slots[Number(event.target.value)].travellers[0] || 'ADULT')]);
      }}><option value="">Choose a departure</option>{slots.map((item, index) => <option key={item.id + item.ratePlanId} value={index}>{item.time || 'All day'} · {item.title}</option>)}</select></label>}
      {slot && <>
        {slot.unit === 'UNIT' && <label>Units<input type="number" min={1} max={Math.min(slot.available, 24)} value={units} onChange={event => { setUnits(event.target.valueAsNumber); setAccepted(false); }} /></label>}
        {slot.groupPricing && <p>{slot.minPax}–{slot.maxPax} guests per {slot.unit === 'UNIT' ? 'unit' : 'group'}</p>}
        {guests.map((item, index) => <fieldset key={index}><legend>{index === 0 ? 'Lead guest' : 'Guest ' + (index + 1)}</legend>
          {ageBands.length === 0 && (!slot.groupPricing || slot.travellers.length > 1) && <label>Ticket type<select value={item.travellerType} onChange={event => updateGuest(index, { travellerType: event.target.value }, true)}>
            {slot.travellers.map(type => <option key={type} value={type}>{type[0] + type.slice(1).toLowerCase()}</option>)}</select></label>}
          <label>Full name<input required maxLength={100} value={item.fullName} onChange={event => updateGuest(index, { fullName: event.target.value })} /></label>
          <label>Age<input required={ageRequired} type="number" min={0} max={130} value={item.age} onChange={event => updateGuest(index, { age: event.target.value }, true)} /></label>
          {ageBands.length > 0 && <p aria-live="polite">{item.age === '' ? 'Enter the guest’s age to assign a ticket.'
            : assignedTicket(item.age)?.travellerType.toLowerCase().replace(/^[a-z]/, first => first.toUpperCase()) ?? 'No ticket matches this age.'}</p>}
          {(index === 0 || !phoneRequired) && <label>Phone<input required={phoneRequired} type="tel" maxLength={30} value={item.phone} onChange={event => updateGuest(index, { phone: event.target.value, reviewWhatsApp: false })} /></label>}
          {index === 0 && item.phone && <label><input type="checkbox" checked={!!item.reviewWhatsApp} onChange={e => updateGuest(index, { reviewWhatsApp: e.target.checked })} /> Send review requests, one reminder and reply updates to this number on WhatsApp.</label>}
          {quote?.guestEligibility && <>
            <label>Height (cm)<input type="number" min={1} max={300} value={item.heightCm} onChange={event => updateGuest(index, { heightCm: event.target.value })} /></label>
            <label>Can swim<select value={item.canSwim} onChange={event => updateGuest(index, { canSwim: event.target.value })}><option value="">Choose</option><option value="yes">Yes</option><option value="no">No</option></select></label>
          </>}
          {(quote?.guestEligibility || weightRequired) && <label>Weight (kg)<input required={weightRequired} type="number" min="0.1" max="500" step="0.1" value={item.weightKg} onChange={event => updateGuest(index, { weightKg: event.target.value })} /></label>}
          {customQuestions.filter(question => question.appliesPerTraveller).map(question => <QuestionField key={question.code}
            question={question} value={item.answers[question.code]} onChange={value => updateGuest(index, { answers: { ...item.answers, [question.code]: value } })} />)}
          {index > 0 && <button type="button" onClick={() => { setGuests(items => items.filter((_, i) => i !== index)); setAccepted(false); }}>Remove guest</button>}
        </fieldset>)}
        <button type="button" disabled={guests.length >= Math.min(24, guestLimit)} onClick={() => { setGuests(items => [...items, guest(slot.travellers[0] || 'ADULT')]); setAccepted(false); }}>Add guest</button>
        {site.provider && site.provider !== 'RAZORPAY' && <label>Mobile for payment
          <input type="tel" required pattern="(?:[+]91)?[6-9][0-9]{9}" maxLength={13} value={paymentPhone}
            onChange={event => setPaymentPhone(event.target.value)} /></label>}
        <label>Email<input type="email" required maxLength={254} value={email} onChange={event => setEmail(event.target.value)} /></label>
        {quote?.requiresPickup && <fieldset><legend>Pickup details</legend>
          {quote.pickup && <PickupAreaChoice offer={quote.pickup} currency={quote.currency} option={pickupOption} postalCode={pickup.postalCode}
            onPostalCodeChange={postalCode => updatePickup('postalCode', postalCode)}
            onChange={option => { setPickupOption(option); setAccepted(false); }} />}
          {(['address', 'landmark', 'phone'] as const).map(field =>
          <label key={field}>Pickup {field}<input required value={pickup[field]} onChange={event => updatePickup(field, event.target.value)} /></label>)}</fieldset>}
        {customQuestions.filter(question => !question.appliesPerTraveller).map(question => <QuestionField key={question.code}
          question={question} value={answers[question.code]} onChange={value => setAnswers({ ...answers, [question.code]: value })} />)}
        {quote?.addOns.map(item => <label key={item.id}>{item.name} · {money(Number(item.price), 'INR')}<input type="number" min={0} max={item.maxQuantity || 24}
          value={addOns[item.id] || 0} onChange={event => { setAddOns({ ...addOns, [item.id]: Number(event.target.value) }); setAccepted(false); }} /></label>)}
        {quote?.guestEligibility && <label className="storefront-check"><input type="checkbox" checked={restrictions} onChange={event => setRestrictions(event.target.checked)} />
          I have checked the activity’s guest restrictions {quote.guestEligibility.minAge ? '(minimum age ' + quote.guestEligibility.minAge + ')' : ''}</label>}
        {quote && hasCurrentPickupPrice && <div className="storefront-order">
          {quote.ticketMrp && <p><del aria-label="Ticket MRP">{money(quote.ticketMrp, quote.currency)}</del>{quote.ticketAmount !== undefined && Number(quote.ticketAmount) !== quote.amount / 100 ? ' · Tickets ' + money(quote.ticketAmount, quote.currency) : ''}</p>}
          {quote.pickupFee && <p>Distant pickup fee · {money(quote.pickupFee, quote.currency)}</p>}
          <b>{money(quote.amount / 100, quote.currency)}</b><h3>Cancellation policy</h3>
          {quote.policy.map((policy, index) => <PolicyText policy={policy} key={index} />)}
          <label className="storefront-check"><input type="checkbox" checked={accepted} onChange={event => setAccepted(event.target.checked)} />I accept the cancellation policy</label>
        </div>}
        <button type="submit" disabled={busy}>{busy ? 'Checking…' : quote && accepted && hasCurrentPickupPrice ? 'Pay with ' + merchant : 'Review price and policy'}</button>
      </>}
    </>}
  </form>;
}

export default function VendorStorefront({ slug }: { slug: string }) {
  const [google, setGoogle] = useState<Google | null>();
  const [site, setSite] = useState<Site>();
  const [selected, setSelected] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    request<Site>('/sites/' + encodeURIComponent(slug)).then(value => {
      if (!active) return;
      setSite(value);
      document.title = value.title || value.name + ' · Book activities';
      const meta = document.querySelector<HTMLMetaElement>('meta[name="description"]') || document.createElement('meta');
      meta.name = 'description';
      meta.content = value.description || value.tagline;
      if (!meta.isConnected) document.head.appendChild(meta);
      if (value.placeId) void request<Google | null>('/sites/' + encodeURIComponent(slug) + '/google')
        .then(data => { if (active) setGoogle(data); }).catch(() => { if (active) setGoogle(null); });
      if (crypto.randomUUID) {
        let visitor: string = crypto.randomUUID();
        try {
          const key = 'voya-visit-' + slug;
          const previous = localStorage.getItem(key);
          if (previous && /^[a-f0-9-]{36}$/.test(previous)) visitor = previous;
          else localStorage.setItem(key, visitor);
        } catch { /* Storage can be unavailable in private browsing. */ }
        let source = new URLSearchParams(location.search).get('utm_source') || '';
        if (!source && document.referrer) {
          const referrer = new URL(document.referrer);
          if (referrer.origin !== location.origin) source = referrer.hostname.replace(/^www\./, '');
        }
        void request('/sites/' + encodeURIComponent(slug) + '/visits', { visitor, source: source.slice(0,100) }).catch(() => {});
      }
    }).catch(cause => { if (active) setError(cause.message); });
    return () => { active = false; };
  }, [slug]);
  useEffect(() => {
    if (site && location.hash.startsWith('#activity-')) {
      document.getElementById(location.hash.slice(1))?.scrollIntoView();
    }
  }, [site]);
  if (!site) return <main className="storefront">{error ? <ErrorBox error={error} /> : <Loading text="Loading activities…" />}</main>;
  const hero = site.template === 'Adventure' && site.products.find(item => item.imageId)?.imageId;
  const mapUrl = site.placeId && ('https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(site.name) + '&query_place_id=' + encodeURIComponent(site.placeId));
  const chat = site.phone && 'https://wa.me/' + site.phone.replace(/\D/g, '');
  return <main id="home" className={'storefront web-guest storefront-' + site.template.toLowerCase()}
    style={{ '--site-brand': site.colour } as React.CSSProperties}>
    <header className="guest-head">
      <nav aria-label="Website"><a href="#home">{site.logo ? <img src={site.logo} alt={site.name}/> : site.name}</a>
        {['Activities','About','Contact','FAQ','Policies'].map(label => <a key={label} href={'#'+label.toLowerCase()}>{label}</a>)}</nav>
      <div className="guest-hero">{hero && <img src={API_BASE + '/files/public/' + hero + '/content'} alt=""/>}
        <h1>{site.tagline || site.name}</h1>
      </div>
    </header>
    <h2 id="activities">Activities</h2>
    {site.payments === 'TEST' && <p className="storefront-notice">Test checkout. Payments use {paymentNames[site.provider ?? 'RAZORPAY']} test mode.</p>}
    {!site.payments && <p className="storefront-notice">Online payment is currently unavailable.</p>}
    <div className="storefront-products">
      {!site.products.length && <p>No activities are available right now.</p>}
      {site.products.map(item => <article key={item.id} id={`activity-${item.id}`} className="storefront-card">
        {item.imageId && site.template !== 'Classic' && <img src={API_BASE + '/files/public/' + item.imageId + '/content'} alt="" loading="lazy" />}
        <div className="storefront-card-content"><h2>{item.name}</h2>{item.city && <p className="muted">{item.city}</p>}{item.summary && <p>{item.summary}</p>}
          {item.price != null && <p><b>From {money(item.price)}</b></p>}
          <GuestFeedback reviews={item.reviews} />
          {site.payments && <button type="button" aria-expanded={selected === item.id} onClick={() => setSelected(value => value === item.id ? '' : item.id)}>{selected === item.id ? 'Close booking' : 'Book now'}</button>}
          {selected === item.id && <Checkout key={slug + item.id} slug={slug} site={site} product={item} />}
        </div>
      </article>)}
    </div>
    <div className="guest-pages">
      <section id="about"><h2>About</h2><p>{site.about || site.name}</p></section>
      <section id="contact"><h2>Contact</h2><p>{site.contact || site.name}</p>
        {chat && <a className="guest-chat" href={chat} rel="noreferrer" target="_blank">WhatsApp us</a>}
        {!chat && !site.contact && <p>Use the private link in your booking confirmation for booking support.</p>}
        {mapUrl && <p><a href={mapUrl} target="_blank" rel="noreferrer">
          {google?.rating ? '★ ' + google.rating + ' on Google · ' + google.count + ' reviews' : 'View reviews and map on Google Maps'}</a></p>}
        {site.placeId && site.embedKey && <iframe title="Google Maps" loading="lazy" referrerPolicy="strict-origin-when-cross-origin"
          src={'https://www.google.com/maps/embed/v1/place?key=' + encodeURIComponent(site.embedKey) + '&q=place_id:' + encodeURIComponent(site.placeId)}/>}
      </section>
      <section id="faq"><h2>FAQ</h2><p>{site.faq || 'How do I check availability? Choose an activity and a date to see available departures. You can review the final amount before payment.'}</p></section>
      <section id="policies"><h2>Policies</h2>{site.policies && <p>{site.policies}</p>}
        <p>Check the cancellation policy for your selected departure before payment. Your booking confirmation includes a link to manage the booking.</p></section>
    </div>
  </main>;
}
