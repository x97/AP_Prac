const api = require("../../services/api");
const share = require("../../services/share");
const wordbook = require("../../services/wordbook");

const PAGE_SIZE = 30;
const UNIT_FILTERS = [
  { id: "all", label: "全部" },
  ...api.UNIT_OPTIONS.map((unit) => ({ id: unit.id, label: unit.label })),
];

function unitLabel(unitId) {
  const match = UNIT_FILTERS.find((unit) => unit.id === unitId);
  return match ? match.label : "全部";
}

Page({
  data: {
    loading: true,
    loadingMore: false,
    error: "",
    cards: [],
    card: null,
    index: 0,
    total: 0,
    hasMore: false,
    unitId: "all",
    unitLabel: "全部",
    unitFilters: UNIT_FILTERS,
    flipped: false,
    inWordbook: false,
    audioPlaying: false,
    cardDragX: 0,
    cardDragging: false,
  },

  onLoad() {
    share.enable();
    this.nextOffset = 0;
    this.touch = null;
    this.windowWidth = 375;
    try {
      const info =
        typeof wx.getWindowInfo === "function"
          ? wx.getWindowInfo()
          : wx.getSystemInfoSync();
      this.windowWidth = Number((info && info.windowWidth) || 375);
    } catch (e) {
      // Keep the default width when device info is unavailable.
    }
    this.load(true);
  },

  onShow() {
    if (!api.hasToken()) {
      wx.reLaunch({ url: "/pages/login/index" });
      return;
    }
    if (this.data.card) {
      this.setData({
        inWordbook: wordbook.has(this.data.card.concept_id),
      });
    }
  },

  onHide() {
    this.stopAudio();
  },

  onUnload() {
    this.destroyAudio();
  },

  load(reset) {
    if (!api.hasToken()) {
      wx.reLaunch({ url: "/pages/login/index" });
      return Promise.resolve();
    }
    if (!reset && (this.data.loading || this.data.loadingMore)) {
      return Promise.resolve();
    }
    const unitId = this.data.unitId;
    if (reset) {
      this.nextOffset = 0;
      this.setData({
        loading: true,
        loadingMore: false,
        error: "",
        cards: [],
        card: null,
        index: 0,
        total: 0,
        hasMore: false,
        flipped: false,
        inWordbook: false,
        cardDragX: 0,
        cardDragging: false,
      });
    } else {
      this.setData({ loadingMore: true, error: "" });
    }
    return api.getVocabulary(unitId, PAGE_SIZE, this.nextOffset).then(
      (data) => {
        if (unitId !== this.data.unitId) return;
        const incoming = data.cards || [];
        let cards = incoming;
        if (!reset) {
          const seen = new Set(
            this.data.cards.map((item) => item.concept_id),
          );
          cards = this.data.cards.concat(
            incoming.filter((item) => !seen.has(item.concept_id)),
          );
        }
        this.nextOffset =
          Number(data.offset || 0) + Number(data.limit || PAGE_SIZE);
        const index = reset ? 0 : this.data.index;
        const card = cards[index] || cards[0] || null;
        const nextIndex = card ? cards.indexOf(card) : 0;
        this.setData({
          cards,
          card,
          index: nextIndex,
          total: Number(data.total || 0),
          hasMore: Boolean(data.hasMore),
          loading: false,
          loadingMore: false,
          flipped: false,
          inWordbook: card ? wordbook.has(card.concept_id) : false,
          error: "",
        });
      },
      (err) => {
        if (err && err.authRequired) {
          api.clearSession();
          wx.reLaunch({ url: "/pages/login/index" });
          return;
        }
        const message = (err && err.message) || "加载词汇库失败";
        this.setData({
          loading: false,
          loadingMore: false,
          error: message,
        });
        if (!reset && !this.data.cards.length) {
          wx.showToast({ title: message, icon: "none" });
        }
      },
    );
  },

  selectUnit(event) {
    const unitId = event.currentTarget.dataset.id || "all";
    if (unitId === this.data.unitId) return;
    this.setData({
      unitId,
      unitLabel: unitLabel(unitId),
      flipped: false,
    });
    this.load(true);
  },

  showIndex(index) {
    const cards = this.data.cards;
    if (index < 0) {
      wx.showToast({ title: "已经是第一张", icon: "none" });
      return;
    }
    if (index >= cards.length) {
      if (this.data.hasMore && !this.data.loadingMore) {
        this.load(false).then(() => {
          if (index < this.data.cards.length) this.showIndex(index);
          else if (!this.data.hasMore) {
            wx.showToast({ title: "已经是最后一张", icon: "none" });
          }
        });
      } else if (!this.data.hasMore) {
        wx.showToast({ title: "已经是最后一张", icon: "none" });
      }
      return;
    }
    const card = cards[index];
    this.stopAudio();
    this.setData({
      index,
      card,
      flipped: false,
      inWordbook: wordbook.has(card.concept_id),
      cardDragX: 0,
      cardDragging: false,
    });
  },

  nextCard() {
    this.showIndex(this.data.index + 1);
  },

  prevCard() {
    this.showIndex(this.data.index - 1);
  },

  flip() {
    if (!this.data.card) return;
    this.setData({ flipped: !this.data.flipped });
  },

  onTouchStart(event) {
    const touch = event.touches && event.touches[0];
    if (!touch) return;
    this.touch = {
      x: touch.clientX,
      y: touch.clientY,
      at: Date.now(),
      direction: 0,
    };
    this.setData({ cardDragging: true });
  },

  onTouchMove(event) {
    const start = this.touch;
    const touch = event.touches && event.touches[0];
    if (!start || !touch) return;
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    if (Math.abs(dx) < 12 || Math.abs(dx) < Math.abs(dy) * 1.2) return;
    if (!start.direction) start.direction = dx < 0 ? -1 : 1;
    const limit = Math.min(120, Math.max(60, this.windowWidth * 0.28));
    this.setData({
      cardDragX: Math.max(-limit, Math.min(limit, dx)),
    });
  },

  onTouchEnd(event) {
    const start = this.touch;
    this.touch = null;
    this.setData({ cardDragX: 0, cardDragging: false });
    if (!start) return;
    const touch = event.changedTouches && event.changedTouches[0];
    if (!touch) return;
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    const threshold = Math.max(56, Math.min(80, this.windowWidth * 0.18));
    if (
      Date.now() - start.at > 900 ||
      Math.abs(dx) < threshold ||
      Math.abs(dx) < Math.abs(dy) * 1.2
    ) {
      return;
    }
    if (dx < 0) this.nextCard();
    else this.prevCard();
  },

  onTouchCancel() {
    this.touch = null;
    this.setData({ cardDragX: 0, cardDragging: false });
  },

  toggleWordbook() {
    const card = this.data.card;
    if (!card) return;
    if (wordbook.has(card.concept_id)) {
      wordbook.remove(card.concept_id);
      this.setData({ inWordbook: false });
      if (api.hasToken()) api.removeWordbook(card.concept_id).catch(() => {});
      wx.showToast({ title: "已移出生词本", icon: "none" });
      return;
    }
    wordbook.add(card);
    this.setData({ inWordbook: true });
    if (api.hasToken()) api.addWordbook(card).catch(() => {});
    wx.showToast({ title: "已加入生词本", icon: "none" });
  },

  playAudio() {
    const card = this.data.card;
    if (!card) return;
    if (!card.audio_url) {
      wx.showToast({ title: "这张卡暂无发音", icon: "none" });
      return;
    }
    this.destroyAudio();
    if (typeof wx.setInnerAudioOption === "function") {
      wx.setInnerAudioOption({
        obeyMuteSwitch: false,
        fail() {},
      });
    }
    const audio = wx.createInnerAudioContext();
    this.audio = audio;
    audio.obeyMuteSwitch = false;
    audio.src = card.audio_url;
    audio.onPlay(() => this.setData({ audioPlaying: true }));
    audio.onEnded(() => this.setData({ audioPlaying: false }));
    audio.onStop(() => this.setData({ audioPlaying: false }));
    audio.onError(() => {
      this.setData({ audioPlaying: false });
      wx.showToast({
        title: "音频加载失败，请检查网络后重试",
        icon: "none",
      });
    });
    audio.play();
  },

  stopAudio() {
    if (!this.audio) return;
    this.audio.stop();
    this.setData({ audioPlaying: false });
  },

  destroyAudio() {
    if (!this.audio) return;
    this.audio.stop();
    this.audio.destroy();
    this.audio = null;
  },

  retry() {
    this.load(true);
  },

  onShareAppMessage() {
    return share.appMessage();
  },

  onShareTimeline() {
    return share.timeline();
  },
});
