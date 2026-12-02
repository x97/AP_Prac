const api = require("../../services/api");
const share = require("../../services/share");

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
    noteOpen: false,
    editing: null,
    noteDraft: "",
    noteSaving: false,
    keyboardHeight: 0,
    noteEditing: false,
  },

  onLoad() {
    share.enable();
    this.keyboardHandler = (res) => this.onKeyboardHeightChange(res);
    if (wx.onKeyboardHeightChange) {
      wx.onKeyboardHeightChange(this.keyboardHandler);
    }
    this.reload();
  },

  onUnload() {
    if (this.keyboardHandler && wx.offKeyboardHeightChange) {
      wx.offKeyboardHeightChange(this.keyboardHandler);
    }
  },

  onKeyboardHeightChange(event) {
    const height = Math.max(0, Number((event && event.height) || 0));
    this.setData({
      keyboardHeight: height,
      noteEditing: height > 0 ? this.data.noteEditing : false,
    });
  },

  onNoteFocus() {
    this.setData({ noteEditing: true });
  },

  onNoteBlur() {
    this.setData({ noteEditing: false, keyboardHeight: 0 });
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

  openNote(event) {
    const id = event.currentTarget.dataset.id;
    const note = this.data.items.find((item) => item.id === id);
    if (!note) return;
    this.setData({
      noteOpen: true,
      editing: note,
      noteDraft: note.content || "",
      noteSaving: false,
      noteEditing: false,
      keyboardHeight: 0,
    });
  },

  closeNote() {
    if (this.data.noteSaving) return;
    if (wx.hideKeyboard) wx.hideKeyboard({ fail() {} });
    this.setData({
      noteOpen: false,
      editing: null,
      noteDraft: "",
      keyboardHeight: 0,
      noteEditing: false,
    });
  },

  noop() {},

  onNoteInput(event) {
    this.setData({ noteDraft: event.detail.value });
  },

  saveNote() {
    const note = this.data.editing;
    if (!note || this.data.noteSaving) return;
    const content = (this.data.noteDraft || "").trim();
    if (!content) {
      this.setData({ noteSaving: true });
      api.deleteNote(note.id).then(
        () => {
          const items = this.data.items.filter((item) => item.id !== note.id);
          if (wx.hideKeyboard) wx.hideKeyboard({ fail() {} });
          this.setData({
            items,
            total: Math.max(0, this.data.total - 1),
            noteOpen: false,
            editing: null,
            noteDraft: "",
            noteSaving: false,
            keyboardHeight: 0,
            noteEditing: false,
          });
          wx.showToast({ title: "笔记已删除", icon: "none" });
        },
        (err) => {
          this.setData({ noteSaving: false });
          wx.showToast({
            title: (err && err.message) || "删除笔记失败",
            icon: "none",
          });
        },
      );
      return;
    }
    this.setData({ noteSaving: true });
    api.saveNote("concept", note.target_id, content).then(
      (res) => {
        const updated = this.decorate({
          ...note,
          content: res.content,
          updated_at: res.updated_at,
        });
        if (wx.hideKeyboard) wx.hideKeyboard({ fail() {} });
        this.setData({
          items: this.data.items.map((item) =>
            item.id === note.id ? updated : item,
          ),
          noteOpen: false,
          editing: null,
          noteDraft: "",
          noteSaving: false,
          keyboardHeight: 0,
          noteEditing: false,
        });
        wx.showToast({ title: "笔记已保存", icon: "none" });
      },
      (err) => {
        this.setData({ noteSaving: false });
        wx.showToast({
          title: (err && err.message) || "保存笔记失败",
          icon: "none",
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

  onShareAppMessage() {
    return share.appMessage();
  },

  onShareTimeline() {
    return share.timeline();
  },
});
