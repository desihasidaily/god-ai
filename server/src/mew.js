'use strict';
/**
 * MEW LIVE creator gift payout system (26 Dec 2026).
 *
 * Money flow (honest, no fake balance):
 *   1. User buys coin pack -> Razorpay payment server-verified
 *      (payments.js) -> paid coins credit here (ledger).
 *   2. User sends gift to a creator -> paid coins deduct on server,
 *      creator gets diamonds: 1 paid coin = 1 diamond.
 *      Free coins (games/ads/daily) never create diamonds, so free
 *      coins can never become a cash liability.
 *   3. Diamond value: 15 paise (Rs 0.15). Cheapest coin costs
 *      Rs 0.30 (5000 coins / Rs 1499), so creator share = 50% of
 *      coin face value; platform keeps the rest for payment fees,
 *      servers and margin. Gift/coin money settles to the Razorpay
 *      account owner's linked bank (friend), ad money stays owner's.
 *   4. Diamonds stay pending 7 days (refund/chargeback safety),
 *      then become available.
 *   5. Creator requests payout at Rs 500+ with UPI ID. Diamonds lock
 *      (hold). Manager checks / approves / marks paid (with UTR) / rejects
 *      (diamonds release back). Payout is manual for now: the manager
 *      sends the eligible amount to the creator UPI manually. It is
 *      not automatic or instant; an automatic payout system may be
 *      added later if needed.
 *
 * Identity: app generates a MEW user id (UUID) once; server issues a
 * secret account token (only its SHA-256 hash is stored). Wallet,
 * gift-spend and payout calls must present the token, so knowing a
 * creator's name/id is not enough to spend or withdraw.
 */
const { createHash, randomBytes } = require('node:crypto');
const store = require('./store');

const DIAMOND_PAISE = 15;              // Rs 0.15 per diamond
const CREATOR_SHARE_PERCENT = 50;      // of coin face value Rs 0.30
const MIN_PAYOUT_PAISE = 50000;        // Rs 500
const HOLD_DAYS = 7;
const UPI_RE = /^[a-zA-Z0-9._-]{2,}@[a-zA-Z]{2,}$/;
const ID_RE = /^[A-Za-z0-9-]{8,64}$/;
/* Server gift catalog: price yahi se decide hoga, client jo coins
   bheje us par bharosa nahi. App ke 10 gift se match. Unknown gift
   (Android ke extra gift) cap ke andar allowed, catalogVerified:false. */
const GIFT_CATALOG = { rose: 10, 'cat paw': 50, heart: 100, mic: 250,
  crown: 500, rocket: 1000, diamond: 2500, castle: 5000, lion: 10000,
  galaxy: 25000 };
const MAX_GIFT_COINS = 25000;

const storeOf = (deps) => (deps && deps.storeImpl) || store;
const nowOf = (deps) => (deps && deps.now ? new Date(deps.now) : new Date());

function fail(status, error, message) {
  const e = new Error(error);
  e.status = status; e.message2 = message || error;
  return e;
}
const cleanText = (v, max) => String(v || '').replace(/[\u0000-\u001f\u007f]/g, ' ')
  .replace(/\s+/g, ' ').trim().slice(0, max);
const hashToken = (t) => createHash('sha256').update(String(t || '')).digest('hex');

/* One lock per user so double-tap gift/payout cannot double-spend. */
const locks = new Map();
function withLock(key, fn) {
  const prev = locks.get(key) || Promise.resolve();
  const run = prev.then(fn, fn);
  locks.set(key, run.catch(() => {}));
  return run;
}

async function accounts(deps) { return storeOf(deps).listRecords('mew_account', 1000); }
async function findAccount(deps, mewUserId) {
  return (await accounts(deps)).find((a) => a.mewUserId === mewUserId) || null;
}

