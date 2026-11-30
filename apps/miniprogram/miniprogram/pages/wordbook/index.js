const api = require("../../services/api");
const wordbook = require("../../services/wordbook");

const PAGE_SIZE = 10;

function formatDate(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (part) => (part < 10 ? `0${part}` : String(part));
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(
    date.getDate(),
  )}`;
}

Page({
  data: {
    items: [],
    count: 0,
    hasMore: false,
    guest: false,
  },

  onShow() {
    if (typeof this.getTabBar === "function" && this.getTabBar()) {
      this.getTabBar().setData({ selected: 1 });
    }
    this.setData({ guest: !api.hasToken() });
    this.reload();
  },

  onPullDownRefresh() {
    this.reload();
    wx.stopPullDownRefresh();
  },

  onReachBottom() {
    this.loadMore();
  },

  allItems() {
    if (!this.expanded) this.expanded = {};
    return wordbook.list().map((item) => {
      const definition = (item.definition || "").trim();
      const quote = (item.quote || "").trim();
      const showQuote = Boolean(quote && quote !== definition);
      return {
        ...item,
        addedLabel: formatDate(item.added_at),
        showQuote,
        hasMore: Boolean(showQuote || item.origin),
        expanded: Boolean(this.expanded[item.concept_id]),
      };
    });
  },

  renderLoaded() {
    const all = this.allItems();
    const loaded = Math.min(this.loadedCount || PAGE_SIZE, all.length);
    this.setData({
      items: all.slice(0, loaded),
      count: all.length,
      hasMore: loaded < all.length,
    });
  },

  reload() {
    this.loadedCount = PAGE_SIZE;
    this.renderLoaded();
  },

  loadMore() {
    if (!this.data.hasMore) return;
    this.loadedCount = (this.loadedCount || PAGE_SIZE) + PAGE_SIZE;
    this.renderLoaded();
  },

  toggleExpand(event) {
    const id = event.currentTarget.dataset.id;
    if (!this.expanded) this.expanded = {};
    this.expanded[id] = !this.expanded[id];
    this.renderLoaded();
  },

  remove(event) {
    const id = event.currentTarget.dataset.id;
    const term = event.currentTarget.dataset.term || "这张卡片";
    wx.showModal({
      title: "移出生词本",
      content: `确定移除「${term}」？`,
      confirmText: "移除",
      success: (res) => {
        if (!res.confirm) return;
        wordbook.remove(id);
        if (this.expanded) delete this.expanded[id];
        this.renderLoaded();
        wx.showToast({ title: "已移除", icon: "none" });
      },
    });
  },

  goCards() {
    wx.switchTab({ url: "/pages/cards/index" });
  },

  onLogin() {
    wx.navigateTo({ url: "/pages/login/index" });
  },
});
