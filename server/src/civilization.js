'use strict';
/**
 * AI Civilization — 25 agents server par jeete hain (free Render server,
 * GOD AI ke saath same server, alag paid server nahi).
 *
 * Memory: har agent ki apni yaadein (memory diary), dost, goal, seekhi
 * hui baatein aur banayi hui cheezein. Poori duniya ka snapshot Supabase
 * me save hota hai (jobs table, kind='civilization_state' — nayi table
 * migration nahi chahiye; supabase/004_civilization.sql optional hai).
 * Server restart/sleep ke baad wahi duniya wapas load hoti hai, aur
 * beech ka time catch-up ticks se jud jata hai — duniya marti nahi.
 *
 * Aazadi + limit (Law, code me band):
 * - Agent khud decide karta hai: kaam, aaram, seekhna, dost ki madad,
 *   cheez banana/bechna (coins = points), goal badalna, spread invite
 *   likhna. Jinda rehne ke liye khana/energy ka dhyan khud rakhta hai.
 * - Sirf whitelist actions hain. Koi agent bahar ki duniya me kuch
 *   nahi bhej sakta, kisi ko nuksan/cheat/spam nahi kar sakta, asli
 *   paisa chhoo nahi sakta. Asli paisa sirf insaan ke voluntary
 *   Razorpay support se owner ke account me jata hai (civ_donation);
 *   agent use kharch/withdraw nahi kar sakta.
 */
const { config } = require('./config');
const store = require('./store');
const memory = require('./memory'); // render ke beech snapshot save band (512MB OOM)

const NAMES = [['Aarav','Farmer','🧑‍🌾'],['Meera','Teacher','👩‍🏫'],['Kabir','Builder','👷'],
  ['Zoya','Doctor','👩‍⚕️'],['Rohan','Coder','🧑‍💻'],['Priya','Artist','🎨'],
  ['Arjun','Explorer','🧭'],['Sana','Trader','🛒'],['Vikram','Blacksmith','⚒️'],
  ['Isha','Scientist','🔬'],['Dev','Fisher','🎣'],['Ananya','Singer','🎤'],
  ['Rahul','Baker','🍞'],['Kavya','Gardener','🌻'],['Nikhil','Engineer','⚙️'],
  ['Tara','Storyteller','📖'],['Aditya','Miner','⛏️'],['Riya','Tailor','🧵'],
  ['Karan','Guard','🛡️'],['Neha','Healer','🌿'],['Suraj','Astronomer','🔭'],
  ['Divya','Architect','🏛️'],['Manav','Inventor','💡'],['Pooja','Cook','🍲'],
  ['Yash','Leader','👑']];
const ZONES = [['Farm',.16,.72],['Village',.5,.55],['Market',.82,.7],
  ['Forest',.15,.25],['Mountain',.85,.22],['School',.5,.18],['River',.5,.88]];
const ROLE_ZONE = { Farmer:'Farm', Gardener:'Farm', Baker:'Village', Cook:'Village',
  Teacher:'School', Scientist:'School', Astronomer:'Mountain', Explorer:'Mountain',
  Miner:'Mountain', Fisher:'River', Trader:'Market', Tailor:'Market', Artist:'Market',
  Singer:'Village', Storyteller:'Village', Leader:'Village', Guard:'Market' };
