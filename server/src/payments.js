'use strict';
/**
 * Razorpay server verification (26 Dec 2026).
 *
 * Flow (official Razorpay checkout flow, server-first):
 *   1. POST /api/payments/create-order {plan|product, email, channelName, channelNiche}
 *      Server fixed amount se Razorpay Order banata hai (browser amount
 *      kabhi trust nahi). Sirf donation products (JyotirAI / APK Test Lab / MEW LIVE) me donor apna amount
 *      choose karta hai; server use ₹10–₹100,000 ke andar validate karke
 *      order/record me lock kar deta hai. Order record server par save hota hai.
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
const { createHmac, createHash, timingSafeEqual, randomUUID } = require('node:crypto');
const { config } = require('./config');
const store = require('./store');
const { channelNameStep } = require('./manager');
const mew = require('./mew');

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
  /* JyotirAI voluntary support. Amount donor choose karta hai, isliye
     catalogue me fixed amount nahi hai; createOrder server-side range
     validate karke amount order record me lock karta hai. Donation se
     koi paid feature/premium nahi milta — JyotirAI sab ke liye free hai. */
  jyotir_donation: { id: 'jyotir_donation', kind: 'donation',
    label: 'JyotirAI Support Donation', amountPaise: null,
    source: 'jyotirai', appName: 'JyotirAI', receiptPrefix: 'jyotir',
    minAmountPaise: 1000, maxAmountPaise: 10000000 },
  /* APK Test Lab voluntary support — same rules: donor-chosen amount,
     server-validated, no paid feature unlocks, tool stays free. */
  apk_donation: { id: 'apk_donation', kind: 'donation',
    label: 'APK Test Lab Support Donation', amountPaise: null,
    source: 'apk-test-lab', appName: 'APK Test Lab', receiptPrefix: 'apk',
    minAmountPaise: 1000, maxAmountPaise: 10000000 },
  /* MEW LIVE voluntary support — donation only, gives no coins/gifts;
     coin packs stay separate products above. */
  mew_donation: { id: 'mew_donation', kind: 'donation',
    label: 'MEW LIVE Support Donation', amountPaise: null,
    source: 'mew-live', appName: 'MEW LIVE', receiptPrefix: 'mew',
    minAmountPaise: 1000, maxAmountPaise: 10000000 },
  /* AI Civilization voluntary support — insaan Razorpay se support karta
     hai, paisa owner ke Razorpay account me jata hai. Agents asli paisa
     kabhi chhoo/kharch nahi sakte; unhe sirf khabar + coins (points)
     milte hain (civilization.recordSupport, verify ke baad). */
  civ_donation: { id: 'civ_donation', kind: 'donation',
    label: 'AI Civilization Support', amountPaise: null,
    source: 'ai-civilization', appName: 'AI Civilization', receiptPrefix: 'civ',
    minAmountPaise: 1000, maxAmountPaise: 10000000 },
  /* GOD AI voluntary support / live gift — chhota amount (₹10 se),
     donor choose karta hai, server validate karta hai. Donation se koi
     plan/premium unlock nahi hota; free plan free rehta hai. Donor ka
     naam/message record hota hai taaki live par shoutout diya ja sake
     (payment confirm hone ke baad, instant guarantee nahi). */
  god_donation: { id: 'god_donation', kind: 'donation',
    label: 'GOD AI Support Donation', amountPaise: null,
    source: 'god-ai-live', appName: 'GOD AI', receiptPrefix: 'god',
    minAmountPaise: 1000, maxAmountPaise: 10000000 },
  sanatan_donation: { id: 'sanatan_donation', kind: 'donation',
    label: 'Sanatan Bhakti Live Support Donation', amountPaise: null,
    source: 'sanatan-bhakti-live', appName: 'Sanatan Bhakti Live', receiptPrefix: 'sanatan',
    minAmountPaise: 1000, maxAmountPaise: 10000000 },
  /* House Plan 3D model download — fixed ₹100, server-locked amount.
     Viewing/editing/screenshot stay free; verified payment unlocks
     GLB/OBJ export for that plan in the browser. */
  house_plan_download: { id: 'house_plan_download', kind: 'download',
    label: 'House Plan 3D Model Download', amountPaise: 10000,
    source: 'house-plan-3d', appName: 'House Plan 3D', receiptPrefix: 'house' },
};
const DONATION_MIN_RUPEES = 10;
const DONATION_MAX_RUPEES = 100000;
const PLAN_RANK = { pro: 1, team: 2, manager: 3 };
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function cleanText(value, max) {
  return String(value || '').replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ').trim().slice(0, max);
}

