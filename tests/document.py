"""Make controlled revisions in memory. Never write to the supplied document."""
from hashlib import sha256
from io import BytesIO
from pathlib import Path
import sys
from zipfile import ZipFile

from docx import Document


def inspect(data):
    with ZipFile(BytesIO(data)) as archive:
        assert archive.testzip() is None
        media = {
            path: sha256(archive.read(path)).digest()
            for path in archive.namelist()
            if path.startswith("word/media/")
        }
    doc = Document(BytesIO(data))
    return (len(doc.paragraphs), len(doc.sections), len(doc.tables), len(doc.inline_shapes), media)


def prepare(data, destination):
    doc = Document(BytesIO(data))
    assert len(doc.paragraphs) > 50 and doc.tables, "Use a long report with a table"
    # Two distant changes to an existing file, plus a table cell and a new paragraph.
    for fraction, token in [(0.43, "REVIEW-MIDDLE"), (0.84, "REVIEW-END")]:
        start = int(len(doc.paragraphs) * fraction)
        paragraph = next(p for p in doc.paragraphs[start:] if len(p.text.strip()) > 15)
        paragraph.add_run(" " + token).bold = True
    doc.tables[0].cell(0, 0).paragraphs[0].add_run(" REVIEW-CELL")
    doc.add_paragraph("CHECKPOINT-APPENDIX")
    doc.save(destination / "review.docx")
    doc.paragraphs[-1].runs[0].italic = True
    doc.save(destination / "format.docx")
    assert inspect((destination / "review.docx").read_bytes())[-1] == inspect(data)[-1]
    assert (destination / "format.docx").read_bytes() != (destination / "review.docx").read_bytes()
    print("Made separate text, table and formatting edits. All original media retained.")


action, source, target = sys.argv[1:]
original = Path(source).read_bytes()
if action == "prepare":
    prepare(original, Path(target))
elif action == "verify":
    restored = Path(target).read_bytes()
    assert restored == original
    result = inspect(restored)
    assert result == inspect(original)
    print("Verified exact bytes, ZIP integrity, {} paragraphs, {} sections, {} tables, {} inline shapes and {} media files.".format(*result[:-1], len(result[-1])))
else:
    raise ValueError("Unsupported action")
