const api = require("../../services/api");

const PAGE_SIZE = 20;

function formatDate(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (part) => (part < 10 ? `0${part}` : String(part));
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(
    date.getDate(),
  )} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

Page({
  data: {
    items: [],
    total: 0,
    loading: true,
    loadingMore: false,
    hasMore: false,
    error: "",
  },

  onLoad() {
    this.reload();
  },

  onPullDownRefresh() {
    this.reload().then(() => wx.stopPullDownRefresh());
  },

  onReachBottom() {
    this.loadMore();
  },

  decorate(note) {
    const concept = note.concept || {};
    return {
      ...note,
      term: concept.term || "已删除的单词卡",
      definition: concept.definition || "",
      origin: concept.book_title || concept.topic || "",
      updatedLabel: formatDate(note.updated_at),
    };
  },

  reload() {
    if (!api.hasToken()) {
      wx.reLaunch({ url: "/pages/login/index" });
      return Promise.resolve();
    }
    const requestId = (this.requestId || 0) + 1;
    this.requestId = requestId;
    this.setData({ loading: true, error: "" });
    const listTask = api.getNotes({
      targetType: "concept",
      limit: PAGE_SIZE,
      offset: 0,
    });
    const countTask = api.getNoteCounts().catch(() => null);
    return Promise.all([listTask, countTask]).then(
      ([notes, counts]) => {
        if (this.requestId !== requestId) return;
        this.setData({
          items: (notes || []).map((note) => this.decorate(note)),
          total: counts ? Number(counts.concept || 0) : (notes || []).length,
          hasMore: (notes || []).length === PAGE_SIZE,
          loading: false,
        });
      },
      (err) => {
        if (this.requestId !== requestId) return;
        if (this.handleAuthError(err)) return;
        this.setData({
          loading: false,
          error: (err && err.message) || "加载笔记失败",
        });
      },
    );
  },

  loadMore() {
    if (this.data.loading || this.data.loadingMore || !this.data.hasMore) return;
    this.setData({ loadingMore: true, error: "" });
    api.getNotes({
      targetType: "concept",
      limit: PAGE_SIZE,
      offset: this.data.items.length,
    }).then(
      (notes) => {
        const seen = new Set(this.data.items.map((item) => item.id));
        const fresh = (notes || [])
          .filter((note) => !seen.has(note.id))
          .map((note) => this.decorate(note));
        this.setData({
          items: this.data.items.concat(fresh),
          hasMore: (notes || []).length === PAGE_SIZE,
          loadingMore: false,
        });
      },
      (err) => {
        if (this.handleAuthError(err)) return;
        this.setData({
          loadingMore: false,
          error: (err && err.message) || "加载更多失败",
        });
      },
    );
  },

  handleAuthError(err) {
    if (err && err.authRequired) {
      api.clearSession();
      wx.reLaunch({ url: "/pages/login/index" });
      return true;
    }
    return false;
  },

  goCards() {
    wx.switchTab({ url: "/pages/cards/index" });
  },
});