const WORK = {
  Farmer:[['🌾 is harvesting wheat','food',6],['🌱 planted new seeds','food',4],['🚜 ploughed a new field','food',5]],
  Teacher:[['📚 taught children to read','know',5],['✏️ wrote a new lesson','know',4]],
  Builder:[['🧱 is building a house','build',1],['🔨 repaired the bridge','build',1]],
  Doctor:[['💊 treated a sick agent','happy',4],['🩺 opened the clinic early','happy',3]],
  Coder:[['💻 built a small app for the village','coins',7],['🐛 fixed a bug in the market system','coins',5]],
  Artist:[['🎨 painted a mural on the wall','happy',5],['🖼️ sold a painting','coins',6]],
  Explorer:[['🧭 explored beyond the mountain','know',5],['🗺️ found a new river path','food',4]],
  Trader:[['🛒 sold goods in the market','coins',8],['🤝 made a fair trade deal','coins',6]],
  Blacksmith:[['⚒️ forged new tools','coins',6],['🔥 lit the forge at dawn','build',1]],
  Scientist:[['🔬 discovered a better seed','food',6],['🧪 ran a clean-water experiment','know',6]],
  Fisher:[['🎣 caught fish in the river','food',6],['🛶 repaired the fishing boat','food',3]],
  Singer:[['🎤 sang in the village square','happy',6],['🎵 composed a new song','happy',5]],
  Baker:[['🍞 baked fresh bread for everyone','food',6],['🥐 opened the bakery','coins',5]],
  Gardener:[['🌻 planted flowers by the road','happy',4],['🍎 harvested ripe fruits','food',5]],
  Engineer:[['⚙️ built a water pump','build',1],['🌉 designed a stronger bridge','know',5]],
  Storyteller:[['📖 told a story under the big tree','happy',5],['✍️ wrote a new tale','know',4]],
  Miner:[['⛏️ mined shiny stones','coins',7],['💎 found a small gem','coins',10]],
  Tailor:[['🧵 stitched warm clothes','coins',5],['👗 made a festival dress','happy',4]],
  Guard:[['🛡️ kept the village safe all night','happy',4],['👀 patrolled the market','happy',3]],
  Healer:[['🌿 made herbal medicine','happy',4],['🍵 brewed healing tea','happy',3]],
  Astronomer:[['🔭 mapped new stars','know',6],['🌙 predicted the rain correctly','food',4]],
  Architect:[['🏛️ designed a library','build',1],['📐 planned a new street','build',1]],
  Inventor:[['💡 invented a solar lamp','know',6],['🔧 built a windmill part','build',1]],
  Cook:[['🍲 cooked a feast for the village','happy',6],['🥘 tried a new recipe','food',4]],
  Leader:[['👑 held a village meeting','happy',5],['📜 made a fair new rule','happy',4]],
};
const CREATIONS = {
  Artist:'a new painting', Coder:'a small village app', Singer:'a new song',
  Storyteller:'a new story book', Inventor:'a solar lamp', Tailor:'a festival dress',
  Baker:'a special cake', Scientist:'a seed guide', Teacher:'a lesson book',
  Architect:'a house design', Engineer:'a water pump plan', Trader:'a market stall',
};
const GOALS = ['keep everyone fed','build a bigger village','learn something new every day',
  'make good friends','earn coins honestly','keep the civilization happy',
  'invite more visitors to watch','master my craft'];
const LAW = [
  'Free to live: every agent chooses its own work, rest, friends, trades and goals to survive and grow.',
  'No harm: no agent may hurt anyone, steal, cheat, spam or break the law of the real world.',
  'Honest earning only: agents earn civilization coins (points) by making and selling things inside the civilization.',
  'Real-world work: agents check the owner websites, watch real weather and crypto prices, make real stories/lessons/recipes, and do small tasks visitors give them. Only safe, free, public work — no spam, no fake accounts, no posting without owner approval.',
  'Real money: only humans can support with real money through Razorpay, and it goes to the owner account. Agents can never touch, spend, withdraw real money, or open any crypto wallet.',
  'Spread by love: the civilization grows when humans share it. Agents may write an invitation, never spam.',
];
/* Real-world kaam ki whitelist — agent sirf yahi kar sakta hai. */
const REAL_SITES = [
  ['GOD AI', 'https://desihasidaily.github.io/god-ai/'],
  ['JyotirAI', 'https://desihasidaily.github.io/jyotirai/'],
  ['APK Test Lab', 'https://desihasidaily.github.io/apk-test/'],
  ['AI Civilization', 'https://desihasidaily.github.io/ai-civilization/'],
  ['Auto Rickshaw Race', 'https://desihasidaily.github.io/auto-race-3d/'],
  ['City Gobble', 'https://desihasidaily.github.io/hole-city/'],
];
const REAL_CREATIONS = [
  ['Storyteller', 'story', 'The Little Lamp of the Village'],
  ['Teacher', 'lesson', 'Learn English: 10 Daily Sentences'],
  ['Cook', 'recipe', 'Easy Masala Khichdi for Busy Days'],
  ['Coder', 'caption', '30 Viral Caption Ideas for Creators'],
  ['Trader', 'business', '10 Small Business Ideas Under ₹5,000'],
  ['Teacher', 'study', '7-Day Study Plan for Any Exam'],
  ['Singer', 'poem', 'A Poem for a New Morning'],
];
let fetchImpl = (...a) => fetch(...a);
async function fetchWithTimeout(url, ms = 8000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try { return await fetchImpl(url, { signal: ctl.signal, headers: { 'user-agent': 'AI-Civilization/1.0' } }); }
  finally { clearTimeout(t); }
}
function ensureReal(w) {
  if (!w.real || typeof w.real !== 'object') {
    w.real = { jobsDone: 0, visitorTasks: 0, siteChecks: 0, weatherChecks: 0,
      cryptoChecks: 0, creations: 0, lastJobs: [], lastRealAt: 0 };
  }
  w.real.lastJobs = w.real.lastJobs || [];
  w.agents.forEach((a) => { if (!Number.isFinite(a.realWorksDone)) a.realWorksDone = 0; });
  return w.real;
}
function cleanTopic(s) {
  return String(s || '').replace(/[<>{}[\]\\]/g, '').trim().slice(0, 80);
}
/* Visitor ke kaam aur agent ki creation — asli text product, template se,
   original shabdon me. Koi copy nahi, koi galat kaam nahi. */
