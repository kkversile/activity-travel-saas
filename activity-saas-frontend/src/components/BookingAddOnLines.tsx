import { money } from './Ui';

export type BookingAddOnLine = { id: string; name: string; price: string; quantity: number; amount: string };

export default function BookingAddOnLines({ items, currency }: { items?: BookingAddOnLine[]; currency?: string }) {
  if (!items?.length) return null;
  return <div><b>Paid add-ons</b><ul>{items.map(item =>
    <li key={item.id}>{item.quantity} × {item.name} · {money(item.amount, currency)}</li>,
  )}</ul></div>;
}
