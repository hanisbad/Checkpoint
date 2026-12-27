param(
    [Parameter(Mandatory)][string]$Directory,
    [string]$VerifyFile,
    [string]$Expected = 'First submission',
    [switch]$StructureOnly
)
$ErrorActionPreference='Stop'
$office = New-Object -ComObject Word.Application
$office.Visible = $false
$office.DisplayAlerts = 0
$office.AutomationSecurity = 3
$discard=0
try {
    if ($VerifyFile) {
        $doc = $office.Documents.Open($VerifyFile,$false,$true,$false)
        try {
            if ((!$StructureOnly -and !$doc.Content.Text.Contains($Expected)) -or $doc.Paragraphs.Count -lt 5 -or $doc.Tables.Count -lt 1) {
                throw 'Word reopened the document with unexpected text or structure.'
            }
            Write-Output ("Word opened the document read-only. {0} pages, {1} sections, {2} tables and {3} inline shapes." -f $doc.ComputeStatistics(2),$doc.Sections.Count,$doc.Tables.Count,$doc.InlineShapes.Count)
        } finally {$doc.Close([ref]$discard)}
    } else {
        foreach ($draft in 'First submission','Reviewed draft'){
            $doc=$office.Documents.Add()
            try {
                $doc.Content.Text="Karya Tulis Ilmiah (KARTUL)"+[char]13+"Growth of bean plants"+[char]13+$draft+[char]13+"Research & observations"+[char]13+"Day one findings"+[char]13
                $doc.Paragraphs.Item(1).Range.Font.Bold=1
                $doc.Paragraphs.Item(1).Range.Font.Size=20
                $end=$doc.Range($doc.Content.End-1,$doc.Content.End-1)
                $table=$doc.Tables.Add($end,2,2)
                $table.Cell(1,1).Range.Text='Plant'
                $table.Cell(1,2).Range.Text='Height'
                $table.Cell(2,1).Range.Text='Bean A'
                $table.Cell(2,2).Range.Text=if($draft -eq 'First submission'){'12 cm'}else{'15 cm'}
                $target=Join-Path $Directory ($draft+'.docx')
                $doc.SaveAs2($target,16)
            } finally {$doc.Close([ref]$discard)}
        }
    }
} finally {
    $office.Quit([ref]$discard)
    [void][Runtime.InteropServices.Marshal]::ReleaseComObject($office)
}
