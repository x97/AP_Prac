Component({
  properties: {
    card: {
      type: Object,
      value: null,
    },
    flipped: {
      type: Boolean,
      value: false,
    },
    inWordbook: {
      type: Boolean,
      value: false,
    },
    audioPlaying: {
      type: Boolean,
      value: false,
    },
    showStars: {
      type: Boolean,
      value: true,
    },
  },

  data: {
    starSlots: [1, 2, 3, 4, 5],
  },

  methods: {
    onFlip() {
      this.triggerEvent("flip");
    },

    onAudio() {
      this.triggerEvent("playaudio");
    },

    onWordbook() {
      this.triggerEvent("togglewordbook");
    },
  },
});
