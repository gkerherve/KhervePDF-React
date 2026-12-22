// KhervePDF-React — kPDF, a PDF viewer and editor (Rust + React).
// Copyright (C) 2026 Gwilherm Kerherve. GPL-3.0-or-later: see LICENSE.
//
// The ribbon as plain data, in the shape kTeX and kBook use. `&` marks the
// menu mnemonic, as in Qt. A command with `later` is one of the Python
// KhervePDF's that has not moved over yet: shown, greyed, never hidden.
export interface MenuItem {
  text: string, detail?: string, icon?: string, iconArg?: string, command?: string, checkable?: boolean, checked?: boolean,
  disabled?: boolean, items?: MenuEntry[],
}
export type MenuEntry = MenuItem | string

export interface Command {
  id: string, text: string, ribbon?: string, icon?: string, iconArg?: string, shortcut?: string, keys?: string[], tooltip?: string,
  checkable?: boolean, checked?: boolean, group?: string, popup?: 'split' | 'instant', menu?: MenuEntry[], later?: string,
}
export type Widget = { widget: 'style' }
export type RibbonItem = string | Widget
export interface RibbonGroup { label: string, large?: RibbonItem[], rows?: RibbonItem[][], text?: boolean, keep?: boolean }
export interface RibbonTab { name: string, groups: RibbonGroup[] }

const LATER = 'a later version'
const tool = (id: string, text: string, tooltip: string, o: Partial<Command> = {}): Command =>
  ({ id, text, tooltip, icon: id.replace(/^tool_/, ''), checkable: true, group: 'tool', ...o })

export const STAMPS = ['Approved', 'Draft', 'Confidential', 'Final', 'NotApproved', 'Experimental', 'Expired', 'ForComment', 'TopSecret', 'Sold']
const spaced = (s: string) => s.replace(/([a-z])([A-Z])/g, '$1 $2')

