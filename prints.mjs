// The print shop's settings and prices, shared by build.mjs and stripe.mjs.
import fs from 'node:fs';

const SYMBOL = { eur: '€', gbp: '£', usd: '$' };
const split = s => String(s).split('|').map(x => x.trim());
export const slug = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/×/g, 'x').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

export function readShop(data) {
  const currency = String(data.currency || 'eur').toLowerCase();
  const sizes = [].concat(data.sizes || []).map(s => {
    const [label, price = ''] = split(s);
    const plain = price.replace(/^[€£$]\s*/, '');
    const cents = /^\d+([.,]\d{2})?$/.test(plain) ? Math.round(Number(plain.replace(',', '.')) * 100) : null;
    return { label, cents: cents || null, price: cents ? `${SYMBOL[currency] || `${currency.toUpperCase()} `}${plain}` : price };
  });
  const photos = [].concat(data.photos || []).map(p => { const [src, title = ''] = split(p); return { src, title }; });
  const countries = String(data.ships_to || '').split(',').map(s => s.trim().toUpperCase()).filter(Boolean);
  const items = photos.flatMap(p => sizes.map(s => ({ ...p, size: s.label, cents: s.cents, price: s.price, id: `${slug(p.title)}--${slug(s.label)}` })));
  return { currency, sizes, photos, countries, items };
}

// What a checkout link was made from. If any of it changes, the link is out of date.
export const stamp = (item, shop) => [item.cents, shop.currency, item.title, item.size, [...shop.countries].sort().join(' ')].join('|');

export const readLinks = file => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {});
