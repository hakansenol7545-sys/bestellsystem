const Stripe = require('stripe');

// Maßgebliche Preise (in Cent). Der Browser schickt nur IDs und Mengen.
const PRODUCTS = {
  hamburger: { name: 'Hamburger', cents: 850 },
  pizza:     { name: 'Pizza',     cents: 900 },
  doener:    { name: 'Döner',     cents: 750 }
};
const DELIVERY_FEE_CENTS = 250;
const FREE_DELIVERY_FROM_CENTS = 3000;
const MAX_QTY_PER_ITEM = 20;

// Seiten, die diese Function aufrufen dürfen
const MAIN_SITE = 'https://senolwebdesign.de';
const ALLOWED_ORIGINS = [
  MAIN_SITE,
  'https://www.senolwebdesign.de',
  'https://bestellsystem-uqbl.netlify.app'
];

const clean = (v, max) => String(v ?? '').trim().slice(0, max);

exports.handler = async (event) => {
  const requestOrigin = event.headers.origin || event.headers.Origin || '';
  const allowed = ALLOWED_ORIGINS.includes(requestOrigin);
  const siteUrl = allowed ? requestOrigin : MAIN_SITE;

  const corsHeaders = {
    'Access-Control-Allow-Origin': siteUrl,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Vary': 'Origin'
  };
  const json = (statusCode, body) => ({
    statusCode,
    headers: { 'Content-Type': 'application/json', ...corsHeaders },
    body: JSON.stringify(body)
  });

  // Vorabfrage des Browsers (CORS)
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers: corsHeaders, body: '' };
  }
  if (event.httpMethod !== 'POST') return json(405, { error: 'Methode nicht erlaubt.' });

  // Anfragen von fremden Seiten ablehnen
  if (requestOrigin && !allowed) return json(403, { error: 'Anfrage nicht erlaubt.' });

  if (!process.env.STRIPE_SECRET_KEY) {
    return json(500, { error: 'Zahlung ist noch nicht eingerichtet.' });
  }

  let data;
  try { data = JSON.parse(event.body || '{}'); }
  catch { return json(400, { error: 'Ungültige Anfrage.' }); }

  // Spam-Falle: echte Nutzer lassen das Feld leer
  if (data.website) return json(400, { error: 'Anfrage abgelehnt.' });

  // Warenkorb prüfen
  if (!Array.isArray(data.items) || data.items.length === 0) {
    return json(400, { error: 'Der Warenkorb ist leer.' });
  }

  const merged = {};
  for (const it of data.items) {
    const product = PRODUCTS[it?.id];
    const qty = Number.parseInt(it?.quantity, 10);
    if (!product || !Number.isInteger(qty) || qty < 1 || qty > MAX_QTY_PER_ITEM) {
      return json(400, { error: 'Ungültiger Artikel im Warenkorb.' });
    }
    merged[it.id] = (merged[it.id] || 0) + qty;
    if (merged[it.id] > MAX_QTY_PER_ITEM) {
      return json(400, { error: 'Maximal ' + MAX_QTY_PER_ITEM + ' Stück pro Gericht.' });
    }
  }

  // Kundendaten prüfen
  const c = data.customer || {};
  const orderType = c.orderType === 'pickup' ? 'pickup' : 'delivery';
  const customer = {
    name: clean(c.name, 80),
    phone: clean(c.phone, 30),
    orderType,
    street: orderType === 'delivery' ? clean(c.street, 80) : '',
    houseNumber: orderType === 'delivery' ? clean(c.houseNumber, 10) : '',
    zip: orderType === 'delivery' ? clean(c.zip, 5) : '',
    city: orderType === 'delivery' ? clean(c.city, 60) : '',
    note: clean(c.note, 300)
  };

  if (!customer.name || !customer.phone) {
    return json(400, { error: 'Bitte Name und Telefon angeben.' });
  }
  if (orderType === 'delivery') {
    if (!customer.street || !customer.houseNumber || !/^\d{5}$/.test(customer.zip) || !customer.city) {
      return json(400, { error: 'Bitte die Lieferadresse vollständig angeben.' });
    }
  }

  // Summen berechnen
  const subtotal = Object.entries(merged).reduce((s, [id, q]) => s + PRODUCTS[id].cents * q, 0);
  const delivery = orderType === 'delivery' && subtotal < FREE_DELIVERY_FROM_CENTS ? DELIVERY_FEE_CENTS : 0;

  const line_items = Object.entries(merged).map(([id, quantity]) => ({
    quantity,
    price_data: {
      currency: 'eur',
      unit_amount: PRODUCTS[id].cents,
      product_data: { name: PRODUCTS[id].name }
    }
  }));
  if (delivery > 0) {
    line_items.push({
      quantity: 1,
      price_data: { currency: 'eur', unit_amount: delivery, product_data: { name: 'Lieferung' } }
    });
  }

  try {
    const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
    const session = await stripe.checkout.sessions.create({
      mode: 'payment',
      line_items,
      // Zurück auf die Seite, von der die Bestellung kam (GitHub Pages bzw. Domain)
      success_url: siteUrl + '/erfolg.html',
      cancel_url: siteUrl + '/abbruch.html',
      metadata: {
        name: customer.name,
        phone: customer.phone,
        order_type: customer.orderType,
        street: customer.street,
        house_number: customer.houseNumber,
        zip: customer.zip,
        city: customer.city,
        note: customer.note,
        delivery_cents: String(delivery),
        items: JSON.stringify(Object.entries(merged).map(([id, q]) => ({ id, q })))
      }
    });
    return json(200, { url: session.url });
  } catch (err) {
    console.error('Stripe-Fehler:', err.message);
    return json(500, { error: 'Die Zahlung konnte nicht gestartet werden.' });
  }
};
