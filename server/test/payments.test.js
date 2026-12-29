'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const payments = require('../src/payments');

const SECRET = 'test_secret_for_unit_tests_only';
const cfg = { keyId: 'rzp_test_example', keySecret: SECRET };

function fakeStore() {
  const records = new Map(); const users = new Map();
  return {
    records, users,
    async createPaymentRecord(input) {
      const rec = { id: 'rec' + records.size, status: 'created', paymentId: null, ...input };
      records.set(rec.id, rec); return rec;
    },
    async getPaymentRecordByOrder(orderId) {
      return [...records.values()].find((r) => r.orderId === orderId) || null;
    },
    async updatePaymentRecord(id, patch) {
      const next = { ...records.get(id), ...patch };
      records.set(id, next); return next;
    },
    async createRecord(kind, input) {
      const rec = { id: 'r' + records.size, ...input, kind };
      records.set(rec.id, rec); return rec;
    },
    async listRecords(kind) {
      return [...records.values()].filter((r) => r.kind === kind).reverse();
    },
    async updateRecord(id, patch) {
      const next = { ...records.get(id), ...patch };
      records.set(id, next); return next;
    },
    async getUser(email) { return users.get(email) || null; },
    async upsertUser(input) {
      const old = users.get(input.email) || { email: input.email, settings: {} };
      const user = { ...old, settings: { ...old.settings, ...(input.settings || {}) } };
      users.set(input.email, user); return user;
    },
  };
}

function fakeFetch(orderAmount) {
  return async (url, opts = {}) => {
    if (url.endsWith('/orders')) {
      const body = JSON.parse(opts.body);
      assert.equal(opts.headers.Authorization.startsWith('Basic '), true);
      return { ok: true, status: 200, json: async () => ({
        id: 'order_TEST123', amount: orderAmount ?? body.amount,
        currency: 'INR', status: 'created' }) };
    }
    if (url.includes('/payments/')) {
      return { ok: true, status: 200, json: async () => ({
        id: 'pay_TEST123', order_id: 'order_TEST123',
        amount: orderAmount ?? 29900, currency: 'INR', status: 'captured' }) };
    }
    throw new Error('unexpected url ' + url);
  };
}
const deps = (storeImpl, orderAmount) => ({
  cfg, storeImpl, fetchImpl: fakeFetch(orderAmount),
  now: '2026-12-26T10:00:00.000Z',
});
const sig = (o, p) => payments.expectedSignature(o, p, SECRET);

test('create-order: server fixed amount, browser amount ignore', async () => {
  const st = fakeStore();
  const r = await payments.createOrder(
    { plan: 'pro', email: 'User@Example.com', amount: 100 }, deps(st));
  assert.equal(r.amount, 29900);
  assert.equal(r.orderId, 'order_TEST123');
  const rec = await st.getPaymentRecordByOrder('order_TEST123');
  assert.equal(rec.email, 'user@example.com');
  assert.equal(rec.status, 'created');
});

test('create-order: email bina plan nahi, manager bina channel naam+niche nahi', async () => {
  const st = fakeStore();
  await assert.rejects(payments.createOrder({ plan: 'pro' }, deps(st)),
    /valid_email_required/);
  await assert.rejects(payments.createOrder(
    { plan: 'manager', email: 'a@b.com' }, deps(st)), /channel_name_niche_required/);
  await assert.rejects(payments.createOrder(
    { plan: 'manager', email: 'a@b.com', channelName: 'Desi Hasi Daily' },
    deps(st)), /channel_name_niche_required/);
  await assert.rejects(payments.createOrder(
    { plan: 'gold', email: 'a@b.com' }, deps(st)), /unknown_plan/);
});

