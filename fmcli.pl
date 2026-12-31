#!/usr/bin/perl
# fmcli helper: lets the fmcli page talk to the Apple model on this Mac.
#
#   perl fmcli.pl [--port 1977] [--no-open] [--dir FOLDER]
#
# It starts Apple's own "fm serve" on a private socket and passes requests to it.
# It listens on 127.0.0.1 only, so other computers cannot reach it, and it refuses
# requests from any web page except https://fmcli.github.io and its own local copy.
# Nothing is saved or logged. Press Control-C to stop. Needs macOS 27 or later.
use strict;
use warnings;
use File::Temp qw(tempdir);
use IO::Select;
use IO::Socket::INET;
use IO::Socket::UNIX;

my $SITE = 'https://fmcli.github.io';
my %FILES = ('index.html' => 'text/html; charset=utf-8', map({ $_ => 'text/css; charset=utf-8' } qw(style.css guide.css)), map({ $_ => 'text/javascript; charset=utf-8' } qw(analytics.js app.js chat.js core.js guide.js track.js)));
my %API = ('/health' => 'GET', '/v1/models' => 'GET', '/v1/chat/completions' => 'POST');
my $MAX_BODY = 2_000_000;

my ($main, $child, $tmp, $sock) = ($$, 0);
my ($port, $open, $dir) = (1977, 1, undef);
while (defined(my $a = shift @ARGV)) {
  if ($a eq '--port' && @ARGV) { $port = shift @ARGV; }
  elsif ($a eq '--dir' && @ARGV) { $dir = shift @ARGV; }
  elsif ($a eq '--no-open') { $open = 0; }
  else { die "Usage: perl fmcli.pl [--port 1977] [--no-open] [--dir FOLDER]\n"; }
}
die "The port must be a number from 1024 to 65535.\n" unless $port =~ /^\d{4,5}$/ && $port >= 1024 && $port <= 65535;

my $fm = $ENV{FMCLI_FM} || '/usr/bin/fm';
die "This Mac has no fm command. It comes with macOS 27 or later.\n" unless -x $fm;

my $server = IO::Socket::INET->new(LocalAddr => '127.0.0.1', LocalPort => $port, Listen => 16, ReuseAddr => 1)
  or die "Port $port is in use. Is the helper already running? If not, try: perl fmcli.pl --port 1978\n";

# The page itself, so that browsers which block https pages from local addresses can use a local copy.
my %page;
for my $name (keys %FILES) {
  if (defined $dir) { if (open my $f, '<:raw', "$dir/$name") { local $/; $page{$name} = <$f>; } }
  elsif (open my $f, '-|', '/usr/bin/curl', '-fsSL', '--max-time', '20', "$SITE/$name") { binmode $f; local $/; my $text = <$f>; $page{$name} = $text if close $f; }
}

$tmp = tempdir('fmcli-XXXXXX', DIR => '/tmp', CLEANUP => 0);    # readable by this user only
$sock = "$tmp/fm.sock";
$child = fork() // die "Could not start fm: $!\n";
if (!$child) {
  close $server;
  open STDIN, '<', '/dev/null'; open STDOUT, '>', '/dev/null';
  exec $fm, 'serve', '--socket', $sock or exit 1;
}
sub cleanup { return unless $$ == $main && $child; kill 'TERM', $child; waitpid $child, 0; $child = 0; unlink $sock; rmdir $tmp; }
END { my $code = $?; cleanup(); $? = $code; }
$SIG{INT} = $SIG{TERM} = $SIG{HUP} = sub { exit 0 };

my $up = 0;
for (1 .. 100) { if (IO::Socket::UNIX->new(Peer => $sock)) { $up = 1; last; } last if waitpid($child, 1) == $child; select undef, undef, undef, 0.1; }
die "fm serve did not start. Run \"fm available\" to see why.\n" unless $up;

$| = 1;
my $home = "http://127.0.0.1:$port";
print "Ready. Open $home or connect from $SITE\nPress Control-C to stop.\n";
system '/usr/bin/open', "$home/" if $open && $page{'index.html'};

$SIG{CHLD} = 'IGNORE';
while (1) {
  my $client = $server->accept or next;
  my $pid = fork();
  if (!defined $pid) { close $client; next; }
  if ($pid) { close $client; next; }
  $SIG{INT} = $SIG{TERM} = $SIG{HUP} = 'DEFAULT';
  close $server;
  eval { handle($client) };
  close $client;
  require POSIX; POSIX::_exit(0);
}

