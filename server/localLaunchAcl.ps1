param(
  [Parameter(Mandatory=$true)][string]$Root,
  [Parameter(Mandatory=$true)][ValidatePattern('^S-1-[0-9-]+$')][string]$ExpectedSid,
  [Parameter(Mandatory=$true)][ValidateSet('Seal','Verify')][string]$Mode
)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
$identity = [System.Security.Principal.WindowsIdentity]::GetCurrent().User
if ($identity.Value -cne $ExpectedSid) { throw 'Unexpected process SID' }
$item = Get-Item -LiteralPath $Root -Force
if (-not $item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Invalid root' }
if ($Mode -ceq 'Seal') {
  if (@(Get-ChildItem -LiteralPath $Root -Force).Count -ne 0) { throw 'Root is not empty' }
  $acl = Get-Acl -LiteralPath $Root
  $acl.SetAccessRuleProtection($true, $false)
  foreach ($rule in @($acl.Access)) { [void]$acl.RemoveAccessRuleSpecific($rule) }
  $acl.SetOwner($identity)
  $rule = New-Object System.Security.AccessControl.FileSystemAccessRule($identity, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow')
  $acl.AddAccessRule($rule)
  Set-Acl -LiteralPath $Root -AclObject $acl
}
$rootAcl = Get-Acl -LiteralPath $Root
if (-not $rootAcl.AreAccessRulesProtected) { throw 'Inherited root ACL' }
$entries = @($item) + @(Get-ChildItem -LiteralPath $Root -Force -Recurse)
foreach ($entry in $entries) {
  if ($entry.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Reparse entry' }
  $acl = Get-Acl -LiteralPath $entry.FullName
  if ($acl.GetOwner([System.Security.Principal.SecurityIdentifier]).Value -cne $ExpectedSid) { throw 'Wrong owner' }
  $rules = @($acl.GetAccessRules($true,$true,[System.Security.Principal.SecurityIdentifier]))
  if ($rules.Count -ne 1) { throw 'Additional or absent ACL rule' }
  $r = $rules[0]
  if ($r.IdentityReference.Value -cne $ExpectedSid -or $r.AccessControlType -ne 'Allow' -or $r.FileSystemRights -ne 'FullControl') { throw 'Nonprivate ACL' }
  if ($entry.PSIsContainer -and ($r.InheritanceFlags -ne 'ContainerInherit,ObjectInherit' -or $r.PropagationFlags -ne 'None')) { throw 'Unsafe inheritance' }
}
[ordered]@{ Root=$Root; OwnerSid=$ExpectedSid; Private=$true } | ConvertTo-Json -Compress
