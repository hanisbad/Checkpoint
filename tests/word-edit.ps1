# Optional local Word test. Use a fresh working copy and never open the source
# in Word. Keep the source, first edit, and formatting-only edit independent.
param(
    [Parameter(Mandatory)][string]$Source,
    [Parameter(Mandatory)][string]$Directory
)
$ErrorActionPreference = 'Stop'
$scratch = Join-Path $Directory 'edit-in-word.docx'
$review = Join-Path $Directory 'review.docx'
$format = Join-Path $Directory 'format.docx'
[IO.File]::Copy($Source, $scratch, $false)
$discard = 0
$office = New-Object -ComObject Word.Application
try {
    $office.Visible = $false
    $office.DisplayAlerts = 0
    $office.AutomationSecurity = 3
    $doc = $office.Documents.Open($scratch, $false, $false, $false)
    try {
        if ($doc.ReadOnly -or $doc.Paragraphs.Count -lt 50 -or $doc.Tables.Count -lt 1) { throw 'Use an editable report with a table.' }
        $doc.TrackRevisions = $false
        foreach ($position in @(0.43, 0.84)) {
            $index = [int]($doc.Paragraphs.Count * $position)
            while ($doc.Paragraphs.Item($index).Range.Text.Trim().Length -lt 15) {
                $index++
                if ($index -gt $doc.Paragraphs.Count) { throw 'No suitable paragraph for test edit.' }
            }
            $marker = if ($position -lt 0.5) { ' REVIEW-MIDDLE' } else { ' REVIEW-END' }
            $target = $doc.Paragraphs.Item($index).Range.End - 1
            $doc.Range($target,$target).InsertAfter($marker)
        }
        $doc.Tables.Item(1).Cell(1,1).Range.InsertBefore('REVIEW-CELL ')
        $doc.Content.InsertAfter([char]13 + 'CHECKPOINT-APPENDIX')
        $doc.Save()
        [IO.File]::Copy($scratch, $review, $false)
        $doc.Paragraphs.Last.Range.Font.Italic = -1
        $doc.Save()
        [IO.File]::Copy($scratch, $format, $false)
        Write-Output 'Saved text, table and formatting revisions with Microsoft Word.'
    } finally {
        $doc.Close([ref]$discard)
    }
} finally {
    $office.Quit([ref]$discard)
    [void][Runtime.InteropServices.Marshal]::ReleaseComObject($office)
}
