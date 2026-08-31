param(
  [string]$NodePath = "node"
)

$ErrorActionPreference = "Stop"
$projectRoot = Split-Path -Parent $PSScriptRoot
$htmlPath = Join-Path $projectRoot "index.html"
$serviceWorkerPath = Join-Path $projectRoot "sw.js"
$testPath = Join-Path $PSScriptRoot "run-tests.js"

$html = [IO.File]::ReadAllText($htmlPath, [Text.Encoding]::UTF8)
$matches = [regex]::Matches(
  $html,
  '<script(?:\s[^>]*)?>([\s\S]*?)</script>',
  [Text.RegularExpressions.RegexOptions]::IgnoreCase
)
if ($matches.Count -ne 1) {
  throw "index.html のインラインJSは1本である必要があります。実測: $($matches.Count)本"
}

$matches[0].Groups[1].Value | & $NodePath --check -
if ($LASTEXITCODE -ne 0) { throw "index.html inline JS: node --check failed" }
Write-Output "PASS  index.html inline JS node --check"

& $NodePath --check $serviceWorkerPath
if ($LASTEXITCODE -ne 0) { throw "sw.js: node --check failed" }
Write-Output "PASS  sw.js node --check"

& $NodePath $testPath
if ($LASTEXITCODE -ne 0) { throw "unit tests failed" }
