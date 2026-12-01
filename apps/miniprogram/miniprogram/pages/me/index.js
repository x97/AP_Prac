const api = require("../../services/api");

Page({
  data: {
    loggedIn: false,
    unfamiliarLabel: "—",
    myCardsLabel: "—",
    syncLabel: "—",
    emailLabel: "未绑定",
  },

  onShow() {
    if (typeof this.getTabBar === "function" && this.getTabBar()) {
      this.getTabBar().setData({ selected: 2 });
    }
    const signedIn = api.hasToken();
    this.setData({
      loggedIn: signedIn,
      syncLabel: signedIn ? "已开启" : "体验模式",
    });
    if (!signedIn) {
      this.setData({
        emailLabel: "未绑定",
        unfamiliarLabel: "—",
        myCardsLabel: "—",
      });
      return;
    }
    this.loadProfile();
    this.loadUnfamiliarCount();
    this.loadMyCardsCount();
  },

  loadProfile() {
    if (!api.hasToken()) return;
    const stored = getApp().globalData.user;
    if (stored) this.applyUser(stored);
    api.getMe().then(
      (res) => this.applyUser((res && res.user) || null),
      (err) => {
        if (err && err.authRequired) {
          api.clearSession();
          wx.reLaunch({ url: "/pages/login/index" });
        }
      },
    );
  },

  applyUser(user) {
    if (!user) return;
    this.setData({
      emailLabel: user.email_masked || "未绑定",
    });
  },

  onBindEmail() {
    wx.navigateTo({ url: "/pages/bind-email/index" });
  },

  loadUnfamiliarCount() {
    if (!api.hasToken()) {
      this.setData({ unfamiliarLabel: "—" });
      return;
    }
    this.setData({ unfamiliarLabel: "…" });
    api.getUnfamiliar(1, 0).then(
      (data) => {
        const total = Number(data.total || 0);
        this.setData({ unfamiliarLabel: `${total} 条` });
      },
      (err) => {
        if (err && err.authRequired) {
          api.clearSession();
          wx.reLaunch({ url: "/pages/login/index" });
          return;
        }
        this.setData({ unfamiliarLabel: "—" });
      },
    );
  },

  onUnfamiliar() {
    wx.navigateTo({ url: "/pages/unfamiliar/index" });
  },

  loadMyCardsCount() {
    if (!api.hasToken()) {
      this.setData({ myCardsLabel: "—" });
      return;
    }
    this.setData({ myCardsLabel: "…" });
    api.getMyCards().then(
      (data) => {
        this.setData({ myCardsLabel: `${Number(data.total || 0)} 张` });
      },
      (err) => {
        if (err && err.authRequired) {
          api.clearSession();
          wx.reLaunch({ url: "/pages/login/index" });
          return;
        }
        this.setData({ myCardsLabel: "—" });
      },
    );
  },

  onMyCards() {
    wx.navigateTo({ url: "/pages/my-cards/index" });
  },

  onAbout() {
    wx.showModal({
      title: "PsyPrac",
      content: "AP Psychology 记忆卡片 · psyprac.com",
      showCancel: false,
      confirmText: "知道了",
    });
  },

  onFullVersion() {
    const url = "https://www.psyprac.com";
    wx.showModal({
      title: "体验完整版",
      content: `前往网页版体验完整功能：\n${url}`,
      confirmText: "复制网址",
      cancelText: "取消",
      success: (res) => {
        if (!res.confirm) return;
        wx.setClipboardData({
          data: url,
          success: () => {
            wx.showToast({
              title: "网址已复制，请在浏览器打开",
              icon: "none",
            });
          },
        });
      },
    });
  },

  onLogin() {
    wx.navigateTo({ url: "/pages/login/index" });
  },

  onLogout() {
    api.logout().then(() => {
      wx.reLaunch({ url: "/pages/cards/index" });
    });
  },
});
