# kPDF

View, annotate and edit PDFs. kPDF is KhervePDF rewritten in Rust with a React window.

- **View**: continuous, two pages, fit width or page, night and sepia colours, reading view with nothing but the document, slideshow, read aloud.
- **Edit**: change the words of a paragraph in place, move or delete text, pictures, cover, true redaction.
- **Annotate**: highlight, underline, pen, shapes, text boxes, notes, stamps, signature.
- **Pages**: insert, delete, rotate, reorder, merge, extract, split, crop, numbers, watermark, bookmarks.
- **Forms and passwords**: fill in fields, open and save encrypted files.
- **Certificate signatures**: sign with a .p12 or .pfx file, make one, check the signatures of a PDF.

Not here yet, still in the Python KhervePDF: KherveRef.

## Build

Needs Rust, Node 22 or later and a C compiler.

    npm install
    npm run tauri dev

## Licence

GPL-3.0-or-later. MuPDF, which kPDF is linked with, is AGPL-3.0.
