const api = require("../../services/api");
const { OFFICIAL_ACCOUNT_ID } = require("../../config");

Page({
  data: {
    loggedIn: false,
    nickname: "",
    heroSub: "AP Psychology 记忆卡片",
    streakDays: 0,
    unfamiliarLabel: "—",
    myCardsLabel: "—",
    notesLabel: "—",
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
        nickname: "",
        heroSub: "AP Psychology 记忆卡片",
        streakDays: 0,
        emailLabel: "未绑定",
        unfamiliarLabel: "—",
        myCardsLabel: "—",
        notesLabel: "—",
      });
      return;
    }
    this.loadProfile();
    this.loadActivity();
    this.loadUnfamiliarCount();
    this.loadMyCardsCount();
    this.loadNotesCount();
  },

  loadActivity() {
    if (!api.hasToken()) return;
    api.getFlashcardActivity().then(
      (data) => {
        this.setData({ streakDays: Number((data && data.streak_days) || 0) });
      },
      (err) => {
        if (err && err.authRequired) {
          api.clearSession();
          wx.reLaunch({ url: "/pages/login/index" });
        }
      },
    );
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
    const nickname = String(user.nickname || "").trim();
    const maskedEmail = String(user.email_masked || "").trim();
    this.setData({
      nickname,
      heroSub: maskedEmail || "微信账号",
      emailLabel: maskedEmail || "未绑定",
    });
  },

  onCalendar() {
    if (!api.hasToken()) {
      this.onLogin();
      return;
    }
    wx.navigateTo({ url: "/pages/calendar/index" });
  },

  onOfficialAccount() {
    if (typeof wx.openOfficialAccountProfile === "function") {
      wx.openOfficialAccountProfile({
        username: OFFICIAL_ACCOUNT_ID,
        fail: () => this.copyOfficialAccount(),
      });
      return;
    }
    this.copyOfficialAccount();
  },

  copyOfficialAccount() {
    wx.showModal({
      title: "关注公众号",
      content: `公众号 ID：${OFFICIAL_ACCOUNT_ID}\n\n复制后可在微信搜索并关注。`,
      confirmText: "复制 ID",
      cancelText: "取消",
      success: (res) => {
        if (!res.confirm) return;
        wx.setClipboardData({
          data: OFFICIAL_ACCOUNT_ID,
          success: () => {
            wx.showToast({ title: "公众号 ID 已复制", icon: "none" });
          },
        });
      },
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

  loadNotesCount() {
    if (!api.hasToken()) {
      this.setData({ notesLabel: "—" });
      return;
    }
    this.setData({ notesLabel: "…" });
    api.getNoteCounts().then(
      (data) => {
        this.setData({ notesLabel: `${Number(data.concept || 0)} 条` });
      },
      (err) => {
        if (err && err.authRequired) {
          api.clearSession();
          wx.reLaunch({ url: "/pages/login/index" });
          return;
        }
        this.setData({ notesLabel: "—" });
      },
    );
  },

  onNotes() {
    wx.navigateTo({ url: "/pages/notes/index" });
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
      content: `在浏览器打开网页版：\n${url}\n\n点击「复制链接」后粘贴访问。`,
      confirmText: "复制链接",
      cancelText: "取消",
      success: (res) => {
        if (!res.confirm) return;
        wx.setClipboardData({
          data: url,
          success: () => {
            wx.showToast({
              title: "链接已复制，请在浏览器打开",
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
