param([string]$InstallRoot = (Join-Path $PSScriptRoot '../../..'), [string]$ProfileBase = $env:LOCALAPPDATA, [int]$Port = 3000)
$ErrorActionPreference = 'Stop'
# An existing configured profile wins. The accepted checkout profile is a
# relative fallback only; never create, migrate or replace a store/key here.
if (!$PSBoundParameters.ContainsKey('ProfileBase')) {
  $acceptedProfile = Join-Path $InstallRoot '.verification/layout-20261011/private-profile'
  if (Test-Path -LiteralPath $acceptedProfile -PathType Container) { $ProfileBase = $acceptedProfile }
}
$nodeExecutable = (Get-Command node.exe -ErrorAction Stop).Source
& $nodeExecutable (Join-Path $PSScriptRoot 'launch.cjs') '--install-root' $InstallRoot '--profile-base' $ProfileBase '--port' $Port
exit $LASTEXITCODE
