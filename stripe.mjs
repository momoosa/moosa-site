// Makes the Stripe checkout links for content/prints.md:   npm run stripe
// Asks for your Stripe secret key, uses it once and never saves it. Safe to run again: it only makes what is new
// or changed, and switches off links that are no longer used. Links are kept in content/print-links.json.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { parse } from './build.mjs';
import { readShop, readLinks, stamp } from './prints.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const API = process.env.STRIPE_API || 'https://api.stripe.com';
const SITE = 'https://moosa.io/';
const FILE = path.join(ROOT, 'content/print-links.json');
const stop = msg => { console.error(msg); process.exit(1); };

const shop = readShop(parse(fs.readFileSync(path.join(ROOT, 'content/prints.md'), 'utf8')).data);
if (shop.sizes.some(s => !s.cents)) stop('Fill in every price in content/prints.md first, such as "30 × 40 cm | 45".');
if (!shop.countries.length) stop('Fill in ships_to in content/prints.md first.');
if (new Set(shop.items.map(i => i.id)).size !== shop.items.length) stop('Two photos have the same title. Give each its own.');

const ask = () => new Promise(done => {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  rl.question('Stripe secret or restricted key (hidden as you paste): ', a => { rl.close(); console.log(); done(a.trim()); });
  rl._writeToOutput = () => {};
});
const key = process.env.STRIPE_SECRET_KEY || await ask();
if (!/^(sk|rk)_(test|live)_/.test(key)) stop('That is not a secret or restricted key. It should start with sk_ or rk_.');
const mode = key.split('_')[1];

const post = async (route, body) => {
  const res = await fetch(`${API}/v1/${route}`, { method: 'POST', headers: { authorization: `Bearer ${key}` }, body: new URLSearchParams(body) });
  const json = await res.json();
  if (!res.ok) stop(`Stripe said no (${route}): ${json.error?.message || res.status}\nAnything already made is saved. Fix this and run it again.`);
  return json;
};

const links = readLinks(FILE);
const save = () => fs.writeFileSync(FILE, JSON.stringify(links, null, 2) + '\n');
// Test and live are separate worlds in Stripe, so only switch off links that this key can see.
const retire = async l => { if (l.mode === mode) await post(`payment_links/${l.link}`, { active: 'false' }); };

let made = 0, kept = 0, off = 0;
for (const item of shop.items) {
  const old = links[item.id];
  if (old && old.mode === 'live' && mode === 'test') stop('Live links already exist. Use your live key, or delete content/print-links.json to go back to testing.');
  if (old && old.mode === mode && old.stamp === stamp(item, shop)) { kept++; continue; }
  const name = `${item.title}, ${item.size}`;
  const meta = { 'metadata[photo]': item.src, 'metadata[size]': item.size };
  const product = await post('products', { name, shippable: 'true', 'images[0]': SITE + encodeURI(item.src), ...meta });
  const price = await post('prices', { product: product.id, currency: shop.currency, unit_amount: item.cents, tax_behavior: 'inclusive' });
  const body = {
    'line_items[0][price]': price.id, 'line_items[0][quantity]': 1, ...meta,
    'payment_intent_data[description]': name, 'payment_intent_data[metadata][photo]': item.src, 'payment_intent_data[metadata][size]': item.size,
  };
  shop.countries.forEach((c, i) => { body[`shipping_address_collection[allowed_countries][${i}]`] = c; });
  const link = await post('payment_links', body);
  links[item.id] = { url: link.url, link: link.id, mode, stamp: stamp(item, shop) };
  save();
  made++;
  console.log(`  ${name}: ${item.price}`);
  if (old) { await retire(old); off++; }
}
for (const id of Object.keys(links)) {
  if (shop.items.some(i => i.id === id)) continue;
  await retire(links[id]);
  delete links[id]; save(); off++;
}
console.log(`${made} made, ${kept} unchanged, ${off} replaced or removed (${mode} mode)`);
if (mode === 'test') console.log('These are test links: they work in the preview but are never published. Run this again with your live key when ready.');