/* Donation amount sirf whole rupees, server range ke andar. Browser se
   amountPaise kabhi nahi liya jata, taaki paise-level tampering na ho. */
function donationAmountPaise(input = {}) {
  const rupees = Number(input.amountRupees ?? input.donationAmount ?? input.amount);
  if (!Number.isFinite(rupees) || !Number.isInteger(rupees) ||
      rupees < DONATION_MIN_RUPEES || rupees > DONATION_MAX_RUPEES) {
    throw fail(400, 'donation_amount_invalid',
      `Please choose a support amount between ₹${DONATION_MIN_RUPEES} and ₹${DONATION_MAX_RUPEES.toLocaleString('en-IN')}. No money was charged.`);
  }
  return rupees * 100;
}

function productForRecord(record) {
  const base = PRODUCTS[record && record.product];
  if (!base) return null;
  if (base.kind !== 'donation') return base;
  const amountPaise = Number(record.amountPaise);
  if (!Number.isInteger(amountPaise) ||
      amountPaise < base.minAmountPaise || amountPaise > base.maxAmountPaise ||
      amountPaise % 100 !== 0) return null;
  return { ...base, amountPaise };
}

const cfgOf = (deps) => (deps && deps.cfg) || config.razorpay;
const storeOf = (deps) => (deps && deps.storeImpl) || store;
const fetchOf = (deps) => (deps && deps.fetchImpl) || fetch;
const nowOf = (deps) => (deps && deps.now ? new Date(deps.now) : new Date());

/* Payment record persistence — self-healing adapter (26 Dec 2026 fix).
   Live server par ek baar purana store.js reh gaya tha jisme
   createPaymentRecord tha hi nahi, isliye Razorpay order banne ke baad
   bhi checkout khulne se pehle "createPaymentRecord is not a function"
   error aa raha tha. Ab: native payment functions hon toh wohi use hote
   hain; na hon toh generic records (createRecord/listRecords/
   updateRecord, kind='payment') se wahi record save/read/update hota
   hai — store.js ka koi bhi purana version payment nahi rokega.
   Record save fail ho toh user ko saaf message milta hai, andar ka
   function-naam kabhi screen par nahi jata. */
