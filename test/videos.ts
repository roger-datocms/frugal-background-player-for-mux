/**
 * Mux videos for the tests that need the network. They live in the DatoCMS project kept for these tests, copied from www.datocms.com videos, so test runs don't add
 * streaming to the website's videos.
 */
export const VIDEOS = {
  /** 10.7 s, 3 segments, 480×270 to 1920×1080. */
  short: '4qfSFm8jFezaqtPKI6MUo6G9KiF4OKXK',
  /** 26.4 s, 432×270 to 1728×1080. */
  loop: 'vv01yq8OwZWEmIm01WC9IePqR8fRPg8UMy',
  /** 61.6 s; ladder widths 414, 736, 1104, 1656. */
  minute: 'NIqHH01C201K7rq3kYZKuD600mXrlfOjB7J',
  /** 12.2 s portrait: 270×362 and 466×624. */
  portrait: 'fASkPL008MkFcjb62KWdzZuJVkcDqEl1p',
  /** 20 s, 480×270 to 3840×2160 (upscaled from a 1080p copy). */
  fourK: 'SkN6dqiY28MhRe13hsbW702UBswrCtb00b',
} as const;

/**
 * Mux's own public test asset (from muxinc/mux-background-video's tests), not in our project: 25.5 s of fMP4 with the
 * audio in a separate rendition. DatoCMS videos are MPEG-TS with muxed audio, so none of ours has that shape.
 */
export const SEPARATE_AUDIO_VIDEO = 'crDG1Lz1004PuNKSqiw02PFumJlY7nx500v5M02RXdD36hg';