/** Register (first time) or rename. Token issued once, hash stored. */
async function registerAccount(input = {}, deps) {
  const mewUserId = String(input.mewUserId || '').trim();
  const name = cleanText(input.name, 40);
  if (!ID_RE.test(mewUserId)) throw fail(400, 'mew_user_id_invalid', 'MEW user id sahi nahi hai.');
  if (name.length < 2) throw fail(400, 'name_required', 'Pehle apna naam likho.');
  const existing = await findAccount(deps, mewUserId);
  if (existing) {
    if (hashToken(input.token) !== existing.tokenHash) {
      throw fail(401, 'mew_token_invalid', 'Ye MEW account dusre phone par hai. Token match nahi hua.');
    }
    const saved = await storeOf(deps).updateRecord(existing.id, { name });
    return { ok: true, mewUserId, name: saved.name, alreadyRegistered: true };
  }
  const token = randomBytes(24).toString('hex');
  await storeOf(deps).createRecord('mew_account', {
    mewUserId, name, tokenHash: hashToken(token),
  });
  return { ok: true, mewUserId, name, token, alreadyRegistered: false };
}

async function authAccount(input, deps) {
  const mewUserId = String(input.mewUserId || '').trim();
  const account = await findAccount(deps, mewUserId);
  if (!account) throw fail(404, 'mew_account_not_found', 'Pehle Profile me naam likh kar Join karo.');
  if (hashToken(input.token) !== account.tokenHash) {
    throw fail(401, 'mew_token_invalid', 'Account token match nahi hua.');
  }
  return account;
}

/** Public creator list for gift receiver picker (no token/balance). */
async function listCreators(deps) {
  const all = await accounts(deps);
  return { ok: true, creators: all.slice(0, 100)
    .map((a) => ({ mewUserId: a.mewUserId, name: a.name })) };
}

async function ledger(deps) { return storeOf(deps).listRecords('mew_ledger', 2000); }

/** Balance from ledger only — single source of truth. */
async function balanceOf(mewUserId, deps) {
  const rows = (await ledger(deps)).filter((r) => r.mewUserId === mewUserId);
  const now = nowOf(deps).getTime();
  let paidCoins = 0, diamondsTotal = 0, diamondsPending = 0,
    diamondsHeld = 0, diamondsPaidOut = 0;
  for (const r of rows) {
    if (r.type === 'coin_credit') paidCoins += r.coins || 0;
    if (r.type === 'gift_spend') paidCoins -= r.coins || 0;
    if (r.type === 'diamond_credit') {
      diamondsTotal += r.diamonds || 0;
      if (Date.parse(r.availableAt || '') > now) diamondsPending += r.diamonds || 0;
    }
    if (r.type === 'payout_hold') diamondsHeld += r.diamonds || 0;
    if (r.type === 'payout_release') diamondsHeld -= r.diamonds || 0;
    if (r.type === 'payout_paid') { diamondsHeld -= r.diamonds || 0; diamondsPaidOut += r.diamonds || 0; }
  }
  const diamondsAvailable = Math.max(0,
    diamondsTotal - diamondsPending - diamondsHeld - diamondsPaidOut);
  return {
    mewUserId, paidCoins,
    diamondsTotal, diamondsPending, diamondsHeld, diamondsPaidOut,
    diamondsAvailable,
    availablePaise: diamondsAvailable * DIAMOND_PAISE,
    availableRupees: (diamondsAvailable * DIAMOND_PAISE) / 100,
    diamondPaise: DIAMOND_PAISE, minPayoutPaise: MIN_PAYOUT_PAISE,
    holdDays: HOLD_DAYS, creatorSharePercent: CREATOR_SHARE_PERCENT,
  };
}

async function wallet(input = {}, deps) {
  const account = await authAccount(input, deps);
  const balance = await balanceOf(account.mewUserId, deps);
  const payouts = (await storeOf(deps).listRecords('mew_payout', 1000))
    .filter((p) => p.mewUserId === account.mewUserId)
    .map(publicPayout);
  return { ok: true, name: account.name, ...balance, payouts };
}

function publicPayout(p) {
  return { id: p.id, status: p.status, diamonds: p.diamonds,
    amountPaise: p.amountPaise, amountRupees: p.amountPaise / 100,
    upiId: p.upiId, payoutName: p.payoutName, utr: p.utr || null,
    createdAt: p.createdAt, updatedAt: p.updatedAt };
}

/** Called by payments.js after Razorpay signature verify. Idempotent
 *  per paymentId so re-verify never double-credits coins. */
