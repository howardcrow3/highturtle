// Read-only: lists every active Paddle product and its active prices, one GitHub notice per price.
// Price IDs are public by design (they ship in checkout pages), so printing them is safe. Never writes anything.
// Usage: PADDLE_API_KEY=... node billing/scripts/list-prices.mjs

const KEY = process.env.PADDLE_API_KEY;
const BASE = process.env.PADDLE_ENVIRONMENT === 'sandbox' ? 'https://sandbox-api.paddle.com' : 'https://api.paddle.com';
if (!KEY) { console.log('::error::PADDLE_API_KEY is not set'); process.exit(1); }

async function all(path) {
  const out = [];
  let url = BASE + path;
  while (url) {
    const res = await fetch(url, { headers: { authorization: `Bearer ${KEY}` } });
    const json = await res.json();
    if (!res.ok) throw new Error(`GET ${path} -> ${res.status} ${json?.error?.code || ''}`);
    out.push(...json.data);
    url = json.meta?.pagination?.has_more ? json.meta.pagination.next : null;
  }
  return out;
}

const money = (p) => `${(Number(p.unit_price.amount) / 100).toFixed(2)} ${p.unit_price.currency_code}`;
const every = (p) => (p.billing_cycle ? `every ${p.billing_cycle.frequency} ${p.billing_cycle.interval}` : 'one-time');

const products = await all('/products?status=active&include=prices&per_page=200');
for (const prod of products) {
  for (const pr of (prod.prices || []).filter((x) => x.status === 'active')) {
    console.log(`::notice title=${prod.name.replace(/[:,]/g, ' ')}::${pr.id} | ${money(pr)} ${every(pr)} | "${pr.description || ''}" | product ${prod.id} | created ${pr.created_at?.slice(0, 10)}`);
  }
}
console.log(`${products.length} active products`);