const cmds: Command[] = [
  { id: 'new', text: '&New', icon: 'new', shortcut: 'Ctrl+N', tooltip: 'A new PDF with one blank A4 page' },
  { id: 'open', text: '&Open…', icon: 'open', shortcut: 'Ctrl+O', tooltip: 'Open a PDF; a picture or an e-book becomes one', popup: 'split', menu: [] },
  { id: 'save', text: '&Save', icon: 'save', shortcut: 'Ctrl+S', tooltip: 'Save the changes in the PDF' },
  { id: 'save_as', text: 'Save &As…', icon: 'save_as', shortcut: 'Ctrl+Shift+S' },
  { id: 'save_small', text: 'Save Smaller…', icon: 'compress', tooltip: 'A copy without unused parts, everything compressed' },
  { id: 'close_tab', text: '&Close', icon: 'close', shortcut: 'Ctrl+W' },
  { id: 'print', text: '&Print…', icon: 'print', shortcut: 'Ctrl+P' },
  { id: 'export', text: '&Export', icon: 'export', popup: 'instant', tooltip: 'Pages as pictures, or the text', menu: ['export_png', 'export_txt'] },
  { id: 'export_png', text: 'Pages as Pictures…', icon: 'picture' },
  { id: 'export_txt', text: 'Text…', icon: 'text_file' },

  { id: 'undo', text: '&Undo', icon: 'undo', shortcut: 'Ctrl+Z' },
  { id: 'redo', text: '&Redo', icon: 'redo', shortcut: 'Ctrl+Shift+Z', keys: ['Ctrl+Y'] },
  { id: 'copy', text: '&Copy', icon: 'copy', shortcut: 'Ctrl+C', tooltip: 'Copy the selected text' },
  { id: 'select_all', text: 'Select &All', icon: 'select_all', shortcut: 'Ctrl+A', tooltip: 'Select the text of this page' },
  { id: 'delete', text: '&Delete', icon: 'delete', shortcut: 'Delete', tooltip: 'Delete the selected annotation or picture' },
  { id: 'find', text: '&Find', icon: 'find', shortcut: 'Ctrl+F', tooltip: 'Find words in the document' },

  tool('tool_select', 'Select', 'Select text; click a link to follow it', { shortcut: 'V', icon: 'select_text' }),
  tool('tool_hand', 'Hand', 'Drag the page to move around', { shortcut: 'H' }),
  tool('tool_object', 'Annotations', 'Click an annotation to move, resize, restyle or delete it', { shortcut: 'A', ribbon: 'Pick Object' }),
  tool('tool_highlight', 'Highlight', 'Drag over text to highlight it', { shortcut: 'Shift+H' }),
  tool('tool_underline', 'Underline', 'Drag over text to underline it', { shortcut: 'U' }),
  tool('tool_strikeout', 'Strikethrough', 'Drag over text to strike it out', { shortcut: 'K' }),
  tool('tool_squiggly', 'Squiggly', 'Drag over text for a wavy underline'),
  tool('tool_pen', 'Pen', 'Draw freehand', { shortcut: 'P' }),
  tool('tool_line', 'Line', 'Drag to draw a line (Shift: straight)', { shortcut: 'L' }),
  tool('tool_arrow', 'Arrow', 'Drag to draw an arrow (Shift: straight)', { shortcut: 'Shift+A' }),
  tool('tool_rect', 'Rectangle', 'Drag to draw a rectangle (Shift: a square)', { shortcut: 'R' }),
  tool('tool_ellipse', 'Ellipse', 'Drag to draw an ellipse (Shift: a circle)', { shortcut: 'O' }),
  tool('tool_text', 'Text Box', 'Drag a box, or click, and type', { shortcut: 'T' }),
  tool('tool_note', 'Sticky Note', 'Click to leave a note', { shortcut: 'N', ribbon: 'Note' }),
  tool('tool_erase', 'Eraser', 'Click or drag over annotations to delete them', { shortcut: 'E' }),
  { id: 'stamp', text: 'Stamp', icon: 'stamp', popup: 'instant', tooltip: 'Choose a stamp, then drag it onto the page',
    menu: STAMPS.map(s => ({ text: spaced(s), command: `stamp:${s}` })) },
  { id: 'signature', text: 'Sign', icon: 'signature', popup: 'split', tooltip: 'Drag your drawn signature onto the page', menu: ['signature_new'] },
  { id: 'signature_new', text: 'Draw a New Signature…', icon: 'signature' },
  { id: 'comments', text: 'Comments', icon: 'comments', checkable: true, tooltip: 'Every annotation of the document, in a list' },
  { id: 'flatten', text: 'Flatten', icon: 'flatten', tooltip: 'Make annotations and form fields part of the page: nobody can change them after' },

  tool('tool_edit_text', 'Edit Text', 'Click a paragraph to change its words', { shortcut: 'Shift+E', ribbon: 'Edit Text' }),
  tool('tool_move_text', 'Move Text', 'Drag a paragraph somewhere else'),
  tool('tool_picture', 'Pictures', 'Click a picture to move, resize or delete it', { ribbon: 'Edit Picture' }),
  { id: 'insert_image', text: 'Insert Picture…', icon: 'image', ribbon: 'Insert Picture', tooltip: 'Choose a picture, then drag where it goes' },
  { id: 'delete_text', text: 'Delete Selected Text', icon: 'delete_text', tooltip: 'Take the selected text off the page' },
  tool('tool_whiteout', 'Cover', 'Drag a white box over something (it stays underneath: use Redact to remove it)'),
  tool('tool_redact', 'Redact', 'Mark an area to remove for good'),
  { id: 'apply_redact', text: 'Apply Redactions', icon: 'apply_redact', tooltip: 'Remove for good everything marked' },
  { id: 'highlight_fields', text: 'Fill In Form', icon: 'form', tooltip: 'Go to the first field of the form; fields are filled in on the page' },

  { id: 'page_insert', text: 'Insert Blank Page', ribbon: 'Blank Page', icon: 'page_insert', tooltip: 'After this page' },
  { id: 'page_file', text: 'Insert PDF or Picture…', ribbon: 'Insert File', icon: 'page_merge', tooltip: 'Add another PDF\'s pages, or pictures, after this page' },
  { id: 'page_delete', text: 'Delete Pages', icon: 'page_delete', tooltip: 'Delete the pages picked in the side panel, or this one' },
  { id: 'page_duplicate', text: 'Duplicate Page', icon: 'page_duplicate' },
  { id: 'rotate_l', text: 'Rotate Left', icon: 'rotate_l', shortcut: 'Ctrl+Shift+L' },
  { id: 'rotate_r', text: 'Rotate Right', icon: 'rotate_r', shortcut: 'Ctrl+Shift+R' },
  { id: 'page_up', text: 'Move Page Earlier', icon: 'page_up' },
  { id: 'page_down', text: 'Move Page Later', icon: 'page_down' },
  { id: 'extract', text: 'Extract Pages…', icon: 'extract', tooltip: 'Save the picked pages as a new PDF' },
  { id: 'split', text: 'Split…', icon: 'split', tooltip: 'Cut the document into several PDFs' },
  tool('tool_crop', 'Crop', 'Drag over what to keep of this page'),
  { id: 'uncrop', text: 'Remove Crop', icon: 'uncrop' },
  { id: 'page_numbers', text: 'Page Numbers…', icon: 'page_numbers', tooltip: 'Page numbers, Bates numbers, a header or a footer' },
  { id: 'watermark', text: 'Watermark…', icon: 'watermark' },
  { id: 'bookmark_add', text: 'Bookmark This Page…', icon: 'bookmark', ribbon: 'Add Bookmark' },
  { id: 'properties', text: 'Properties…', icon: 'properties', tooltip: 'Title, author, subject, keywords' },
  { id: 'password', text: 'Password…', icon: 'lock', tooltip: 'Ask for a password to open this PDF, or stop asking' },

  { id: 'side_pages', text: 'Pages Panel', icon: 'thumbs', checkable: true, ribbon: 'Pages' },
  { id: 'side_outline', text: 'Bookmarks Panel', icon: 'outline', checkable: true, ribbon: 'Bookmarks' },
  { id: 'zoom_in', text: 'Zoom &In', icon: 'zoom_in', shortcut: 'Ctrl+=' },
  { id: 'zoom_out', text: 'Zoom &Out', icon: 'zoom_out', shortcut: 'Ctrl+-' },
  { id: 'zoom_100', text: 'Actual Size', icon: 'zoom_100', shortcut: 'Ctrl+0' },
  { id: 'fit_width', text: 'Fit &Width', icon: 'fit_width', shortcut: 'Ctrl+1', checkable: true },
  { id: 'fit_page', text: 'Fit &Page', icon: 'fit_page', shortcut: 'Ctrl+2', checkable: true },
  { id: 'two_pages', text: 'Two Pages', icon: 'two_pages', checkable: true, tooltip: 'Pages side by side' },
  { id: 'seamless', text: 'No Page Breaks', icon: 'seamless', checkable: true, tooltip: 'One continuous sheet, with no gap between the pages' },
  { id: 'night', text: 'Night Reading', icon: 'night', popup: 'instant', menu: ['night_off', 'night_dark', 'night_invert', 'night_sepia'], tooltip: 'Colours that are easier on the eyes; the PDF stays as it is' },
  { id: 'night_off', text: 'Off', checkable: true, group: 'night' },
  { id: 'night_dark', text: 'Soft Dark', checkable: true, group: 'night' },
  { id: 'night_invert', text: 'Inverted', checkable: true, group: 'night' },
  { id: 'night_sepia', text: 'Sepia', checkable: true, group: 'night' },
  { id: 'theme_light', text: 'Light Theme', icon: 'light', checkable: true, group: 'theme', ribbon: 'Light' },
  { id: 'theme_dark', text: 'Dark Theme', icon: 'night', checkable: true, group: 'theme', ribbon: 'Dark' },
  { id: 'ribbon_fold', text: 'Hide Ribbon', icon: 'ribbon_fold', shortcut: 'Ctrl+F1', tooltip: 'Keep only the tab names; click one to bring the ribbon back' },
  { id: 'reading', text: 'Reading View', icon: 'reading', shortcut: 'Ctrl+Shift+F', keys: ['F8'], checkable: true, tooltip: 'Only the document: no ribbon, no panels. Esc comes back' },
  { id: 'slideshow', text: 'Slideshow', icon: 'slideshow', shortcut: 'F5', tooltip: 'One page at a time on the full screen' },
  { id: 'read_aloud', text: 'Read Aloud', icon: 'read_aloud', checkable: true, tooltip: 'Read the selection, or this page and on' },

  { id: 'compare', text: 'Compare…', icon: 'compare', tooltip: 'The words that changed between two PDFs' },
  { id: 'ocr', text: 'Recognise Text', icon: 'ocr', tooltip: 'Makes scanned pages searchable: reads their words' },
  { id: 'git', text: 'History', icon: 'history', tooltip: 'Earlier versions of this PDF: look at them, compare, or go back' },
  { id: 'connect', text: 'Connect to Claude…', icon: 'ai', tooltip: 'Let Claude, or another assistant, work in the PDFs you have open (MCP)' },
  { id: 'digital_sign', text: 'Digital Signature', icon: 'certificate', tooltip: 'Sign this PDF with a certificate, or see whether its signatures still hold' },
  { id: 'kref', text: 'Add to KherveRef', icon: 'reference', later: LATER },

  { id: 'user_guide', text: 'Help', icon: 'help', shortcut: 'F1', tooltip: 'How to do things in kPDF, and the shortcuts' },
  { id: 'update', text: 'Check for Updates', icon: 'update' },
  { id: 'auto_update', text: 'Check Every Day', icon: 'auto_update', checkable: true },
  { id: 'about', text: 'About kPDF', icon: 'about' },
]

