"""Create and independently reopen the formatted DOCX test fixture using python-docx."""
from pathlib import Path
import sys

from docx import Document

directory = Path(sys.argv[1])
drafts = {"First submission": "12 cm", "Reviewed draft": "15 cm"}

if directory.suffix.lower() == ".docx":
    doc = Document(directory)
    assert doc.paragraphs[0].text == "Karya Tulis Ilmiah (KARTUL)"
    assert doc.paragraphs[0].style.name == "Title"
    assert doc.paragraphs[2].text == "First submission"
    assert doc.tables[0].cell(1, 1).text == "12 cm"
    assert "cahaya" in doc.paragraphs[4].text
    print("Reopened recovered paper with original heading, Indonesian paragraph and table.")
else:
    directory.mkdir(parents=True, exist_ok=True)
    for draft, height in drafts.items():
        doc = Document()
        doc.add_heading("Karya Tulis Ilmiah (KARTUL)", 0)
        doc.add_heading("Pertumbuhan kacang hijau", 1)
        doc.add_paragraph(draft)
        doc.add_heading("Research & observations", 2)
        doc.add_paragraph("Pengaruh cahaya terhadap pertumbuhan tanaman – hari pertama.")
        table = doc.add_table(rows=2, cols=2, style="Table Grid")
        for cell, value in zip(table._cells, ("Plant", "Height", "Bean A", height)):
            cell.text = value
        doc.save(directory / (draft + ".docx"))