test('verify: sahi signature = Pro active 30 din, dobara verify = extend nahi', async () => {
  const st = fakeStore();
  await payments.createOrder({ plan: 'pro', email: 'a@b.com' }, deps(st));
  const body = { razorpay_order_id: 'order_TEST123',
    razorpay_payment_id: 'pay_TEST123',
    razorpay_signature: sig('order_TEST123', 'pay_TEST123') };
  const r1 = await payments.verifyPayment(body, deps(st));
  assert.equal(r1.verified, true);
  assert.equal(r1.plan, 'pro');
  assert.equal(r1.premiumUntil, '2027-01-25T10:00:00.000Z');
  assert.equal(st.users.get('a@b.com').settings.plan, 'pro');
  const r2 = await payments.verifyPayment(body, deps(st));
  assert.equal(r2.alreadyVerified, true);
  assert.equal(r2.premiumUntil, r1.premiumUntil);
});

test('verify: galat signature = kuch active nahi', async () => {
  const st = fakeStore();
  await payments.createOrder({ plan: 'pro', email: 'a@b.com' }, deps(st));
  await assert.rejects(payments.verifyPayment({
    razorpay_order_id: 'order_TEST123', razorpay_payment_id: 'pay_TEST123',
    razorpay_signature: 'deadbeef'.repeat(8) }, deps(st)), /signature_invalid/);
  assert.equal(st.users.size, 0);
  const rec = await st.getPaymentRecordByOrder('order_TEST123');
  assert.equal(rec.status, 'created');
});

test('verify: unknown order reject', async () => {
  const st = fakeStore();
  await assert.rejects(payments.verifyPayment({
    razorpay_order_id: 'order_NOPE99', razorpay_payment_id: 'pay_TEST123',
    razorpay_signature: sig('order_NOPE99', 'pay_TEST123') }, deps(st)),
    /order_not_found/);
});

test('manager: channel naam+niche ke sath order + verify = manager active', async () => {
  const st = fakeStore();
  const o = await payments.createOrder(
    { plan: 'manager', email: 'a@b.com', channelName: 'Desi Hasi Daily',
      channelNiche: 'Hindi comedy' },
    deps(st, 249900));
  assert.equal(o.amount, 249900);
  assert.equal(o.channelName, 'Desi Hasi Daily');
  assert.equal(o.channelNiche, 'Hindi comedy');
  const r = await payments.verifyPayment({
    razorpay_order_id: 'order_TEST123', razorpay_payment_id: 'pay_TEST123',
    razorpay_signature: sig('order_TEST123', 'pay_TEST123') }, deps(st, 249900));
  assert.equal(r.plan, 'manager');
  assert.equal(st.users.get('a@b.com').settings.managerChannelName, 'Desi Hasi Daily');
  assert.equal(st.users.get('a@b.com').settings.managerChannelNiche, 'Hindi comedy');
});

test('renewal: bacha time waste nahi, bada plan downgrade nahi', async () => {
  const st = fakeStore();
  st.users.set('a@b.com', { email: 'a@b.com', settings: {
    plan: 'manager', premiumUntil: '2027-01-10T10:00:00.000Z' } });
  await payments.createOrder({ plan: 'pro', email: 'a@b.com' }, deps(st));
  const r = await payments.verifyPayment({
    razorpay_order_id: 'order_TEST123', razorpay_payment_id: 'pay_TEST123',
    razorpay_signature: sig('order_TEST123', 'pay_TEST123') }, deps(st));
  assert.equal(r.plan, 'manager');
  assert.equal(r.premiumUntil, '2027-02-09T10:00:00.000Z');
});

test('mew coins: verify par coins, dobara verify par 0', async () => {
  const st = fakeStore();
  const o = await payments.createOrder({ product: 'mew_coins_500', mewUserId: 'buyer-1234' }, deps(st, 19900));
  assert.equal(o.amount, 19900);
  const body = { razorpay_order_id: 'order_TEST123',
    razorpay_payment_id: 'pay_TEST123',
    razorpay_signature: sig('order_TEST123', 'pay_TEST123') };
  const r1 = await payments.verifyPayment(body, deps(st, 19900));
  assert.equal(r1.coinsToAdd, 500);
  const r2 = await payments.verifyPayment(body, deps(st, 19900));
  assert.equal(r2.coinsToAdd, 0);
});