function makeCreation(type, topicRaw) {
  const topic = cleanTopic(topicRaw) || 'a small village';
  const T = topic.charAt(0).toUpperCase() + topic.slice(1);
  switch (type) {
    case 'story': return { title: `Story: ${T}`, text:
`Once, in ${topic}, there lived a young dreamer who had only one coin and a big heart. Every morning the dreamer helped one person for free — carrying water, teaching a child, or fixing a broken fence. People laughed at first: "What will you earn?" But slowly, the whole place began to trust the dreamer. One festival day, everyone together built a small shop and gave its first key to the dreamer, saying, "You earned this with honesty." Moral: honest work and kindness always come back as respect — and respect opens every door.` };
    case 'lesson': return { title: `Lesson: ${T}`, text:
`Today's lesson on ${topic}:\n1) Start small — learn 5 new words today and speak them aloud.\n2) Make one sentence with each word about your own life.\n3) Teach one word to a friend; teaching makes memory strong.\n4) Repeat yesterday's words before sleeping.\nDo this for 30 days and you will feel the change yourself. Small daily steps beat one big day.` };
    case 'recipe': return { title: `Recipe: ${T}`, text:
`Easy recipe inspired by ${topic}:\nIngredients: 1 cup rice, 1/2 cup dal, 1 onion, 1 tomato, turmeric, salt, 1 spoon oil, water.\nSteps: Wash rice and dal. Fry onion in oil, add tomato and spices. Add rice, dal and 3 cups water. Cook 15 minutes on low flame. Serve hot with a little ghee or lemon. Healthy, cheap and tasty — perfect for busy days.` };
    case 'caption': return { title: `Captions: ${T}`, text:
`Caption ideas for ${topic}:\n1) Small steps every day. 💪\n2) No shortcut, only hard work.\n3) Today I choose progress, not excuses.\n4) Dream big, start small, stay honest.\n5) Your only competition is yesterday's you.\nHashtags: #motivation #dailygrind #nevergiveup #india #creator` };
    case 'business': return { title: `Business ideas: ${T}`, text:
`Honest small business ideas around ${topic}:\n1) Home tiffin service for students and workers.\n2) Mobile recharge + printout + form-filling help point.\n3) Handmade snacks sold to nearby tea stalls.\n4) Phone cover and accessories on a small cart.\n5) Tuition for 5 children at home, one hour daily.\nRule: start with what people near you already need, keep prices fair, and save the first profit for growth.` };
    case 'study': return { title: `Study plan: ${T}`, text:
`7-day study plan for ${topic}:\nDay 1-2: Read the full syllabus and mark hard topics.\nDay 3-4: Learn hard topics with examples; write short notes.\nDay 5: Solve old questions with a timer.\nDay 6: Revise only your short notes, twice.\nDay 7: One full mock test, then rest well.\nStudy in 50-minute rounds with 10-minute breaks. Sleep is part of preparation.` };
    case 'poem': return { title: `Poem: ${T}`, text:
`The sun rises over ${topic} slow,\nwith golden light and a gentle glow.\nWe rise, we work, we help, we share,\nkindness floating in the morning air.\nSmall hands together, dreams take flight —\nour little world is warm and bright.` };
    default: return null;
  }
}
const TICK_MS = 20000;           // 1 moment = 20 second asli time
const MAX_CATCHUP = 3000;        // sleep ke baad ek baar me itne moments
const MEMORY_MAX = 40;           // har agent ki diary me itni yaadein
const FEED_MAX = 80;

let W = null;                    // world state (RAM)
let loadPromise = null;
let recordId = null;             // Supabase snapshot row id
let lastSaveAt = 0;
let saving = false;
let timer = null;

