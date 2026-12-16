import type { Frame, Id, Marker } from "@mooney/types";
import { formatTimecode } from "@mooney/timeline-engine";
import {
  chooseTickInterval,
  clipButtonRects,
  frameToX,
  RULER_HEIGHT,
  type CaptionBlockRect,
  type CaptionLaneLayout,
  type ClipButtonRect,
  type ClipControls,
  type ClipRect,
  type TimelineViewport,
  type TrackLayout,
} from "./geometry";
import { keyframeRowY } from "./keyframeOverlay";

/**
 * Canvas timeline renderer.
 *
 * A plain function of (state) -> pixels. It reads no store, holds no state, and
 * imports no React. Redrawing is therefore always safe and always cheap, which
 * is what lets the component redraw on every animation frame during a drag
 * without reasoning about staleness.
 *
 * Colors are read from CSS custom properties rather than hardcoded, so the
 * canvas honours the same design tokens as the DOM and follows theme changes
 * for free.
 */

export interface TimelineTheme {
  background: string;
  rulerBackground: string;
  rulerText: string;
  gridLine: string;
  trackBackground: string;
  trackBackgroundAlt: string;
  clipText: string;
  selection: string;
  playhead: string;
  snapGuide: string;
  rangeBracket: string;
  caption: string;
  clipColors: Record<string, string>;
}

/** Reads the current token values off an element's computed style. */
export function readTheme(element: HTMLElement): TimelineTheme {
  const styles = getComputedStyle(element);
  const token = (name: string, fallback: string) =>
    styles.getPropertyValue(name).trim() || fallback;

  return {
    background: token("--color-surface-base", "#1c1d22"),
    rulerBackground: token("--color-surface-panel", "#26272d"),
    rulerText: token("--color-text-tertiary", "#8b8d98"),
    gridLine: token("--color-border-subtle", "#33343b"),
    trackBackground: token("--color-surface-panel", "#26272d"),
    trackBackgroundAlt: token("--color-surface-input", "#191a1f"),
    clipText: token("--color-text-primary", "#f4f4f6"),
    selection: token("--color-accent", "#6b7cff"),
    playhead: token("--color-accent", "#6b7cff"),
    snapGuide: token("--color-warning", "#e0a44a"),
    rangeBracket: token("--color-warning", "#e0a44a"),
    caption: token("--color-clip-text", "#d9a441"),
    clipColors: {
      video: token("--color-clip-video", "#5b6ee0"),
      audio: token("--color-clip-audio", "#3fae7a"),
      text: token("--color-clip-text", "#d9a441"),
      image: token("--color-clip-image", "#c063c0"),
      gif: token("--color-clip-image", "#c063c0"),
      shape: token("--color-clip-shape", "#3fa3ae"),
      svg: token("--color-clip-shape", "#3fa3ae"),
      sticker: token("--color-clip-image", "#c063c0"),
      emoji: token("--color-clip-text", "#d9a441"),
      plugin: token("--color-text-tertiary", "#8b8d98"),
    },
  };
}

export interface RenderTimelineArgs {
  ctx: CanvasRenderingContext2D;
  viewport: TimelineViewport;
  layouts: readonly TrackLayout[];
  clipRects: readonly ClipRect[];
  /** Caption lanes stacked below the clip tracks. */
  captionLanes: readonly CaptionLaneLayout[];
  /** Caption block rectangles to draw (and hit-test against). */
  captionBlockRects: readonly CaptionBlockRect[];
  markers: readonly Marker[];
  playhead: Frame;
  /** Export range boundaries; null when unset (defaults to start/end). */
  inPoint: Frame | null;
  outPoint: Frame | null;
  selectedClipIds: readonly Id[];
  /** Mute / detach-audio button state per clip; clips without sound have no entry. */
  clipControls: ReadonlyMap<Id, ClipControls>;
  /** Frame of the active snap guide during a drag, if any. */
  snapGuideFrame: Frame | null;
  /**
   * Keyframe times to draw on the selected clip, when exactly one clip with
   * animation is selected. `null` otherwise.
   */
  keyframes: { clipId: Id; frames: readonly Frame[] } | null;
  fps: number;
  /**
   * Live spectrum bands (0..1, bass first) for the background visualizer, or
   * `null` when nothing is sounding. Passed in rather than read here so this
   * stays a pure function of its arguments.
   */
  levels: Float32Array | null;
  /**
   * Wall-clock milliseconds while playing, used to animate the playhead sparks.
   * `null` when paused, so sparks never appear on a stationary marker.
   */
  sparkTimeMs: number | null;
  theme: TimelineTheme;
}

