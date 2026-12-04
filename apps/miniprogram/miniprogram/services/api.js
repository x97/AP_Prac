const { API_BASE_URL, PREVIEW_LIMIT } = require("../config");
const wordbook = require("./wordbook");

const UNIT_LABEL = {
  "0": "Research Methods",
  "1": "Unit 1 · Biological Bases",
  "2": "Unit 2 · Cognition",
  "3": "Unit 3 · Development & Learning",
  "4": "Unit 4 · Social & Personality",
  "5": "Unit 5 · Mental & Physical Health",
  EM: "Research Methods",
};

const UNIT_OPTIONS = [
  { id: "methods", label: "研究方法" },
  { id: "1", label: "Unit 1" },
  { id: "2", label: "Unit 2" },
  { id: "3", label: "Unit 3" },
  { id: "4", label: "Unit 4" },
  { id: "5", label: "Unit 5" },
];

function unitMatches(apUnit, unitId) {
  if (unitId === "methods") return apUnit === "0" || apUnit === "EM";
  return String(apUnit || "") === String(unitId);
}

function absoluteAssetUrl(url) {
  if (!url) return "";
  if (/^https?:\/\//i.test(url)) return url;
  const base = API_BASE_URL.replace(/\/+$/, "");
  return `${base}${url.charAt(0) === "/" ? "" : "/"}${url}`;
}

function normalizeCard(card) {
  const unit = card.ap_unit || "";
  const unitLabel = UNIT_LABEL[unit] || "AP Psychology";
  return {
    ...card,
    origin: card.topic ? `${unitLabel} · ${card.topic}` : unitLabel,
    audio_url: absoluteAssetUrl(card.audio_url),
    definition: card.definition || "",
    quote: card.quote || "",
    showQuote: Boolean(card.definition && card.quote),
  };
}

function deviceType() {
  try {
    const info =
      typeof wx.getDeviceInfo === "function"
        ? wx.getDeviceInfo()
        : wx.getSystemInfoSync();
    const platform = String((info && info.platform) || "").toLowerCase();
    if (platform === "windows" || platform === "mac") return "desktop";
    if (String((info && info.deviceType) || "").toLowerCase() === "tablet") {
      return "tablet";
    }
    const width = Number((info && (info.screenWidth || info.windowWidth)) || 0);
    if (width >= 768) return "tablet";
    return "phone";
  } catch (e) {
    return "phone";
  }
}

function request(path, options) {
  const opts = options || {};
  const header = { "content-type": "application/json", "X-Device-Type": deviceType() };
  const token = opts.auth === false ? "" : getToken();
  if (token) header.Authorization = `Bearer ${token}`;
  Object.assign(header, opts.header || {});
  return new Promise((resolve, reject) => {
    wx.request({
      url: `${API_BASE_URL.replace(/\/+$/, "")}${path}`,
      method: opts.method || "GET",
      data: opts.data,
      header,
      timeout: opts.timeout || 15000,
      success(res) {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          resolve(res.data);
          return;
        }
        const body = res.data || {};
        const error = new Error(
          body.message ||
            (res.statusCode === 401 ? "请先登录" : `请求失败（${res.statusCode}）`),
        );
        error.statusCode = res.statusCode;
        error.code = body.code;
        error.authRequired = res.statusCode === 401;
        reject(error);
      },
      fail() {
        const error = new Error(
          "连接不到本机 API，请确认 FastAPI 已启动，并在开发者工具关闭合法域名校验。",
        );
        error.offline = true;
        reject(error);
      },
    });
  });
}

function getAppInstance() {
  try {
    return getApp();
  } catch (e) {
    return null;
  }
}

function getToken() {
  const app = getAppInstance();
  if (app && app.globalData && app.globalData.token) {
    return app.globalData.token;
  }
  try {
    return wx.getStorageSync("ap_token") || "";
  } catch (e) {
    return "";
  }
}

function setToken(token) {
  const app = getAppInstance();
  if (app && app.globalData) {
    app.globalData.token = token;
    app.globalData.loggedIn = true;
  }
  try {
    wx.setStorageSync("ap_token", token);
  } catch (e) {
    // Storage can be unavailable; globalData still carries the token.
  }
}