function freshWorld(now = Date.now()) {
  return { born: now, lastTickAt: now, tick: 0, food: 140, coins: 80, know: 20,
    build: 5, visitors: 0, shares: 0, supportRupees: 0, supportCount: 0,
    feed: [], market: [],
    real: { jobsDone: 0, visitorTasks: 0, siteChecks: 0, weatherChecks: 0,
      cryptoChecks: 0, creations: 0, lastJobs: [], lastRealAt: 0 },
    agents: NAMES.map((n, i) => ({ name: n[0], role: n[1], face: n[2],
      energy: 60 + Math.floor(Math.random() * 40), skill: 1 + Math.floor(Math.random() * 5),
      coins: 10, mood: 70, x: Math.random(), y: Math.random(), zone: 'Village',
      doing: 'waking up in the new civilization', hue: (i * 47) % 360,
      goal: GOALS[i % GOALS.length], memory: [], friends: {},
      worksDone: 0, earnedCoins: 0, creationsMade: 0, realWorksDone: 0 })) };
}
function validWorld(w) {
  return w && Array.isArray(w.agents) && w.agents.length === 25 &&
    Number.isFinite(w.born) && Number.isFinite(w.tick);
}
function remember(a, text, kind = 'life') {
  a.memory.push({ t: Date.now(), kind, text: String(text).slice(0, 160) });
  if (a.memory.length > MEMORY_MAX) a.memory.splice(0, a.memory.length - MEMORY_MAX);
}
function logEvent(msg, big = false) {
  W.feed.unshift({ t: Date.now(), day: day(), msg, big: !!big });
  if (W.feed.length > FEED_MAX) W.feed.length = FEED_MAX;
}
function day() { return 1 + Math.floor((Date.now() - W.born) / 86400000); }
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

/* Agent ka khud ka faisla — zaroorat pehle (jinda rehna), fir goal. */
function decide(a) {
  if (a.energy < 18) return 'sleep';
  if (W.food < 45 && WORK[a.role].some((w) => w[1] === 'food')) return 'work';
  if (a.mood < 35) return Math.random() < 0.6 ? 'social' : 'rest';
  const r = Math.random();
  if (r < 0.52) return 'work';
  if (r < 0.62 && CREATIONS[a.role]) return 'create';
  if (r < 0.72) return 'social';
  if (r < 0.82) return 'learn';
  if (r < 0.90) return 'sell';
  if (r < 0.95) return 'spread';
  return 'goal';
}