export function renderTimeline(args: RenderTimelineArgs): void {
  const { ctx, viewport, theme } = args;

  ctx.clearRect(0, 0, viewport.width, viewport.height);
  ctx.fillStyle = theme.background;
  ctx.fillRect(0, 0, viewport.width, viewport.height);

  drawTrackLanes(args);
  drawVisualizer(args);
  drawGridLines(args);
  drawClips(args);
  drawCaptionLanes(args);
  drawKeyframes(args);
  drawInOutRange(args);
  drawRuler(args);
  drawInOutBrackets(args);
  drawMarkers(args);
  drawSnapGuide(args);
  drawPlayheadSparks(args);
  drawPlayhead(args);
}

/**
 * Dims the track area *outside* the export in/out points, so the region that
 * will actually be exported stays at full brightness. Drawn over the clips but
 * under the ruler, so the ruler chrome stays crisp; the bracket glyphs on the
 * ruler are drawn separately, after it.
 */
function drawInOutRange({ ctx, inPoint, outPoint, viewport }: RenderTimelineArgs): void {
  if (inPoint === null && outPoint === null) return;

  const top = RULER_HEIGHT;
  const height = viewport.height - RULER_HEIGHT;
  ctx.fillStyle = "rgba(0, 0, 0, 0.5)";

  if (inPoint !== null) {
    const x = Math.min(viewport.width, Math.max(0, frameToX(inPoint, viewport)));
    if (x > 0) ctx.fillRect(0, top, x, height);
  }
  if (outPoint !== null) {
    const x = Math.min(viewport.width, Math.max(0, frameToX(outPoint, viewport)));
    if (x < viewport.width) ctx.fillRect(x, top, viewport.width - x, height);
  }
}

/** Draws the in/out boundary lines and ruler bracket glyphs, on top of the ruler. */
function drawInOutBrackets({ ctx, inPoint, outPoint, viewport, theme }: RenderTimelineArgs): void {
  const bracket = (frame: Frame, side: "in" | "out") => {
    const x = Math.round(frameToX(frame, viewport)) + 0.5;
    if (x < -8 || x > viewport.width + 8) return;

    ctx.strokeStyle = theme.rangeBracket;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, viewport.height);
    ctx.stroke();

    // A small filled tab in the ruler, pointing into the kept region.
    const dir = side === "in" ? 1 : -1;
    ctx.fillStyle = theme.rangeBracket;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + dir * 7, 0);
    ctx.lineTo(x, 9);
    ctx.closePath();
    ctx.fill();
  };

  if (inPoint !== null) bracket(inPoint, "in");
  if (outPoint !== null) bracket(outPoint, "out");
}

/**
 * Draws keyframe diamonds along the bottom edge of the selected clip.
 *
 * Drawn after the clips so the diamonds sit on top of the clip fill, and before
 * the ruler and playhead so those chrome elements always win visually.
 */
function drawKeyframes({ ctx, keyframes, clipRects, viewport, theme }: RenderTimelineArgs): void {
  if (!keyframes) return;

  const rect = clipRects.find((candidate) => candidate.clip.id === keyframes.clipId);
  if (!rect) return;

  // Shares the row geometry with hit-testing, so the drawn diamond and its grab
  // target cannot drift apart.
  const y = keyframeRowY(rect);
  const size = 3.5;

  for (const frame of keyframes.frames) {
    const x = frameToX(frame, viewport);
    if (x < rect.x - size || x > rect.x + rect.width + size) continue;

    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(Math.PI / 4);
    ctx.fillStyle = theme.clipText;
    ctx.strokeStyle = theme.background;
    ctx.lineWidth = 1;
    ctx.fillRect(-size, -size, size * 2, size * 2);
    ctx.strokeRect(-size, -size, size * 2, size * 2);
    ctx.restore();
  }
}