async function savePaymentRecord(deps, input) {
  const st = storeOf(deps);
  try {
    if (typeof st.createPaymentRecord === 'function') {
      return await st.createPaymentRecord(input);
    }
    if (typeof st.createRecord === 'function') {
      return await st.createRecord('payment', {
        status: 'created', paymentId: null, verifiedAt: null,
        premiumUntil: null, activePlan: null, ...input });
    }
    throw new Error('payment_store_unavailable');
  } catch (e) {
    console.error('[payments] payment record save failed',
      String((e && e.message) || e).slice(0, 200));
    throw fail(503, 'payment_record_failed',
      'Payment abhi start nahi ho paya. Paisa nahi kata hai — thodi der baad phir try karo.');
  }
}
async function findPaymentRecord(deps, orderId) {
  const st = storeOf(deps);
  if (typeof st.getPaymentRecordByOrder === 'function') {
    return st.getPaymentRecordByOrder(orderId);
  }
  if (typeof st.listRecords === 'function') {
    const all = await st.listRecords('payment', 1000);
    return (all || []).find((r) => r && r.orderId === orderId) || null;
  }
  return null;
}
async function patchPaymentRecord(deps, id, patch) {
  const st = storeOf(deps);
  if (typeof st.updatePaymentRecord === 'function') {
    return st.updatePaymentRecord(id, patch);
  }
  if (typeof st.updateRecord === 'function') {
    return st.updateRecord(id, patch);
  }
  return null;
}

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
    // Safe diagnosis log: status + Razorpay error code/description only.
    // Secret/auth header kabhi log nahi hota.
    const rzErr = (data && data.error) || {};
    console.error('[payments] razorpay api error', {
      status: res.status, code: rzErr.code || null,
      description: String(rzErr.description || '').slice(0, 200) || null,
      keyMode: String(c.keyId || '').startsWith('rzp_live_') ? 'live'
        : (String(c.keyId || '').startsWith('rzp_test_') ? 'test' : 'unknown'),
    });
    if (res.status === 401) {
      // 401 = Key ID + secret pair match nahi. Owner ko host env me
      // usi live Key ID ka secret dobara dalna hoga (chat me kabhi nahi).
      throw fail(503, 'payment_auth_failed',
        'Payment setup abhi sahi nahi hai. Paisa nahi kata hai — thodi der baad phir try karo.');
    }
    throw fail(502, 'razorpay_api_error',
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
  const catalogueProduct = PRODUCTS[String(input.plan || input.product || '').trim().toLowerCase()];
  if (!catalogueProduct) throw fail(400, 'unknown_plan', 'Ye plan nahi mila.');
  const product = catalogueProduct.kind === 'donation'
    ? { ...catalogueProduct, amountPaise: donationAmountPaise(input) }
    : catalogueProduct;
  const email = String(input.email || '').trim().toLowerCase();
  if (product.kind === 'plan' && !EMAIL_RE.test(email)) {
    throw fail(400, 'valid_email_required',
      'Pehle Login me apna email likho, phir payment karo — plan usi email par active hoga.');
  }
  if (email && !EMAIL_RE.test(email)) {
    throw fail(400, 'valid_email_required',
      'Please enter a valid email, or leave the email box empty. No money was charged.');
  }
  const donorName = product.kind === 'donation' ? cleanText(input.donorName || input.name, 60) : '';
  const mewUserId = product.kind === 'mew_coins'
    ? String(input.mewUserId || '').trim().slice(0, 64) : null;
  if (product.kind === 'mew_coins' && !/^[A-Za-z0-9-]{8,64}$/.test(mewUserId || '')) {
    throw fail(400, 'mew_user_id_required',
      'Pehle MEW app me Profile se Join karo, phir coin pack kharido — coins usi account me jayenge.');
  }
  const donorMessage = product.kind === 'donation' ? cleanText(input.message, 200) : '';
  let channelName = null;
  let channelNiche = null;
  if (product.needsChannelName) {
    const step = channelNameStep(input.channelName || '', input.channelNiche || '');
    if (!step.ok) throw fail(400, 'channel_name_niche_required', step.error);
    channelName = step.channelName;
    channelNiche = step.channelNiche;
  }
  const receiptPrefix = product.kind === 'donation' ? (product.receiptPrefix || 'donate') : 'god';
  const receipt = `${receiptPrefix}_${product.id}_${randomUUID().replace(/-/g, '').slice(0, 16)}`.slice(0, 40);
  const notes = { product: product.id, kind: product.kind };
  if (product.kind === 'donation') notes.source = product.source || 'donation';
  if (email && product.kind !== 'donation') notes.email = email;
  if (channelName) notes.channel_name = channelName;
  if (channelNiche) notes.channel_niche = channelNiche;
  const order = await razorpayApi(deps, 'POST', '/orders', {
    amount: product.amountPaise, currency: 'INR', receipt, notes,
  });
  if (!order.id || order.amount !== product.amountPaise || order.currency !== 'INR') {
    throw fail(502, 'razorpay_order_mismatch', 'Payment order sahi nahi bana. Paisa nahi kata hai.');
  }
  const record = await savePaymentRecord(deps, {
    orderId: order.id, product: product.id, productKind: product.kind,
    amountPaise: product.amountPaise, currency: 'INR', email: email || null,
    channelName, channelNiche, status: 'created', receipt,
    ...(mewUserId ? { mewUserId } : {}),
    ...(product.kind === 'donation' ? {
      source: product.source || 'donation', donorName: donorName || null,
      donorMessage: donorMessage || null,
    } : {}),
  });
  return { ok: true, keyId: cfgOf(deps).keyId, orderId: order.id,
    amount: product.amountPaise, amountRupees: product.amountPaise / 100,
    currency: 'INR', product: product.id,
    label: product.label, channelName, channelNiche, recordId: record.id };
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
    const record = await findPaymentRecord(deps, orderId);
    if (!record) {
      throw fail(404, 'order_not_found',
        'Ye order server par nahi mila. Payment ID sambhal kar rakho aur report karo.');
    }
    const product = productForRecord(record);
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
          ...(record.channelNiche ? { managerChannelNiche: record.channelNiche } : {}),
          payment: { product: product.id, orderId, paymentId,
            amountPaise: product.amountPaise, verifiedAt: now.toISOString() },
        },
      });
    }
    let mewBalance = null;
    if (product.kind === 'mew_coins' && record.mewUserId) {
      mewBalance = await mew.creditPaidCoins({
        mewUserId: record.mewUserId, coins: product.coins,
        paymentId, orderId }, deps).catch(() => null);
    }
    const saved = await patchPaymentRecord(deps, record.id, {
      status: 'verified', paymentId, verifiedAt: now.toISOString(),
      premiumUntil, activePlan, paymentFetch,
    });
    if (SHOUTOUT_PRODUCTS.has(product.id)) {
      await recordDonationShoutout(deps, record, paymentId, now);
    }
    if (product.id === 'civ_donation') {
      // Paisa owner ke Razorpay me gaya; civilization ko khabar + coins.
      try { await require('./civilization').recordSupport(product.amountPaise / 100); }
      catch { /* support record fail ho toh payment phir bhi verified hai */ }
    }
    const resp = verifiedResponse(saved || { ...record, paymentId, premiumUntil, activePlan },
      product, false);
    if (mewBalance) resp.paidCoinBalance = mewBalance.paidCoins;
    return resp;
  });
}


