const api = require("../../services/api");
const share = require("../../services/share");
const wordbook = require("../../services/wordbook");

const app = getApp();

const PREFETCH_BATCH = 12;
const RECENT_WINDOW = 13;
const AGAIN_DELAY_CARDS = 13;
const AGAIN_MAX_PER_DAY = 3;
const CONSOLIDATION_DELAY_CARDS = 20;

const EMPTY_QUEUE = {
  due: 0,
  new_today: 0,
  new_limit: 0,
  new_remaining: 0,
  new_limit_reached: false,
  fallback_remaining: 0,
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
    nextCard: null,
    queue: { ...EMPTY_QUEUE },
    flipped: false,
    done: false,
    stage: "review",
    canContinue: false,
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
    cardSettling: false,
    cardLeaving: false,
    swipeHint: "",
    swipeOpacity: 0,
    swipeScale: 0.75,
    cardDragX: 0,
    cardDragY: 0,
    cardDragRotate: 0,
    cardDragging: false,
    showGestureHint: false,
    starSlots: [1, 2, 3, 4, 5],
  },

  onLoad(options) {
    share.enable();
    this.startCardId =
      options && options.card_id ? String(options.card_id) : "";
    this.custom = Boolean(options && options.mode === "custom");
    this.units = app.globalData.studyUnits || [];
    this.demoCards = [];
    this.demoIndex = 0;
    this.pendingCards = [];
    this.prefetching = false;
    this.recentServedIds = [];
    this.deferredCards = [];
    this.deferredIds = new Set();
    this.consolidationIds = new Set();
    this.againCounts = new Map();
    this.newPackSize = 50;
    try {
      const info =
        typeof wx.getWindowInfo === "function"
          ? wx.getWindowInfo()
          : wx.getSystemInfoSync();
      this.windowWidth = Number((info && info.windowWidth) || 375);
    } catch (e) {
      this.windowWidth = 375;
    }
    this.swipeThreshold = Math.max(
      70,
      Math.min(110, this.windowWidth * 0.2),
    );
    try {
      this.gestureHintSeen = Boolean(
        wx.getStorageSync("ap_study_gesture_seen"),
      );
    } catch (e) {
      this.gestureHintSeen = false;
    }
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
    if (this.shareCoverTimer) {
      clearTimeout(this.shareCoverTimer);
      this.shareCoverTimer = null;
    }
    if (this.settleTimer) {
      clearTimeout(this.settleTimer);
      this.settleTimer = null;
    }
    this.destroyAudio();
  },

  fetchNext(options) {
    const opts = options || {};
    const silent = Boolean(opts.silent);
    const mode = opts.mode || "review";
    const limit =
      opts.limit || (mode === "new" ? this.newPackSize : PREFETCH_BATCH);
    if (!silent) this.setData({ loading: true, error: "" });
    const loader = this.custom
      ? api.getCustomNext(
          limit,
          this.startCardId,
          this.recentServedIds,
          mode,
        )
      : api.getNext(
          this.units,
          0,
          limit,
          this.startCardId,
          this.recentServedIds,
          mode,
        );
    return loader.then(
      (queue) => {
        const nextQueue = { ...EMPTY_QUEUE, ...queue };
        delete nextQueue.card;
        delete nextQueue.cards;
        const cards = (
          queue.cards && queue.cards.length
            ? queue.cards
            : queue.card
              ? [queue.card]
              : []
        ).filter(
          (item) => item && !this.deferredIds.has(item.concept_id),
        );
        this.pendingCards = cards.slice(1);
        this.startCardId = "";
        this.rememberServed(cards);
        this.setData({
          loading: false,
          queue: nextQueue,
          stage: mode,
          canContinue:
            Number(nextQueue.new_remaining || 0) +
              Number(nextQueue.fallback_remaining || 0) >
            0,
          done: false,
          error: "",
          pendingNext: false,
        });
        if (cards.length) {
          this.showCard(cards[0]);
          if (this.pendingCards.length < 2) this.prefetchMore();
        } else {
          this.pendingCards = [];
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
            cardLeaving: false,
            cardSettling: false,
            swipeHint: "",
            swipeOpacity: 0,
            swipeScale: 0.75,
            cardDragX: 0,
            cardDragY: 0,
            cardDragRotate: 0,
            cardDragging: true,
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
          cardLeaving: false,
          cardSettling: false,
          swipeHint: "",
          swipeOpacity: 0,
          swipeScale: 0.75,
          cardDragging: false,
          cardDragX: 0,
          cardDragY: 0,
          cardDragRotate: 0,
        });
        return false;
      },
    );
  },

  showCard(card, animate) {
    this.stopAudio();
    this.swipedAt = 0;
    this.setData({
      card,
      nextCard: (this.pendingCards && this.pendingCards[0]) || null,
      flipped: false,
      done: false,
      loading: false,
      pendingNext: false,
      rating: "",
      audioPlaying: false,
      inWordbook: card ? wordbook.has(card.concept_id) : false,
      cardLeaving: false,
      cardSettling: false,
      swipeHint: "",
      swipeOpacity: 0,
      swipeScale: 0.75,
      cardDragX: 0,
      cardDragY: 0,
      cardDragRotate: 0,
      cardDragging: true,
    });
    if (animate === false) {
      this.setData({ cardSettling: false });
    } else {
      this.settleCard();
    }
    this.maybeShowGestureHint();
    this.loadNote(card);
    this.queueShareCover(card);
  },

  queueShareCover(card) {
    if (this.shareCoverTimer) {
      clearTimeout(this.shareCoverTimer);
      this.shareCoverTimer = null;
    }
    this.shareCoverCardId = card ? card.concept_id : "";
    this.shareCoverPath = "";
    if (!card || this.custom || this.data.offline) return;
    this.shareCoverTimer = setTimeout(() => {
      this.shareCoverTimer = null;
      this.drawShareCover(card);
    }, 80);
  },

  drawShareCover(card) {
    if (!card || !wx.createCanvasContext) return;
    const ctx = wx.createCanvasContext("shareCanvas", this);
    const width = 500;
    const height = 400;
    const term = String(card.term || "");

    ctx.setFillStyle("#F7F6F2");
    ctx.fillRect(0, 0, width, height);
    ctx.setFillStyle("#EDF1FF");
    ctx.beginPath();
    ctx.arc(458, -18, 124, 0, Math.PI * 2);
    ctx.fill();
    ctx.setFillStyle("#EEF4EA");
    ctx.beginPath();
    ctx.arc(-18, 402, 106, 0, Math.PI * 2);
    ctx.fill();

    ctx.setTextAlign("left");
    ctx.setFillStyle("#6B7280");
    ctx.font = "normal 17px sans-serif";
    ctx.fillText("PSYPRAC · AP PSYCHOLOGY", 42, 58);

    ctx.setFillStyle("#2F5BE8");
    ctx.font = "normal 16px sans-serif";
    ctx.fillText("WORD CARD", 42, 88);

    ctx.setTextAlign("center");
    ctx.setFillStyle("#1C1F24");
    let fontSize = 64;
    while (fontSize > 28) {
      ctx.font = `bold ${fontSize}px serif`;
      if (ctx.measureText(term).width <= 420) break;
      fontSize -= 4;
    }
    ctx.font = `bold ${fontSize}px serif`;
    ctx.fillText(term, 250, 202, 420);

    if (card.ipa) {
      ctx.setFillStyle("#8B8F98");
      ctx.font = "normal 22px sans-serif";
      ctx.fillText(`/${card.ipa}/`, 250, 246);
    }

    ctx.setStrokeStyle("#E6E2D9");
    ctx.setLineWidth(1);
    ctx.beginPath();
    ctx.moveTo(52, 302);
    ctx.lineTo(448, 302);
    ctx.stroke();

    ctx.setFillStyle("#9AA1AC");
    ctx.font = "normal 17px sans-serif";
    ctx.fillText("AP Psychology 记忆卡片 · 轻触查看释义", 250, 342);

    ctx.draw(false, () => {
      setTimeout(() => {
        wx.canvasToTempFilePath(
          {
            canvasId: "shareCanvas",
            x: 0,
            y: 0,
            width,
            height,
            destWidth: width * 2,
            destHeight: height * 2,
            success: (res) => {
              if (
                this.data.card &&
                this.data.card.concept_id === card.concept_id
              ) {
                this.shareCoverPath = res.tempFilePath;
              }
            },
            fail: () => {},
          },
          this,
        );
      }, 60);
    });
  },

  tickDeferred() {
    const due = [];
    const waiting = [];
    for (const item of this.deferredCards || []) {
      item.remaining -= 1;
      if (item.remaining <= 0) due.push(item.card);
      else waiting.push(item);
    }
    this.deferredCards = waiting;
    due.forEach((card) => this.deferredIds.delete(card.concept_id));
    return due;
  },

  scheduleAgain(card) {
    this.deferredCards = (this.deferredCards || []).filter(
      (item) => item.card.concept_id !== card.concept_id,
    );
    this.deferredCards.push({
      card,
      remaining: AGAIN_DELAY_CARDS,
      kind: "again",
    });
    this.deferredIds.add(card.concept_id);
  },

  scheduleConsolidation(card) {
    this.deferredCards = (this.deferredCards || []).filter(
      (item) => item.card.concept_id !== card.concept_id,
    );
    this.deferredCards.push({
      card,
      remaining: CONSOLIDATION_DELAY_CARDS,
      kind: "consolidation",
    });
    this.deferredIds.add(card.concept_id);
    this.consolidationIds.add(card.concept_id);
  },

  rememberServed(cards) {
    if (!cards || !cards.length) return;
    const ids = cards
      .map((item) => item && item.concept_id)
      .filter(Boolean);
    if (!ids.length) return;
    this.recentServedIds = (this.recentServedIds || [])
      .concat(ids)
      .slice(-RECENT_WINDOW);
  },

  prefetchMore() {
    if (this.prefetching || this.data.offline || !api.hasToken()) return;
    if (this.data.stage !== "review") return;
    this.prefetching = true;
    const loader = this.custom
      ? api.getCustomNext(PREFETCH_BATCH, "", this.recentServedIds, "review")
      : api.getNext(
          this.units,
          0,
          PREFETCH_BATCH,
          "",
          this.recentServedIds,
          "review",
        );
    loader
      .then(
        (queue) => {
          const cards =
            queue.cards && queue.cards.length
              ? queue.cards
              : queue.card
                ? [queue.card]
                : [];
          const existing = new Set(
            (this.pendingCards || []).map((item) => item.concept_id),
          );
          if (this.data.card) existing.add(this.data.card.concept_id);
          const additions = cards.filter(
            (item) =>
              item &&
              !existing.has(item.concept_id) &&
              !this.deferredIds.has(item.concept_id),
          );
          if (additions.length) {
            const hadPending = (this.pendingCards || []).length > 0;
            this.pendingCards = (this.pendingCards || []).concat(additions);
            this.rememberServed(additions);
            if (!hadPending) {
              this.setData({ nextCard: this.pendingCards[0] || null });
            }
          }
        },
        () => {},
      )
      .catch(() => {})
      .then(() => {
        this.prefetching = false;
      });
  },

  advanceToNextCard() {
    if (!this.pendingCards || !this.pendingCards.length) return false;
    const next = this.pendingCards.shift();
    this.showCard(next, false);
    if (this.pendingCards.length < 2) this.prefetchMore();
    return true;
  },

  updateQueueAfterRating(reason) {
    if (this.data.offline) return;
    const queue = { ...this.data.queue };
    if (reason === "due") {
      queue.due = Math.max(0, Number(queue.due || 0) - 1);
    } else if (reason === "new") {
      queue.new_remaining = Math.max(0, Number(queue.new_remaining || 0) - 1);
      queue.new_today = Number(queue.new_today || 0) + 1;
    }
    queue.reviewed_today = Number(queue.reviewed_today || 0) + 1;
    this.setData({ queue });
  },

  startOffline() {
    if (this.custom) return;
    let cards = app.globalData.studyDeck || [];
    if (!cards.length) cards = api.getDemoDeck(this.units).cards;
    this.demoCards = (cards || []).map(api.normalizeCard);
    this.demoIndex = 0;
    this.pendingCards = [];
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
      nextCard: this.demoCards[index + 1] || null,
      flipped: false,
      done: !card,
      loading: false,
      pendingNext: false,
      rating: "",
      audioPlaying: false,
      inWordbook: card ? wordbook.has(card.concept_id) : false,
      cardLeaving: false,
      cardSettling: false,
      swipeHint: "",
      swipeOpacity: 0,
      swipeScale: 0.75,
      cardDragX: 0,
      cardDragY: 0,
      cardDragRotate: 0,
      cardDragging: true,
    });
    this.settleCard();
    if (card) this.maybeShowGestureHint();
    this.resetNote();
  },

  maybeShowGestureHint() {
    if (this.gestureHintSeen || this.data.showGestureHint) return;
    this.gestureHintSeen = true;
    try {
      wx.setStorageSync("ap_study_gesture_seen", 1);
    } catch (e) {
      // Storage can be unavailable; the hint still shows this session.
    }
    this.setData({ showGestureHint: true });
  },

  dismissGestureHint() {
    if (!this.data.showGestureHint) return;
    this.setData({ showGestureHint: false });
  },

  settleCard() {
    if (this.settleTimer) {
      clearTimeout(this.settleTimer);
      this.settleTimer = null;
    }
    this.setData({ cardSettling: true });
    this.settleTimer = setTimeout(() => {
      this.setData({ cardSettling: false });
      this.settleTimer = null;
    }, 220);
  },

  onCardTouchStart(event) {
    const touch = event.touches && event.touches[0];
    if (!touch) return;
    this.cardTouch = {
      x: touch.clientX,
      y: touch.clientY,
      at: Date.now(),
    };
    this.lastDragAt = 0;
    this.swipeDirection = 0;
    this.swipeReversed = false;
    this.setData({ cardDragging: true, cardLeaving: false });
  },

  onCardTouchMove(event) {
    const start = this.cardTouch;
    const touch = event.touches && event.touches[0];
    if (!start || !touch) return;
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    const horizontal =
      Math.abs(dx) >= 12 && Math.abs(dx) >= Math.abs(dy) * 1.2;
    if (!horizontal) {
      if (this.data.cardDragX !== 0 || this.data.swipeHint) {
        this.setData({
          cardDragging: false,
          cardDragX: 0,
          cardDragY: 0,
          cardDragRotate: 0,
          swipeHint: "",
          swipeOpacity: 0,
          swipeScale: 0.75,
        });
      }
      return;
    }
    const now = Date.now();
    if (now - (this.lastDragAt || 0) < 16) return;
    this.lastDragAt = now;
    this.swipedAt = now;
    if (!this.swipeDirection) {
      this.swipeDirection = dx < 0 ? -1 : 1;
    } else if (dx * this.swipeDirection < -12) {
      // A small jitter around the start point is not a reversal. Require the
      // finger to move meaningfully past the start in the opposite direction.
      this.swipeReversed = true;
    }
    const sameDirection = dx * this.swipeDirection > 0;
    const progress = Math.min(
      1,
      Math.abs(dx) / (this.swipeThreshold || 80),
    );
    const showHint = !this.swipeReversed && sameDirection;
    this.setData({
      cardDragX: dx,
      cardDragY: 0,
      cardDragRotate: Math.max(-11, Math.min(11, dx / 16)),
      cardLeaving: false,
      cardDragging: true,
      swipeHint: showHint
        ? this.swipeDirection < 0
          ? "again"
          : "known"
        : "",
      swipeOpacity: showHint ? progress : 0,
      swipeScale: 0.75 + (showHint ? progress * 0.25 : 0),
    });
  },

  onCardTouchCancel() {
    this.cardTouch = null;
    this.resetSwipe();
  },

  onCardTouchEnd(event) {
    const start = this.cardTouch;
    this.cardTouch = null;
    if (!start) return;
    const touch = event.changedTouches && event.changedTouches[0];
    if (!touch) return;
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    const threshold = this.swipeThreshold || 80;
    const valid =
      Date.now() - start.at <= 900 &&
      !this.swipeReversed &&
      Boolean(this.swipeDirection) &&
      dx * this.swipeDirection > 0 &&
      Math.abs(dx) >= threshold &&
      Math.abs(dx) >= Math.abs(dy) * 1.2;
    if (!valid) {
      this.resetSwipe();
      return;
    }
    this.swipedAt = Date.now();
    this.submitRating(this.swipeDirection < 0 ? "again" : "known");
  },

  resetSwipe() {
    this.setData({
      cardDragging: false,
      cardDragX: 0,
      cardDragY: 0,
      cardDragRotate: 0,
      swipeHint: "",
      swipeOpacity: 0,
      swipeScale: 0.75,
    });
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
    const startedAt = Date.now();
    const exitMs = 280;
    const direction = rating === "again" ? -1 : 1;
    const width = this.windowWidth || 375;
    const ratingData = {
      rating,
      error: "",
      pendingNext: false,
      cardDragging: false,
      cardLeaving: true,
      cardSettling: false,
    };
    if (this.data.swipeHint) {
      ratingData.swipeOpacity = 1;
      ratingData.swipeScale = 1;
    }
    this.setData(ratingData);
    const exitTransform = {
      cardDragX: direction * width * 1.2,
      cardDragY: 0,
      cardDragRotate: direction * 17,
    };
    const moveOut = () => this.setData(exitTransform);
    if (typeof wx.nextTick === "function") {
      wx.nextTick(moveOut);
    } else {
      setTimeout(moveOut, 16);
    }

    if (this.data.offline) {
      setTimeout(() => {
        this.ratingLock = false;
        this.bumpRating(rating);
        this.demoIndex += 1;
        this.showDemoCard(this.demoIndex);
      }, exitMs);
      return;
    }

    const ratedCard = this.data.card;
    const queueReason = ratedCard.queue_reason || "";
    const saver = this.custom
      ? api.reviewCustomCard(ratedCard.concept_id, rating)
      : api.reviewCard(ratedCard.concept_id, rating);
    saver.then(
      () => this.updateQueueAfterRating(queueReason),
      (err) => {
        if (err && err.authRequired) {
          api.clearSession();
          wx.reLaunch({ url: "/pages/login/index" });
          return;
        }
        const message = (err && err.message) || "保存进度失败";
        wx.showToast({ title: `${message}，稍后会再次出现`, icon: "none" });
      },
    );

    // Swipe away immediately; the review request continues in the background
    // so a slow network never leaves an empty card slot.
    const wait = Math.max(0, exitMs - (Date.now() - startedAt));
    setTimeout(() => {
      this.bumpRating(rating);
      const dueDeferred = this.tickDeferred();
      if (dueDeferred.length) {
        this.pendingCards = dueDeferred.concat(this.pendingCards || []);
        this.rememberServed(dueDeferred);
      }
      const isConsolidation = this.consolidationIds.has(
        ratedCard.concept_id,
      );
      if (rating === "again") {
        const nextCount =
          (this.againCounts.get(ratedCard.concept_id) || 0) + 1;
        this.againCounts.set(ratedCard.concept_id, nextCount);
        if (nextCount <= AGAIN_MAX_PER_DAY) {
          this.scheduleAgain(ratedCard);
        }
      } else if (
        !isConsolidation &&
        Number(ratedCard.seen_count || 0) === 0
      ) {
        this.scheduleConsolidation(ratedCard);
      }

      if (
        (!this.pendingCards || !this.pendingCards.length) &&
        this.deferredCards.length
      ) {
        const flushCards = this.deferredCards.map((item) => item.card);
        this.deferredCards = [];
        flushCards.forEach((card) =>
          this.deferredIds.delete(card.concept_id),
        );
        this.pendingCards = flushCards;
        this.rememberServed(flushCards);
      }

      this.ratingLock = false;
      if (this.advanceToNextCard()) return;
      this.setData({ rating: "" });
      if (this.data.stage === "review") {
        this.fetchNext({ silent: true, mode: "review" }).then(() => {
          this.ratingLock = false;
        });
      } else {
        this.finish();
      }
    }, wait);
  },

  bumpRating(rating) {
    const key = rating === "known" ? "known" : "again";
    this.setData({ [key]: this.data[key] + 1, flipped: false });
  },

  startNewPack() {
    if (this.data.loading) return;
    const size = this.newPackSize;
    this.newPackSize = 20;
    this.setData({
      stage: "new",
      done: false,
      canContinue: false,
      known: 0,
      again: 0,
      error: "",
    });
    this.fetchNext({ mode: "new", limit: size });
  },

  finish() {
    this.stopAudio();
    this.pendingCards = [];
    this.setData({
      done: true,
      card: null,
      nextCard: null,
      flipped: false,
      loading: false,
      rating: "",
      canContinue:
        Number(this.data.queue.new_remaining || 0) +
          Number(this.data.queue.fallback_remaining || 0) >
        0,
      pendingNext: false,
      inWordbook: false,
      cardLeaving: false,
      cardSettling: false,
      swipeHint: "",
      swipeOpacity: 0,
      swipeScale: 0.75,
      cardDragging: false,
      cardDragX: 0,
      cardDragY: 0,
      cardDragRotate: 0,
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
    this.pendingCards = [];
    this.prefetching = false;
    this.recentServedIds = [];
    this.deferredCards = [];
    this.deferredIds = new Set();
    this.consolidationIds = new Set();
    this.againCounts = new Map();
    this.newPackSize = 50;
    this.setData({
      stage: "review",
      known: 0,
      again: 0,
      done: false,
      canContinue: false,
      nextCard: null,
      error: "",
      pendingNext: false,
      rating: "",
      swipeHint: "",
      swipeOpacity: 0,
      swipeScale: 0.75,
      cardDragging: false,
      cardDragX: 0,
      cardDragY: 0,
      cardDragRotate: 0,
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
    if (wx.hideKeyboard) wx.hideKeyboard({ fail() {} });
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
    if (wx.hideKeyboard) wx.hideKeyboard({ fail() {} });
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
        if (wx.hideKeyboard) wx.hideKeyboard({ fail() {} });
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
            if (wx.hideKeyboard) wx.hideKeyboard({ fail() {} });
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
          if (wx.hideKeyboard) wx.hideKeyboard({ fail() {} });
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

  onShareAppMessage() {
    const card = this.data.card;
    if (!this.custom && !this.data.offline && card && !this.data.done) {
      return {
        title: `PsyPrac 单词卡｜${card.term}`,
        path: `/pages/study/index?card_id=${encodeURIComponent(card.concept_id)}`,
        imageUrl:
          this.shareCoverCardId === card.concept_id && this.shareCoverPath
            ? this.shareCoverPath
            : "/assets/brand/share-cover.png",
      };
    }
    return share.appMessage();
  },

  onShareTimeline() {
    const card = this.data.card;
    if (!this.custom && !this.data.offline && card && !this.data.done) {
      return {
        title: `PsyPrac 单词卡｜${card.term}`,
        query: `card_id=${encodeURIComponent(card.concept_id)}`,
        imageUrl:
          this.shareCoverCardId === card.concept_id && this.shareCoverPath
            ? this.shareCoverPath
            : "/assets/brand/share-cover.png",
      };
    }
    return share.timeline();
  },
});
