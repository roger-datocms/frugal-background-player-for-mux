import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToString as renderReact } from 'react-dom/server';
import { compile } from 'svelte/compiler';
import { describe, expect, it } from 'vitest';
import { createSSRApp, h } from 'vue';
import { renderToString as renderVue } from 'vue/server-renderer';
import { OBSERVED_ATTRIBUTES } from '../../src/options.js';
import { PROP_ATTRIBUTES, toAttributes } from '../../src/props.js';
import { SmarterBackgroundVideo as ReactVideo } from '../../src/react.js';
import { SmarterBackgroundVideo as VueVideo } from '../../src/vue.js';

const props = { playbackId: 'abc', priority: true, paused: false, clipEnd: 10, mountMargin: 2, aspectRatio: '16/9', id: 'hero' };
const expectedTag = /^<smarter-background-video (?=.*playback-id="abc")(?=.*priority(="")?[ >])(?=.*clip-end="10")(?=.*mount-margin="2")(?=.*aspect-ratio="16\/9")(?=.*id="hero")(?!.*paused)[^>]*>/;

describe('props', () => {
  it('cover every attribute the element observes', () => {
    expect(Object.values(PROP_ATTRIBUTES).sort()).toEqual([...OBSERVED_ATTRIBUTES].sort());
  });

  it('become attributes, and other keys pass through', () => {
    expect(toAttributes({ ...props, noLoop: undefined, class: 'x' })).toEqual({
      'playback-id': 'abc',
      priority: '',
      'clip-end': '10',
      'mount-margin': '2',
      'aspect-ratio': '16/9',
      id: 'hero',
      class: 'x',
    });
  });
});

describe('server rendering', () => {
  it('React renders the tag with its attributes and children', () => {
    const html = renderReact(createElement(ReactVideo, { ...props, className: 'video' }, createElement('p', null, 'Overlay')));
    expect(html).toMatch(expectedTag);
    expect(html).toContain('class="video"');
    expect(html).toContain('<p>Overlay</p></smarter-background-video>');
  });

  it('Vue renders the tag with its attributes and slot', async () => {
    const html = await renderVue(createSSRApp({ render: () => h(VueVideo, { ...props, class: 'video' }, () => h('p', 'Overlay')) }));
    expect(html).toMatch(expectedTag);
    expect(html).toContain('class="video"');
    expect(html).toContain('<p>Overlay</p></smarter-background-video>');
  });

  it('the Svelte component compiles for the client and the server', () => {
    const source = readFileSync(new URL('../../src/svelte/SmarterBackgroundVideo.svelte', import.meta.url), 'utf8');
    for (const generate of ['client', 'server'] as const) {
      expect(compile(source, { generate, filename: 'SmarterBackgroundVideo.svelte' }).warnings).toEqual([]);
    }
  });
});
