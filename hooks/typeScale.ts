import { SEGMENT_HEIGHT } from './barSvg'

// One type scale for the usage row and the progress row (desktop): a body size for values and titles, a smaller muted
// size for labels and times, and one track thickness. Pure constants: no `$`, no I/O.

/** Text size step of values and titles (`Text size`). */
export const BODY_SIZE = 'body'
/** Text size step of labels and times, drawn muted. */
export const SMALL_SIZE = 'footnote'

/** The same sizes in px, for the usage row's SVG text (the body face is 14 px, the footnote 12 px). */
export const BODY_PX = 14
export const SMALL_PX = 12

/** Track thickness in px of every bar and meter. */
export const TRACK_PX = SEGMENT_HEIGHT

/** Desktop vertical rhythm of the band, in px: the usage row to the progress header, and the header to the first expanded list row. */
export const GAP_USAGE_TO_HEADER_PX = 12
export const GAP_HEADER_TO_LIST_PX = 8

/** Desktop hairline between the usage row and the progress row: its thickness in px. It sits in the middle of GAP_USAGE_TO_HEADER_PX (half above, half below). */
export const DIVIDER_PX = 1

/** The hairline's color: neutral grey at about 10% alpha, so it reads on light and dark themes and stays quieter than the empty meter track. */
export const DIVIDER_COLOR = '#8080801A'
