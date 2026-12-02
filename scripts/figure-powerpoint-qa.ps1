param([string]$ArtifactDirectory = 'D:\科研agent\outputs\figure-upgrade-20261031')
$ErrorActionPreference = 'Stop'
$ownedApp = @(Get-Process POWERPNT -ErrorAction SilentlyContinue).Count -eq 0
$application = New-Object -ComObject PowerPoint.Application
$presentation = $null
function Get-LeafShapes($collection) {
  foreach ($shape in $collection) {
    if ($shape.Type -eq 6) { Get-LeafShapes $shape.GroupItems } else { $shape }
  }
}
try {
  $source = Join-Path $ArtifactDirectory 'editable-architecture.pptx'
  $presentation = $application.Presentations.Open($source, $false, $false, $false)
  $slide = $presentation.Slides.Item(1)
  $slide.Export((Join-Path $ArtifactDirectory 'powerpoint-render.png'), 'PNG', 1600, 1000)
  $leaves = @(Get-LeafShapes $slide.Shapes)
  $texts = @($leaves | Where-Object { $_.HasTextFrame -eq -1 -and $_.TextFrame.HasText -eq -1 })
  $arrows = @($leaves | Where-Object { $_.Line.EndArrowheadStyle -gt 1 -or $_.Line.BeginArrowheadStyle -gt 1 })
  $fills = @($leaves | Where-Object { $_.HasTextFrame -ne -1 -or $_.TextFrame.HasText -ne -1 } | Where-Object { $_.Fill.Visible -eq -1 })
  if ($texts.Count -lt 10 -or $arrows.Count -lt 3 -or $fills.Count -lt 5) { throw 'Missing editable text, arrows or shapes.' }
  $measurements = @($texts | ForEach-Object { @{name=$_.Name;text=$_.TextFrame.TextRange.Text;x=$_.Left;y=$_.Top;w=$_.Width;h=$_.Height;boundX=$_.TextFrame2.TextRange.BoundLeft;boundY=$_.TextFrame2.TextRange.BoundTop;boundW=$_.TextFrame2.TextRange.BoundWidth;boundH=$_.TextFrame2.TextRange.BoundHeight;fontSize=$_.TextFrame.TextRange.Font.Size} })
  $textTarget=$texts | Where-Object { $_.TextFrame.TextRange.Text -eq 'Input' } | Select-Object -First 1
  if (-not $textTarget) { throw 'Input label missing.' }
  $textTarget.TextFrame.TextRange.Text='Edited input'
  $fillTarget=$fills | Select-Object -Last 1
  $fillName=$fillTarget.Name
  $fillTarget.Fill.ForeColor.RGB=255
  $arrowTarget=$arrows | Select-Object -First 1
  $arrowName=$arrowTarget.Name
  $arrowTarget.Line.Weight=3
  $edited=Join-Path $ArtifactDirectory 'powerpoint-edited.pptx'
  $presentation.SaveAs($edited,24)
  $presentation.Close();$presentation=$null
  $presentation=$application.Presentations.Open($edited,$true,$false,$false)
  $reopened=@(Get-LeafShapes $presentation.Slides.Item(1).Shapes)
  if (-not ($reopened | Where-Object { $_.HasTextFrame -eq -1 -and $_.TextFrame.TextRange.Text -eq 'Edited input' })) { throw 'Edited text not retained.' }
  if (-not ($reopened | Where-Object { $_.Name -eq $fillName -and $_.Fill.ForeColor.RGB -eq 255 })) { throw 'Shape edit not retained.' }
  if (-not ($reopened | Where-Object { $_.Name -eq $arrowName -and $_.Line.Weight -eq 3 })) { throw 'Arrow edit not retained.' }
  $presentation.Close();$presentation=$null
  foreach ($name in @('style-pipeline','transforms-wide')) {
    $additional=Join-Path $ArtifactDirectory ($name+'.pptx')
    if (Test-Path -LiteralPath $additional) {
      $presentation=$application.Presentations.Open($additional,$true,$false,$false)
      $presentation.Slides.Item(1).Export((Join-Path $ArtifactDirectory ($name+'-powerpoint.png')),'PNG',1600,900)
      $presentation.Close();$presentation=$null
    }
  }
  $result=@{application=$application.Name;version=$application.Version;nativeObjects=$leaves.Count;editableTexts=$texts.Count;editableArrows=$arrows.Count;editableFills=$fills.Count;editsSavedAndReopened=$true;measurements=$measurements}
  $result | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath (Join-Path $ArtifactDirectory 'powerpoint-qa.json') -Encoding utf8
  $result | Select-Object application,version,nativeObjects,editableTexts,editableArrows,editableFills,editsSavedAndReopened | Format-List
} finally {
  if ($presentation) { $presentation.Close() }
  if ($ownedApp) { $application.Quit() }
  [System.Runtime.InteropServices.Marshal]::ReleaseComObject($application) | Out-Null
}