function clearSession() {
  const app = getAppInstance();
  if (app && app.globalData) {
    app.globalData.token = "";
    app.globalData.user = null;
    app.globalData.loggedIn = false;
  }
  try {
    wx.removeStorageSync("ap_token");
    wx.removeStorageSync("ap_user");
    wx.removeStorageSync("ap_logged_in");
  } catch (e) {
    // Storage can be unavailable.
  }
}

function hasToken() {
  return Boolean(getToken());
}

function updateStoredUser(user) {
  const app = getAppInstance();
  if (app && app.globalData) app.globalData.user = user || null;
  try {
    wx.setStorageSync("ap_user", user || null);
  } catch (e) {
    // Storage can be unavailable.
  }
}

function persistLogin(res) {
  if (!res || !res.token) {
    throw new Error("登录失败：服务端未返回 token");
  }
  setToken(res.token);
  updateStoredUser(res.user);
  const guestItems = wordbook.migrateGuest() || [];
  refreshWordbookCache(guestItems).catch(() => {});
  try {
    wx.setStorageSync("ap_logged_in", 1);
  } catch (e) {
    // Storage can be unavailable.
  }
  return res;
}

function wechatLogin() {
  return new Promise((resolve, reject) => {
    wx.login({
      success(loginRes) {
        if (!loginRes.code) {
          reject(new Error("微信登录失败，请重试"));
          return;
        }
        request("/api/v1/auth/wechat/login", {
          method: "POST",
          data: { code: loginRes.code },
          auth: false,
        }).then(
          (res) => resolve(persistLogin(res)),
          reject,
        );
      },
      fail() {
        reject(new Error("微信登录失败，请重试"));
      },
    });
  });
}

function emailLogin(email, password) {
  return request("/api/v1/auth/email/login", {
    method: "POST",
    data: { email: email, password: password },
    auth: false,
  }).then(persistLogin);
}

function sendEmailCode(email, purpose) {
  return request("/api/v1/auth/email/code", {
    method: "POST",
    data: { email: email, purpose: purpose },
    auth: false,
  });
}

function emailRegister(email, code, password) {
  return request("/api/v1/auth/email/register", {
    method: "POST",
    data: { email: email, code: code, password: password },
    auth: false,
  }).then(persistLogin);
}

function resetPassword(email, code, password) {
  return request("/api/v1/auth/email/reset-password", {
    method: "POST",
    data: { email: email, code: code, password: password },
    auth: false,
  });
}

function getMe() {
  return request("/api/v1/auth/me").then((res) => {
    updateStoredUser(res.user);
    return res;
  });
}

function sendBindEmailCode(email) {
  return request("/api/v1/me/email/code", {
    method: "POST",
    data: { email: email },
  });
}

function bindEmail(email, code, password, wordbookItems) {
  const data = { email: email, code: code };
  if (password) data.password = password;
  const items = wordbookItems || wordbook.list();
  if (items.length) data.wordbook = items.map(wordbookPayload);
  return request("/api/v1/me/email/bind", {
    method: "POST",
    data: data,
  }).then((res) => {
    updateStoredUser(res.user);
    return res;
  });
}

function bindWechat(code, password) {
  const data = { code: code };
  if (password) data.password = password;
  return request("/api/v1/auth/wechat/bind", {
    method: "POST",
    data: data,
    timeout: 4000,
  }).then((res) => {
    updateStoredUser(res.user);
    return res;
  });
}

function autoBindWechat(password) {
  // Best-effort link after email login. Never blocks or fails the login flow.
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const timer = setTimeout(() => finish(null), 2500);
    wx.login({
      success(loginRes) {
        if (!loginRes.code) {
          clearTimeout(timer);
          finish(null);
          return;
        }
        bindWechat(loginRes.code, password).then(
          (res) => {
            clearTimeout(timer);
            finish(res);
          },
          () => {
            clearTimeout(timer);
            finish(null);
          },
        );
      },
      fail() {
        clearTimeout(timer);
        finish(null);
      },
    });
  });
}

