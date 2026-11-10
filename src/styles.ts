/** Styles of the element's shadow tree. */
export const STYLES = `
:host {
  display: block;
  position: relative;
  overflow: hidden;
}
:host([hidden]) {
  display: none;
}
/* Gives the element a height from its aspect ratio when the page gave it none. */
.sizer {
  width: 100%;
  pointer-events: none;
}
.sizer[hidden] {
  display: none;
}
img,
video {
  position: absolute;
  inset: 0;
  display: block;
  width: 100%;
  height: 100%;
  border: 0;
  object-fit: var(--background-video-object-fit, cover);
  object-position: var(--background-video-object-position, center);
}
img {
  pointer-events: none;
  user-select: none;
  -webkit-user-select: none;
}
img[hidden] {
  display: none;
}
video {
  opacity: 0;
  pointer-events: none;
  transition: opacity var(--background-video-fade-duration, 0.3s) linear;
}
video[data-shown] {
  opacity: 1;
}
/* Light-DOM children are the placeholder shown until the poster arrives (for example a blurred thumbnail). */
::slotted(*) {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: var(--background-video-object-fit, cover);
  object-position: var(--background-video-object-position, center);
}
@media (prefers-reduced-motion: reduce) {
  video {
    transition: none;
  }
}
`;
