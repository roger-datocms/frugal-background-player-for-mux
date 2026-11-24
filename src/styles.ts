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
/* What went wrong, on the element itself. Pages can restyle it with ::part(error), or turn it off with hide-error-message. */
[part='error'] {
  position: absolute;
  z-index: 1;
  left: 8px;
  bottom: 8px;
  max-width: calc(100% - 16px);
  box-sizing: border-box;
  padding: 6px 10px;
  border-left: 3px solid #e5484d;
  border-radius: 6px;
  background: rgb(17 17 17 / 0.85);
  color: #fff;
  font: 12px/1.4 system-ui, sans-serif;
  overflow-wrap: anywhere;
}
[part='error'][hidden] {
  display: none;
}
/* Shown only while the browser refuses autoplay. Pages can restyle or hide it with ::part(play). */
[part='play'] {
  position: absolute;
  z-index: 1;
  top: 50%;
  left: 50%;
  width: 64px;
  height: 64px;
  margin: -32px 0 0 -32px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: rgb(17 17 17 / 0.6);
  color: #fff;
  cursor: pointer;
}
[part='play'] svg {
  display: block;
  width: 32px;
  height: 32px;
  margin: auto;
  fill: currentColor;
}
[part='play']:focus-visible {
  outline: 2px solid #fff;
  outline-offset: 2px;
}
[part='play'][hidden] {
  display: none;
}
@media (prefers-reduced-motion: reduce) {
  video {
    transition: none;
  }
}
`;
