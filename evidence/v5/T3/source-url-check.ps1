# Re-check that the 8 cited source URLs still resolve (HTTP status + effective URL).
# Usage (from repo root):  pwsh -File evidence/v5/T3/source-url-check.ps1
# Note: vendors change page content; hashes in sources.json are for the saved snapshots only.
$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent (Split-Path -Parent (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)))
if (-not (Test-Path (Join-Path $repo 'deliverables\v5\T3\model\sources.json'))) { $repo = 'E:\ArmyWan' }
$manifest = Get-Content (Join-Path $repo 'deliverables\v5\T3\model\sources.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$out = Join-Path $repo 'evidence\v5\T3\source-url-check.txt'
$lines = @("# URL/redirect check (re-runnable; captured snapshot was 2027-01-01). Run at $(Get-Date).ToString('yyyy-MM-ddTHH:mm:ssK')")
foreach ($s in $manifest.sources) {
  try {
    $r = Invoke-WebRequest -Uri $s.url -MaximumRedirection 8 -TimeoutSec 60 -UseBasicParsing
    $eff = $r.BaseResponse.ResponseUri.AbsoluteUri
    $lines += "$($s.url) => $($r.StatusCode) $eff"
  } catch {
    $lines += "$($s.url) => ERROR $($_.Exception.Message)"
  }
  Start-Sleep -Milliseconds 400
}
$lines | Set-Content -Path $out -Encoding UTF8
$lines | Write-Output
