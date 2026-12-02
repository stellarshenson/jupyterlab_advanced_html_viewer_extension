/**
 * Icons for the menu entries, the palette commands, the panel controls and
 * the toolbar of the extension.
 *
 * Each mark colour has a swatch in that colour, so a reader picking a colour
 * from the context menu sees it before choosing; the swatch is the one the
 * panel shows on a row, drawn to the same geometry and painted from the same
 * two properties, which src/swatch.ts holds to their bars. The note and
 * panel entries carry JupyterLab's own icons for editing, listing and
 * closing, so they read like the rest of the menu.
 *
 * Ported from jupyterlab_advanced_markdown_viewer_extension. The ACC-NOTES and
 * DEF-NOTES ids in the comments of this module name items of that project's
 * docs/acc-crit-advanced-markdown-viewer.md and docs/defects.md.
 */

import {
  addIcon,
  caretLeftIcon,
  caretRightIcon,
  closeIcon,
  deleteIcon,
  editIcon,
  LabIcon,
  listIcon,
  paletteIcon,
  tableRowsIcon
} from '@jupyterlab/ui-components';

import { MARK_COLOURS, MarkColour, PanelState } from './marks';

import {
  swatchEdgeFallback,
  swatchEdgeProperty,
  swatchFillFallback,
  swatchFillProperty
} from './swatch';

/**
 * The geometry of the panel's row swatch (.jp-AdvancedHtml-notesSwatch in
 * style/base.css): a 10 by 10 square with 2 px corners and a 1 px rim, here
 * centred in the 16 by 16 box of a menu icon. The stylesheet test holds the
 * two together.
 */
export const SWATCH_SIZE = 10;
export const SWATCH_RADIUS = 2;
export const SWATCH_RIM = 1;

/**
 * The panel's row swatch in one colour, as a menu icon: the hue as the fill
 * and the rim carrying the contrast bar, as on a row (DEF-NOTES-112). An SVG
 * stroke straddles the edge it is drawn on, where the panel's rim is an
 * inset shadow drawn inside it, so the rect is pulled in by half the rim and
 * the two occupy the same ten pixels.
 *
 * The fallbacks are the ones the stylesheet gives the panel's own swatch, so
 * the two renderings of one swatch degrade alike where the properties are
 * not on the page; without them the rect would inherit the icon grey of
 * whatever menu holds it.
 */
function swatch(colour: MarkColour): string {
  const offset = (16 - SWATCH_SIZE) / 2 + SWATCH_RIM / 2;
  const size = SWATCH_SIZE - SWATCH_RIM;
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16">' +
    `<rect x="${offset}" y="${offset}" width="${size}" ` +
    `height="${size}" rx="${SWATCH_RADIUS - SWATCH_RIM / 2}" ` +
    `fill="var(${swatchFillProperty(colour)}, ${swatchFillFallback(colour)})" ` +
    `stroke="var(${swatchEdgeProperty(colour)}, ${swatchEdgeFallback(colour)})" ` +
    `stroke-width="${SWATCH_RIM}"/></svg>`
  );
}

/** One icon per mark colour, keyed by the colour. */
export const MARK_ICONS = {} as Record<MarkColour, LabIcon>;
for (const colour of MARK_COLOURS) {
  MARK_ICONS[colour] = new LabIcon({
    name: `jupyterlab_advanced_html_viewer_extension:mark-${colour}`,
    svgstr: swatch(colour)
  });
}

/** The icon of the Mark entry, which opens the submenu of colours. */
export const MARK_MENU_ICON: LabIcon = paletteIcon;

/** The removal control of a panel row: JupyterLab's trash can. */
export const REMOVE_ICON: LabIcon = deleteIcon;

/**
 * An eye in the 16 by 16 box of a menu icon, drawn in the current colour so
 * it follows the button it sits in. The eye says what the mark is now and
 * not what a press would do: open while the mark shows, crossed out while
 * it is hidden (ACC-NOTES-172).
 */
function eye(crossed: boolean): string {
  const stroke = 'fill="none" stroke="currentColor" stroke-width="1.5"';
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16">' +
    `<path d="M1.5 8s2.5-4.5 6.5-4.5S14.5 8 14.5 8s-2.5 4.5-6.5 4.5S1.5 8 1.5 8z" ${stroke}/>` +
    `<circle cx="8" cy="8" r="2" ${stroke}/>` +
    (crossed ? `<path d="M2.5 13.5l11-11" ${stroke}/>` : '') +
    '</svg>'
  );
}