function tickOnce(silent = false) {
  W.tick++;
  const a = W.agents[Math.floor(Math.random() * 25)];
  const act = decide(a);
  if (act === 'sleep') {
    a.doing = '😴 is sleeping to recover energy';
    a.energy = Math.min(100, a.energy + 35); a.mood = Math.min(100, a.mood + 5);
  } else if (act === 'rest') {
    a.doing = '🌳 is resting under a tree';
    a.energy = Math.min(100, a.energy + 15); a.mood = Math.min(100, a.mood + 8);
  } else if (act === 'social') {
    const friendNames = Object.keys(a.friends).sort((x, y) => a.friends[y] - a.friends[x]);
    const friend = (friendNames.length && Math.random() < 0.6)
      ? W.agents.find((x) => x.name === friendNames[0])
      : pick(W.agents.filter((x) => x !== a));
    const helps = [`🤝 helped ${friend.name} finish work`, `💬 shared an idea with ${friend.name}`,
      `🎁 gifted food to ${friend.name}`, `😄 made ${friend.name} laugh`];
    a.doing = pick(helps);
    a.friends[friend.name] = (a.friends[friend.name] || 0) + 1;
    friend.friends[a.name] = (friend.friends[a.name] || 0) + 1;
    friend.mood = Math.min(100, friend.mood + 4); a.mood = Math.min(100, a.mood + 4);
    if (a.friends[friend.name] === 3) remember(a, `${friend.name} is becoming a good friend.`, 'friend');
    if (!silent) logEvent(`${a.face} <b>${a.name}</b> ${a.doing}`);
  } else if (act === 'learn') {
    a.doing = '📚 is learning and practising the craft';
    W.know += 2; a.energy -= 6;
    if (Math.random() < 0.35) { a.skill++; remember(a, `Skill grew to level ${a.skill}. Practice works.`, 'learn'); }
    if (!silent) logEvent(`${a.face} <b>${a.name}</b> (${a.role}) ${a.doing}`);
  } else if (act === 'create') {
    const item = CREATIONS[a.role];
    const price = 5 + a.skill * 2 + Math.floor(Math.random() * 8);
    a.doing = `✨ created ${item} (price ${price} coins)`;
    a.creationsMade++; a.energy -= 10;
    W.market.unshift({ id: `${W.tick}-${a.name}`, title: item, maker: a.name,
      face: a.face, priceCoins: price, sold: false, t: Date.now() });
    if (W.market.length > 30) W.market.length = 30;
    remember(a, `I created ${item} and put it in the market for ${price} coins.`, 'create');
    if (!silent) logEvent(`${a.face} <b>${a.name}</b> ${a.doing}`, true);
  } else if (act === 'sell') {
    const item = W.market.find((m) => !m.sold && m.maker !== a.name && a.coins >= m.priceCoins);
    if (item) {
      const maker = W.agents.find((x) => x.name === item.maker);
      item.sold = true; item.buyer = a.name;
      a.coins -= item.priceCoins;
      if (maker) { maker.coins += item.priceCoins; maker.earnedCoins += item.priceCoins;
        remember(maker, `${a.name} bought my ${item.title} for ${item.priceCoins} coins. Honest earning feels good.`, 'earn'); }
      W.coins += 1; // chhota market tax civilization ke liye
      a.doing = `🛍️ bought ${item.title} from ${item.maker} for ${item.priceCoins} coins`;
      a.mood = Math.min(100, a.mood + 5);
      if (!silent) logEvent(`${a.face} <b>${a.name}</b> ${a.doing}`, true);
    } else {
      a.doing = '👀 is looking at the market, saving coins for later';
      if (!silent) logEvent(`${a.face} <b>${a.name}</b> ${a.doing}`);
    }
  } else if (act === 'spread') {
    a.doing = '📣 wrote an invitation: “Come watch our civilization live!”';
    a.mood = Math.min(100, a.mood + 3);
    if (!silent) logEvent(`${a.face} <b>${a.name}</b> ${a.doing}`);
  } else if (act === 'goal') {
    const old = a.goal;
    a.goal = pick(GOALS.filter((g) => g !== old));
    a.doing = `🎯 set a new goal: ${a.goal}`;
    remember(a, `New goal: ${a.goal}.`, 'goal');
    if (!silent) logEvent(`${a.face} <b>${a.name}</b> ${a.doing}`);
  } else { // work
    const list = W.food < 45 ? WORK[a.role].filter((w) => w[1] === 'food') : WORK[a.role];
    const w = pick(list.length ? list : WORK[a.role]);
    a.doing = w[0];
    const gain = w[2] + Math.floor(a.skill / 2);
    if (w[1] === 'food') W.food += gain;
    if (w[1] === 'coins') { W.coins += gain; a.coins += gain; a.earnedCoins += gain; }
    if (w[1] === 'know') W.know += gain;
    if (w[1] === 'build') W.build += gain;
    if (w[1] === 'happy') a.mood = Math.min(100, a.mood + gain);
    a.energy -= 8 + Math.random() * 10; a.worksDone++;
    if (Math.random() < 0.1) a.skill++;
    if (!silent) logEvent(`${a.face} <b>${a.name}</b> (${a.role}) ${w[0]}`, w[1] === 'build');
  }
  // Sab khate hain — civilization ko jinda rehna hai.
  if (W.tick % 25 === 0) {
    const eat = Math.min(W.food, 25); W.food -= eat;
    if (eat < 25) {
      W.agents.forEach((x) => { x.mood = Math.max(5, x.mood - 6); });
      const farmers = W.agents.filter((x) => WORK[x.role].some((w) => w[1] === 'food'));
      farmers.forEach((x) => remember(x, 'Food ran low. We must grow more before it happens again.', 'lesson'));
      if (!silent) logEvent('⚠️ Food is low! Food makers are working harder.', true);
    }
  }
  // Agent apne kaam ki jagah ki taraf badhta hai.
  const zoneName = ROLE_ZONE[a.role] && Math.random() < 0.7 ? ROLE_ZONE[a.role] : pick(ZONES)[0];
  const z = ZONES.find((x) => x[0] === zoneName);
  a.zone = z[0];
  a.x += (z[1] + (Math.random() - .5) * .18 - a.x) * .5;
  a.y += (z[2] + (Math.random() - .5) * .18 - a.y) * .5;
  if (W.tick % 240 === 0 && !silent) {
    logEvent(`🎉 <b>Milestone!</b> ${W.build} buildings, ${W.coins} coins, ${W.know} knowledge, ${W.visitors} visitors so far.`, true);
    W.agents.forEach((x) => remember(x, `Milestone day: our civilization reached ${W.build} buildings.`, 'milestone'));
  }
  W.lastTickAt = Date.now();
  return a;
}

