// KhervePDF-React — kPDF, a PDF viewer and editor (Rust + React).
// Copyright (C) 2026 Gwilherm Kerherve. GPL-3.0-or-later: see LICENSE.
//
// Help (F1): how to do the usual things, and every shortcut.
import { showInfo } from './Dialogs.tsx'
import { COMMANDS, shortText } from './ribbonModel.ts'

const mac = typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform)
export const keyText = (k: string) => (mac ? k.replace('Ctrl+', '⌘').replace('Shift+', '⇧').replace('Alt+', '⌥') : k)

const HOW: [string, string][] = [
  ['Change words in a PDF', 'Edit ▸ Edit Text, then click a paragraph. Type, and press Done. Lines you do not touch stay exactly as they were. A scanned page is a picture: write over it with a Text Box instead.'],
  ['Write on a page', 'Annotate ▸ Text Box, then click or drag. Pick Object moves, resizes and restyles it later; a double-click changes its words.'],
  ['Highlight', 'Choose Highlight and drag over the words, or select the words first and then press Highlight.'],
  ['Sign', 'Annotate ▸ Sign. Draw your signature once; it is kept on this computer.'],
  ['Sign with a certificate', 'Tools ▸ Digital Signature. It shows that nothing changed since you signed. Use the .p12 or .pfx file you were given, or make one there. The same button checks the signatures a PDF already has.'],
  ['Fill in a form', 'Click a field on the page and type. Flatten makes the answers permanent.'],
  ['Remove something for good', 'Edit ▸ Redact, drag over it, then Apply Redactions and save. Cover only hides it.'],
  ['Reorder pages', 'Drag them in the Pages panel. Ctrl or Shift picks several, for Delete, Rotate and Extract.'],
  ['Compare two PDFs', 'Tools ▸ Compare: words taken out are red, new ones green, and the list at the left jumps to each change.'],
  ['Go back to an earlier version', 'Tools ▸ History: every save is kept. Look at a version, compare it with the document as it is now, or restore it. Undo takes a restore back.'],
  ['Work with Claude', 'Tools ▸ Connect to Claude: press Connect next to your assistant and restart it. Then ask it to read, edit, mark up or fill in the PDF you have open.'],
  ['Search a scan', 'Edit ▸ Recognise Text reads scanned pages, so that their words can be found, selected and copied.'],
  ['Read in two columns', 'At the right of the status bar: one page across, two pages across, and No Page Breaks, which joins the pages into one continuous sheet.'],
  ['See only the document', 'The arrow at the right of the tabs hides the ribbon. View ▸ Reading View hides everything; Esc comes back.'],
]

function GuideText() {
  return (
    <div className='guide'>
      {HOW.map(([q, a]) => <section key={q}><h3>{q}</h3><p>{a}</p></section>)}
      <h3>Shortcuts</h3>
      <table><tbody>
        {Object.values(COMMANDS).filter(c => c.shortcut && !c.later).map(c => <tr key={c.id}><td>{shortText(c.text)}</td><td><kbd>{keyText(c.shortcut!)}</kbd></td></tr>)}
      </tbody></table>
    </div>
  )
}
export const showGuide = () => showInfo('kPDF Help', <GuideText />, true)
