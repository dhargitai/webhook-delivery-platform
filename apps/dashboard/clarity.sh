#!/bin/sh
# Run by the nginx image's entrypoint before nginx starts (installed in
# /docker-entrypoint.d/). With CLARITY_PROJECT_ID set, it writes the
# sub_filter that nginx.conf includes for the app shell, which adds Microsoft
# Clarity's tag to its head; unset or empty, it writes nothing and no page is
# tagged, so a dev stack or a fork reports to no one.
set -eu

DIR=/etc/nginx/clarity
ID="${CLARITY_PROJECT_ID:-}"

if [ -z "$ID" ]; then
  echo "$0: CLARITY_PROJECT_ID is not set, no Clarity tag"
  exit 0
fi

# The id goes into nginx's config and into a script on every page, so only
# the characters Clarity's ids use get through, never a quote.
case "$ID" in
  *[!a-z0-9]*)
    echo "$0: CLARITY_PROJECT_ID must be lowercase letters and digits" >&2
    exit 1
    ;;
esac

mkdir -p "$DIR"
# Clarity's own snippet on one line. It holds no single quote and no `$`, so
# it sits whole inside nginx's single-quoted string.
cat > "$DIR/tag.conf" <<EOF
sub_filter '</head>' '<script type="text/javascript">(function(c,l,a,r,i,t,y){c[a]=c[a]||function(){(c[a].q=c[a].q||[]).push(arguments)};t=l.createElement(r);t.async=1;t.src="https://www.clarity.ms/tag/"+i;y=l.getElementsByTagName(r)[0];y.parentNode.insertBefore(t,y);})(window,document,"clarity","script","$ID");</script></head>';
sub_filter_once on;
EOF
echo "$0: Clarity tag on for project $ID"