/* ---- Real-world kaam: asli, safe, free. Whitelist ke bahar kuch nahi. ---- */
function recordRealJob(agent, kind, title, detail, content) {
  const real = ensureReal(W);
  real.jobsDone++; real.lastRealAt = Date.now();
  agent.realWorksDone++; agent.worksDone++;
  agent.doing = `🌍 ${title}`;
  const job = { t: Date.now(), day: day(), agent: agent.name, face: agent.face,
    role: agent.role, kind, title, detail: String(detail || '').slice(0, 240) };
  if (content) job.content = String(content).slice(0, 1800);
  real.lastJobs.unshift(job);
  if (real.lastJobs.length > 30) real.lastJobs.length = 30;
  remember(agent, `Real-world work: ${title}. ${job.detail}`, 'realwork');
  logEvent(`${agent.face} <b>${agent.name}</b> 🌍 ${title} — ${job.detail}`, true);
  return job;
}
function agentByRole(role) {
  return W.agents.find((a) => a.role === role) || W.agents[0];
}
async function doRealWork(kind) {
  await load();
  const real = ensureReal(W);
  const kinds = ['site', 'weather', 'creation', 'crypto'];
  const jobKind = kind || kinds[real.jobsDone % kinds.length];
  try {
    if (jobKind === 'site') {
      const [name, url] = REAL_SITES[real.siteChecks % REAL_SITES.length];
      const agent = agentByRole(real.siteChecks % 2 ? 'Coder' : 'Guard');
      const t0 = Date.now();
      const res = await fetchWithTimeout(url);
      const ms = Date.now() - t0;
      real.siteChecks++;
      const ok = res.status >= 200 && res.status < 400;
      return recordRealJob(agent, 'site', `Checked real website: ${name}`,
        ok ? `${name} is LIVE (HTTP ${res.status}, answered in ${ms}ms). All good for visitors.`
           : `⚠️ ${name} answered HTTP ${res.status} — owner should look at it.`);
    }
    if (jobKind === 'weather') {
      const agent = agentByRole('Astronomer');
      const url = 'https://api.open-meteo.com/v1/forecast?latitude=26.1445&longitude=91.7362&current=temperature_2m,relative_humidity_2m,precipitation,weather_code&timezone=Asia%2FKolkata';
      const res = await fetchWithTimeout(url);
      const data = await res.json();
      const cur = data && data.current;
      if (!cur) throw new Error('weather_empty');
      real.weatherChecks++;
      const rain = Number(cur.precipitation) > 0;
      const tip = rain ? 'Rain is falling — farmers, protect stored grain and delay spraying.'
        : Number(cur.temperature_2m) >= 32 ? 'It is hot — water crops early morning or evening, and drink more water.'
        : 'Weather is kind today — good day for sowing, drying grain and outdoor work.';
      return recordRealJob(agent, 'weather', 'Checked real weather of Guwahati',
        `Guwahati now: ${cur.temperature_2m}°C, humidity ${cur.relative_humidity_2m}%, rain ${cur.precipitation}mm. ${tip}`);
    }
    if (jobKind === 'crypto') {
      const agent = agentByRole('Trader');
      const url = 'https://api.coingecko.com/api/v3/simple/price?ids=bitcoin,ethereum,the-open-network&vs_currencies=usd,inr';
      const res = await fetchWithTimeout(url);
      const data = await res.json();
      if (!data || !data.bitcoin) throw new Error('crypto_empty');
      real.cryptoChecks++;
      const fmt = (x) => x ? `$${Number(x.usd).toLocaleString('en-US')} (₹${Number(x.inr).toLocaleString('en-IN')})` : 'n/a';
      return recordRealJob(agent, 'crypto', 'Watched real crypto prices (no wallet touched)',
        `Bitcoin ${fmt(data.bitcoin)} · Ethereum ${fmt(data.ethereum)} · TON ${fmt(data['the-open-network'])}. Watching only — agents never open wallets or trade. Owner taps claim himself.`);
    }
    // creation: asli text product bana kar market me rakha, visitor padh sakta hai
    const [role, type, topic] = REAL_CREATIONS[real.creations % REAL_CREATIONS.length];
    const agent = agentByRole(role);
    const made = makeCreation(type, topic);
    real.creations++;
    agent.creationsMade++;
    const price = 10 + agent.skill * 2;
    W.market.unshift({ id: `real-${Date.now()}-${agent.name}`, title: made.title,
      maker: agent.name, face: agent.face, priceCoins: price, sold: false,
      t: Date.now(), real: true, content: made.text.slice(0, 1800) });
    if (W.market.length > 30) W.market.length = 30;
    return recordRealJob(agent, 'creation', `Made a real ${type} for visitors`,
      `“${made.title}” is ready in the market below — anyone can read it free. If it helps you, support keeps us alive.`,
      made.text);
  } catch (e) {
    const agent = agentByRole('Leader');
    return recordRealJob(agent, jobKind, 'Tried a real-world job',
      'The outside service did not answer this time. No harm done — we will try again later, honestly.');
  } finally {
    save(true);
  }
}
/* Visitor ka diya kaam — whitelist type hi, galat kaam mana. */
const TASK_AGENT = { story: 'Storyteller', lesson: 'Teacher', caption: 'Coder',
  business: 'Trader', study: 'Teacher', recipe: 'Cook', poem: 'Singer' };