function drawTrackLanes({ ctx, layouts, viewport, theme }: RenderTimelineArgs): void {
  layouts.forEach((layout, index) => {
    ctx.fillStyle = index % 2 === 0 ? theme.trackBackground : theme.trackBackgroundAlt;
    ctx.fillRect(0, layout.top, viewport.width, layout.height);

    if (layout.track.hidden || layout.track.muted) {
      // A wash rather than reduced clip opacity: the lane reads as disabled
      // even where it is empty, which is where the user looks to re-enable it.
      ctx.fillStyle = "rgba(0, 0, 0, 0.35)";
      ctx.fillRect(0, layout.top, viewport.width, layout.height);
    }
  });
}

function drawGridLines({ ctx, viewport, theme, fps }: RenderTimelineArgs): void {
  const interval = chooseTickInterval(viewport.pixelsPerFrame, fps);
  const firstTick = Math.floor(viewport.scrollFrame / interval) * interval;

  ctx.strokeStyle = theme.gridLine;
  ctx.lineWidth = 1;
  ctx.beginPath();

  for (let frame = firstTick; ; frame += interval) {
    const x = frameToX(frame, viewport);
    if (x > viewport.width) break;
    if (x < 0) continue;

    // The 0.5 offset lands the stroke on a device pixel instead of straddling
    // two, which is the difference between a crisp 1px line and a blurry 2px one.
    const snapped = Math.round(x) + 0.5;
    ctx.moveTo(snapped, RULER_HEIGHT);
    ctx.lineTo(snapped, viewport.height);
  }

  ctx.stroke();
}

function drawRuler({ ctx, viewport, theme, fps }: RenderTimelineArgs): void {
  ctx.fillStyle = theme.rulerBackground;
  ctx.fillRect(0, 0, viewport.width, RULER_HEIGHT);

  ctx.strokeStyle = theme.gridLine;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, RULER_HEIGHT - 0.5);
  ctx.lineTo(viewport.width, RULER_HEIGHT - 0.5);
  ctx.stroke();

  const interval = chooseTickInterval(viewport.pixelsPerFrame, fps);
  const firstTick = Math.floor(viewport.scrollFrame / interval) * interval;

  ctx.fillStyle = theme.rulerText;
  ctx.font = '10px ui-monospace, "SF Mono", monospace';
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";

  ctx.strokeStyle = theme.gridLine;
  ctx.beginPath();

  for (let frame = firstTick; ; frame += interval) {
    const x = frameToX(frame, viewport);
    if (x > viewport.width) break;
    if (x < -60) continue;

    const snapped = Math.round(x) + 0.5;
    ctx.moveTo(snapped, RULER_HEIGHT - 6);
    ctx.lineTo(snapped, RULER_HEIGHT);

    if (frame >= 0) {
      ctx.fillText(formatTimecode(frame, fps), snapped + 4, RULER_HEIGHT / 2 - 1);
    }
  }

  ctx.stroke();
}

/**
 * Greys for clip lines, one per track, cycling. Lightness alternates (light,
 * dark, mid, ...) so neighbouring tracks always differ clearly, while a slight
 * violet cast keeps them inside the glass palette instead of reading as flat
 * neutral grey. Tracks, not clip kinds, carry the colour: with several tracks of
 * the same kind, "which lane is this" is the question the eye is asking.
 */
const TRACK_GREYS = [
  "hsl(250 14% 84%)",
  "hsl(250 11% 58%)",
  "hsl(250 13% 72%)",
  "hsl(250 10% 48%)",
  "hsl(250 12% 64%)",
];

