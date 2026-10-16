import { tclLiteral, PHASE4_HASH_VERIFIER, PHASE4_OPENROAD } from './phase4Template';
import { EMPTY_DIGEST, ZERO_BINDING } from './nativeWorkerProtocol';
import type { WorkerLaunch } from './managedWorker';

/** No command text arrives on stdin. Native commands are embedded from the
 * private worker-issued launch, with only a 64-hex proof digest substituted.
 * Control variables live in a namespace; trusted scripts execute globally.
 * Native C++ reports still write their original stdout/stderr directly. */
export function nativeWorkerBootstrap(launch:WorkerLaunch,container:string,stagingId:string,program:{preparation:string;observationTemplate:string}):string {
  const i=launch.identity;
  return [
    '# ChipScope private persistent worker protocol CSW1. Generated, not caller Tcl.',
    // Protocol requests are ASCII; Latin-1 maps each input byte to one character.
    // The pinned runtime rejects the removed "binary" encoding alias.
    'fconfigure stdin -translation binary -encoding iso8859-1 -buffering none',
    'fconfigure stdout -translation binary -encoding utf-8 -buffering none',
    'fconfigure stderr -translation binary -encoding utf-8 -buffering none',
    PHASE4_HASH_VERIFIER,
    `chipscope_hash ${tclLiteral(PHASE4_OPENROAD)} ${tclLiteral(i.executableSha256)}`,
    'namespace eval ::csw {',
    `variable worker ${tclLiteral(i.workerId)}`,`variable generation ${i.generation}`,
    `variable start ${tclLiteral(i.processStart)}`,`variable transport ${tclLiteral(i.transportId)}`,
    `variable container ${tclLiteral(container)}`,`variable staging ${tclLiteral(stagingId)}`,
    `variable image ${tclLiteral(i.imageId)}`,`variable executable ${tclLiteral(i.executableSha256)}`,
    `variable preparation ${tclLiteral(program.preparation)}`,`variable observation ${tclLiteral(program.observationTemplate)}`,
    // Match the complete checksum record; merged stderr cannot be hidden by lindex.
    'variable bootstrap [exec -keepnewline sha256sum /work/worker-bootstrap.tcl 2>@1]',
    'if {![regexp {\\A([a-f0-9]{64}) [ *]/work/worker-bootstrap[.]tcl\\n\\Z} $bootstrap -> bootstrap]} { error {Invalid bootstrap checksum output} }',
    'variable sequence 0','variable epoch 0','variable seen [dict create]',
    'proc command_digest {command} {',
    // A here-string can require an input temp file. Use only a pipe, with
    // explicit stderr routing, exact UTF-8 writes and checked child completion.
    '  set channel [open [list | sha256sum 2>@1] r+]',
    '  set code [catch {',
    '    fconfigure $channel -translation binary -encoding utf-8 -buffering none',
    '    puts -nonewline $channel $command',
    '    chan close $channel write',
    '    set output [read $channel 128]',
    '  } failure options]',
    '  set close_code [catch {close $channel} close_failure close_options]',
    '  if {$code != 0} { return -options $options $failure }',
    '  if {$close_code != 0} { return -options $close_options $close_failure }',
    '  if {![regexp {\\A([a-f0-9]{64}) [ *]-\\n\\Z} $output -> digest]} { error {Invalid command checksum output} }',
    '  return $digest','}',
    'proc frame {phase channel request kind seq begin end digest status binding} {',
    '  variable worker; variable generation; variable start; variable transport; variable container; variable staging; variable bootstrap; variable image; variable executable',
    '  set header [join [list CSW1 $phase $channel $request $worker $generation $start $transport $container $staging $bootstrap $image $executable [pid] $kind $seq $begin $end $digest $status $binding] |]',
    '  flush $channel','  set nul [format %c 0]','  puts -nonewline $channel "$nul$header$nul"','  flush $channel','}',
    'proc read_request {} {',
    '  set line {}',
    '  while {1} {',
    '    set byte [read stdin 1]',
    '    if {[string length $byte] == 0} { error {Unexpected command EOF} }',
    '    if {$byte eq "\\n"} { return $line }',
    '    scan $byte %c value',
    '    if {$value < 32 || $value > 126 || [string length $line] >= 2048} { error {Invalid request encoding or overflow} }',
    '    append line $byte','  }','}',
    'proc run {} {',
    '  variable worker; variable generation; variable start; variable transport; variable container; variable staging; variable bootstrap; variable image; variable executable',
    '  variable sequence; variable epoch; variable seen; variable preparation; variable observation',
    `  foreach channel {stdout stderr} { frame HELLO $channel $start START 0 0 0 ${EMPTY_DIGEST} 0 ${ZERO_BINDING} }`,
    '  while {1} {',
    '    set fields [split [read_request] |]',
    '    if {[llength $fields] != 21} { error {Malformed request fields} }',
    '    lassign $fields schema phase channel request w g s t c stage boot img exe native_pid kind seq begin end digest status binding',
    '    if {$schema ne "CSW1" || $phase ne "REQUEST" || $channel ne "stdin" || $w ne $worker || $g ne $generation || $s ne $start || $t ne $transport || $c ne $container || $stage ne $staging || $boot ne $bootstrap || $img ne $image || $exe ne $executable || $native_pid ne [pid] || $status ne "-"} { error {Request identity mismatch} }',
    '    if {![regexp {^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$} $request] || [dict exists $seen $request]} { error {Invalid or replayed request} }',
    '    if {![string is integer -strict $seq] || $seq != $sequence + 1 || $begin ne $epoch || ![regexp {^[a-f0-9]{64}$} $digest] || ![regexp {^[a-f0-9]{64}$} $binding]} { error {Request sequence, epoch or digest mismatch} }',
    `    if {$kind eq "PREPARE" && $sequence == 0 && $epoch == 0 && $end eq "1" && $binding eq "${ZERO_BINDING}"} {`,
    '      set command $preparation',
    `    } elseif {$kind eq "OBSERVE" && $epoch == 1 && $end eq "1" && $binding ne "${ZERO_BINDING}"} {`,
    `      set command [string map [list ${ZERO_BINDING} $binding] $observation]`,
    `    } elseif {$kind eq "CLOSE" && $end eq $epoch && $digest eq "${EMPTY_DIGEST}" && $binding eq "${ZERO_BINDING}"} {`,
    '      set command {}',
    '    } else { error {Unsupported capability or lifecycle} }',
    '    if {[command_digest $command] ne $digest} { error {Trusted command digest mismatch} }',
    '    dict set seen $request 1',
    '    foreach output {stdout stderr} { frame BEGIN $output $request $kind $seq $begin $end $digest - $binding }',
    '    set code [catch {uplevel #0 $command} result]',
    '    if {$code != 0} { puts stderr $result }',
    '    set sequence $seq',
    '    if {$kind eq "PREPARE" && $code == 0} { set epoch 1 }',
    '    foreach output {stdout stderr} { frame END $output $request $kind $seq $begin $epoch $digest $code $binding }',
    '    if {$code != 0} { exit 1 }',
    '    if {$kind eq "CLOSE"} { exit 0 }',
    '  }','}','}',
    'if {[catch {::csw::run} csw_error]} { puts stderr $csw_error; exit 1 }',''
  ].join('\n');
}