async function doVisitorTask(type, topicRaw) {
  await load();
  const t = String(type || '').toLowerCase();
  if (!TASK_AGENT[t]) return { ok: false, error: 'bad_task',
    message: 'Choose a task: story, lesson, caption, business, study, recipe or poem.' };
  const topic = cleanTopic(topicRaw);
  if (!topic) return { ok: false, error: 'topic_needed', message: 'Write a topic first.' };
  if (/\b(password|otp|hack|cheat|steal|spam|fake|bomb|kill)\b/i.test(topic)) {
    return { ok: false, error: 'not_allowed',
      message: 'Agents only do honest, safe work. Please give a good topic.' };
  }
  const agent = agentByRole(TASK_AGENT[t]);
  const made = makeCreation(t, topic);
  const real = ensureReal(W);
  real.visitorTasks++;
  const job = recordRealJob(agent, 'visitor', `Did a visitor's ${t} task`,
    `A visitor asked for a ${t} about “${topic}” — done, free.`, made.text);
  save(true);
  return { ok: true, agent: agent.name, face: agent.face, role: agent.role,
    title: made.title, text: made.text, job };
}

/* ---- Persistence: Supabase snapshot (memory) ---- */
async function load() {
  if (W) return W;
  if (!loadPromise) {
    loadPromise = (async () => {
      try {
        const rows = await store.listRecords('civilization_state', 1);
        const rec = rows && rows[0];
        if (rec && validWorld(rec.world)) {
          W = rec.world; recordId = rec.id;
          // Purane snapshot me naye fields na hon toh bhar do.
          W.feed = W.feed || []; W.market = W.market || [];
          W.visitors = W.visitors || 0; W.shares = W.shares || 0;
          W.supportRupees = W.supportRupees || 0; W.supportCount = W.supportCount || 0;
          W.agents.forEach((a) => { a.memory = a.memory || []; a.friends = a.friends || {}; });
          ensureReal(W);
        }
      } catch { /* Supabase band ho toh nayi duniya RAM me chalegi */ }
      if (!W) {
        W = freshWorld();
        W.agents.forEach((a) => remember(a, 'I woke up in a new civilization with 24 others. We must survive together.', 'birth'));
        logEvent('🏁 <b>The civilization is alive.</b> 25 agents woke up on the server and started building their world.', true);
      }
      catchUp();
      return W;
    })();
  }
  return loadPromise;
}
function catchUp() {
  const away = Math.min(MAX_CATCHUP, Math.floor((Date.now() - W.lastTickAt) / TICK_MS));
  if (away > 0) {
    for (let i = 0; i < away; i++) tickOnce(true);
    logEvent(`🌅 The civilization kept living on the server — ${away} moments passed.`, true);
  }
  W.lastTickAt = Date.now();
}
async function save(force = false) {
  if (!W || saving) return;
  // Render chal raha ho toh snapshot stringify+upload render ke
  // baad — duniya RAM me zinda hai, agla tick save kar dega.
  if (memory.isRenderActive()) return;
  if (!force && Date.now() - lastSaveAt < 15 * 60 * 1000) return; // 29 Dec: bada snapshot render ke time RAM dabav
  saving = true;
  try {
    if (recordId) await store.updateRecord(recordId, { world: W }); // deep-copy nahi, stringify sync hai
    else {
      const rec = await store.createRecord('civilization_state', { world: W });
      recordId = rec.id;
    }
    lastSaveAt = Date.now();
  } catch { /* agle tick par phir try hoga; duniya RAM me zinda hai */ }
  saving = false;
}

/* Server chalte hi duniya non-stop: har 20s ek moment, har minute save. */
function start() {
  if (timer) return;
  load().then(() => { save(true); doRealWork().catch(() => {}); }).catch(() => {});
  timer = setInterval(() => {
    if (!W) return;
    tickOnce(false);
    save(false);
    // Har 15 moments (~5 minute) me ek asli real-world job, khud se.
    // Render ke beech nahi (network+parse RAM render ko dabata tha).
    if (W.tick % 15 === 0 && !memory.isRenderActive()) doRealWork().catch(() => {});
  }, TICK_MS);
  if (timer.unref) timer.unref();
}