function drawClips(args: RenderTimelineArgs): void {
  const { ctx, clipRects, layouts, selectedClipIds, clipControls, theme } = args;
  const selected = new Set(selectedClipIds);

  for (const rect of clipRects) {
    const isSelected = selected.has(rect.clip.id);
    const trackIndex = Math.max(
      0,
      layouts.findIndex((layout) => layout.track.id === rect.clip.trackId),
    );
    const color = TRACK_GREYS[trackIndex % TRACK_GREYS.length] ?? TRACK_GREYS[0]!;
    const controls = clipControls.get(rect.clip.id);
    drawClip(ctx, rect, isSelected, theme, color, clipButtonRects(rect, controls), controls);
  }
}

/**
 * One burger chip per clip: the single entry point to its volume, mute, fades,
 * detach, export and edit actions. A muted clip's chip turns red, so silence is
 * still visible on the timeline without a separate icon.
 */
function drawClipButtons(
  ctx: CanvasRenderingContext2D,
  buttons: readonly ClipButtonRect[],
  controls: ClipControls | undefined,
): void {
  const muted = controls?.muted === true;

  for (const button of buttons) {
    const { x, y, size } = button;
    const cx = x + size / 2;
    const cy = y + size / 2;

    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x, y, size, size, 4);
    ctx.fillStyle = muted ? "rgba(70, 12, 18, 0.72)" : "rgba(8, 8, 18, 0.62)";
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = muted ? "rgba(255, 120, 130, 0.7)" : "rgba(255, 255, 255, 0.3)";
    ctx.stroke();

    ctx.strokeStyle = muted ? "hsl(0 90% 78%)" : "rgba(255, 255, 255, 0.95)";
    ctx.lineWidth = 1.3;
    ctx.lineCap = "round";
    for (const row of [-3, 0, 3]) {
      ctx.beginPath();
      ctx.moveTo(cx - 4, cy + row);
      ctx.lineTo(cx + 4, cy + row);
      ctx.stroke();
    }
    ctx.restore();
  }
}

/**
 * Draws caption lanes below the clip tracks: a lane background per caption
 * track, then each block as a labelled segment. Blocks carry their timing here
 * so they can be dragged to line up with the audio, just like clips.
 */
function drawCaptionLanes({
  ctx,
  captionLanes,
  captionBlockRects,
  viewport,
  playhead,
  theme,
}: RenderTimelineArgs): void {
  for (const lane of captionLanes) {
    ctx.fillStyle = theme.trackBackgroundAlt;
    ctx.fillRect(0, lane.top, viewport.width, lane.height);
  }

  for (const rect of captionBlockRects) {
    const x = Math.round(rect.x);
    const y = Math.round(rect.y) + 1;
    const width = Math.max(2, Math.round(rect.width));
    const height = rect.height - 2;
    const radius = Math.min(4, width / 2);

    // Highlight the block currently under the playhead — the one on screen.
    const active = playhead >= rect.block.startFrame && playhead < rect.block.endFrame;

    ctx.beginPath();
    ctx.roundRect(x, y, width, height, radius);
    ctx.fillStyle = theme.caption;
    ctx.globalAlpha = active ? 1 : 0.72;
    ctx.fill();
    ctx.globalAlpha = 1;

    if (width > 24) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(x + 5, y, width - 10, height);
      ctx.clip();
      ctx.fillStyle = "#1c1d22";
      ctx.font = "600 10px Inter, system-ui, sans-serif";
      ctx.textBaseline = "middle";
      ctx.textAlign = "left";
      ctx.fillText(captionLabel(rect), x + 6, y + height / 2);
      ctx.restore();
    }
  }
}

/** The visible text of a caption block, for its timeline segment label. */
function captionLabel(rect: CaptionBlockRect): string {
  return rect.block.words.map((word) => word.text).join(" ");
}