async function creditPaidCoins({ mewUserId, coins, paymentId, orderId }, deps) {
  if (!ID_RE.test(String(mewUserId || '')) || !paymentId ||
      !Number.isInteger(coins) || coins < 1 || coins > 100000) return null;
  return withLock(mewUserId, async () => {
    const rows = await ledger(deps);
    if (rows.some((r) => r.type === 'coin_credit' && r.paymentId === paymentId)) {
      return balanceOf(mewUserId, deps);
    }
    await storeOf(deps).createRecord('mew_ledger', {
      mewUserId, type: 'coin_credit', coins, paymentId, orderId,
    });
    return balanceOf(mewUserId, deps);
  });
}

/** Send gift: deduct sender paid coins, credit creator diamonds. */
async function sendGift(input = {}, deps) {
  const sender = await authAccount(input, deps);
  const receiverId = String(input.receiverId || '').trim();
  const giftName = cleanText(input.giftName, 60);
  let coins = Number(input.coins);
  const catalogPrice = GIFT_CATALOG[giftName.toLowerCase()];
  const catalogVerified = catalogPrice != null;
  if (catalogVerified) coins = catalogPrice; // client price ignored
  const clientGiftId = cleanText(input.clientGiftId, 80);
  if (!giftName) throw fail(400, 'gift_name_required', 'Gift choose karo.');
  if (!Number.isInteger(coins) || coins < 1 || coins > MAX_GIFT_COINS) {
    throw fail(400, 'gift_coins_invalid', 'Gift coins sahi nahi hain.');
  }
  if (receiverId === sender.mewUserId) {
    throw fail(400, 'self_gift_not_allowed', 'Khud ko gift bhej kar diamond nahi milega.');
  }
  const receiver = await findAccount(deps, receiverId);
  if (!receiver) throw fail(404, 'receiver_not_found', 'Creator nahi mila. Pehle gift receiver choose karo.');
  return withLock(sender.mewUserId, async () => {
    const rows = await ledger(deps);
    if (clientGiftId && rows.some((r) => r.type === 'gift_spend' &&
        r.mewUserId === sender.mewUserId && r.clientGiftId === clientGiftId)) {
      return { ok: true, alreadySent: true, giftName, coins,
        receiverName: receiver.name, diamondsToCreator: coins, catalogVerified,
        balance: await balanceOf(sender.mewUserId, deps) };
    }
    const bal = await balanceOf(sender.mewUserId, deps);
    if (bal.paidCoins < coins) {
      throw fail(402, 'paid_coins_insufficient',
        `Creator ko diamond dene ke liye paid coins chahiye. Tumhare paid coins: ${bal.paidCoins}. Coin pack kharido, ya receiver hata kar free gift bhejo.`);
    }
    const now = nowOf(deps);
    const availableAt = new Date(now.getTime() + HOLD_DAYS * 24 * 60 * 60 * 1000).toISOString();
    await storeOf(deps).createRecord('mew_ledger', {
      mewUserId: sender.mewUserId, type: 'gift_spend', coins, giftName,
      receiverId, receiverName: receiver.name, clientGiftId: clientGiftId || null,
    });
    await storeOf(deps).createRecord('mew_ledger', {
      mewUserId: receiverId, type: 'diamond_credit', diamonds: coins,
      giftName, senderId: sender.mewUserId, senderName: sender.name,
      availableAt, clientGiftId: clientGiftId || null,
    });
    return { ok: true, giftName, coins, receiverName: receiver.name,
      diamondsToCreator: coins, catalogVerified, creatorSharePercent: CREATOR_SHARE_PERCENT,
      balance: await balanceOf(sender.mewUserId, deps) };
  });
}

