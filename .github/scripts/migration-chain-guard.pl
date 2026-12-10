#!/usr/bin/env perl
# Fails when a migration could rewrite or bypass the hash chains.
#
# clock_events, audit_log and private.hash_chain_heads are append-only and
# hash-chained. A migration that updates, deletes or truncates their rows, or
# switches off or drops the triggers that protect them, would pass CI (which only ever
# migrates an empty database) and then break every chain in production.
#
# Usage: perl .github/scripts/migration-chain-guard.pl supabase/migrations/*.sql
#
# Opt-out, only after review and with a reason: put
#   -- chain-guard: allow <reason>
# on the flagged line or on the line directly above it.
use strict;
use warnings;

# Schema and table may each be double-quoted, as `supabase db diff` writes
# them ("public"."clock_events").
my $chained = qr/(?:"?public"?\s*\.\s*)?"?(?:clock_events|audit_log)\b"?|"?private"?\s*\.\s*"?hash_chain_heads\b"?/i;
my @rules = (
  [ 'session_replication_role', qr/\bsession_replication_role\b/i ],
  [ 'disable trigger',          qr/\bdisable\s+trigger\b/i ],
  # Dropping a guard trigger removes the protection just like disabling it.
  [ 'drop trigger on a chained table',
    qr/\bdrop\s+trigger\b[^;]*?\bon\s+(?:only\s+)?$chained/is ],
  # A TRUNCATE statement. `before truncate on <table>` in trigger
  # definitions is the guard itself and is not flagged.
  [ 'truncate', qr/(?:^|;|\bexecute\s+')\s*truncate\b(?!\s+on\b)/im ],
  [ 'update on a chained table',
    qr/\bupdate\s+(?:only\s+)?$chained/i ],
  [ 'delete on a chained table',
    qr/\bdelete\s+from\s+(?:only\s+)?$chained/i ],
);

my $failures = 0;
for my $file (@ARGV) {
  open my $fh, '<', $file or die "cannot read $file: $!\n";
  local $/;
  my $src = <$fh>;
  close $fh;
  $src =~ s/\r\n/\n/g;
  my @lines = split /\n/, $src, -1;

  # Blank out comments but keep newlines, so offsets still map to lines.
  (my $code = $src) =~ s{/\*.*?\*/}{ (my $c = $&) =~ s/[^\n]/ /g; $c }gse;
  $code =~ s/--[^\n]*/ /g;

  for my $rule (@rules) {
    my ($label, $re) = @$rule;
    while ($code =~ /$re/g) {
      my $start = $-[0];
      # Point at the keyword, not at a leading `;` or newline.
      $start++ while substr($code, $start, 1) =~ /[\s;]/;
      my $line = 1 + (substr($code, 0, $start) =~ tr/\n//);
      my $here = $lines[$line - 1] // '';
      my $above = $line > 1 ? $lines[$line - 2] : '';
      next if $here =~ /chain-guard:\s*allow\s+\S/i || $above =~ /chain-guard:\s*allow\s+\S/i;
      print "::error file=$file,line=${line}::Chain-unsafe migration ($label). "
        . "Never rewrite or bypass clock_events, audit_log or hash_chain_heads. "
        . "If this is reviewed and safe, add '-- chain-guard: allow <reason>'.\n";
      $failures++;
    }
  }
}

if ($failures) {
  print STDERR "$failures chain-unsafe statement(s) found in migrations.\n";
  exit 1;
}
print "No chain-unsafe statements in " . scalar(@ARGV) . " migration file(s).\n";