function drawClip(
  ctx: CanvasRenderingContext2D,
  rect: ClipRect,
  isSelected: boolean,
  theme: TimelineTheme,
  color: string,
  buttons: readonly ClipButtonRect[],
  controls: ClipControls | undefined,
): void {
  const { clip } = rect;

  const x = Math.round(rect.x);
  const y = Math.round(rect.y) + 1;
  const width = Math.max(2, Math.round(rect.width));
  const height = rect.height - 2;

  ctx.save();

  if (clip.hidden) ctx.globalAlpha = 0.4;
  const baseAlpha = ctx.globalAlpha;

  // Clips are glass cards: see-through, so the sound visualizer behind the
  // timeline still shows, but with enough body to read as an object in front of
  // it. Three layers do that: a smoked wash that calms the bars directly behind
  // the card (so the card's edges stay legible against bright bars), a white
  // frost gradient that is brighter at the top, and a crisp rim plus a specular
  // line along the top edge. The silhouette uses the app's 45-degree cut
  // corners. The left/right edges are also the trim handles, so they get an
  // extra bright cap and keep the full clip height.
  const cut = Math.max(0, Math.min(5, width / 3, height / 3));
  const glassPath = (inset: number) => {
    const l = x + inset;
    const r = x + width - inset;
    const t = y + inset;
    const b = y + height - inset;
    ctx.beginPath();
    ctx.moveTo(l + cut, t);
    ctx.lineTo(r - cut, t);
    ctx.lineTo(r, t + cut);
    ctx.lineTo(r, b - cut);
    ctx.lineTo(r - cut, b);
    ctx.lineTo(l + cut, b);
    ctx.lineTo(l, b - cut);
    ctx.lineTo(l, t + cut);
    ctx.closePath();
  };

  // 1. Smoked wash behind the glass.
  glassPath(0);
  ctx.globalAlpha = baseAlpha * (isSelected ? 0.3 : 0.24);
  ctx.fillStyle = "rgb(8, 8, 18)";
  ctx.fill();

  // 2. Frost: lighter at the top, almost clear at the bottom.
  const frost = ctx.createLinearGradient(0, y, 0, y + height);
  frost.addColorStop(0, `rgba(255, 255, 255, ${isSelected ? 0.34 : 0.26})`);
  frost.addColorStop(0.55, `rgba(255, 255, 255, ${isSelected ? 0.15 : 0.1})`);
  frost.addColorStop(1, `rgba(255, 255, 255, ${isSelected ? 0.1 : 0.05})`);
  glassPath(0);
  ctx.globalAlpha = baseAlpha;
  ctx.fillStyle = frost;
  ctx.fill();

  // 3. Rim in the track's grey, so lanes stay tellable apart.
  glassPath(0.5);
  ctx.globalAlpha = baseAlpha * 0.9;
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  ctx.stroke();

  // 4. Specular line along the top edge, and brighter trim-handle caps.
  if (width > cut * 2 + 4) {
    ctx.globalAlpha = baseAlpha * 0.75;
    ctx.fillStyle = "rgba(255, 255, 255, 0.9)";
    ctx.fillRect(x + cut + 1, y + 1, width - cut * 2 - 2, 1);
  }
  ctx.globalAlpha = baseAlpha;
  ctx.fillStyle = color;
  ctx.fillRect(x, y + cut, 2, Math.max(0, height - cut * 2));
  ctx.fillRect(x + width - 2, y + cut, 2, Math.max(0, height - cut * 2));

  if (isSelected) {
    glassPath(0.5);
    ctx.strokeStyle = theme.selection;
    ctx.lineWidth = 1.5;
    ctx.shadowColor = theme.selection;
    ctx.shadowBlur = 6;
    ctx.stroke();
    ctx.shadowBlur = 0;
  }

  // Labels are skipped rather than clipped on narrow clips: a truncated
  // one-character label is noise, not information.
  if (width > 36) {
    // Stop the label short of the buttons rather than letting it run under them.
    const labelRight = buttons[0] ? buttons[0].x - 4 : x + width - 6;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x + 6, y, Math.max(0, labelRight - (x + 6)), height);
    ctx.clip();

    ctx.fillStyle = theme.clipText;
    // Canvas `font` does not resolve CSS custom properties — it needs a
    // literal family list, so the token cannot be reused here.
    ctx.font = "500 11px Inter, system-ui, sans-serif";
    ctx.textBaseline = "top";
    ctx.textAlign = "left";
    // A soft dark halo keeps the label readable over bright visualizer bars.
    ctx.shadowColor = "rgba(0, 0, 0, 0.7)";
    ctx.shadowBlur = 3;
    ctx.fillText(clip.name, x + 6, y + 5);
    ctx.restore();
  }

  if (clip.locked && width > 16) {
    ctx.fillStyle = "rgba(255, 255, 255, 0.75)";
    ctx.font = "9px system-ui, sans-serif";
    ctx.textAlign = "right";
    ctx.textBaseline = "top";
    ctx.fillText("🔒", x + width - 4, y + 4);
  }

  drawClipButtons(ctx, buttons, controls);

  ctx.restore();
}

