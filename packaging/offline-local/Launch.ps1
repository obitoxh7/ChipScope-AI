param([string]$InstallRoot = (Join-Path $PSScriptRoot '../../..'), [string]$ProfileBase = $env:LOCALAPPDATA, [int]$Port = 3000)
$ErrorActionPreference = 'Stop'
$nodeExecutable = (Get-Command node.exe -ErrorAction Stop).Source
& $nodeExecutable (Join-Path $PSScriptRoot 'launch.cjs') '--install-root' $InstallRoot '--profile-base' $ProfileBase '--port' $Port
exit $LASTEXITCODE
