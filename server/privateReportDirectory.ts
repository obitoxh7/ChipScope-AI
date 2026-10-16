import { execFileSync } from 'node:child_process';
import { lstatSync, chmodSync, mkdirSync } from 'node:fs';
import { dirname, resolve, join } from 'node:path';

/** Local, deployment-owned storage. Never accepts an HTTP-supplied path. */
export function assertNoLinkedAncestors(path: string) {
  for (let current = resolve(path); ; current = dirname(current)) {
    const stat = lstatSync(current);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Unsafe report storage directory');
    if (dirname(current) === current) break;
  }
}

export function privateReportDirectory(root: string, create = false) {
  if (create) mkdirSync(root, { recursive: true, mode: 0o700 });
  assertNoLinkedAncestors(root);
  if (process.platform === 'win32') {
    // Fixed local command. The path is UTF-8/base64 data, never PowerShell code.
    // Windows mode bits do not establish privacy. Reject every other SID,
    // inherited access, wrong owner, or insufficient current-user access.
    const encodedRoot = Buffer.from(resolve(root), 'utf8').toString('base64');
    const program = `$ErrorActionPreference='Stop'; $p=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${encodedRoot}')); $sid=[Security.Principal.WindowsIdentity]::GetCurrent().User; ${create ? `$acl=New-Object Security.AccessControl.DirectorySecurity; $acl.SetOwner($sid); $acl.SetAccessRuleProtection($true,$false); $rule=New-Object Security.AccessControl.FileSystemAccessRule($sid,'FullControl','ContainerInherit,ObjectInherit','None','Allow'); $acl.AddAccessRule($rule); Set-Acl -LiteralPath $p -AclObject $acl;` : ''} $acl=Get-Acl -LiteralPath $p; if($acl.GetOwner([Security.Principal.SecurityIdentifier]).Value -ne $sid.Value -or !$acl.AreAccessRulesProtected){throw 'Private storage owner/ACL mismatch'}; $rules=@($acl.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier])); if($rules.Count -ne 1 -or $rules[0].IdentityReference.Value -ne $sid.Value -or $rules[0].IsInherited -or $rules[0].AccessControlType -ne 'Allow' -or $rules[0].FileSystemRights -ne 'FullControl'){throw 'Private storage permissions mismatch'}; Write-Output 'CHIPSCOPE_PRIVATE_REPORT_DIRECTORY_V1';`;
    const executable = join(process.env.SystemRoot || 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe');
    const result = execFileSync(executable, ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(program, 'utf16le').toString('base64')],
      { shell: false, windowsHide: true, timeout: 10_000, maxBuffer: 4096, encoding: 'utf8' });
    if (result.trim() !== 'CHIPSCOPE_PRIVATE_REPORT_DIRECTORY_V1') throw new Error('Private report directory attestation failed');
  } else {
    if (create) chmodSync(root, 0o700);
    const stat = lstatSync(root);
    if (stat.uid !== process.getuid?.() || (stat.mode & 0o777) !== 0o700) throw new Error('Private report directory ownership/permissions mismatch');
  }
}
