param(
  [Parameter(Mandatory=$true, Position=0)][ValidateSet('init','connect','models','managed-step','codex','session','watch','background','template-guard','commit-guard')][string]$Task,
  [Parameter(ValueFromRemainingArguments=$true)][string[]]$Arguments
)
$ErrorActionPreference = 'Stop'
Import-Module "$PSHOME\Modules\Microsoft.PowerShell.Management\Microsoft.PowerShell.Management.psd1"
Import-Module "$PSHOME\Modules\Microsoft.PowerShell.Utility\Microsoft.PowerShell.Utility.psd1"
$pluginPath = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$runtimePath = Join-Path $pluginPath 'runtime/windows/node'
$packagingFailure = 'Stagekeeper Windows package is missing or invalid. Report a packaging failure; do not install Node or WSL as a workaround.'
$needsBundledNode = $Task -in 'codex','managed-step'
for ($i = 0; $i -lt $Arguments.Count - 1; $i++) { if ($Arguments[$i] -eq '--client' -and $Arguments[$i + 1] -eq 'codex') { $needsBundledNode = $true } }
if (Test-Path -LiteralPath $runtimePath) {
  $nodePath = Join-Path $runtimePath 'node.exe'
  try {
    $provenance = Get-Content -LiteralPath (Join-Path $runtimePath 'provenance.json') -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($provenance.format -ne 'stagekeeper-windows-node-v1' -or $provenance.version -ne '22.23.3' -or $provenance.architecture -ne 'x64' -or
        $provenance.sourceSha256 -ne '9436c81b284889303d39f5b8bd629bf19e790c665ccb94b4994aa87220d9799a' -or
        (Get-Item -LiteralPath $nodePath).Attributes.HasFlag([IO.FileAttributes]::ReparsePoint) -or
        (Get-FileHash -LiteralPath $nodePath -Algorithm SHA256).Hash.ToLowerInvariant() -ne $provenance.executableSha256) { throw 'Runtime validation failed' }
  } catch {
    [Console]::Error.WriteLine($packagingFailure)
    exit 1
  }
} elseif ($needsBundledNode) {
  [Console]::Error.WriteLine($packagingFailure)
  exit 1
} else {
  $node = @(Get-Command -Name 'node.exe' -CommandType Application -ErrorAction SilentlyContinue)[0]
  if (-not $node) {
    [Console]::Error.WriteLine('Node.js was not found on PATH. A Stagekeeper plugin installed from source runs Claude Code helpers on the Node.js in PATH. Install Node.js, or use a Stagekeeper install bundle.')
    exit 1
  }
  $nodePath = $node.Source
}
$entry = Join-Path $PSScriptRoot (@{init='harness-init.mjs';connect='harness-connect.mjs';models='harness-models.mjs';'managed-step'='harness-managed-step.mjs';codex='harness-codex.mjs';session='harness-session.mjs';watch='harness-watch.mjs';background='harness-background.mjs';'template-guard'='harness-template-guard.mjs';'commit-guard'='harness-commit-guard.mjs'}[$Task])
if ($Task -in 'template-guard','commit-guard') {
  $OutputEncoding = [System.Text.UTF8Encoding]::new($false)
  [Console]::InputEncoding = [System.Text.UTF8Encoding]::new($false)
  [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
  [Console]::In.ReadToEnd() | & $nodePath $entry @Arguments
} else { & $nodePath $entry @Arguments }
exit $LASTEXITCODE
