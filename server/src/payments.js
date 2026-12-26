'use strict';
/**
 * Razorpay server verification (26 Dec 2026).
 *
 * Flow (official Razorpay checkout flow, server-first):
 *   1. POST /api/payments/create-order {plan|product, email, channelName}
 *      Server fixed amount se Razorpay Order banata hai (browser amount
 *      kabhi trust nahi). Order record server par save hota hai.
 *   2. Website checkout order_id ke sath khulta hai.
 *   3. POST /api/payments/verify {razorpay_order_id, razorpay_payment_id,
 *      razorpay_signature}
 *      Server HMAC-SHA256(order_id + "|" + payment_id, KEY_SECRET)
 *      timing-safe compare karta hai. Signature sahi + order record
 *      match = tabhi plan active / coins confirm. Galat signature par
 *      kuch active nahi hota.
 *   4. Same payment dobara verify ho toh idempotent jawab — plan dobara
 *      extend nahi hota, coins dobara nahi milte.
 *
 * Secret sirf server env RAZORPAY_KEY_SECRET me hai (Render + BotKeep,
 * owner ne khud dala). Key ID public hai, website/app me reh sakta hai.
 * Secret kabhi code, website, app ya chat me nahi jata.
 */
const { createHmac, timingSafeEqual, randomUUID } = require('node:crypto');
const { config } = require('./config');
const store = require('./store');
const { channelNameStep } = require('./manager');

/* Server-side fixed catalogue — amount browser se kabhi nahi aata. */
const PRODUCTS = {
  pro: { id: 'pro', kind: 'plan', label: 'GOD AI Pro', amountPaise: 29900,
    plan: 'pro', days: 30 },
  team: { id: 'team', kind: 'plan', label: 'GOD AI Team', amountPaise: 99900,
    plan: 'team', days: 30 },
  manager: { id: 'manager', kind: 'plan', label: 'GOD AI Full Manager',
    amountPaise: 249900, plan: 'manager', days: 30, needsChannelName: true },
  mew_coins_100: { id: 'mew_coins_100', kind: 'mew_coins', label: 'MEW LIVE 100 Coins',
    amountPaise: 4900, coins: 100 },
  mew_coins_500: { id: 'mew_coins_500', kind: 'mew_coins', label: 'MEW LIVE 500 Coins',
    amountPaise: 19900, coins: 500 },
  mew_coins_1000: { id: 'mew_coins_1000', kind: 'mew_coins', label: 'MEW LIVE 1000 Coins',
    amountPaise: 34900, coins: 1000 },
  mew_coins_5000: { id: 'mew_coins_5000', kind: 'mew_coins', label: 'MEW LIVE 5000 Coins',
    amountPaise: 149900, coins: 5000 },
};
const PLAN_RANK = { pro: 1, team: 2, manager: 3 };
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const cfgOf = (deps) => (deps && deps.cfg) || config.razorpay;
const storeOf = (deps) => (deps && deps.storeImpl) || store;
const fetchOf = (deps) => (deps && deps.fetchImpl) || fetch;
const nowOf = (deps) => (deps && deps.now ? new Date(deps.now) : new Date());

function configured(deps) {
  const c = cfgOf(deps);
  return Boolean(c && c.keyId && c.keySecret);
}

function fail(status, error, message) {
  const e = new Error(error);
  e.status = status; e.message2 = message || error;
  return e;
}

function basicAuth(c) {
  return 'Basic ' + Buffer.from(`${c.keyId}:${c.keySecret}`).toString('base64');
}