function logout() {
  return request("/api/v1/auth/logout", { method: "POST" })
    .catch(() => {})
    .then(() => clearSession());
}

function getPreview(limit, units) {
  const size = limit || PREVIEW_LIMIT;
  const parts = [`limit=${size}`];
  if (units && units.length) {
    parts.push(`units=${encodeURIComponent(units.join(","))}`);
  }
  return request(`/api/v1/flashcards/preview?${parts.join("&")}`).then((data) => ({
    cards: (data.cards || []).map(normalizeCard),
    stats: data.stats || { total: 0, due: 0, new: 0, reviewed: 0 },
    ahead: Boolean(data.ahead),
  }));
}

function getNext(units, minStars, limit, startConceptId, excludeIds, mode) {
  const parts = ["client=miniprogram"];
  if (mode) parts.push(`mode=${encodeURIComponent(mode)}`);
  if (units && units.length) {
    parts.push(`units=${encodeURIComponent(units.join(","))}`);
  }
  if (minStars) parts.push(`min_stars=${minStars}`);
  if (limit) parts.push(`limit=${limit}`);
  if (startConceptId) {
    parts.push(`start_concept_id=${encodeURIComponent(startConceptId)}`);
  }
  if (excludeIds && excludeIds.length) {
    parts.push(`exclude=${encodeURIComponent(excludeIds.join(","))}`);
  }
  const query = `?${parts.join("&")}`;
  return request(`/api/v1/flashcards/next${query}`).then((data) => {
    const cards = (data.cards || []).map(normalizeCard);
    const card = data.card ? normalizeCard(data.card) : cards[0] || null;
    return {
      ...data,
      card,
      cards: cards.length ? cards : card ? [card] : [],
    };
  });
}

function reviewCard(conceptId, rating) {
  return request(
    `/api/v1/flashcards/${encodeURIComponent(conceptId)}/review`,
    { method: "POST", data: { rating } },
  );
}

function getUnfamiliar(limit, offset) {
  const size = limit || 30;
  const start = offset || 0;
  return request(
    `/api/v1/flashcards/unfamiliar?limit=${size}&offset=${start}`,
  ).then((data) => ({
    ...data,
    cards: (data.cards || []).map(normalizeCard),
    total: Number(data.total || 0),
  }));
}

function getVocabulary(unitId, limit, offset) {
  const size = limit || 30;
  const start = offset || 0;
  const parts = [`limit=${size}`, `offset=${start}`];
  if (unitId && unitId !== "all") {
    parts.push(`unit_id=${encodeURIComponent(unitId)}`);
  }
  return request(`/api/v1/flashcards/library?${parts.join("&")}`).then(
    (data) => ({
      ...data,
      cards: (data.cards || []).map(normalizeCard),
      total: Number(data.total || 0),
      hasMore: Boolean(data.has_more),
    }),
  );
}

function getFlashcardActivity() {
  return request("/api/v1/flashcards/activity");
}

function getMyCards() {
  return request("/api/v1/flashcards/custom");
}

function createMyCard(payload) {
  return request("/api/v1/flashcards/custom", {
    method: "POST",
    data: payload,
  });
}

function updateMyCard(cardId, payload) {
  return request(`/api/v1/flashcards/custom/${encodeURIComponent(cardId)}`, {
    method: "PATCH",
    data: payload,
  });
}

function deleteMyCard(cardId) {
  return request(`/api/v1/flashcards/custom/${encodeURIComponent(cardId)}`, {
    method: "DELETE",
  });
}

