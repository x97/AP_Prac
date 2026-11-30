const api = require("../../../services/api");

Page({
  data: {
    cardId: "",
    term: "",
    shortMeaning: "",
    detailMeaning: "",
    saving: false,
    error: "",
  },

  onLoad(options) {
    const cardId = options && options.id ? decodeURIComponent(options.id) : "";
    this.cardId = cardId;
    this.setData({ cardId });
    if (!cardId) return;

    const channel =
      typeof this.getOpenerEventChannel === "function"
        ? this.getOpenerEventChannel()
        : null;
    if (channel && channel.on) {
      channel.on("card", (card) => this.fill(card));
    }
    // Fallback when the page is reopened without the event payload.
    setTimeout(() => {
      if (!this.data.term) this.loadCard(cardId);
    }, 300);
  },

  loadCard(cardId) {
    api.getMyCards().then(
      (data) => {
        const card = (data.cards || []).find((item) => item.id === cardId);
        if (card) this.fill(card);
      },
      () => {},
    );
  },

  fill(card) {
    this.setData({
      term: card.term || "",
      shortMeaning: card.short_meaning || "",
      detailMeaning: card.detail_meaning || "",
      error: "",
    });
  },

  onInput(event) {
    const field = event.currentTarget.dataset.field;
    this.setData({ [field]: event.detail.value, error: "" });
  },

  save() {
    if (this.data.saving) return;
    const term = this.data.term.trim();
    const shortMeaning = this.data.shortMeaning.trim();
    if (!term || !shortMeaning) {
      this.setData({ error: "术语和简短含义不能为空" });
      return;
    }
    const payload = {
      term,
      short_meaning: shortMeaning,
      detail_meaning: this.data.detailMeaning.trim(),
    };
    this.setData({ saving: true, error: "" });
    const task = this.cardId
      ? api.updateMyCard(this.cardId, payload)
      : api.createMyCard(payload);
    task.then(
      () => {
        wx.showToast({
          title: this.cardId ? "已保存" : "已创建",
          icon: "success",
        });
        setTimeout(() => wx.navigateBack({ delta: 1 }), 400);
      },
      (err) => {
        this.setData({
          saving: false,
          error: (err && err.message) || "保存失败",
        });
      },
    );
  },

  cancel() {
    if (this.data.saving) return;
    wx.navigateBack({ delta: 1 });
  },
});