async function razorpayApi(deps, method, path, body) {
  const c = cfgOf(deps);
  const res = await fetchOf(deps)(`https://api.razorpay.com/v1${path}`, {
    method,
    headers: { Authorization: basicAuth(c), 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw fail(res.status === 401 ? 503 : 502, 'razorpay_api_error',
      'Payment server se order nahi bana. Thodi der baad phir try karo — paisa nahi kata hai.');
  }
  return data;
}

/** Step 1: server order banao. Amount/plan sirf catalogue se. */
async function createOrder(input = {}, deps) {
  if (!configured(deps)) {
    throw fail(503, 'payment_not_configured',
      'Payment abhi server par set nahi hai. Paisa nahi katega.');
  }
  const product = PRODUCTS[String(input.plan || input.product || '').trim().toLowerCase()];
  if (!product) throw fail(400, 'unknown_plan', 'Ye plan nahi mila.');
  const email = String(input.email || '').trim().toLowerCase();
  if (product.kind === 'plan' && !EMAIL_RE.test(email)) {
    throw fail(400, 'valid_email_required',
      'Pehle Login me apna email likho, phir payment karo — plan usi email par active hoga.');
  }
  let channelName = null;
  if (product.needsChannelName) {
    const step = channelNameStep(input.channelName || '');
    if (!step.ok) throw fail(400, 'channel_name_required', step.error);
    channelName = step.channelName;
  }
  const receipt = `god_${product.id}_${randomUUID().replace(/-/g, '').slice(0, 16)}`.slice(0, 40);
  const notes = { product: product.id, kind: product.kind };
  if (email) notes.email = email;
  if (channelName) notes.channel_name = channelName;
  const order = await razorpayApi(deps, 'POST', '/orders', {
    amount: product.amountPaise, currency: 'INR', receipt, notes,
  });
  if (!order.id || order.amount !== product.amountPaise || order.currency !== 'INR') {
    throw fail(502, 'razorpay_order_mismatch', 'Payment order sahi nahi bana. Paisa nahi kata hai.');
  }
  const record = await storeOf(deps).createPaymentRecord({
    orderId: order.id, product: product.id, productKind: product.kind,
    amountPaise: product.amountPaise, currency: 'INR', email: email || null,
    channelName, status: 'created', receipt,
  });
  return { ok: true, keyId: cfgOf(deps).keyId, orderId: order.id,
    amount: product.amountPaise, currency: 'INR', product: product.id,
    label: product.label, channelName, recordId: record.id };
}

/** Razorpay signature: HMAC-SHA256("order_id|payment_id", secret). */
function expectedSignature(orderId, paymentId, secret) {
  return createHmac('sha256', secret).update(`${orderId}|${paymentId}`).digest('hex');
}
function signatureOk(orderId, paymentId, signature, secret) {
  const given = Buffer.from(String(signature || '').trim().toLowerCase());
  const want = Buffer.from(expectedSignature(orderId, paymentId, secret));
  return given.length === want.length && timingSafeEqual(given, want);
}

/* Ek order ek time par ek hi verify (double-tap / retry se double
   extend rokne ke liye, is process ke andar). */
const verifyLocks = new Map();
function withLock(key, fn) {
  const prev = verifyLocks.get(key) || Promise.resolve();
  const run = prev.then(fn, fn);
  verifyLocks.set(key, run.catch(() => {}));
  return run;
}

/** Step 3: signature verify, tabhi activate. */
async function verifyPayment(input = {}, deps) {
  if (!configured(deps)) {
    throw fail(503, 'payment_not_configured', 'Payment server par set nahi hai.');
  }
  const orderId = String(input.razorpay_order_id || input.orderId || '').trim();
  const paymentId = String(input.razorpay_payment_id || input.paymentId || '').trim();
  const signature = String(input.razorpay_signature || input.signature || '').trim();
  if (!/^order_[A-Za-z0-9]+$/.test(orderId) || !/^pay_[A-Za-z0-9]+$/.test(paymentId) || !signature) {
    throw fail(400, 'payment_details_missing', 'Payment details adhoori hain. Plan active nahi hua.');
  }
  return withLock(orderId, async () => {
    const st = storeOf(deps);
    const record = await st.getPaymentRecordByOrder(orderId);
    if (!record) {
      throw fail(404, 'order_not_found',
        'Ye order server par nahi mila. Payment ID sambhal kar rakho aur report karo.');
    }
    const product = PRODUCTS[record.product];
    if (!product || record.amountPaise !== product.amountPaise) {
      throw fail(409, 'order_amount_mismatch', 'Order amount match nahi hua. Plan active nahi hua.');
    }
    if (!signatureOk(orderId, paymentId, signature, cfgOf(deps).keySecret)) {
      throw fail(401, 'signature_invalid',
        'Payment verify nahi hua. Plan active nahi hua — payment kata ho toh payment ID ke sath report karo.');
    }
    /* Idempotent: same payment pehle verify ho chuka hai. */
    if (record.status === 'verified') {
      if (record.paymentId !== paymentId) {
        throw fail(409, 'order_already_verified',
          'Ye order pehle hi dusre payment se verify ho chuka hai.');
      }
      return verifiedResponse(record, product, true);
    }
    /* Extra check: Razorpay se payment ki halat. Explicit mismatch par
       roko; network fail par signature + server order hi official
       saboot hai, user ko latkao mat. */
    let paymentFetch = 'checked';
    try {
      const pay = await razorpayApi(deps, 'GET', `/payments/${paymentId}`);
      if (pay.order_id !== orderId || pay.amount !== product.amountPaise ||
          pay.currency !== 'INR' || !['captured', 'authorized'].includes(pay.status)) {
        throw fail(409, 'payment_not_captured',
          'Payment abhi complete nahi dikh raha. Plan active nahi hua.');
      }
    } catch (e) {
      if (e && e.status === 409) throw e;
      paymentFetch = 'unavailable_signature_only';
    }

    const now = nowOf(deps);
    let premiumUntil = null;
    let activePlan = null;
    if (product.kind === 'plan') {
      const existing = await st.getUser(record.email).catch(() => null);
      const oldSettings = (existing && existing.settings) || {};
      const oldUntil = Date.parse(oldSettings.premiumUntil || '');
      /* Renewal: bacha hua time waste nahi — expiry se aage badhao.
         Bada plan chal raha ho toh chhota plan use downgrade nahi karega. */
      const base = Number.isFinite(oldUntil) && oldUntil > now.getTime()
        ? oldUntil : now.getTime();
      premiumUntil = new Date(base + product.days * 24 * 60 * 60 * 1000).toISOString();
      activePlan = (PLAN_RANK[oldSettings.plan] || 0) > PLAN_RANK[product.plan] &&
        Number.isFinite(oldUntil) && oldUntil > now.getTime()
        ? oldSettings.plan : product.plan;
      await st.upsertUser({
        email: record.email,
        settings: {
          plan: activePlan,
          premiumUntil,
          ...(record.channelName ? { managerChannelName: record.channelName } : {}),
          payment: { product: product.id, orderId, paymentId,
            amountPaise: product.amountPaise, verifiedAt: now.toISOString() },
        },
      });
    }
    const saved = await st.updatePaymentRecord(record.id, {
      status: 'verified', paymentId, verifiedAt: now.toISOString(),
      premiumUntil, activePlan, paymentFetch,
    });
    return verifiedResponse(saved || { ...record, paymentId, premiumUntil, activePlan },
      product, false);
  });
}

function verifiedResponse(record, product, alreadyVerified) {
  const base = { ok: true, verified: true, alreadyVerified: !!alreadyVerified,
    product: product.id, orderId: record.orderId, paymentId: record.paymentId };
  if (product.kind === 'mew_coins') {
    return { ...base, coins: product.coins,
      coinsToAdd: alreadyVerified ? 0 : product.coins,
      message: alreadyVerified ? 'Ye payment pehle hi verify ho chuka hai — coins dobara nahi milenge.'
        : `${product.coins} coins confirm ho gaye.` };
  }
  return { ...base, plan: record.activePlan || product.plan,
    premiumUntil: record.premiumUntil || null,
    channelName: record.channelName || null,
    message: alreadyVerified
      ? 'Ye payment pehle hi verify ho chuka hai — plan pehle se active hai.'
      : `${product.label} active ho gaya.` };
}

module.exports = { PRODUCTS, configured, createOrder, verifyPayment,
  expectedSignature, signatureOk };
