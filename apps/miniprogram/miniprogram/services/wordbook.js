function timestampValue(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function storageKey() {
  const app = getApp();
  let user = app && app.globalData ? app.globalData.user : null;
  if (!user) {
    try {
      user = wx.getStorageSync("ap_user") || null;
    } catch (e) {
      user = null;
    }
  }
  return `ap_wordbook:${(user && user.id) || "guest"}`;
}

function read() {
  try {
    const value = wx.getStorageSync(storageKey());
    return Array.isArray(value) ? value : [];
  } catch (e) {
    return [];
  }
}

function write(items) {
  try {
    wx.setStorageSync(storageKey(), items);
  } catch (e) {
    // Storage can be unavailable; the toast still tells the user.
  }
}

function replace(items) {
  write(Array.isArray(items) ? items : []);
}

function list() {
  return read();
}

function has(conceptId) {
  return read().some((item) => item.concept_id === conceptId);
}

function add(card) {
  if (!card || !card.concept_id) return false;
  const items = read().filter((item) => item.concept_id !== card.concept_id);
  items.unshift({
    concept_id: card.concept_id,
    term: card.term || "",
    definition: card.definition || "",
    quote: card.quote || "",
    ipa: card.ipa || "",
    audio_url: card.audio_url || "",
    origin: card.origin || "",
    ap_unit: card.ap_unit || "",
    topic: card.topic || "",
    stars: Number(card.stars || 0),
    added_at: Date.now(),
  });
  write(items);
  return true;
}

function remove(conceptId) {
  const items = read().filter((item) => item.concept_id !== conceptId);
  write(items);
  return items;
}

function migrateGuest() {
  // Guest entries are treated as a local outbox. The account's existing
  // entries win when both sides contain the same concept; guest-only entries
  // are merged in without deleting account data.
  const app = getApp();
  const user = app && app.globalData ? app.globalData.user : null;
  if (!user || !user.id) return;
  let guest = [];
  let current = [];
  try {
    guest = wx.getStorageSync("ap_wordbook:guest");
    current = wx.getStorageSync(`ap_wordbook:${user.id}`);
  } catch (e) {
    return;
  }
  if (!Array.isArray(guest) || !guest.length) return [];
  const existing = Array.isArray(current) ? current : [];
  const seen = new Set(existing.map((item) => item && item.concept_id));
  const additions = guest.filter(
    (item) => item && item.concept_id && !seen.has(item.concept_id),
  );
  const merged = existing
    .concat(additions)
    .sort((a, b) => timestampValue(b.added_at) - timestampValue(a.added_at));
  try {
    wx.setStorageSync(`ap_wordbook:${user.id}`, merged);
    wx.removeStorageSync("ap_wordbook:guest");
  } catch (e) {
    // Storage can be unavailable.
  }
  return additions;
}

module.exports = {
  list,
  has,
  add,
  remove,
  replace,
  migrateGuest,
};