export const COMMANDS: Record<string, Command> = Object.fromEntries(cmds.map(c => [c.id, c]))

export const RIBBON_TABS: RibbonTab[] = [
  { name: 'Home', groups: [
    { label: 'File', large: ['open', 'save'], rows: [['new'], ['save_as'], ['print']], text: true },
    { label: 'Tools', large: ['tool_select', 'tool_hand', 'find'], rows: [['copy'], ['select_all'], ['tool_object']], text: true },
    { label: 'Mark Up', large: ['tool_highlight', 'tool_note', 'tool_text', 'tool_pen'] },
    { label: 'Edit', large: ['tool_edit_text', 'signature'] },
    { label: 'Zoom', large: ['fit_width', 'fit_page'], rows: [['zoom_in'], ['zoom_out'], ['zoom_100']], text: true },
    { label: 'Show', large: ['reading'] },
  ] },
  { name: 'Annotate', groups: [
    { label: 'Pick', large: ['tool_object', 'tool_erase'] },
    { label: 'Text', large: ['tool_highlight'], rows: [['tool_underline'], ['tool_strikeout'], ['tool_squiggly']], text: true },
    { label: 'Draw', large: ['tool_pen'], rows: [['tool_line', 'tool_rect'], ['tool_arrow', 'tool_ellipse']], text: true },
    { label: 'Write', large: ['tool_text', 'tool_note', 'stamp', 'signature'] },
    { label: 'Style', large: [{ widget: 'style' }], keep: true },
    { label: 'Comments', large: ['comments', 'flatten'] },
  ] },
  { name: 'Edit', groups: [
    { label: 'Text', large: ['tool_edit_text', 'tool_move_text', 'delete_text'] },
    { label: 'Pictures', large: ['insert_image', 'tool_picture'] },
    { label: 'Hide', large: ['tool_whiteout', 'tool_redact', 'apply_redact'] },
    { label: 'Form', large: ['highlight_fields'] },
    { label: 'Recognise', large: ['ocr'] },
  ] },
  { name: 'Pages', groups: [
    { label: 'Add', large: ['page_insert', 'page_file', 'page_duplicate'] },
    { label: 'Change', large: ['page_delete'], rows: [['rotate_l', 'page_up'], ['rotate_r', 'page_down']], text: true },
    { label: 'Crop', large: ['tool_crop', 'uncrop'] },
    { label: 'Take Out', large: ['extract', 'split', 'export'] },
    { label: 'On Every Page', large: ['page_numbers', 'watermark'] },
    { label: 'Document', large: ['bookmark_add', 'properties', 'password', 'save_small'] },
  ] },
  { name: 'View', groups: [
    { label: 'Show', large: ['reading', 'slideshow', 'ribbon_fold'] },
    { label: 'Panels', large: ['side_pages', 'side_outline', 'comments'] },
    { label: 'Zoom', large: ['fit_width', 'fit_page', 'two_pages', 'seamless'], rows: [['zoom_in'], ['zoom_out'], ['zoom_100']], text: true },
    { label: 'Reading', large: ['night', 'read_aloud'] },
    { label: 'Theme', large: ['theme_light', 'theme_dark'] },
  ] },
  { name: 'Tools', groups: [
    { label: 'Compare', large: ['compare'] },
    { label: 'Assistants', large: ['connect', 'kref'] },
    { label: 'Versions', large: ['git'] },
    { label: 'Certificates', large: ['digital_sign'] },
  ] },
  { name: 'Help', groups: [
    { label: 'Learn', large: ['user_guide'] },
    { label: 'Updates', large: ['update', 'auto_update'] },
    { label: 'kPDF', large: ['about'] },
  ] },
]

// A label on the ribbon: no mnemonic mark, no dots.
export const shortText = (s: string) => s.replace(/&(?!&)/g, '').replace(/&&/g, '&').replace(/…$/, '')

// A big button's label on two lines, cut where the halves are most even.
export function bigLabel(text: string): [string, string] {
  const w = text.split(' ')
  if (w.length < 2) return [text, '']
  let best: [string, string] = [text, '']
  for (let i = 1; i < w.length; i++) {
    const t: [string, string] = [w.slice(0, i).join(' '), w.slice(i).join(' ')]
    if (Math.max(t[0].length, t[1].length) < Math.max(best[0].length, best[1].length)) best = t
  }
  return best
}