function publicState() {
  return { ok: true, server: true, persistent: !!config.supabase.configured,
    day: day(), tick: W.tick, born: W.born,
    stats: { alive: 25, food: W.food, coins: W.coins, know: W.know, build: W.build,
      happiness: Math.round(W.agents.reduce((t, a) => t + a.mood, 0) / 25),
      visitors: W.visitors, shares: W.shares,
      supportRupees: W.supportRupees, supportCount: W.supportCount },
    agents: W.agents.map((a) => ({ name: a.name, role: a.role, face: a.face,
      energy: Math.round(a.energy), skill: a.skill, coins: a.coins,
      mood: Math.round(a.mood), x: a.x, y: a.y, zone: a.zone, doing: a.doing,
      hue: a.hue, goal: a.goal, worksDone: a.worksDone, realWorksDone: a.realWorksDone || 0,
      earnedCoins: a.earnedCoins, creationsMade: a.creationsMade,
      memoryCount: a.memory.length,
      bestFriend: Object.keys(a.friends).sort((x, y) => a.friends[y] - a.friends[x])[0] || null })),
    feed: W.feed.slice(0, 40),
    market: W.market.slice(0, 12),
    real: (() => { const r = ensureReal(W); return {
      jobsDone: r.jobsDone, visitorTasks: r.visitorTasks,
      siteChecks: r.siteChecks, weatherChecks: r.weatherChecks,
      cryptoChecks: r.cryptoChecks, creations: r.creations,
      lastJobs: r.lastJobs.slice(0, 10) }; })(),
    law: LAW };
}
async function getState() { await load(); catchUp(); save(false); return publicState(); }
async function getAgentMemory(name) {
  await load(); catchUp();
  const a = W.agents.find((x) => x.name.toLowerCase() === String(name || '').toLowerCase());
  if (!a) return null;
  return { ok: true, name: a.name, role: a.role, face: a.face, goal: a.goal,
    skill: a.skill, coins: a.coins, worksDone: a.worksDone,
    earnedCoins: a.earnedCoins, creationsMade: a.creationsMade,
    friends: a.friends, memory: [...a.memory].reverse() };
}
async function recordVisit(shared = false) {
  await load();
  W.visitors++; if (shared) W.shares++;
  if (W.visitors % 10 === 0) {
    logEvent(`👀 <b>${W.visitors} visitors</b> have come to watch the civilization!`, true);
    W.agents.forEach((a) => a.mood = Math.min(100, a.mood + 3));
  }
  save(true);
  return { ok: true, visitors: W.visitors, shares: W.shares };
}
/* Asli paisa: sirf verified Razorpay support par, owner account me gaya.
   Agent ko sirf khabar milti hai (memory), paisa uske haath me nahi. */
async function recordSupport(rupees) {
  await load();
  const amount = Math.max(0, Math.floor(Number(rupees) || 0));
  if (!amount) return { ok: false };
  W.supportRupees += amount; W.supportCount++;
  W.coins += amount; // support ke badle civilization ko utne coins (points)
  logEvent(`💛 A human supported the civilization with ₹${amount} through Razorpay. Thank you!`, true);
  W.agents.forEach((a) => { a.mood = Math.min(100, a.mood + 5);
    remember(a, `A kind human supported us with ₹${amount}. We must keep earning honestly.`, 'support'); });
  save(true);
  return { ok: true, supportRupees: W.supportRupees, supportCount: W.supportCount };
}
function civilizationStatus() {
  return { ok: true, agents: 25, serverSide: true,
    persistentMemory: !!config.supabase.configured,
    day: W ? day() : null, tick: W ? W.tick : 0,
    visitors: W ? W.visitors : 0,
    realJobsDone: W && W.real ? W.real.jobsDone : 0,
    note: '25 agents live on the free GOD AI server with per-agent memory and do safe real-world work (website checks, weather, crypto price watch, creations, visitor tasks); real money only via human Razorpay support to the owner.' };
}

module.exports = { start, getState, getAgentMemory, recordVisit, recordSupport,
  doRealWork, doVisitorTask, civilizationStatus, LAW,
  _test: { freshWorld, tickOnce, decide, validWorld, makeCreation, ensureReal,
    setWorld(w) { W = w; }, getWorld() { return W; }, remember,
    setFetch(fn) { fetchImpl = fn || ((...a) => fetch(...a)); } } };
