const api = require("../../services/api");
const share = require("../../services/share");

function cardStatus(card) {
  if (!card.seen_count) return "新卡";
  if (card.next_due_at && new Date(card.next_due_at).getTime() <= Date.now()) {
    return "到期";
  }
  return `第 ${card.box || 0} 盒`;
}

Page({
  data: {
    loading: true,
    error: "",
    cards: [],
    total: 0,
    limit: 200,
    atLimit: false,
  },

  onShow() {
    share.enable();
    if (!getApp().globalData.loggedIn) {
      wx.reLaunch({ url: "/pages/login/index" });
      return;
    }
    this.load();
  },

  onPullDownRefresh() {
    this.load().then(() => wx.stopPullDownRefresh());
  },

  load() {
    if (!api.hasToken()) {
      this.setData({ loading: false });
      return Promise.resolve();
    }
    this.setData({ loading: true, error: "" });
    return api.getMyCards().then(
      (data) => {
        const cards = (data.cards || []).map((card) => ({
          ...card,
          statusLabel: cardStatus(card),
          metaLabel:
            card.seen_count > 0
              ? `认识 ${card.known_count} 次 · 已复习 ${card.seen_count} 次`
              : "尚未复习",
        }));
        const total = Number(data.total || 0);
        const limit = Number(data.limit || 200);
        this.setData({
          cards,
          total,
          limit,
          atLimit: total >= limit,
          loading: false,
        });
      },
      (err) => {
        if (err && err.authRequired) {
          api.clearSession();
          wx.reLaunch({ url: "/pages/login/index" });
          return;
        }
        this.setData({
          loading: false,
          error: (err && err.message) || "加载卡片失败",
        });
      },
    );
  },

  openNew() {
    wx.navigateTo({ url: "/pages/my-cards/edit/index" });
  },

  openEdit(event) {
    const id = event.currentTarget.dataset.id;
    const card = this.data.cards.find((item) => item.id === id);
    if (!card) return;
    wx.navigateTo({
      url: `/pages/my-cards/edit/index?id=${encodeURIComponent(id)}`,
      success: (res) => {
        if (res.eventChannel) res.eventChannel.emit("card", card);
      },
    });
  },

  remove(event) {
    const id = event.currentTarget.dataset.id;
    const card = this.data.cards.find((item) => item.id === id);
    if (!card) return;
    wx.showModal({
      title: "删除卡片",
      content: `确定删除「${card.term}」？复习进度也会一起删除。`,
      confirmText: "删除",
      confirmColor: "#b42318",
      success: (res) => {
        if (!res.confirm) return;
        api.deleteMyCard(id).then(
          () => {
            wx.showToast({ title: "已删除", icon: "none" });
            this.load();
          },
          (err) => {
            wx.showToast({
              title: (err && err.message) || "删除失败",
              icon: "none",
            });
          },
        );
      },
    });
  },

  startStudy() {
    if (!this.data.total) {
      wx.showToast({ title: "还没有卡片", icon: "none" });
      return;
    }
    wx.navigateTo({ url: "/pages/study/index?mode=custom" });
  },

  onShareAppMessage() {
    return share.appMessage();
  },

  onShareTimeline() {
    return share.timeline();
  },
});
