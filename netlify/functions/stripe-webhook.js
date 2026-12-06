const Stripe = require('stripe');
const { neon } = require('@neondatabase/serverless');

const NAMES = { hamburger: 'Hamburger', pizza: 'Pizza', doener: 'Döner' };

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return { statusCode: 405, body: 'Method not allowed' };

  const { STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, DATABASE_URL } = process.env;
  if (!STRIPE_SECRET_KEY || !STRIPE_WEBHOOK_SECRET || !DATABASE_URL) {
    console.error('Umgebungsvariablen fehlen.');
    return { statusCode: 500, body: 'Server nicht konfiguriert' };
  }

  // Signatur prüfen: der Body muss unverändert (roh) vorliegen
  const rawBody = event.isBase64Encoded
    ? Buffer.from(event.body, 'base64').toString('utf8')
    : event.body;
  const signature = event.headers['stripe-signature'];

  const stripe = new Stripe(STRIPE_SECRET_KEY);
  let stripeEvent;
  try {
    stripeEvent = stripe.webhooks.constructEvent(rawBody, signature, STRIPE_WEBHOOK_SECRET);
  } catch (err) {
    console.error('Ungültige Signatur:', err.message);
    return { statusCode: 400, body: 'Ungültige Signatur' };
  }

  if (stripeEvent.type === 'checkout.session.completed') {
    const session = stripeEvent.data.object;

    if (session.payment_status !== 'paid') {
      return { statusCode: 200, body: 'Noch nicht bezahlt, ignoriert' };
    }

    const m = session.metadata || {};
    let items = [];
    try {
      items = JSON.parse(m.items || '[]').map(i => ({
        id: i.id,
        name: NAMES[i.id] || i.id,
        quantity: i.q
      }));
    } catch { /* leere Liste */ }

    try {
      const sql = neon(DATABASE_URL);
      await sql`
        INSERT INTO orders
          (stripe_session_id, customer_name, phone, order_type, street, house_number,
           zip, city, note, items, delivery_cents, total_cents)
        VALUES
          (${session.id}, ${m.name || ''}, ${m.phone || ''}, ${m.order_type || 'delivery'},
           ${m.street || ''}, ${m.house_number || ''}, ${m.zip || ''}, ${m.city || ''},
           ${m.note || ''}, ${JSON.stringify(items)}::jsonb,
           ${parseInt(m.delivery_cents || '0', 10)}, ${session.amount_total})
        ON CONFLICT (stripe_session_id) DO NOTHING
      `;
    } catch (err) {
      console.error('Datenbankfehler:', err.message);
      // 500 sorgt dafür, dass Stripe es später erneut versucht
      return { statusCode: 500, body: 'Datenbankfehler' };
    }
  }

  return { statusCode: 200, body: 'ok' };
};
