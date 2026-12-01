const api = require("../../services/api");
const wordbook = require("../../services/wordbook");

const app = getApp();

const EMPTY_QUEUE = {
  due: 0,
  new_today: 0,
  new_limit: 0,
  new_remaining: 0,
  new_limit_reached: false,
  unlimited: false,
  reviewed_today: 0,
  total: 0,
  caught_up: false,
  next_due_at: null,
};

Page({
  data: {
    loading: true,
    error: "",
    offline: false,
    card: null,
    queue: { ...EMPTY_QUEUE },
    flipped: false,
    done: false,
    known: 0,
    again: 0,
    rating: "",
    pendingNext: false,
    audioPlaying: false,
    custom: false,
    inWordbook: false,
    canNote: false,
    noteContent: "",
    noteDraft: "",
    noteId: "",
    noteSaving: false,
    noteOpen: false,
    noteLoaded: false,
    cardAnim: "",
    swipeHint: "",
    starSlots: [1, 2, 3, 4, 5],
  },

  onLoad(options) {
    this.custom = Boolean(options && options.mode === "custom");
    this.units = app.globalData.studyUnits || [];
    this.demoCards = [];
    this.demoIndex = 0;
    this.setData({ custom: this.custom, canNote: api.hasToken() });
    if (api.hasToken()) this.loadNoteMap();
    if (this.custom) {
      if (!api.hasToken()) {
        wx.reLaunch({ url: "/pages/login/index" });
        return;
      }
      this.fetchNext();
      return;
    }
    if (app.globalData.studyOffline || !api.hasToken()) {
      this.startOffline();
      return;
    }
    this.fetchNext();
  },

  onHide() {
    this.stopAudio();
  },

  onUnload() {
    if (this.cardAnimTimer) {
      clearTimeout(this.cardAnimTimer);
      this.cardAnimTimer = null;
    }
    this.destroyAudio();
  },

  fetchNext(options) {
    const opts = options || {};
    const silent = Boolean(opts.silent);
    if (!silent) this.setData({ loading: true, error: "" });
    const loader = this.custom
      ? api.getCustomNext()
      : api.getNext(this.units);
    return loader.then(
      (queue) => {
        const nextQueue = { ...EMPTY_QUEUE, ...queue };
        delete nextQueue.card;
        const inWordbook = queue.card
          ? wordbook.has(queue.card.concept_id)
          : false;
        this.setData({
          loading: false,
          queue: nextQueue,
          error: "",
          pendingNext: false,
          inWordbook,
        });
        if (queue.card) {
          this.stopAudio();
          this.swipedAt = 0;
          this.setData({
            card: queue.card,
            flipped: false,
            done: false,
            audioPlaying: false,
            cardAnim: "",
            swipeHint: "",
          });
          this.animateCard(this.ratingDirection);
          this.loadNote(queue.card);
        } else {
          this.finish();
        }
        return true;
      },
      (err) => {
        if (err && err.authRequired) {
          api.clearSession();
          wx.reLaunch({ url: "/pages/login/index" });
          return false;
        }
        const message = (err && err.message) || "加载卡片失败";
        if (this.custom) {
          this.setData({
            loading: false,
            error: message,
            pendingNext: silent,
            cardAnim: "",
            swipeHint: "",
          });
          return false;
        }
        if (!this.data.card && !silent && !this.data.done) {
          // First load failed: keep the old offline demo experience.
          this.startOffline();
          this.setData({ error: message });
          return false;
        }
        this.setData({
          loading: false,
          error: message,
          pendingNext: silent,
          cardAnim: "",
          swipeHint: "",
        });
        return false;
      },
    );
  },

  startOffline() {
    if (this.custom) return;
    let cards = app.globalData.studyDeck || [];
    if (!cards.length) cards = api.getDemoDeck(this.units).cards;
    this.demoCards = (cards || []).map(api.normalizeCard);
    this.demoIndex = 0;
    this.setData({
      offline: true,
      loading: false,
      pendingNext: false,
      rating: "",
      queue: {
        ...EMPTY_QUEUE,
        total: this.demoCards.length,
        caught_up: true,
      },
    });
    this.showDemoCard(0);
  },

  showDemoCard(index) {
    const card = this.demoCards[index] || null;
    this.stopAudio();
    this.swipedAt = 0;
    this.setData({
      card,
      flipped: false,
      done: !card,
      loading: false,
      pendingNext: false,
      rating: "",
      audioPlaying: false,
      inWordbook: card ? wordbook.has(card.concept_id) : false,
      cardAnim: "",
      swipeHint: "",
    });
    this.animateCard(this.ratingDirection);
    this.resetNote();
  },

  animateCard(rating) {
    if (this.cardAnimTimer) {
      clearTimeout(this.cardAnimTimer);
      this.cardAnimTimer = null;
    }
    this.setData({ cardAnim: "" });
    const apply = () => {
      this.setData({
        cardAnim: rating === "again" ? "is-in-right" : "is-in-left",
      });
      this.cardAnimTimer = setTimeout(() => {
        this.setData({ cardAnim: "" });
        this.cardAnimTimer = null;
      }, 320);
    };
    if (typeof wx.nextTick === "function") {
      wx.nextTick(apply);
    } else {
      setTimeout(apply, 16);
    }
  },

  onCardTouchStart(event) {
    const touch = event.touches && event.touches[0];
    if (!touch) return;
    this.cardTouch = {
      x: touch.clientX,
      y: touch.clientY,
      at: Date.now(),
    };
    if (this.data.swipeHint) this.setData({ swipeHint: "" });
  },

  onCardTouchMove(event) {
    const start = this.cardTouch;
    const touch = event.touches && event.touches[0];
    if (!start || !touch) return;
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    if (Math.abs(dx) < 12 || Math.abs(dx) < Math.abs(dy) * 1.2) {
      if (this.data.swipeHint) this.setData({ swipeHint: "" });
      return;
    }
    const hint = dx < 0 ? "again" : "known";
    if (this.data.swipeHint !== hint) this.setData({ swipeHint: hint });
  },

  onCardTouchCancel() {
    this.cardTouch = null;
    if (this.data.swipeHint) this.setData({ swipeHint: "" });
  },

  onCardTouchEnd(event) {
    const start = this.cardTouch;
    this.cardTouch = null;
    if (!start) return;
    const touch = event.changedTouches && event.changedTouches[0];
    if (!touch) return;
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    const valid =
      Date.now() - start.at <= 900 &&
      Math.abs(dx) >= 60 &&
      Math.abs(dx) >= Math.abs(dy) * 1.2;
    if (!valid) {
      if (this.data.swipeHint) this.setData({ swipeHint: "" });
      return;
    }
    this.swipedAt = Date.now();
    this.submitRating(dx < 0 ? "again" : "known");
  },

  flip() {
    if (!this.data.card) return;
    if (this.swipedAt && Date.now() - this.swipedAt < 350) return;
    this.setData({ flipped: !this.data.flipped });
  },

  rate(event) {
    const rating =
      event.currentTarget.dataset.rating === "known" ? "known" : "again";
    this.submitRating(rating);
  },

  submitRating(rating) {
    if (this.ratingLock || this.data.rating || !this.data.card) return;
    this.ratingLock = true;
    this.ratingDirection = rating;
    const outClass = rating === "again" ? "is-out-left" : "is-out-right";
    const startedAt = Date.now();
    const exitMs = 260;
    this.setData({
      rating,
      error: "",
      pendingNext: false,
      cardAnim: outClass,
    });

    if (this.data.offline) {
      setTimeout(() => {
        this.ratingLock = false;
        this.bumpRating(rating);
        this.demoIndex += 1;
        this.showDemoCard(this.demoIndex);
      }, exitMs);
      return;
    }

    const saver = this.custom
      ? api.reviewCustomCard(this.data.card.concept_id, rating)
      : api.reviewCard(this.data.card.concept_id, rating);
    saver.then(
      () => {
        this.bumpRating(rating);
        const wait = Math.max(0, exitMs - (Date.now() - startedAt));
        setTimeout(() => {
          this.fetchNext({ silent: true }).then(() => {
            this.ratingLock = false;
            this.setData({ rating: "" });
          });
        }, wait);
      },
      (err) => {
        this.ratingLock = false;
        this.setData({ rating: "", cardAnim: "", swipeHint: "" });
        if (err && err.authRequired) {
          api.clearSession();
          wx.reLaunch({ url: "/pages/login/index" });
          return;
        }
        const message = (err && err.message) || "保存进度失败";
        this.setData({ error: message });
        wx.showToast({ title: message, icon: "none" });
      },
    );
  },

  bumpRating(rating) {
    const key = rating === "known" ? "known" : "again";
    this.setData({ [key]: this.data[key] + 1, flipped: false });
  },

  finish() {
    this.stopAudio();
    this.setData({
      done: true,
      card: null,
      flipped: false,
      loading: false,
      rating: "",
      pendingNext: false,
      inWordbook: false,
      cardAnim: "",
      swipeHint: "",
    });
    this.resetNote();
  },

  retryNext() {
    if (this.data.rating) return;
    this.fetchNext({ silent: true });
  },

  restart() {
    this.ratingLock = false;
    this.ratingDirection = undefined;
    this.swipedAt = 0;
    this.setData({
      known: 0,
      again: 0,
      done: false,
      error: "",
      pendingNext: false,
      rating: "",
      swipeHint: "",
    });
    if (this.data.offline) {
      this.demoIndex = 0;
      this.showDemoCard(0);
      return;
    }
    this.fetchNext();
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

  resetNote() {
    this.noteRequestId = (this.noteRequestId || 0) + 1;
    this.setData({
      noteContent: "",
      noteDraft: "",
      noteId: "",
      noteSaving: false,
      noteOpen: false,
      noteLoaded: false,
    });
  },

  loadNoteMap() {
    if (!api.hasToken()) return;
    api.getNoteMap("concept").then(
      (data) => {
        this.noteMap = (data && data.notes) || {};
        this.noteMapLoaded = true;
        this.applyCurrentNote();
      },
      () => {
        this.noteMap = {};
        this.noteMapLoaded = true;
        this.applyCurrentNote();
      },
    );
  },

  applyCurrentNote() {
    const card = this.data.card;
    if (!card) return;
    const note = this.noteMap ? this.noteMap[card.concept_id] : null;
    this.setData({
      noteId: note ? note.id : "",
      noteContent: note ? note.content : "",
      noteDraft: note ? note.content : "",
      noteLoaded: true,
      noteOpen: false,
    });
  },

  loadNote(card) {
    if (!card || !api.hasToken()) {
      this.resetNote();
      return;
    }
    if (!this.noteMapLoaded) {
      this.setData({
        noteContent: "",
        noteDraft: "",
        noteId: "",
        noteSaving: false,
        noteOpen: false,
        noteLoaded: false,
      });
      return;
    }
    const note = this.noteMap ? this.noteMap[card.concept_id] : null;
    this.setData({
      noteId: note ? note.id : "",
      noteContent: note ? note.content : "",
      noteDraft: note ? note.content : "",
      noteLoaded: true,
      noteOpen: false,
    });
  },

  openNoteEditor() {
    if (!api.hasToken() || !this.data.card) return;
    this.setData({
      noteOpen: true,
      noteDraft: this.data.noteContent || "",
    });
  },

  cancelNote() {
    this.setData({
      noteOpen: false,
      noteDraft: this.data.noteContent || "",
    });
  },

  noop() {},

  onNoteInput(event) {
    this.setData({ noteDraft: event.detail.value });
  },

  saveNote() {
    const card = this.data.card;
    if (!card || !api.hasToken() || this.data.noteSaving) return;
    const conceptId = card.concept_id;
    const content = (this.data.noteDraft || "").trim();
    if (!content) {
      const noteId = this.data.noteId;
      if (!noteId) {
        this.setData({
          noteOpen: false,
          noteContent: "",
          noteDraft: "",
        });
        return;
      }
      this.setData({ noteSaving: true });
      api.deleteNote(noteId).then(
        () => {
          if (this.data.card && this.data.card.concept_id === conceptId) {
            if (this.noteMap) delete this.noteMap[conceptId];
            this.setData({
              noteId: "",
              noteContent: "",
              noteDraft: "",
              noteSaving: false,
              noteOpen: false,
            });
            wx.showToast({ title: "笔记已清空", icon: "none" });
          }
        },
        (err) => {
          this.setData({ noteSaving: false });
          wx.showToast({
            title: (err && err.message) || "清空笔记失败",
            icon: "none",
          });
        },
      );
      return;
    }
    this.setData({ noteSaving: true });
    api.saveNote("concept", conceptId, content).then(
      (res) => {
        if (this.data.card && this.data.card.concept_id === conceptId) {
          if (!this.noteMap) this.noteMap = {};
          this.noteMap[conceptId] = { id: res.id, content };
          this.setData({
            noteId: res.id,
            noteContent: content,
            noteDraft: content,
            noteSaving: false,
            noteOpen: false,
          });
          wx.showToast({ title: "笔记已保存", icon: "none" });
        }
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

  backToCards() {
    if (this.custom) {
      wx.navigateBack({
        delta: 1,
        fail: () => wx.switchTab({ url: "/pages/me/index" }),
      });
      return;
    }
    wx.navigateBack({
      delta: 1,
      fail: () => wx.switchTab({ url: "/pages/cards/index" }),
    });
  },
});