function getCustomNext(limit, startId, excludeIds, mode) {
  const parts = [];
  if (limit) parts.push(`limit=${limit}`);
  if (mode) parts.push(`mode=${encodeURIComponent(mode)}`);
  if (startId) parts.push(`start_id=${encodeURIComponent(startId)}`);
  if (excludeIds && excludeIds.length) {
    parts.push(`exclude=${encodeURIComponent(excludeIds.join(","))}`);
  }
  const suffix = parts.length ? `?${parts.join("&")}` : "";
  return request(`/api/v1/flashcards/custom/next${suffix}`).then((data) => {
    const normalize = (card) =>
      card ? { ...normalizeCard(card), origin: "我的卡片", custom: true } : null;
    const cards = (data.cards || []).map(normalize);
    const card = normalize(data.card) || cards[0] || null;
    return {
      ...data,
      card,
      cards: cards.length ? cards : card ? [card] : [],
    };
  });
}

function reviewCustomCard(cardId, rating) {
  return request(
    `/api/v1/flashcards/custom/${encodeURIComponent(cardId)}/review`,
    { method: "POST", data: { rating } },
  );
}

const DEMO_CARDS = [
  {
    concept_id: "demo-correlation",
    term: "Correlation",
    ipa: "ˌkɔrəˈleɪʃən",
    definition: "relationship between two variables, not causation",
    quote: "A correlation expresses a relationship between two variables without ascribing cause.",
    ap_unit: "0",
    topic: "Correlational Method",
    stars: 5,
    weight: 92.25,
  },
  {
    concept_id: "demo-standard-deviation",
    term: "Standard deviation",
    ipa: "ˈstændərd ˌdiviˈeɪʃən",
    definition: "measures how spread out scores are",
    quote: "Standard deviation is the square root of the variance.",
    ap_unit: "0",
    topic: "Descriptive Statistics",
    stars: 5,
    weight: 87.83,
  },
  {
    concept_id: "demo-operant",
    term: "Operant conditioning",
    ipa: "ˈɑpərənt kənˈdɪʃənɪŋ",
    definition: "learning based on consequences of behavior",
    quote: "Operant conditioning is learning based on the association of consequences with one’s behaviors.",
    ap_unit: "3",
    topic: "Operant Conditioning",
    stars: 5,
    weight: 86.62,
  },
  {
    concept_id: "demo-hippocampus",
    term: "Hippocampus",
    ipa: "ˌhɪpoʊˈkæmpəs",
    definition: "brain structure important for encoding new memories",
    quote: "The hippocampus is important in encoding new memories.",
    ap_unit: "2",
    topic: "Storing Memories",
    stars: 4,
    weight: 70.78,
  },
  {
    concept_id: "demo-fae",
    term: "Fundamental attribution error",
    ipa: "ˌfəndəˈmɛnəl ˌætrɪˈbjuʃən ˈɛrər",
    definition: "overestimating dispositional factors when explaining others",
    quote: "People tend to overestimate dispositional factors and underestimate situational variables.",
    ap_unit: "4",
    topic: "Attribution Theory",
    stars: 5,
    weight: 78.17,
  },
  {
    concept_id: "demo-confirmation",
    term: "Confirmation bias",
    ipa: "ˌkɑnfərˈmeɪʃən baɪəs",
    definition: "seeking only evidence that supports our beliefs",
    quote: "We tend to look for evidence that confirms our beliefs and ignore contradictory evidence.",
    ap_unit: "2",
    topic: "Problem-Solving",
    stars: 4,
    weight: 75.79,
  },
];

function getDemoDeck(units) {
  const selected = units && units.length ? units : [];
  const cards = selected.length
    ? DEMO_CARDS.filter((card) =>
        selected.some((unit) => unitMatches(card.ap_unit, unit)),
      )
    : DEMO_CARDS;
  return {
    cards: cards.map(normalizeCard),
    stats: {
      total: cards.length,
      due: 0,
      new: cards.length,
      reviewed: 0,
    },
    ahead: false,
  };
}

function timestampMillis(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : Date.now();
}

function wordbookPayload(item) {
  return {
    concept_id: item.concept_id,
    term: item.term,
    definition: item.definition || "",
    quote: item.quote || "",
    ipa: item.ipa || null,
    audio_url: item.audio_url || null,
    origin: item.origin || null,
    ap_unit: item.ap_unit || null,
    topic: item.topic || null,
    stars: Number(item.stars || 0),
    added_at: timestampMillis(item.added_at),
  };
}