test('secret na ho toh configured false, order nahi banta', async () => {
  const st = fakeStore();
  const d = { cfg: { keyId: 'rzp_live_x', keySecret: '' },
    storeImpl: st, fetchImpl: fakeFetch() };
  assert.equal(payments.configured(d), false);
  await assert.rejects(payments.createOrder(
    { plan: 'pro', email: 'a@b.com' }, d), /payment_not_configured/);
});

test('jyotir donation: custom amount order + verify, dobara verify idempotent', async () => {
  const st = fakeStore();
  const o = await payments.createOrder({
    product: 'jyotir_donation', amountRupees: 51,
    donorName: '  Test   Supporter ', message: 'Keep JyotirAI free',
    email: 'Supporter@Example.com', amountPaise: 100,
  }, deps(st, 5100));
  assert.equal(o.amount, 5100);
  assert.equal(o.amountRupees, 51);
  assert.equal(o.label, 'JyotirAI Support Donation');
  const rec = await st.getPaymentRecordByOrder('order_TEST123');
  assert.equal(rec.source, 'jyotirai');
  assert.equal(rec.donorName, 'Test Supporter');
  assert.equal(rec.email, 'supporter@example.com');

  const body = { razorpay_order_id: 'order_TEST123',
    razorpay_payment_id: 'pay_TEST123',
    razorpay_signature: sig('order_TEST123', 'pay_TEST123') };
  const r1 = await payments.verifyPayment(body, deps(st, 5100));
  assert.equal(r1.verified, true);
  assert.equal(r1.product, 'jyotir_donation');
  assert.equal(r1.amountRupees, 51);
  assert.match(r1.message, /Thank you for supporting JyotirAI/);
  assert.equal(st.users.size, 0, 'donation se koi plan/user active nahi hota');
  const r2 = await payments.verifyPayment(body, deps(st, 5100));
  assert.equal(r2.alreadyVerified, true);
  assert.equal(r2.amountRupees, 51);
});

test('jyotir donation: galat amount/email reject, order nahi banta', async () => {
  const st = fakeStore();
  for (const amountRupees of [0, 9, 10.5, 100001, 'abc', undefined]) {
    await assert.rejects(payments.createOrder(
      { product: 'jyotir_donation', amountRupees }, deps(st)),
    /donation_amount_invalid/);
  }
  await assert.rejects(payments.createOrder(
    { product: 'jyotir_donation', amountRupees: 101, email: 'not-an-email' },
    deps(st)), /valid_email_required/);
  assert.equal(st.records.size, 0);
});

test('apk + mew donation: custom amount, source alag, koi unlock nahi', async () => {
  for (const [product, source, app] of [
    ['apk_donation', 'apk-test-lab', 'APK Test Lab'],
    ['mew_donation', 'mew-live', 'MEW LIVE'],
  ]) {
    const st = fakeStore();
    const o = await payments.createOrder(
      { product, amountRupees: 101, donorName: 'Test', amountPaise: 100 },
      deps(st, 10100));
    assert.equal(o.amount, 10100);
    const rec = await st.getPaymentRecordByOrder('order_TEST123');
    assert.equal(rec.source, source);
    const r = await payments.verifyPayment({
      razorpay_order_id: 'order_TEST123', razorpay_payment_id: 'pay_TEST123',
      razorpay_signature: sig('order_TEST123', 'pay_TEST123'),
    }, deps(st, 10100));
    assert.equal(r.verified, true);
    assert.match(r.message, new RegExp('Thank you for supporting ' + app));
    assert.equal(r.coinsToAdd, undefined, 'donation se coins nahi milte');
    assert.equal(st.users.size, 0, 'donation se plan active nahi hota');
    await assert.rejects(payments.createOrder(
      { product, amountRupees: 5 }, deps(fakeStore())), /donation_amount_invalid/);
  }
});

