const api = require("../../services/api");
const share = require("../../services/share");
const wordbook = require("../../services/wordbook");

const PAGE_SIZE = 10;
const SERVER_PAGE_SIZE = 20;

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
    server: false,
    loading: false,
  },

  onShow() {
    share.enable();
    if (typeof this.getTabBar === "function" && this.getTabBar()) {
      this.getTabBar().setData({ selected: 1 });
    }
    const signedIn = api.hasToken();
    this.setData({ guest: !signedIn, server: signedIn });
    if (signedIn) {
      this.loadServer(true);
    } else {
      this.reload();
    }
  },

  onPullDownRefresh() {
    const task = this.data.server ? this.loadServer(true) : Promise.resolve(this.reload());
    task.then(() => wx.stopPullDownRefresh());
  },

  onReachBottom() {
    if (this.data.server) {
      this.loadMoreServer();
      return;
    }
    this.loadMore();
  },

  decorate(item) {
    const definition = (item.definition || "").trim();
    const quote = (item.quote || "").trim();
    const showQuote = Boolean(quote && quote !== definition);
    return {
      ...item,
      addedLabel: formatDate(item.added_at),
      showQuote,
      hasMore: Boolean(showQuote || item.origin),
      expanded: Boolean(this.expanded && this.expanded[item.concept_id]),
    };
  },

  allItems() {
    if (!this.expanded) this.expanded = {};
    return wordbook.list().map((item) => this.decorate(item));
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

  loadServer(reset) {
    if (this.data.loading) return Promise.resolve();
    const offset = reset ? 0 : this.data.items.length;
    this.setData({ loading: true });
    return api.getWordbook(SERVER_PAGE_SIZE, offset).then(
      (data) => {
        const incoming = (data.items || []).map((item) => this.decorate(item));
        let items = incoming;
        if (!reset) {
          const seen = new Set(this.data.items.map((item) => item.concept_id));
          items = this.data.items.concat(
            incoming.filter((item) => !seen.has(item.concept_id)),
          );
        }
        this.setData({
          items,
          count: Number(data.total || 0),
          hasMore: Boolean(data.has_more),
          loading: false,
        });
      },
      (err) => {
        this.setData({ loading: false });
        if (err && err.authRequired) {
          api.clearSession();
          this.setData({ guest: true, server: false });
          this.reload();
          return;
        }
        wx.showToast({
          title: (err && err.message) || "加载生词本失败",
          icon: "none",
        });
      },
    );
  },

  loadMoreServer() {
    if (this.data.loading || !this.data.hasMore) return;
    this.loadServer(false);
  },

  toggleExpand(event) {
    const id = event.currentTarget.dataset.id;
    if (!this.expanded) this.expanded = {};
    this.expanded[id] = !this.expanded[id];
    if (this.data.server) {
      this.setData({
        items: this.data.items.map((item) =>
          item.concept_id === id
            ? { ...item, expanded: Boolean(this.expanded[id]) }
            : item,
        ),
      });
      return;
    }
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
        if (this.data.server) {
          api.removeWordbook(id).then(
            () => {
              wordbook.remove(id);
              if (this.expanded) delete this.expanded[id];
              this.setData({
                items: this.data.items.filter((item) => item.concept_id !== id),
                count: Math.max(0, this.data.count - 1),
              });
              wx.showToast({ title: "已移除", icon: "none" });
            },
            (err) => {
              wx.showToast({
                title: (err && err.message) || "移除失败",
                icon: "none",
              });
            },
          );
          return;
        }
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

  onShareAppMessage() {
    return share.appMessage();
  },

  onShareTimeline() {
    return share.timeline();
  },
});