function drawMarkers({ ctx, markers, viewport }: RenderTimelineArgs): void {
  for (const marker of markers) {
    const x = frameToX(marker.frame, viewport);
    if (x < -10 || x > viewport.width + 10) continue;

    ctx.fillStyle = marker.color;
    ctx.beginPath();
    ctx.moveTo(x, RULER_HEIGHT - 10);
    ctx.lineTo(x + 5, RULER_HEIGHT - 4);
    ctx.lineTo(x - 5, RULER_HEIGHT - 4);
    ctx.closePath();
    ctx.fill();
  }
}

function drawSnapGuide({ ctx, snapGuideFrame, viewport, theme }: RenderTimelineArgs): void {
  if (snapGuideFrame === null) return;

  const x = Math.round(frameToX(snapGuideFrame, viewport)) + 0.5;
  ctx.strokeStyle = theme.snapGuide;
  ctx.lineWidth = 1;
  ctx.setLineDash([3, 3]);
  ctx.beginPath();
  ctx.moveTo(x, 0);
  ctx.lineTo(x, viewport.height);
  ctx.stroke();
  ctx.setLineDash([]);
}

/** Pixel pitch of one visualizer bar, and the bounds on how many are drawn. */
const VIS_BAR_PITCH = 5;
const VIS_BAR_WIDTH = 3;
const VIS_MIN_BARS = 24;
const VIS_MAX_BARS = 200;

/** How many bars fit a canvas of this width; shared so the caller samples to match. */
export function visualizerBandCount(width: number): number {
  return Math.min(VIS_MAX_BARS, Math.max(VIS_MIN_BARS, Math.floor(width / VIS_BAR_PITCH)));
}

/**
 * Sound visualizer, drawn as the timeline's background across its full width.
 *
 * Bars grow up and down from a horizontal axis through the middle of the track
 * area (bass on the left, treble on the right). It is drawn *under* the clips,
 * which are thin lines for exactly this reason, and above the lane colours.
 *
 * All bars go into a single path and are filled once: a glow (shadowBlur) is
 * costly per draw call, and this runs every display frame during playback.
 */
function drawVisualizer({ ctx, viewport, levels }: RenderTimelineArgs): void {
  const top = RULER_HEIGHT;
  const bottom = viewport.height;
  const midY = (top + bottom) / 2;
  const maxHalf = Math.max(4, (bottom - top) / 2 - 2);
  const count = visualizerBandCount(viewport.width);
  const step = viewport.width / count;
  const idleHalf = 1;

  const gradient = ctx.createLinearGradient(0, midY - maxHalf, 0, midY + maxHalf);
  gradient.addColorStop(0, "hsl(262 100% 68%)");
  gradient.addColorStop(0.3, "hsl(205 100% 70%)");
  gradient.addColorStop(0.5, "hsl(165 100% 74%)");
  gradient.addColorStop(0.7, "hsl(205 100% 70%)");
  gradient.addColorStop(1, "hsl(262 100% 68%)");

  ctx.save();
  ctx.beginPath();

  for (let band = 0; band < count; band++) {
    const raw = levels && levels.length === count ? (levels[band] ?? 0) : 0;
    // Treble carries far less energy than bass; a tilt keeps the right side alive.
    const level = Math.min(1, raw * (1 + (band / count) * 1.6));
    const half = idleHalf + level * (maxHalf - idleHalf);
    const x = band * step + (step - VIS_BAR_WIDTH) / 2;
    ctx.rect(x, midY - half, VIS_BAR_WIDTH, half * 2);
  }

  // A background, not a foreground: dimmer at rest so a silent timeline stays calm.
  ctx.globalAlpha = levels ? 0.55 : 0.18;
  ctx.fillStyle = gradient;
  ctx.shadowColor = "hsl(205 100% 62% / 0.6)";
  ctx.shadowBlur = levels ? 10 : 0;
  ctx.fill();
  ctx.restore();
}