test('razorpay 401 = payment_auth_failed (secret pair match nahi)', async () => {
  const st = fakeStore();
  const d = { cfg, storeImpl: st,
    fetchImpl: async () => ({ ok: false, status: 401,
      json: async () => ({ error: { code: 'BAD_REQUEST_ERROR',
        description: 'Authentication failed' } }) }) };
  await assert.rejects(payments.createOrder(
    { product: 'apk_donation', amountRupees: 101 }, d),
  (e) => e.status === 503 && /payment_auth_failed/.test(e.message));
  assert.equal(st.records.size, 0);
});

test('purana store (payment functions nahi) — generic record se order+verify', async () => {
  // 26 Dec 2026 live bug: store.js purana reh gaya, createPaymentRecord
  // tha hi nahi, checkout khulta hi nahi tha. Adapter generic records
  // (kind='payment') se wahi kaam karega.
  const st = fakeStore();
  delete st.createPaymentRecord;
  delete st.getPaymentRecordByOrder;
  delete st.updatePaymentRecord;
  const r = await payments.createOrder(
    { product: 'jyotir_donation', amountRupees: 101 }, deps(st));
  assert.equal(r.amount, 10100);
  assert.equal(r.orderId, 'order_TEST123');
  const v = await payments.verifyPayment({
    razorpay_order_id: 'order_TEST123', razorpay_payment_id: 'pay_TEST123',
    razorpay_signature: sig('order_TEST123', 'pay_TEST123') }, deps(st, 10100));
  assert.equal(v.verified, true);
  assert.equal(v.amountRupees, 101);
  const again = await payments.verifyPayment({
    razorpay_order_id: 'order_TEST123', razorpay_payment_id: 'pay_TEST123',
    razorpay_signature: sig('order_TEST123', 'pay_TEST123') }, deps(st, 10100));
  assert.equal(again.alreadyVerified, true);
});

test('record save fail — saaf message, andar ka naam screen par nahi', async () => {
  const st = fakeStore();
  delete st.createPaymentRecord;
  st.createRecord = async () => { throw new Error('storeOf(...).createPaymentRecord is not a function'); };
  await assert.rejects(
    payments.createOrder({ product: 'apk_donation', amountRupees: 101 }, deps(st)),
    (e) => e.status === 503 && e.message === 'payment_record_failed' &&
      !/createPaymentRecord|storeOf/.test(e.message2));
});

test('house plan download: fixed ₹100, browser amount ignore, verify unlocks download', async () => {
  const st = fakeStore();
  const r = await payments.createOrder(
    { product: 'house_plan_download', amount: 1, amountRupees: 1 }, deps(st, 10000));
  assert.equal(r.amount, 10000);
  assert.equal(r.amountRupees, 100);
  const v = await payments.verifyPayment({
    razorpay_order_id: 'order_TEST123', razorpay_payment_id: 'pay_TEST123',
    razorpay_signature: sig('order_TEST123', 'pay_TEST123') }, deps(st, 10000));
  assert.equal(v.verified, true);
  assert.equal(v.downloadUnlocked, true);
  assert.equal(v.product, 'house_plan_download');
});

test('god donation: chhota amount order + verify, koi plan unlock nahi', async () => {
  const st = fakeStore();
  const o = await payments.createOrder({
    product: 'god_donation', amountRupees: 20,
    donorName: '  Live   Supporter ', message: 'Gift from live',
    amountPaise: 100,
  }, deps(st, 2000));
  assert.equal(o.amount, 2000);
  assert.equal(o.amountRupees, 20);
  assert.equal(o.label, 'GOD AI Support Donation');
  const rec = await st.getPaymentRecordByOrder('order_TEST123');
  assert.equal(rec.source, 'god-ai-live');
  assert.equal(rec.donorName, 'Live Supporter');
  assert.equal(rec.donorMessage, 'Gift from live');
  assert.match(rec.receipt, /^god_god_donation_/);
  const body = { razorpay_order_id: 'order_TEST123',
    razorpay_payment_id: 'pay_TEST123',
    razorpay_signature: sig('order_TEST123', 'pay_TEST123') };
  const r1 = await payments.verifyPayment(body, deps(st, 2000));
  assert.equal(r1.verified, true);
  assert.equal(r1.product, 'god_donation');
  assert.equal(r1.amountRupees, 20);
  assert.equal(r1.donorName, 'Live Supporter');
  assert.match(r1.message, /Thank you for supporting GOD AI/);
  assert.equal(r1.plan, undefined, 'donation se plan nahi milta');
  assert.equal(st.users.size, 0, 'donation se koi user/plan active nahi hota');
  const r2 = await payments.verifyPayment(body, deps(st, 2000));
  assert.equal(r2.alreadyVerified, true);
  for (const amountRupees of [0, 9, 10.5, 100001]) {
    await assert.rejects(payments.createOrder(
      { product: 'god_donation', amountRupees }, deps(fakeStore())),
    /donation_amount_invalid/);
  }
});