function getWordbook(limit, offset) {
  const size = limit || 20;
  const start = offset || 0;
  return request(`/api/v1/me/wordbook?limit=${size}&offset=${start}`);
}

function addWordbook(item) {
  return request("/api/v1/me/wordbook", {
    method: "POST",
    data: wordbookPayload(item),
  });
}

function removeWordbook(conceptId) {
  return request(`/api/v1/me/wordbook/${encodeURIComponent(conceptId)}`, {
    method: "DELETE",
  });
}

function syncWordbook(items) {
  return request("/api/v1/me/wordbook/sync", {
    method: "POST",
    data: { items: (items || []).map(wordbookPayload) },
  });
}

function refreshWordbookCache(extraItems) {
  if (!hasToken()) return Promise.resolve([]);
  const app = getAppInstance();
  const user = app && app.globalData ? app.globalData.user : null;
  const markKey = user && user.id ? `ap_wordbook_synced:${user.id}` : "";
  let firstSync = false;
  try {
    firstSync = Boolean(markKey) && !wx.getStorageSync(markKey);
  } catch (e) {
    firstSync = false;
  }
  const upload = [];
  const seen = new Set();
  const candidates = (firstSync ? wordbook.list() : []).concat(
    Array.isArray(extraItems) ? extraItems : [],
  );
  candidates.forEach((item) => {
    if (!item || !item.concept_id || seen.has(item.concept_id)) return;
    seen.add(item.concept_id);
    upload.push(item);
  });
  const synced = upload.length ? syncWordbook(upload) : Promise.resolve();
  return synced
    .then(() => request("/api/v1/me/wordbook?limit=1000"))
    .then((data) => {
      const items = (data && data.items) || [];
      wordbook.replace(items);
      try {
        if (markKey) wx.setStorageSync(markKey, 1);
      } catch (e) {
        // Storage can be unavailable.
      }
      return items;
    });
}

function getNotes(params) {
  const opts = params || {};
  const parts = [];
  if (opts.targetType) parts.push(`target_type=${encodeURIComponent(opts.targetType)}`);
  if (opts.targetId) parts.push(`target_id=${encodeURIComponent(opts.targetId)}`);
  if (opts.q) parts.push(`q=${encodeURIComponent(opts.q)}`);
  if (opts.withContext === false) parts.push("with_context=false");
  parts.push(`limit=${opts.limit || 20}`);
  parts.push(`offset=${opts.offset || 0}`);
  return request(`/api/v1/me/notes?${parts.join("&")}`);
}

function getNoteCounts() {
  return request("/api/v1/me/notes/counts");
}

function getNoteMap(targetType) {
  return request(
    `/api/v1/me/notes/map?target_type=${encodeURIComponent(targetType || "concept")}`,
  );
}

function saveNote(targetType, targetId, content) {
  return request("/api/v1/me/notes", {
    method: "POST",
    data: {
      target_type: targetType,
      target_id: targetId,
      content,
    },
  });
}

function deleteNote(noteId) {
  return request(`/api/v1/me/notes/${encodeURIComponent(noteId)}`, {
    method: "DELETE",
  });
}

module.exports = {
  getPreview,
  getNext,
  reviewCard,
  getUnfamiliar,
  getVocabulary,
  getFlashcardActivity,
  getMyCards,
  createMyCard,
  updateMyCard,
  deleteMyCard,
  getCustomNext,
  reviewCustomCard,
  getDemoDeck,
  normalizeCard,
  absoluteAssetUrl,
  UNIT_OPTIONS,
  unitMatches,
  wechatLogin,
  emailLogin,
  sendEmailCode,
  emailRegister,
  resetPassword,
  getMe,
  sendBindEmailCode,
  bindEmail,
  bindWechat,
  autoBindWechat,
  logout,
  getToken,
  setToken,
  clearSession,
  hasToken,
  getWordbook,
  addWordbook,
  removeWordbook,
  syncWordbook,
  refreshWordbookCache,
  getNotes,
  getNoteMap,
  getNoteCounts,
  saveNote,
  deleteNote,
};