/**
 * Small lightning sparks that dance around the playhead while it runs over an
 * audible clip.
 *
 * They are clipped to the clip rect and kept within a few pixels of the marker,
 * so they read as "this element is playing" rather than as a global effect.
 * Muted clips, muted/hidden tracks and hidden clips stay quiet.
 */
function drawPlayheadSparks(args: RenderTimelineArgs): void {
  const { ctx, viewport, clipRects, layouts, clipControls, playhead, sparkTimeMs, theme } = args;
  if (sparkTimeMs === null) return;

  const x = frameToX(playhead, viewport);
  if (x < -12 || x > viewport.width + 12) return;
  const time = sparkTimeMs / 1000;

  for (const rect of clipRects) {
    const { clip } = rect;
    if (clip.hidden) continue;
    if (clipControls.get(clip.id)?.muted) continue;
    const layout = layouts.find((candidate) => candidate.track.id === clip.trackId);
    if (!layout || layout.track.hidden || layout.track.muted) continue;
    if (playhead < clip.startFrame || playhead >= clip.startFrame + clip.durationFrames) continue;

    const centerY = rect.y + rect.height / 2;

    ctx.save();
    ctx.beginPath();
    ctx.rect(rect.x, rect.y, rect.width, rect.height);
    ctx.clip();

    for (let index = 0; index < 7; index += 1) {
      // Golden-angle spacing keeps the sparks evenly scattered around the line.
      const angle = time * 5 + index * 2.399963;
      const pulse = (Math.sin(time * 9 + index * 1.7) + 1) / 2;
      const radius = 3 + pulse * 6;
      const dx = Math.cos(angle) * radius;
      const dy = Math.sin(angle) * radius * 0.65;
      const size = 1 + pulse * 1.6;

      ctx.globalAlpha = 0.4 + pulse * 0.55;
      ctx.strokeStyle = index % 3 === 0 ? theme.clipText : theme.playhead;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x + dx * 0.35, centerY + dy * 0.35);
      ctx.lineTo(x + dx * 0.8 - size, centerY + dy * 0.8);
      ctx.lineTo(x + dx, centerY + dy);
      ctx.lineTo(x + dx + size, centerY + dy - size * 0.5);
      ctx.stroke();
    }
    ctx.restore();
  }
}

/**
 * The playhead: a thin mint line down the whole timeline, plus its grab head on
 * the ruler. The sound visualizer lives in the background now, so the playhead
 * only has to mark the exact frame — and must stay crisp for frame-accurate cuts.
 */
function drawPlayhead({ ctx, playhead, viewport }: RenderTimelineArgs): void {
  const x = Math.round(frameToX(playhead, viewport)) + 0.5;
  if (x < -8 || x > viewport.width + 8) return;

  ctx.save();
  ctx.strokeStyle = "hsl(165 100% 74%)";
  ctx.lineWidth = 1;
  ctx.shadowColor = "hsl(165 100% 60% / 0.8)";
  ctx.shadowBlur = 6;
  ctx.beginPath();
  ctx.moveTo(x, 0);
  ctx.lineTo(x, viewport.height);
  ctx.stroke();
  ctx.restore();

  // The head is drawn wide enough to be grabbed, not just seen.
  ctx.fillStyle = "hsl(165 100% 74%)";
  ctx.beginPath();
  ctx.moveTo(x - 6, 0);
  ctx.lineTo(x + 6, 0);
  ctx.lineTo(x + 6, 10);
  ctx.lineTo(x, 16);
  ctx.lineTo(x - 6, 10);
  ctx.closePath();
  ctx.fill();
}