test('god donation shoutout: verify par event, public list me naam+amount sirf', async () => {
  const st = fakeStore();
  await payments.createOrder({
    product: 'god_donation', amountRupees: 50,
    donorName: 'Priya Das', email: 'priya@example.com',
  }, deps(st, 5000));
  const body = { razorpay_order_id: 'order_TEST123',
    razorpay_payment_id: 'pay_TEST123',
    razorpay_signature: sig('order_TEST123', 'pay_TEST123') };
  await payments.verifyPayment(body, deps(st, 5000));
  const list = await payments.listDonationShoutouts({ storeImpl: st }, {});
  assert.equal(list.shoutouts.length, 1);
  assert.equal(list.shoutouts[0].name, 'Priya Das');
  assert.equal(list.shoutouts[0].amountRupees, 50);
  assert.equal(list.shoutouts[0].email, undefined, 'email public nahi');
  assert.ok(!JSON.stringify(list).includes('priya@example.com'));
  assert.ok(!JSON.stringify(list).includes('pay_TEST123'), 'payment id public nahi');
  // dobara verify = dusra shoutout event nahi
  await payments.verifyPayment(body, deps(st, 5000));
  const again = await payments.listDonationShoutouts({ storeImpl: st }, {});
  assert.equal(again.shoutouts.length, 1);
  // since cursor ke baad kuch nahi
  const fresh = await payments.listDonationShoutouts({ storeImpl: st },
    { since: new Date(Date.now() + 60000).toISOString() });
  assert.equal(fresh.shoutouts.length, 0);
  // ganda naam screen par nahi jata
  assert.equal(payments.safeShoutoutName('http://spam.example'), null);
  assert.equal(payments.safeShoutoutName('Rahul Sharma'), 'Rahul Sharma');
});

test('sanatan + civ shoutout: product filter, god list me nahi aata', async () => {
  for (const [product, name, amount] of [
    ['sanatan_donation', 'Meena Devi', 51],
    ['civ_donation', 'Arjun', 20]]) {
    const st = fakeStore();
    await payments.createOrder({ product, amountRupees: amount,
      donorName: name, email: 'donor@example.com' }, deps(st, amount * 100));
    const body = { razorpay_order_id: 'order_TEST123',
      razorpay_payment_id: 'pay_' + product.replace('_','').toUpperCase() + '1',
      razorpay_signature: sig('order_TEST123', 'pay_' + product.replace('_','').toUpperCase() + '1') };
    // fakeFetch payment id alag hai; signature-only path chalega
    await payments.verifyPayment(body, deps(st, amount * 100));
    const list = await payments.listDonationShoutouts({ storeImpl: st },
      { product });
    assert.equal(list.product, product);
    assert.equal(list.shoutouts.length, 1);
    assert.equal(list.shoutouts[0].name, name);
    assert.equal(list.shoutouts[0].product, product);
    assert.ok(!JSON.stringify(list).includes('donor@example.com'));
    const god = await payments.listDonationShoutouts({ storeImpl: st }, {});
    assert.equal(god.shoutouts.length, 0, 'default god list alag rehti hai');
  }
});
