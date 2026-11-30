const wordbook = require("../../services/wordbook");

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
  },

  onShow() {
    if (typeof this.getTabBar === "function" && this.getTabBar()) {
      this.getTabBar().setData({ selected: 1 });
    }
    if (!getApp().globalData.loggedIn) {
      wx.reLaunch({ url: "/pages/login/index" });
      return;
    }
    this.reload();
  },

  reload() {
    const items = wordbook.list().map((item) => ({
      ...item,
      addedLabel: formatDate(item.added_at),
    }));
    this.setData({ items, count: items.length });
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
        this.reload();
        wx.showToast({ title: "已移除", icon: "none" });
      },
    });
  },

  goCards() {
    wx.switchTab({ url: "/pages/cards/index" });
  },
});
