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
/* Alpha: what went wrong, on the element itself. Pages can restyle or hide it with ::part(error). */
[part='error'] {
  position: absolute;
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
@media (prefers-reduced-motion: reduce) {
  video {
    transition: none;
  }
}
`;