/** The eye a row carries while its mark shows: open. */
export const OPEN_EYE_ICON = new LabIcon({
  name: 'jupyterlab_advanced_html_viewer_extension:open-eye',
  svgstr: eye(false)
});

/** The eye a row carries while its mark is hidden, which is closed: crossed. */
export const CROSSED_EYE_ICON = new LabIcon({
  name: 'jupyterlab_advanced_html_viewer_extension:crossed-eye',
  svgstr: eye(true)
});

/**
 * A speech bubble in the 16 by 16 box of a menu icon, drawn in the current
 * colour so it follows the button it sits in. The bubble stands for the
 * marks and comments, and the diagonal slash says they are hidden. Hidden,
 * the bubble's own strokes stop short of the slash, so the gap takes the
 * colour of whatever bar holds the button instead of painting over it.
 *
 * The gap is the 3.2-wide band around the slash line x + y = 16, whose
 * edges are x + y = 16 - 1.6 sqrt(2) and x + y = 16 + 1.6 sqrt(2). A cut
 * end sits 0.75 sqrt(2) outside its edge along the stroke, so the round cap
 * (radius 0.75) touches the band and never enters it. The second text line
 * lies wholly inside that clearance and is dropped.
 */
function bubble(hidden: boolean): string {
  const stroke =
    'fill="none" stroke="currentColor" stroke-width="1.5" ' +
    'stroke-linecap="round" stroke-linejoin="round"';
  const outline = hidden
    ? 'M9.1765 3.5H2.5V10H2.6765M13.5 5.8235V10H11L8.5 12.5V10.8235'
    : 'M2.5 3.5h11v6.5h-2.5L8.5 12.5V10H2.5z';
  const text = hidden ? 'M4.5 6H6.6765' : 'M4.5 6h7M4.5 8.3h4';
  const slash = `<path d="M2.5 13.5l11-11" ${stroke}/>`;
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16">' +
    `<path d="${outline}" ${stroke}/>` +
    `<path d="${text}" ${stroke}/>` +
    (hidden ? slash : '') +
    '</svg>'
  );
}

/** The bubble the toolbar carries while the marks and comments show. */
export const MARKS_VISIBLE_ICON = new LabIcon({
  name: 'jupyterlab_advanced_html_viewer_extension:marks-visible',
  svgstr: bubble(false)
});

/** The bubble the toolbar carries while the marks and comments are hidden. */
export const MARKS_HIDDEN_ICON = new LabIcon({
  name: 'jupyterlab_advanced_html_viewer_extension:marks-hidden',
  svgstr: bubble(true)
});

/**
 * The control on the minimap strip that expands the panel: a caret pointing
 * the way the panel grows, into the preview on its left.
 */
export const EXPAND_ICON: LabIcon = caretLeftIcon;

/**
 * The control on the expanded panel that collapses it to the minimap: a caret
 * pointing the way the panel shrinks, towards its own edge on the right.
 */
export const COLLAPSE_ICON: LabIcon = caretRightIcon;

/** The icon of the entry that writes a note, and of the edit icon an entry carries. */
export const NOTE_ICON: LabIcon = editIcon;

/** The x an entry carries, which deletes it. */
export const DELETE_NOTE_ICON: LabIcon = closeIcon;

/** The icon of the panel control that adds a note on the document as a whole. */
export const ADD_ICON: LabIcon = addIcon;

/**
 * The toolbar button that shows the page on the whole screen: four corners,
 * the Material Design full-screen icon, painted in the toolbar's icon colour
 * as JupyterLab's own toolbar icons are (class jp-icon3).
 */
export const FULL_SCREEN_ICON = new LabIcon({
  name: 'jupyterlab_advanced_html_viewer_extension:full-screen',
  svgstr:
    '<svg xmlns="http://www.w3.org/2000/svg" width="16" viewBox="1.5 1.5 21 21">' +
    '<path class="jp-icon3" fill="#616161" d="M7 14H5v5h5v-2H7v-3zm-2-4h2V7h3V5H5v5zm12 7h-3v2h5v-5h-2v3zM14 5v2h3v3h2V5h-5z"/>' +
    '</svg>'
});

/** The icon of the entry that puts the panel in each state. */
export const PANEL_ICONS: Record<PanelState, LabIcon> = {
  expanded: listIcon,
  minimap: tableRowsIcon,
  hidden: closeIcon
};