/** Creator payout request: locks available diamonds until admin acts. */
async function requestPayout(input = {}, deps) {
  const account = await authAccount(input, deps);
  const upiId = String(input.upiId || '').trim();
  const payoutName = cleanText(input.payoutName || account.name, 60);
  if (!UPI_RE.test(upiId)) throw fail(400, 'upi_id_invalid', 'Sahi UPI ID likho, jaise naam@okhdfcbank.');
  if (payoutName.length < 2) throw fail(400, 'payout_name_required', 'UPI wala naam likho.');
  return withLock(account.mewUserId, async () => {
    const bal = await balanceOf(account.mewUserId, deps);
    const wantPaise = Number(input.amountPaise) || bal.availablePaise;
    const diamonds = Math.floor(wantPaise / DIAMOND_PAISE);
    const amountPaise = diamonds * DIAMOND_PAISE;
    if (amountPaise < MIN_PAYOUT_PAISE) {
      throw fail(400, 'payout_below_minimum',
        `Minimum payout Rs ${MIN_PAYOUT_PAISE / 100} hai. Abhi available Rs ${bal.availableRupees} hai` +
        (bal.diamondsPending ? `, ${bal.diamondsPending} diamonds ${HOLD_DAYS} din hold me hain.` : '.'));
    }
    if (diamonds > bal.diamondsAvailable) {
      throw fail(400, 'payout_above_available', 'Available diamonds se zyada payout nahi hoga.');
    }
    const payout = await storeOf(deps).createRecord('mew_payout', {
      mewUserId: account.mewUserId, creatorName: account.name,
      status: 'requested', diamonds, amountPaise, upiId, payoutName, utr: null,
    });
    await storeOf(deps).createRecord('mew_ledger', {
      mewUserId: account.mewUserId, type: 'payout_hold', diamonds,
      payoutId: payout.id,
    });
    return { ok: true, payout: publicPayout(payout),
      balance: await balanceOf(account.mewUserId, deps),
      message: `Manual payout request mil gaya: Rs ${amountPaise / 100} ${upiId} par. MEW LIVE manager check karke UPI par manually bhejega. Ye automatic ya instant nahi hai.` };
  });
}

/** Admin: list + approve / paid (UTR) / reject (release diamonds). */
async function adminListPayouts(deps) {
  const all = await storeOf(deps).listRecords('mew_payout', 1000);
  return { ok: true, payouts: all.map((p) => ({ ...publicPayout(p),
    mewUserId: p.mewUserId, creatorName: p.creatorName })) };
}
async function adminUpdatePayout(id, input = {}, deps) {
  const status = String(input.status || '');
  if (!['approved', 'paid', 'rejected'].includes(status)) {
    throw fail(400, 'invalid_payout_status', 'Status approved, paid ya rejected hoga.');
  }
  const all = await storeOf(deps).listRecords('mew_payout', 1000);
  const payout = all.find((p) => p.id === id);
  if (!payout) throw fail(404, 'payout_not_found', 'Payout request nahi mila.');
  if (['paid', 'rejected'].includes(payout.status)) {
    throw fail(409, 'payout_already_closed', `Ye payout pehle hi ${payout.status} hai.`);
  }
  return withLock(payout.mewUserId, async () => {
    if (status === 'paid') {
      const utr = cleanText(input.utr, 40);
      if (!utr) throw fail(400, 'utr_required', 'Paisa bhejne ke baad UTR/reference likho, phir paid karo.');
      await storeOf(deps).createRecord('mew_ledger', {
        mewUserId: payout.mewUserId, type: 'payout_paid',
        diamonds: payout.diamonds, payoutId: payout.id, utr,
      });
      const saved = await storeOf(deps).updateRecord(payout.id, { status, utr });
      return { ok: true, payout: publicPayout(saved) };
    }
    if (status === 'rejected') {
      await storeOf(deps).createRecord('mew_ledger', {
        mewUserId: payout.mewUserId, type: 'payout_release',
        diamonds: payout.diamonds, payoutId: payout.id,
        reason: cleanText(input.reason, 200) || null,
      });
    }
    const saved = await storeOf(deps).updateRecord(payout.id, { status });
    return { ok: true, payout: publicPayout(saved) };
  });
}

module.exports = { DIAMOND_PAISE, CREATOR_SHARE_PERCENT, MIN_PAYOUT_PAISE, GIFT_CATALOG, MAX_GIFT_COINS,
  HOLD_DAYS, registerAccount, listCreators, wallet, balanceOf,
  creditPaidCoins, sendGift, requestPayout, adminListPayouts,
  adminUpdatePayout };
