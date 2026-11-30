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

module.exports = {
  list,
  has,
  add,
  remove,
};