/* ---------- GOD AI live donation shoutout ----------
   Paisa confirm (signature verified) hote hi shoutout event record
   hota hai; vertical-live encoder public endpoint poll karke naam
   screen + awaaz me announce karta hai. Public jawab me sirf naam +
   amount + time — email/payment id kabhi nahi. Naam wahi safety
   filter se guzarta hai jo live chat names par lagta hai. */
const SHOUTOUT_PRODUCTS = new Set(['god_donation', 'sanatan_donation', 'civ_donation']);
function safeShoutoutName(raw) {
  const n = String(raw || '').normalize('NFC')
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/[<>{}[\]\\|@#$%^*_=+~`]/g, '')
    .replace(/\s+/g, ' ').trim().slice(0, 40);
  if (!n || /^(.)\1{5,}$/.test(n)) return null;
  if (/\b(fuck|sex|porn|randi|madarchod|bhenchod|chutiya|gandu)\b/i.test(n)) return null;
  return n;
}
async function recordDonationShoutout(deps, record, paymentId, now) {
  const st = storeOf(deps);
  if (typeof st.createRecord !== 'function') return null;
  const event = {
    eventId: createHash('sha256').update(String(paymentId)).digest('hex').slice(0, 24),
    product: record.product,
    source: record.source || (PRODUCTS[record.product] || {}).source || null,
    donorName: safeShoutoutName(record.donorName) || 'Ek Supporter',
    amountRupees: record.amountPaise / 100,
    verifiedAt: now.toISOString(),
  };
  try { await st.createRecord('donation_shoutout', event);
    shoutoutCache = { at: 0, events: null }; return event; }
  catch { return null; } // shoutout record fail ho toh payment phir bhi verified hai
}
let shoutoutCache = { at: 0, events: null };
async function listDonationShoutouts(deps, opts = {}) {
  const product = SHOUTOUT_PRODUCTS.has(opts.product) ? opts.product : 'god_donation';
  const sinceMs = Date.parse(opts.since || '');
  const limit = Math.min(20, Math.max(1, Number(opts.limit) || 20));
  let events = shoutoutCache.events;
  if (!events || Date.now() - shoutoutCache.at > 10000) {
    const st = storeOf(deps);
    let rows = [];
    if (typeof st.listRecords === 'function') {
      rows = await st.listRecords('donation_shoutout', 50).catch(() => []);
    }
    // Fallback merge: verified donation payment records (purane event
    // records me product nahi tha = god_donation maana jata hai).
    const pays = typeof st.listPaymentRecords === 'function'
      ? await st.listPaymentRecords(200).catch(() => []) : [];
    const fromPays = (pays || []).filter((r) => r &&
      SHOUTOUT_PRODUCTS.has(r.product) && r.status === 'verified' &&
      r.verifiedAt).map((r) => ({
      eventId: createHash('sha256').update(String(r.paymentId || r.orderId))
        .digest('hex').slice(0, 24),
      product: r.product, source: r.source || null,
      donorName: safeShoutoutName(r.donorName) || 'Ek Supporter',
      amountRupees: r.amountPaise / 100, verifiedAt: r.verifiedAt }));
    const seen = new Set();
    events = [...(rows || []), ...fromPays]
      .filter((r) => r && r.eventId && !seen.has(r.eventId) && seen.add(r.eventId))
      .map((r) => ({
        id: String(r.eventId),
        name: safeShoutoutName(r.donorName) || 'Ek Supporter',
        amountRupees: Number(r.amountRupees) || 0,
        product: SHOUTOUT_PRODUCTS.has(r.product) ? r.product : 'god_donation',
        at: r.verifiedAt || r.createdAt || null }))
      .filter((e) => e.at && e.amountRupees > 0)
      .sort((a, b) => String(a.at).localeCompare(String(b.at)));
    shoutoutCache = { at: Date.now(), events };
  }
  const mine = events.filter((e) => e.product === product);
  const fresh = Number.isFinite(sinceMs)
    ? mine.filter((e) => Date.parse(e.at) > sinceMs) : mine;
  return { ok: true, product, shoutouts: fresh.slice(-limit),
    serverTime: new Date().toISOString() };
}

function verifiedResponse(record, product, alreadyVerified) {
  const base = { ok: true, verified: true, alreadyVerified: !!alreadyVerified,
    product: product.id, orderId: record.orderId, paymentId: record.paymentId };
  if (product.kind === 'donation') {
    const amountRupees = record.amountPaise / 100;
    return { ...base, amountPaise: record.amountPaise, amountRupees,
      donorName: record.donorName || null,
      message: alreadyVerified
        ? `This support payment was already verified. Thank you for supporting ${product.appName || 'us'}.`
        : `Thank you for supporting ${product.appName || 'us'} with ₹${amountRupees.toLocaleString('en-IN')}. Your support helps keep ${product.appName || 'it'} free for everyone.` };
  }
  if (product.kind === 'download') {
    return { ...base, amountPaise: product.amountPaise,
      amountRupees: product.amountPaise / 100, downloadUnlocked: true,
      message: alreadyVerified
        ? 'This House Plan 3D download payment was already verified. Your model download is unlocked.'
        : 'Payment verified. Your House Plan 3D model download is unlocked.' };
  }
  if (product.kind === 'mew_coins') {
    return { ...base, coins: product.coins,
      coinsToAdd: alreadyVerified ? 0 : product.coins,
      message: alreadyVerified ? 'Ye payment pehle hi verify ho chuka hai — coins dobara nahi milenge.'
        : `${product.coins} coins confirm ho gaye.` };
  }
  return { ...base, plan: record.activePlan || product.plan,
    premiumUntil: record.premiumUntil || null,
    channelName: record.channelName || null,
    channelNiche: record.channelNiche || null,
    message: alreadyVerified
      ? 'Ye payment pehle hi verify ho chuka hai — plan pehle se active hai.'
      : `${product.label} active ho gaya.` };
}

module.exports = { PRODUCTS, DONATION_MIN_RUPEES, DONATION_MAX_RUPEES,
  configured, createOrder, verifyPayment, expectedSignature, signatureOk,
  safeShoutoutName, listDonationShoutouts };