sub reply {
  my ($c, $status, $type, $body, @extra) = @_;
  print $c join("\r\n", "HTTP/1.1 $status", "Content-Type: $type", 'Content-Length: ' . length $body, 'Cache-Control: no-store', 'X-Content-Type-Options: nosniff', 'Connection: close', @extra, '', '') . $body;
}
sub refuse { my ($c, $status, $message, @extra) = @_; reply($c, $status, 'application/json', qq({"error":{"message":"$message","type":"fmcli"}}), @extra); }

sub handle {
  my $c = shift;
  binmode $c; $c->autoflush(1);
  local $SIG{ALRM} = sub { die "slow\n" };
  alarm 15;
  my $data = '';
  until ($data =~ /\r\n\r\n/) { my $n = sysread $c, $data, 8192, length $data; return unless $n; return refuse($c, '431 Headers Too Large', 'Headers are too large.') if length $data > 65536 && $data !~ /\r\n\r\n/; }
  my ($head, $body) = split /\r\n\r\n/, $data, 2;
  my ($first, @lines) = split /\r\n/, $head;
  my ($method, $path) = $first =~ m{^([A-Z]+) (/[^ ?]*)(?:\?[^ ]*)? HTTP/1\.[01]$} or return refuse($c, '400 Bad Request', 'Bad request.');
  my %h; for (@lines) { $h{lc $1} = $2 if /^([^:\s]+):\s*(.*?)\s*$/; }

  # A wrong Host means another site's name was pointed at this computer.
  return refuse($c, '403 Forbidden', 'Wrong host.') unless ($h{host} // '') =~ /^(?:127\.0\.0\.1|localhost):$port$/;
  my $origin = $h{origin} // '';
  my $own = $origin eq "http://127.0.0.1:$port" || $origin eq "http://localhost:$port";
  my @cors = $origin eq $SITE ? ("Access-Control-Allow-Origin: $SITE", 'Vary: Origin') : ('Vary: Origin');
  return refuse($c, '403 Forbidden', 'This page is not allowed to use the model.') if $origin ne '' && !$own && $origin ne $SITE;

  my $wanted = $API{$path};
  if (!$wanted) {
    my $name = $path eq '/' ? 'index.html' : substr $path, 1;
    return refuse($c, '404 Not Found', 'Not found.', @cors) unless $method eq 'GET' && defined $page{$name};
    return reply($c, '200 OK', $FILES{$name}, $page{$name});
  }
  return reply($c, '204 No Content', 'text/plain', '', @cors, "Access-Control-Allow-Methods: $wanted", 'Access-Control-Allow-Headers: content-type', 'Access-Control-Allow-Private-Network: true', 'Access-Control-Max-Age: 600') if $method eq 'OPTIONS';
  return refuse($c, '405 Method Not Allowed', 'Wrong method.', @cors) unless $method eq $wanted;

  my $length = 0;
  if ($method eq 'POST') {
    # A browser always names the page it came from on a POST.
    return refuse($c, '403 Forbidden', 'Open the fmcli page to use this. From scripts, use fm serve.') if $origin eq '';
    return refuse($c, '415 Unsupported Media Type', 'Send JSON.', @cors) unless ($h{'content-type'} // '') =~ m{^application/json\b}i;
    return refuse($c, '411 Length Required', 'Length required.', @cors) unless ($h{'content-length'} // '') =~ /^(\d{1,9})$/;
    $length = $1;
    return refuse($c, '413 Content Too Large', 'That is too long.', @cors) if $length > $MAX_BODY;
    while (length $body < $length) { my $n = sysread $c, $body, 65536, length $body; return unless $n; }
    $body = substr $body, 0, $length;
  } else { $body = ''; }
  alarm 0;

  my $up = IO::Socket::UNIX->new(Peer => $sock) or return refuse($c, '502 Bad Gateway', 'fm serve has stopped. Restart the helper.', @cors);
  $up->autoflush(1);
  print $up join("\r\n", "$method $path HTTP/1.1", 'Host: localhost', 'Content-Type: application/json', "Content-Length: $length", 'Connection: close', '', '') . $body;

  # Copy the answer as it arrives. Stop as soon as the page goes away.
  my ($started, $buffer, $watch) = (0, '', IO::Select->new($up, $c));
  while (1) {
    for my $s ($watch->can_read) {
      if ($s == $c) { my $n = sysread $c, my $junk, 1024; return unless $n; next; }
      my $n = sysread $up, my $part, 65536;
      if (!$n) { refuse($c, '502 Bad Gateway', 'fm serve gave no answer.', @cors) unless $started; return; }
      if ($started) { print $c $part or return; next; }
      $buffer .= $part;
      if ($buffer =~ /\r\n\r\n/) { my $more = join '', map { "$_\r\n" } @cors, 'Cache-Control: no-store'; $buffer =~ s/\r\n/\r\n$more/; print $c $buffer or return; $started = 1; }
    }
  }
}
